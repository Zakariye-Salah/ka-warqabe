/*
 * Firebase SDK loader with a CDN fallback.
 * The app uses one provider for all Firebase services so Auth, Firestore and
 * Functions share the same Firebase App/component registry.
 */
const providers = [
  {
    name: 'esm.sh',
    load: (service) => import(`https://esm.sh/firebase@13.5.1/${service}`)
  },
  {
    name: 'Firebase official CDN',
    load: (service) => import(`https://www.gstatic.com/firebasejs/13.5.1/firebase-${service}.js`)
  }
];

const serviceNames = ['app', 'auth', 'firestore', 'functions', 'storage'];
let loaded = null;
const providerErrors = [];

for (const provider of providers) {
  try {
    const modules = await Promise.all(serviceNames.map((service) => provider.load(service)));
    loaded = Object.fromEntries(serviceNames.map((service, index) => [service, modules[index]]));
    console.info(`[Ka Warqabe] Firebase SDK loaded from ${provider.name}.`);
    break;
  } catch (error) {
    providerErrors.push(`${provider.name}: ${error?.message || 'network request failed'}`);
    console.warn(`[Ka Warqabe] Firebase SDK provider unavailable: ${provider.name}.`);
  }
}

if (!loaded) {
  const error = new Error('The Firebase SDK could not be downloaded. Check your internet connection, DNS settings, or firewall access to the Firebase CDN and esm.sh, then reload the app.');
  error.code = 'app/firebase-sdk-unavailable';
  error.providerErrors = providerErrors;
  throw error;
}

export const {
  initializeApp, getApps
} = loaded.app;

export const {
  browserLocalPersistence, browserSessionPersistence, EmailAuthProvider,
  createUserWithEmailAndPassword, onAuthStateChanged,
  reauthenticateWithCredential, sendPasswordResetEmail, setPersistence,
  signInWithEmailAndPassword, signOut, updateProfile, updatePassword,
  signInWithCustomToken, httpsCallable
} = { ...loaded.auth, ...loaded.functions };

export const {
  getFirestore, collection, doc, getDoc, getDocs, runTransaction,
  serverTimestamp, setDoc, updateDoc, writeBatch, query, orderBy, limit
} = { ...loaded.app, ...loaded.firestore };

export const getAuth = loaded.auth.getAuth;
export const getFunctions = loaded.functions.getFunctions;
export const { getStorage, ref: storageRef, uploadBytes, getDownloadURL, deleteObject } = loaded.storage;
