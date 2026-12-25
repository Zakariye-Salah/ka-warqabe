import {
  browserLocalPersistence, EmailAuthProvider,
  createUserWithEmailAndPassword, onAuthStateChanged, reauthenticateWithCredential,
  sendPasswordResetEmail, setPersistence, signInWithEmailAndPassword, signOut,
  updateProfile, updatePassword, signInWithCustomToken, httpsCallable
} from './firebase-sdk.js';
import { getActiveFirebaseServices, getFirebaseAppNameForIdentifier, setActiveFirebaseApp, getActiveFirebaseAppName } from './firebase.js';
import { inspectPassword } from './password-policy.js';
export { inspectPassword, updateProfile };

const LEGACY_PHONE_DOMAIN = '@phone.ka-warqabe.app';
let authListener = null;
let authListenerCallback = null;
let authListenerGeneration = 0;
const persistentAuthPromises = new WeakMap();

function activeAuth() { return getActiveFirebaseServices().auth; }
function activeFunctions() { return getActiveFirebaseServices().functions; }

// Always keep the session in Firebase's LOCAL persistence. Waiting for the
// initial auth state first lets Firebase restore a previously saved user
// before we attach the app-level observer or show the sign-in screen.
function ensurePersistentAuth(auth = activeAuth()) {
  if (!persistentAuthPromises.has(auth)) {
    const pending = (async () => {
      if (typeof auth.authStateReady === 'function') await auth.authStateReady();
      await setPersistence(auth, browserLocalPersistence);
    })().catch((error) => {
      persistentAuthPromises.delete(auth);
      throw error;
    });
    persistentAuthPromises.set(auth, pending);
  }
  return persistentAuthPromises.get(auth);
}

function refreshAuthListener() {
  const generation = ++authListenerGeneration;
  const callback = authListenerCallback;
  const auth = activeAuth();
  authListener?.();
  authListener = null;
  if (!callback) return;
  ensurePersistentAuth(auth).catch((error) => {
    // Still attach after Firebase has resolved initial state; this preserves
    // normal auth events and surfaces the storage problem to the console.
    console.warn('[Auth] Persistent browser storage could not be selected.', error);
  }).then(() => {
    if (generation !== authListenerGeneration || auth !== activeAuth() || callback !== authListenerCallback) return;
    authListener = onAuthStateChanged(auth, callback);
  });
}

export function activateSavedAccount(appName) {
  setActiveFirebaseApp(appName);
  refreshAuthListener();
}

