'use strict';

const crypto = require('node:crypto');
const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { setGlobalOptions } = require('firebase-functions/v2');

initializeApp();
setGlobalOptions({ region: 'us-central1', maxInstances: 10 });
const adminAuth = getAuth();
const db = getFirestore();
const PROJECT_API_KEY = 'AIzaSyAEECibbhgJLiP795YcMOxyZh6YliXZ0y8'; // Public Firebase Web API key; never an Admin secret.
const PHONE_ALIAS_COLLECTION = 'phoneLoginAliases';

function normalizePhone(value) {
  let input = String(value || '').trim().replace(/[\s()-]/g, '');
  if (input.startsWith('00')) input = `+${input.slice(2)}`;
  if (input.startsWith('+')) return /^\+[1-9]\d{7,14}$/.test(input) ? input : null;
  let digits = input.replace(/\D/g, '');
  if (digits.startsWith('0')) digits = `252${digits.slice(1)}`;
  else if (digits.length === 9) digits = `252${digits}`;
  const normalized = `+${digits}`;
  return /^\+[1-9]\d{7,14}$/.test(normalized) ? normalized : null;
}

function phoneHash(phone) {
  return crypto.createHash('sha256').update(phone, 'utf8').digest('hex');
}

function genericCredentialsError() {
  return new HttpsError('unauthenticated', 'Email/phone or password is incorrect.');
}

async function consumeRateLimit(bucketKey, maxAttempts) {
  const ref = db.collection('phoneLoginRateLimits').doc(bucketKey);
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  await db.runTransaction(async (transaction) => {
    const snap = await transaction.get(ref);
    const record = snap.exists ? snap.data() : {};
    const start = Number(record.windowStart || 0);
    const count = start > 0 && now - start < windowMs ? Number(record.count || 0) : 0;
    if (count >= maxAttempts) throw new HttpsError('resource-exhausted', 'Too many sign-in attempts. Try again later.');
    transaction.set(ref, {
      windowStart: count ? start : now,
      count: count + 1,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
  });
}

async function consumePhoneLoginAttempt(request, phoneKey) {
  const ip = String(request.rawRequest?.ip || 'unknown').slice(0, 120);
  const ipHash = phoneHash(ip);
  await consumeRateLimit(`phone-ip-${ipHash}`, 35);
  await consumeRateLimit(`phone-pair-${phoneHash(`${ip}|${phoneKey}`)}`, 10);
}

/** Store/change/remove the optional phone login alias for the signed-in account. No OTP is sent. */
exports.savePhoneLoginNumber = onCall({ enforceAppCheck: false }, async (request) => {
  if (!request.auth?.uid) throw new HttpsError('unauthenticated', 'Sign in first.');
  const uid = request.auth.uid;
  const rawPhone = String(request.data?.phone || '').trim();
  const normalized = rawPhone ? normalizePhone(rawPhone) : '';
  if (rawPhone && !normalized) throw new HttpsError('invalid-argument', 'Enter a valid phone number.');

  const userRef = db.collection('users').doc(uid);
  const newKey = normalized ? phoneHash(normalized) : '';
  const newAliasRef = newKey ? db.collection(PHONE_ALIAS_COLLECTION).doc(newKey) : null;

  await db.runTransaction(async (transaction) => {
    const userSnap = await transaction.get(userRef);
    if (!userSnap.exists) throw new HttpsError('failed-precondition', 'User profile is not ready.');
    // Locate aliases by server-owned UID rather than trusting a client-editable
    // lookup key stored in the user profile.
    const ownAliasesQuery = db.collection(PHONE_ALIAS_COLLECTION).where('uid', '==', uid);
    const ownAliases = await transaction.get(ownAliasesQuery);
    const newAliasSnap = newAliasRef ? await transaction.get(newAliasRef) : null;
    if (newAliasSnap?.exists && newAliasSnap.data()?.uid !== uid) {
      throw new HttpsError('already-exists', 'This phone number is already linked to another account.');
    }
    ownAliases.docs.forEach((aliasDoc) => {
      if (aliasDoc.id !== newKey) transaction.delete(aliasDoc.ref);
    });
    if (newAliasRef) {
      transaction.set(newAliasRef, { uid, updatedAt: FieldValue.serverTimestamp() });
    }
    transaction.set(userRef, {
      phone: normalized || '',
      phoneNormalized: normalized || '',
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
  });

  return { success: true, phone: normalized || '' };
});

/** Verify a phone + password pair using Firebase Auth, then issue a token for that same UID. */
exports.loginWithPhoneAndPassword = onCall({ enforceAppCheck: false }, async (request) => {
  const phone = normalizePhone(request.data?.phone);
  const password = String(request.data?.password || '');
  if (!phone || !password || password.length > 256) throw genericCredentialsError();
  const key = phoneHash(phone);
  await consumePhoneLoginAttempt(request, key);

  const aliasSnap = await db.collection(PHONE_ALIAS_COLLECTION).doc(key).get();
  if (!aliasSnap.exists || !aliasSnap.data()?.uid) throw genericCredentialsError();
  const uid = String(aliasSnap.data().uid);

  let user;
  try { user = await adminAuth.getUser(uid); }
  catch { throw genericCredentialsError(); }
  if (user.disabled || !user.email) throw genericCredentialsError();

  // Password verification remains Firebase Authentication's responsibility.
  // No password is stored in Firestore, logs, or this function's database.
  let verifyResponse;
  try {
    verifyResponse = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${PROJECT_API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: user.email, password, returnSecureToken: true })
    });
  } catch {
    throw new HttpsError('unavailable', 'Authentication service is temporarily unavailable.');
  }
  if (!verifyResponse.ok) throw genericCredentialsError();
  const verified = await verifyResponse.json();
  if (!verified.localId || verified.localId !== uid) throw genericCredentialsError();

  try {
    const customToken = await adminAuth.createCustomToken(uid);
    return { customToken };
  } catch (error) {
    console.error('Phone login custom token could not be created.', error?.code || 'unknown');
    throw new HttpsError('internal', 'Could not complete sign-in. Please use your email or try again.');
  }
});
