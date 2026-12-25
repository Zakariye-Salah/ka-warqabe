import { initializeApp, getApps, getAuth, getFirestore, getFunctions, getStorage } from './firebase-sdk.js';

// Public Firebase web configuration. Access control is enforced by Firestore Rules.
const firebaseConfig = {
  apiKey: 'AIzaSyAEECibbhgJLiP795YcMOxyZh6YliXZ0y8',
  authDomain: 'ka-warqabe.firebaseapp.com',
  databaseURL: 'https://ka-warqabe-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'ka-warqabe',
  storageBucket: 'ka-warqabe.firebasestorage.app',
  messagingSenderId: '323596287841',
  appId: '1:323596287841:web:d9495f10a91dad09d20f20',
  measurementId: 'G-B16Q5GM7D5'
};

export const projectConfig = firebaseConfig;
export const firebaseApp = getApps().find((item) => item.name === '[DEFAULT]') || initializeApp(firebaseConfig);

// The original default-app exports remain available for older integrations.
export const auth = getAuth(firebaseApp);
export const db = getFirestore(firebaseApp);
export const functions = getFunctions(firebaseApp, 'us-central1');
export const storage = getStorage(firebaseApp);

// Firebase Auth persists each named app's session independently in IndexedDB.
// This lets this device switch between accounts without ever storing passwords.
const serviceCache = new Map();
let activeAppName = (() => {
  try { return localStorage.getItem('kw-active-firebase-app') || '[DEFAULT]'; }
  catch { return '[DEFAULT]'; }
})();

function appForName(name) {
  if (!name || name === '[DEFAULT]') return firebaseApp;
  return getApps().find((item) => item.name === name) || initializeApp(firebaseConfig, name);
}

export function getFirebaseServices(appName = activeAppName) {
  const name = appName || '[DEFAULT]';
  if (serviceCache.has(name)) return serviceCache.get(name);
  const app = appForName(name);
  const services = {
    app,
    appName: name,
    auth: getAuth(app),
    db: getFirestore(app),
    functions: getFunctions(app, 'us-central1'),
    storage: getStorage(app)
  };
  serviceCache.set(name, services);
  return services;
}

export function getActiveFirebaseServices() {
  return getFirebaseServices(activeAppName);
}

export function getActiveFirebaseAppName() {
  return activeAppName;
}

export function setActiveFirebaseApp(appName) {
  activeAppName = String(appName || '[DEFAULT]');
  try { localStorage.setItem('kw-active-firebase-app', activeAppName); }
  catch (error) { console.warn('[Accounts] Could not persist active account selection.', error); }
  return getActiveFirebaseServices();
}

export async function getFirebaseAppNameForIdentifier(identifier) {
  let clean = String(identifier || '').trim().toLowerCase();
  if (!clean) throw new Error('Enter the account email or phone number.');
  if (!clean.includes('@')) {
    let phone = clean.replace(/[\s()-]/g, '');
    if (phone.startsWith('00')) phone = `+${phone.slice(2)}`;
    else if (!phone.startsWith('+')) {
      const digits = phone.replace(/\D/g, '');
      phone = digits.startsWith('0') ? `+252${digits.slice(1)}` : digits.startsWith('252') ? `+${digits}` : digits.length === 9 ? `+252${digits}` : `+${digits}`;
    }
    clean = phone;
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(clean));
  const hash = [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, '0')).join('').slice(0, 32);
  return `kw-account-${hash}`;
}
