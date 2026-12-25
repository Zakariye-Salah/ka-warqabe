const ACCOUNTS_KEY = 'kw-device-accounts';

export function getDeviceAccounts() {
  try {
    const value = JSON.parse(localStorage.getItem(ACCOUNTS_KEY) || '[]');
    return Array.isArray(value) ? value.filter((item) => item && item.uid && item.appName) : [];
  } catch { return []; }
}

export function saveDeviceAccount(account) {
  if (!account?.uid || !account?.appName) return;
  const current = getDeviceAccounts();
  const next = {
    uid: String(account.uid),
    appName: String(account.appName),
    email: String(account.email || '').slice(0, 254),
    name: String(account.name || account.email || 'Account').slice(0, 120),
    lastUsedAt: Date.now()
  };
  const merged = [next, ...current.filter((item) => item.uid !== next.uid)].slice(0, 8);
  try { localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(merged)); }
  catch (error) { console.warn('[Accounts] Device account list could not be saved.', error); }
}

export function removeDeviceAccount(uid) {
  const next = getDeviceAccounts().filter((item) => item.uid !== String(uid));
  try { localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(next)); }
  catch (error) { console.warn('[Accounts] Device account list could not be updated.', error); }
}