export async function prepareAddAccountLogin() {
  const name = `kw-add-account-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  setActiveFirebaseApp(name);
  refreshAuthListener();
}

export function normalizePhone(raw) {
  let value = String(raw || '').trim().replace(/[\s()-]/g, '');
  if (value.startsWith('00')) value = `+${value.slice(2)}`;
  if (value.startsWith('+')) return value;
  const digits = value.replace(/\D/g, '');
  if (digits.startsWith('0')) return `+252${digits.slice(1)}`;
  if (digits.startsWith('252')) return `+${digits}`;
  if (digits.length === 9) return `+252${digits}`;
  return `+${digits}`;
}

export function validatePhone(raw) {
  const normalized = normalizePhone(raw);
  return /^\+[1-9]\d{7,14}$/.test(normalized) ? normalized : null;
}

// Legacy accounts created by the previous phone/SMS flow can still sign in
// using their phone number. New accounts use a real email address.
function legacyPhoneEmail(phone) {
  const digits = normalizePhone(phone).replace(/\D/g, '');
  return `${digits}${LEGACY_PHONE_DOMAIN}`;
}

function authIdentifierToEmail(identifier) {
  const value = String(identifier || '').trim();
  if (value.toLowerCase().endsWith(LEGACY_PHONE_DOMAIN)) return value.toLowerCase();
  if (value.includes('@')) return value.toLowerCase();
  const normalized = validatePhone(value);
  if (!normalized) {
    const error = new Error('Geli email sax ah ama telefoonkii aad ku diiwaangashatay.');
    error.code = 'app/invalid-login-identifier';
    throw error;
  }
  return legacyPhoneEmail(normalized);
}

export async function registerWithEmail({ email, password, fullName }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    const error = new Error('Geli email sax ah.');
    error.code = 'app/invalid-email';
    throw error;
  }
  const quality = inspectPassword(password);
  if (!quality.valid) {
    const error = new Error('Password-ku waa inuu ugu yaraan 8 xaraf ahaadaa, kuna jiraa xaraf weyn, xaraf yar iyo lambar.');
    error.code = 'app/password-policy';
    throw error;
  }
  setActiveFirebaseApp(await getFirebaseAppNameForIdentifier(cleanEmail));
  const auth = activeAuth();
  await ensurePersistentAuth(auth);
  refreshAuthListener();
  const result = await createUserWithEmailAndPassword(auth, cleanEmail, password);
  if (fullName?.trim()) {
    await updateProfile(result.user, { displayName: fullName.trim().slice(0, 120) });
  }
  return result.user;
}

export async function savePhoneLoginNumber(phone) {
  const raw = String(phone || '').trim();
  if (!raw) {
    const save = httpsCallable(activeFunctions(), 'savePhoneLoginNumber');
    await save({ phone: '' });
    return true;
  }
  const normalized = validatePhone(raw);
  if (!normalized) {
    const error = new Error('Geli lambar telefoon sax ah, tusaale 0617125558 ama +252617125558.');
    error.code = 'app/invalid-phone';
    throw error;
  }
  const save = httpsCallable(activeFunctions(), 'savePhoneLoginNumber');
  await save({ phone: normalized });
  return true;
}

// Public named export imported by app.js. Keep this export name in sync with the auth UI.
export async function loginWithIdentifier(identifier, password) {
  const value = String(identifier || '').trim();
  if (!value) throw new Error('Geli email ama telefoon.');
  setActiveFirebaseApp(await getFirebaseAppNameForIdentifier(value));
  const auth = activeAuth();
  await ensurePersistentAuth(auth);
  refreshAuthListener();
  if (value.includes('@') || value.toLowerCase().endsWith(LEGACY_PHONE_DOMAIN)) {
    const email = authIdentifierToEmail(value);
    const result = await signInWithEmailAndPassword(auth, email, password);
    return result.user;
  }
  const normalized = validatePhone(value);
  if (!normalized) {
    const error = new Error('Geli email sax ah ama telefoon sax ah.');
    error.code = 'app/invalid-login-identifier';
    throw error;
  }
  // Secure server-side alias lookup: the function validates the password with
  // Firebase Auth and returns a custom token for the matched account. No OTP.
  try {
    const phoneLogin = httpsCallable(activeFunctions(), 'loginWithPhoneAndPassword');
    const response = await phoneLogin({ phone: normalized, password: String(password || '') });
    if (!response.data?.customToken) throw new Error('Phone login service returned no token.');
    const result = await signInWithCustomToken(auth, response.data.customToken);
    return result.user;
  } catch (error) {
    // Keep support for historical accounts made with the old synthetic phone email.
    if (['functions/not-found', 'functions/unavailable', 'functions/failed-precondition'].includes(error?.code)) {
      try {
        const result = await signInWithEmailAndPassword(auth, legacyPhoneEmail(normalized), password);
        return result.user;
      } catch {
        const setupError = new Error('Phone Login Cloud Function is not deployed. Please sign in with your email until the backend is deployed.');
        setupError.code = 'app/phone-login-not-enabled';
        throw setupError;
      }
    }
    throw error;
  }
}

export async function requestPasswordReset(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    const error = new Error('Geli email sax ah si link-ga password reset loogu diro.');
    error.code = 'app/invalid-email';
    throw error;
  }
  setActiveFirebaseApp(await getFirebaseAppNameForIdentifier(cleanEmail));
  refreshAuthListener();
  await sendPasswordResetEmail(activeAuth(), cleanEmail);
  return true;
}

export async function changePasswordWithCurrent(identifier, currentPassword, newPassword) {
  const auth = activeAuth();
  if (!auth.currentUser) throw new Error('Akoonku ma furna.');
  const email = identifier
    ? authIdentifierToEmail(identifier)
    : auth.currentUser.email;
  if (!email) throw new Error('Akoonkan ma laha email login oo la aqoonsan karo.');
  const quality = inspectPassword(newPassword);
  if (!quality.valid) throw new Error('Password-ka cusub waa inuu ugu yaraan 8 xaraf ahaadaa, kuna jiraa xaraf weyn, xaraf yar iyo lambar.');
  const credential = EmailAuthProvider.credential(email, currentPassword);
  await reauthenticateWithCredential(auth.currentUser, credential);
  await updatePassword(auth.currentUser, newPassword);
}

export function watchAuth(callback) {
  authListenerCallback = callback;
  refreshAuthListener();
  return () => {
    authListenerGeneration += 1;
    authListener?.();
    authListener = null;
    authListenerCallback = null;
  };
}

export async function logoutFromFirebase() {
  await signOut(activeAuth());
}

export function getCurrentUser() {
  return activeAuth().currentUser;
}

export function getCurrentAccountAppName() {
  return getActiveFirebaseAppName();
}
