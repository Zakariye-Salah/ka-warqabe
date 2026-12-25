import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { renderPage } from '../js/views.js';
import { getTotals, getWalletSummaries, rangeTotals, budgetStatus, transactionRows, getTotalBalanceAtDate } from '../js/calculations.js';
import { icon } from '../js/ui.js';
import { inspectPassword } from '../js/password-policy.js';
import { buildXlsxBytes } from '../js/xlsx-export.js';
import { parseCsv, mapImportRows } from '../js/xlsx-import.js';
const data = {
  profile: { fullName: 'Test User', phone: '+252612345678', preferences: { defaultWalletId: 'evc-plus', sosPerUsd: 10000 } },
  wallets: [
    { id: 'evc-plus', name: 'EVC Plus', openingBalance: 100, status: 'active' },
    { id: 'edahab', name: 'eDahab', openingBalance: 0, status: 'active' },
    { id: 'jeeb', name: 'Jeeb', openingBalance: 0, status: 'active' },
    { id: 'cash-usd', name: 'Cash USD', openingBalance: 20, status: 'active' }
  ],
  transactions: [
    { id: 'i1', uid: 'u1', type: 'income', amount: 50, category: 'Salary', source: 'Employer', walletId: 'evc-plus', date: '2026-12-01', time: '10:00', status: 'active' },
    { id: 'e1', uid: 'u1', type: 'expense', amount: 12, category: 'Food', receiverName: 'Shop', location: 'Mogadishu', walletId: 'evc-plus', date: '2026-12-02', time: '12:00', status: 'active' },
    { id: 'dr1', uid: 'u1', type: 'expense', amount: 5, category: 'Debt Payment', walletId: 'evc-plus', date: '2026-12-03', time: '11:00', status: 'active', isDebtRepayment: true, linkedDebtId: 'd1' },
    { id: 'fee1', uid: 'u1', type: 'expense', amount: 1, category: 'Transfer Fee', walletId: 'evc-plus', date: '2026-12-04', time: '11:00', status: 'active', isTransferFee: true, linkedTransferId: 'tr1' }
  ],
  transfers: [{ id: 'tr1', fromWalletId: 'evc-plus', toWalletId: 'edahab', amount: 30, fee: 1, date: '2026-12-04', time: '11:00', status: 'active' }],
  budgets: [{ id: 'b1', month: '2026-12', category: 'Food', limitAmount: 10, status: 'active' }],
  debts: [{ id: 'd1', direction: 'i_owe', personName: 'Person A', originalAmount: 20, repaidAmount: 5, remainingAmount: 15, status: 'active' }],
  debtPayments: [{ id: 'p1', debtId: 'd1', amount: 5, walletId: 'evc-plus', date: '2026-12-03', transactionId: 'dr1' }],
  notifications: [], auditLogs: []
};
const totals = getTotals(data, new Date('2026-12-25T08:00:00+03:00'));
assert.equal(totals.totalIncome, 50);
assert.equal(totals.totalExpenses, 13); // normal food + transfer fee; debt principal excluded
assert.equal(totals.netSavings, 37);
const wallet = getWalletSummaries(data).find(x => x.id === 'evc-plus');
assert.equal(wallet.balance, 102); // opening + salary - food - debt repayment - fee - transfer
assert.equal(getWalletSummaries(data).find(x => x.id === 'edahab').balance, 30);
assert.equal(getTotalBalanceAtDate(data, '2026-12-31'), 152);
const range = rangeTotals(data, '2026-12-01', '2026-12-31');
assert.equal(range.income, 50);
assert.equal(range.expenses, 13);
assert.equal(range.transferVolume, 30);
assert.equal(budgetStatus(data, data.budgets[0]).warning, true);
assert.equal(transactionRows(data).length, 5);
const pages = ['dashboard','income','expenses','transfers','transactions','wallets','budgets','debts','recurring','reminders','reconcile','import','statements','reports','analytics','notifications','settings','profile'];
for (const lang of ['so','en']) {
  for (const page of pages) {
    const html = renderPage(page, data, lang, 'light', { reportPeriod: page === 'reports' ? 'yearly' : 'monthly', reportDate: '2026-12-25', statementMonth: '2026-12' });
    assert.equal(typeof html, 'string');
    assert.ok(html.length > 100, `${page} ${lang} rendered too little HTML`);
    assert.ok(!html.includes('undefined'), `${page} ${lang} contains undefined`);
  }
}
const incomePage = renderPage('income', data, 'en', 'light');
const expensesPage = renderPage('expenses', data, 'en', 'light');
for (const [page, type] of [[incomePage, 'income'], [expensesPage, 'expense']]) {
  assert.ok(page.includes('data-action="export-type-xlsx"'), `${type} page missing Excel export`);
  assert.ok(page.includes('data-action="export-type-csv"'), `${type} page missing CSV export`);
  assert.ok(page.includes(`data-export-type="${type}"`), `${type} page export type is missing`);
}
const analytics = renderPage('analytics', data, 'en', 'light');
for (const id of ['analytics-income-source-chart','analytics-wallet-usage-chart']) assert.ok(analytics.includes(`id="${id}"`));
const settings = renderPage('settings', data, 'en', 'light');
assert.ok(settings.includes('setting-default-wallet'));
assert.ok(settings.includes('target-daily-max'));
assert.ok(settings.includes('target-weekly-max'));
assert.ok(settings.includes('target-monthly-max'));
assert.ok(settings.includes('target-monthly-savings'));
const dashboardColors = renderPage('dashboard', data, 'en', 'light');
assert.ok(dashboardColors.includes('stat-value blue'), 'balance values should be blue');
assert.ok(dashboardColors.includes('stat-value green'), 'income values should be green');
assert.ok(dashboardColors.includes('stat-value red'), 'expense values should be red');
const localProfile = renderPage('profile', data, 'en', 'light', { avatarUrl: 'blob:local-profile-preview' });
assert.ok(localProfile.includes('src="blob:local-profile-preview"'));
assert.ok(localProfile.includes('not uploaded to the database'));
const notificationPage = renderPage('notifications', data, 'en', 'light');
assert.ok(notificationPage.includes('Cancel'));
const yearly = renderPage('reports', data, 'en', 'light', { reportPeriod: 'yearly', reportDate: '2026-12-25' });
assert.ok(yearly.includes('Highest income month'));
assert.ok(yearly.includes('Monthly comparison'));
const weekly = renderPage('reports', data, 'en', 'light', { reportPeriod: 'weekly', reportDate: '2026-12-25' });
assert.ok(weekly.includes('Daily breakdown'));
assert.ok(yearly.includes('export-report-csv'));
assert.ok(yearly.includes('Wallet performance'));
const txPage = renderPage('transactions', data, 'en', 'light');
for (const value of ['tx-year', 'mobile-tx-cards', 'desktop-tx-table', 'Transaction ID', 'Sender Name', 'Receiver Name']) assert.ok(txPage.includes(value), `transaction page missing ${value}`);
const yearOnly = renderPage('transactions', data, 'en', 'light', { filters: { year: '2025' } });
assert.ok(yearOnly.includes('Transactions (0)'));
const analyticsPage = renderPage('analytics', data, 'en', 'light');
assert.ok(analyticsPage.includes('Average weekly spend'));
assert.ok(analyticsPage.includes('Money owed to you'));
assert.ok(analyticsPage.includes('Monthly savings'));
assert.ok(icon('arrow-right').includes('app-icon'));
assert.ok(icon('arrow-right').includes('<svg'));
assert.ok(!icon('unsafe onerror=alert(1)').includes('unsafe')); 
assert.equal(inspectPassword('password').valid, false);
assert.equal(inspectPassword('Abcdef12').valid, true);
assert.equal(inspectPassword('Abcdefgh123!X').level, 'hard');
const today = new Date();
const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
const targetData = structuredClone(data);
targetData.profile.preferences.spendingTargets = { dailyMax: 4, weeklyMax: 4, monthlyMax: 4, monthlySavingsMin: 1000 };
targetData.transactions.push(
  { id: 'target-exp', type: 'expense', amount: 5, category: 'Food', walletId: 'evc-plus', date: todayKey, time: '10:00', status: 'active' },
  { id: 'target-inc', type: 'income', amount: 10, category: 'Other', walletId: 'evc-plus', date: todayKey, time: '09:00', status: 'active' }
);
const targetDashboard = renderPage('dashboard', targetData, 'en', 'light');
assert.ok(targetDashboard.includes('Daily spending limit'));
assert.ok(targetDashboard.includes('Weekly spending limit'));
assert.ok(targetDashboard.includes('Monthly spending limit'));
assert.ok(targetDashboard.includes('Minimum monthly savings target'));
const appSource = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
const rulesSource = await readFile(new URL('../firestore.rules', import.meta.url), 'utf8');
assert.match(appSource, /function icon\(name\)/);
assert.doesNotMatch(appSource, /import\s*\{\s*icon\s*\}\s*from/);
assert.match(appSource, /function renderAuth\([\s\S]*?icon\('arrow-right'\)/);
assert.doesNotMatch(appSource, /renderLock|unlockWithPassword|lockOnReload/);
assert.match(appSource, /submit\.disabled = Boolean\(state\.authBusy\)/);
assert.match(appSource, /if \(state\.authBusy\) return/);
assert.match(appSource, /data-action=\"switch-account\"/);
assert.match(appSource, /activateSavedAccount\(appName\)/);
assert.match(appSource, /auth-saved-accounts/);
assert.match(appSource, /getDeviceAccounts\(\)/);
assert.match(appSource, /function confirmDialog\([\s\S]*?data-confirm=\"no\"/);
assert.match(appSource, /saveDeviceAvatar\(state\.user\.uid, file\)/);
assert.doesNotMatch(appSource, /global-search/);
assert.match(appSource, /loginWithIdentifier\(values\.identifier/);
assert.match(appSource, /registerWithEmail\(/);
assert.match(appSource, /recover-email-form/);
assert.doesNotMatch(appSource, /requestRegistrationCode|completeRegistration|requestRecoveryCode|completePasswordRecovery/);
const authSource = await readFile(new URL('../js/auth.js', import.meta.url), 'utf8');
assert.match(authSource, /createUserWithEmailAndPassword/);
assert.match(authSource, /sendPasswordResetEmail/);
assert.doesNotMatch(authSource, /RecaptchaVerifier|signInWithPhoneNumber/);
assert.match(rulesSource, /function activeWallet\(uid, walletId\)/);
assert.match(rulesSource, /activeWallet\(uid, request\.resource\.data\.walletId\)/);
assert.match(rulesSource, /activeWallet\(uid, request\.resource\.data\.fromWalletId\)/);
assert.match(rulesSource, /activeWallet\(uid, request\.resource\.data\.toWalletId\)/);
console.log('Smoke tests passed: 18 pages x 2 languages; financial calculations; spending targets and warnings; password policy; email/password auth wiring; removed SMS/reCAPTCHA flow; charts, reports, mobile cards and shared icons.');


const functionSource = await readFile(new URL('../functions/index.js', import.meta.url), 'utf8');
const authModuleSource = await readFile(new URL('../js/auth.js', import.meta.url), 'utf8');
const dataSource = await readFile(new URL('../js/data.js', import.meta.url), 'utf8');
const viewSource = await readFile(new URL('../js/views.js', import.meta.url), 'utf8');
const i18nSource = await readFile(new URL('../js/i18n.js', import.meta.url), 'utf8');
const firebaseConfigSource = JSON.parse(await readFile(new URL('../firebase.json', import.meta.url), 'utf8'));
const firebaseModuleSource = await readFile(new URL('../js/firebase.js', import.meta.url), 'utf8');
const deviceAccountsSource = await readFile(new URL('../js/device-accounts.js', import.meta.url), 'utf8');
const deviceAvatarSource = await readFile(new URL('../js/device-avatar.js', import.meta.url), 'utf8');
const swSource = await readFile(new URL('../service-worker.js', import.meta.url), 'utf8');
const offlineSource = await readFile(new URL('../js/offline-cache.js', import.meta.url), 'utf8');
const htmlSource = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const manifest = JSON.parse(await readFile(new URL('../manifest.webmanifest', import.meta.url), 'utf8'));
const functionsPackage = JSON.parse(await readFile(new URL('../functions/package.json', import.meta.url), 'utf8'));
assert.match(firebaseModuleSource, /initializeApp\(firebaseConfig, name\)/);
assert.match(firebaseModuleSource, /kw-active-firebase-app/);
assert.match(firebaseModuleSource, /SHA-256/);
assert.match(deviceAccountsSource, /kw-device-accounts/);
assert.doesNotMatch(deviceAccountsSource, /password|passphrase/i, 'device account registry must never store passwords');
assert.match(deviceAvatarSource, /indexedDB\.open/);
assert.match(deviceAvatarSource, /objectStore/);
assert.match(authModuleSource, /browserLocalPersistence/);
assert.match(authModuleSource, /setActiveFirebaseApp/);
assert.match(authModuleSource, /getFirebaseAppNameForIdentifier/);
assert.match(authModuleSource, /signInWithCustomToken/);
assert.doesNotMatch(authModuleSource, /sendEmailVerification|verifyPhoneNumber|PhoneAuthProvider/);
assert.match(authModuleSource, /loginWithPhoneAndPassword/);
assert.match(authModuleSource, /setPersistence\(auth, browserLocalPersistence\)/);
assert.match(authModuleSource, /auth\.authStateReady\(\)/);
assert.match(authModuleSource, /ensurePersistentAuth\(auth\)/);
assert.doesNotMatch(authModuleSource, /browserSessionPersistence/);
assert.doesNotMatch(authModuleSource, /RecaptchaVerifier|signInWithPhoneNumber|sendSignInLinkToPhone/);
assert.match(functionSource, /exports\.savePhoneLoginNumber/);
assert.match(functionSource, /exports\.loginWithPhoneAndPassword/);
assert.match(functionSource, /accounts:signInWithPassword/);
assert.match(functionSource, /createCustomToken\(uid\)/);
assert.match(functionSource, /consumePhoneLoginAttempt/);
assert.doesNotMatch(functionSource, /RecaptchaVerifier|signInWithPhoneNumber|sendSMS|sendOtp/i);
assert.match(dataSource, /preferences: \{ language: 'en'/);
assert.match(appSource, /const form = root\.querySelector\('\.auth-form'\)[\s\S]*?renderAuth\(values\)/);
assert.match(appSource, /window\.addEventListener\('offline'/);
assert.match(appSource, /window\.addEventListener\('online'/);
assert.match(appSource, /window\.__kwInstallPrompt \|\| null/);
assert.match(appSource, /12 \* 60 \* 1000/);
assert.match(appSource, /case 'theme-toggle':[\s\S]*?renderApp\(\);[\s\S]*?savePreferences/);
assert.match(appSource, /savePhoneLoginNumber\(values\.phone \|\| ''\)/);
assert.match(appSource, /Phone number \(optional\)/);
assert.match(appSource, /data-action="firebase-signout"/);
assert.match(appSource, /data-action="refresh-data"/);
assert.match(appSource, /data-action="theme-toggle"/);
assert.doesNotMatch(i18nSource, /phone number will be verified by SMS|verified this phone number during registration|SMS code sent/i);
assert.ok(firebaseConfigSource.hosting.ignore.includes('functions/**'));
const themeStart = appSource.indexOf("case 'theme-toggle': {");
const themeEnd = appSource.indexOf("case 'language-toggle-app':", themeStart);
const themeCase = themeStart >= 0 && themeEnd > themeStart ? appSource.slice(themeStart, themeEnd) : '';
assert.ok(themeCase && !themeCase.includes('reloadData'), 'theme toggle must not reload data or show a page loader');
assert.match(viewSource, /data-action="install-app"/);
assert.match(swSource, /CACHE_VERSION = 'kw-finance-shell-v14'/);
assert.match(swSource, /js\/xlsx-export\.js/);
assert.match(swSource, /js\/offline-cache\.js/);
assert.match(offlineSource, /12 \* 60 \* 1000/);
assert.match(htmlSource, /rel="manifest" href="\.\/manifest\.webmanifest"/);
assert.ok(htmlSource.includes("register('./service-worker.js'"));
assert.ok(htmlSource.includes("import('./js/app.js?v=kw-2026-12-25.22')"));
assert.ok(htmlSource.includes('startup-error'));
assert.doesNotMatch(htmlSource, /cdn\.jsdelivr\.net|fonts\.googleapis\.com/);
assert.equal(manifest.scope, './');
assert.equal(manifest.start_url, './?source=pwa');
assert.ok(manifest.icons.every((item) => item.src.startsWith('./assets/')));
assert.equal(manifest.display, 'standalone');
assert.ok(manifest.icons.some((item) => item.sizes === '192x192'));
assert.equal(functionsPackage.engines.node, '22');
assert.match(rulesSource, /match \/phoneLoginAliases\/\{aliasId\}/);
assert.match(rulesSource, /match \/phoneLoginRateLimits\/\{limitId\}/);
console.log('Additional checks passed: phone/password alias backend, no OTP/reCAPTCHA path, email default, auth language field preservation, persistent sign-in until explicit sign-out, immediate theme switching, offline 12-minute cache, PWA install assets and server-only alias rules.');

assert.doesNotMatch(swSource, /event\.waitUntil\(fetch\(request\)/);
assert.match(swSource, /js\/device-accounts\.js/);
assert.match(swSource, /js\/device-avatar\.js/);
assert.match(viewSource, /data-page=\"dashboard\"/);
assert.match(viewSource, /wallet-icon-action/);
assert.match(viewSource, /wallet-action-label/);
assert.match(viewSource, /mobile-tx-card-compact/);
assert.match(viewSource, /data-report-export=\"income\"/);
assert.match(viewSource, /data-report-export=\"expenses\"/);
assert.match(viewSource, /data-report-export=\"balance\"/);
assert.match(viewSource, /data-action=\"export-report-xlsx\"/);
assert.match(appSource, /case 'export-report-xlsx': exportReportXlsx\(\); break;/);

const workbookBytes = buildXlsxBytes([
  { name: 'Summary', rows: [['Metric', 'Amount'], ['Income', 125.5]], currencyColumns: [1] },
  { name: 'Income', rows: [['Description'], ['Salary & Bonus']] },
  { name: 'Wallet Balances', rows: [['Wallet'], ['EVC Plus']] }
]);
assert.equal(new DataView(workbookBytes.buffer, workbookBytes.byteOffset, workbookBytes.byteLength).getUint32(0, true), 0x04034B50, 'XLSX output must start with a ZIP local-file header');
const workbookPackageText = new TextDecoder().decode(workbookBytes);
assert.match(workbookPackageText, /xl\/workbook\.xml/);
assert.match(workbookPackageText, /xl\/worksheets\/sheet3\.xml/);
assert.match(workbookPackageText, /Salary &amp; Bonus/);
assert.match(viewSource, /Cancel/);
assert.match(viewSource, /profile-photo-file/);
assert.match(viewSource, /stored on this device only|qalabkan oo keliya/);
assert.match(i18nSource, /confirm: 'Continue'/);
assert.match(i18nSource, /confirm: 'Haa, sii wad'/);
const cssSource = await readFile(new URL('../css/styles.css', import.meta.url), 'utf8');
assert.doesNotMatch(cssSource, /global-search|lock-screen/);
assert.match(cssSource, /\.topbar\s*\{[\s\S]*?position:fixed !important/);
assert.match(appSource, /exportIncomeExpenseCsv/);
assert.match(appSource, /exportIncomeExpenseXlsx/);
assert.match(appSource, /case 'export-type-csv'/);
assert.match(appSource, /case 'export-type-xlsx'/);
assert.match(appSource, /You will stay signed in on this device until you sign out/);
assert.doesNotMatch(appSource, /name=\"remember\"/);

const sdkBridgeSource = await readFile(new URL('../js/firebase-sdk.js', import.meta.url), 'utf8');
const iconSource = await readFile(new URL('../js/icons.js', import.meta.url), 'utf8');
assert.match(sdkBridgeSource, /https:\/\/esm\.sh\/firebase@13\.5\.1/);
assert.match(sdkBridgeSource, /firebase-sdk-unavailable/);
assert.match(firebaseModuleSource, /from '\.\/firebase-sdk\.js'/);
assert.match(dataSource, /from '\.\/firebase-sdk\.js'/);
assert.match(authModuleSource, /from '\.\/firebase-sdk\.js'/);
assert.match(iconSource, /export function iconMarkup/);
assert.match(swSource, /js\/firebase-sdk\.js/);
assert.match(swSource, /js\/icons\.js/);
assert.doesNotMatch(htmlSource, /chart\.umd\.min\.js|bootstrap-icons\.min\.css/);
console.log('Network resilience checks passed: Firebase CDN fallback, local SVG icons, native canvas charts, relative PWA asset paths, and startup error recovery.');


// New productivity, storage, import and currency features.
const featureViews = {
  recurring: renderPage('recurring', { ...data, recurringTransactions: [{ id: 'r1', type: 'expense', amount: 25, currency: 'SOS', walletId: 'evc-plus', frequency: 'monthly', nextDate: '2027-01-01', status: 'active' }] }, 'en', 'light'),
  reminders: renderPage('reminders', { ...data, billReminders: [{ id: 'bill1', name: 'Internet', amount: 10, currency: 'USD', dueDate: '2026-12-28', status: 'active' }] }, 'en', 'light'),
  reconcile: renderPage('reconcile', { ...data, walletReconciliations: [] }, 'en', 'light'),
  import: renderPage('import', data, 'en', 'light'),
  statements: renderPage('statements', data, 'en', 'light', { statementMonth: '2026-12' })
};
assert.match(featureViews.recurring, /Add schedule/);
assert.match(featureViews.reminders, /Internet/);
assert.match(featureViews.reconcile, /Reconciliation history/);
assert.match(featureViews.import, /transaction-import-file/);
assert.match(featureViews.statements, /export-statement-xlsx/);

const fxData = {
  profile: { preferences: { sosPerUsd: 10000 } },
  wallets: [
    { id: 'usd', name: 'USD Cash', currency: 'USD', openingBalance: 100, status: 'active' },
    { id: 'sos', name: 'SOS Wallet', currency: 'SOS', exchangeRate: 10000, openingBalance: 100000, status: 'active' }
  ],
  transactions: [
    { id: 'usd-income', type: 'income', amount: 10, currency: 'USD', baseAmountUSD: 10, walletId: 'usd', date: '2026-12-01', status: 'active' },
    { id: 'sos-expense', type: 'expense', amount: 20000, currency: 'SOS', exchangeRate: 20000, baseAmountUSD: 1, walletId: 'sos', date: '2026-12-02', status: 'active' }
  ],
  transfers: [{ id: 'cross-fx', fromWalletId: 'usd', toWalletId: 'sos', fromAmount: 5, toAmount: 50000, fromCurrency: 'USD', toCurrency: 'SOS', fromBaseAmountUSD: 5, toBaseAmountUSD: 5, date: '2026-12-03', status: 'active' }],
  debts: [{ id: 'sos-debt', direction: 'owed_to_me', personName: 'A', originalAmount: 10000, repaidAmount: 2000, remainingAmount: 8000, currency: 'SOS', exchangeRate: 20000, status: 'active' }],
  debtPayments: [], recurringTransactions: [], billReminders: [], walletReconciliations: [], notifications: [], auditLogs: []
};
const fxTotals = getTotals(fxData, new Date('2026-12-25T08:00:00+03:00'));
assert.equal(fxTotals.totalIncome, 10);
assert.equal(fxTotals.totalExpenses, 1);
assert.equal(fxTotals.totalBalance, 118);
assert.equal(getWalletSummaries(fxData).find((item) => item.id === 'sos').balance, 130000);
assert.equal(getWalletSummaries(fxData).find((item) => item.id === 'sos').balanceUSD, 13);
assert.equal(rangeTotals(fxData, '2026-12-01', '2026-12-31').transferVolume, 5);
assert.equal(getTotalBalanceAtDate(fxData, '2026-12-31'), 118);
const fxDebtView = renderPage('debts', fxData, 'en', 'light');
assert.match(fxDebtView, /SOS/);
assert.match(fxDebtView, /\$0\.40/);
const fxAnalytics = renderPage('analytics', fxData, 'en', 'light');
assert.match(fxAnalytics, /\$0\.40/);

const csvRows = parseCsv('Date,Type,Amount,Currency,Wallet,Category\r\n2026-12-01,Expense,25000,SOS,Cash SOS,Food');
const importPreview = mapImportRows([{ name: 'CSV', rows: csvRows }]);
assert.equal(importPreview.records.length, 1);
assert.equal(importPreview.records[0].amount, 25000);
assert.equal(importPreview.records[0].currency, 'SOS');
assert.equal(importPreview.records[0].walletName, 'Cash SOS');
assert.equal(importPreview.issues.length, 0);
const blankCurrencyImport = mapImportRows([{ name: 'Income', rows: [['Date','Type','Amount'],['2026-12-01','Income','5']] }]);
assert.equal(blankCurrencyImport.records[0].currency, '');

assert.match(dataSource, /export async function processDueRecurringTransactions/);
assert.match(dataSource, /export async function saveBillReminder/);
assert.match(dataSource, /export async function markBillPaid/);
assert.match(dataSource, /export async function saveWalletReconciliation/);
assert.match(dataSource, /export async function attachTransactionReceipt/);
assert.match(dataSource, /currency, exchangeRate/);
assert.match(dataSource, /Choose a .* wallet to record this debt payment/);
assert.match(appSource, /async function runTransactionImport/);
assert.match(appSource, /function exportStatementXlsx/);
assert.match(appSource, /file-row-/);
assert.match(viewSource, /data-action="export-statement-xlsx"/);
assert.match(viewSource, /data-action="mark-bill-paid"/);
assert.match(viewSource, /data-action="reconcile-wallet"/);
assert.match(viewSource, /data-action="run-transaction-import"/);
const storageRules = await readFile(new URL('../storage.rules', import.meta.url), 'utf8');
assert.match(storageRules, /request\.auth\.uid == uid/);
assert.match(storageRules, /5 \* 1024 \* 1024/);
assert.equal(firebaseConfigSource.storage.rules, 'storage.rules');
assert.match(swSource, /js\/xlsx-import\.js/);
console.log('Feature checks passed: recurring entries, bill reminders, receipt storage rules, reconciliation history, CSV/XLSX import, USD/SOS currency math and exchange-rate-aware debts, and monthly statements.');
