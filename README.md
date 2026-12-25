# Personal Finance Manager

A mobile-first personal finance web application built with HTML, CSS, vanilla JavaScript ES modules, Firebase Authentication, Cloud Firestore, Firebase Storage for receipts and Firebase Cloud Functions (optional for phone-number login). It supports native USD and SOS wallets and transactions, and works in Chrome as an installable Progressive Web App (PWA).

The frontend uses no React, Vue, Angular, bundler or npm build step. It is served as static files by Firebase Hosting. The global header stays fixed at the top while page content scrolls and intentionally has no global search bar or app-lock control; page-specific transaction filters remain available.

## What is included

| Module | Features |
|---|---|
| Authentication | Email + password registration/login, optional phone number as a second login identifier, persistent sign-in until explicit sign-out, show/hide password, email password-reset link. No phone OTP, SMS verification or phone confirmation. |
| Phone login | Optional phone alias mapped to the same Firebase user. A protected Cloud Function verifies the password through Firebase Auth and returns a Firebase custom token. No password is stored in Firestore. |
| Profile | Edit full name and phone number. Changing the phone updates the login alias when the Cloud Function is deployed. |
| Device account switching | Keep multiple Firebase sign-in sessions on the same device and switch without re-entering passwords while each account remains signed in. Passwords are never stored by the app. |
| Dashboard | Total balance, income, expenses, savings, period summaries, four wallet summaries, recent activity and financial charts. |
| Income | USD or SOS amount, source, sender/contact, category, receiving wallet, date/time, reference, description, notes and optional receipt; dedicated Excel and CSV exports. |
| Expenses | USD or SOS amount, recipient/contact, destination, category, wallet, date/time, reference, description, notes and optional receipt; dedicated Excel and CSV exports. |
| Transfers | Same-currency and USD/SOS cross-currency transfers with sent/received amounts and recorded exchange rates. Fees are deducted from the source wallet. Transfer principal is not income or expense. |
| Wallets | EVC Plus, eDahab, Jeeb and Cash USD defaults; add/edit/archive, fixed USD or SOS wallet currency, opening balance, native balance, USD equivalent, history and reconciliation. |
| Transactions | Search and filters, edit/delete, desktop table, mobile cards, CSV export and PDF/print. Transaction amounts retain their original currency and exchange rate. |
| Reports | Daily, weekly, monthly and yearly summaries, wallet performance, category/source/recipient/location summaries, period-end balances, comparisons, selectable multi-sheet Excel export, CSV and print-to-PDF. |
| Analytics | Income sources, spending categories, top recipients/locations, wallet use, daily/weekly averages, monthly savings and debt position. |
| Budgets | Monthly category budgets, amount spent/remaining, percentage used, 80% warnings and exceeded alerts. |
| Debt management | People who owe you and people you owe, USD or SOS balances, expected dates, same-currency wallet payments and linked debt-payment records. |
| Spending targets | Daily, weekly and monthly maximum spending plus a minimum monthly savings target, with warnings. |
| Notifications | In-app transaction, large-expense, low-wallet, budget and bill-due alerts. These do not verify transactions with EVC Plus, eDahab or Jeeb. |
| Settings | English/Somali, light/dark/system theme, default wallet, SOS-per-USD reporting rate, backup/restore, reset and install-to-home-screen help. |
| Recurring transactions | Weekly, monthly and yearly scheduled income/expense entries; monthly dates preserve the original day-of-month. Due entries are processed on an online app launch. |
| Bill reminders | Track rent, electricity, internet and other bills; due/overdue in-app reminders, snooze, and optional linked expense when marked paid. |
| Receipts | Attach PDF, JPG, PNG or WEBP receipts (up to 5 MB) to income/expense transactions using private Firebase Storage paths. |
| Wallet reconciliation | Compare actual cash/mobile-money balance with ledger balance and keep a dated, immutable reconciliation history. It does not alter the ledger automatically. |
| Import | Preview and import income/expense rows from CSV and `.xlsx`; supports USD/SOS and exact wallet-name matching, with repeat-file duplicate checks. |
| Monthly statements | Print/save as PDF or export an Excel workbook with summary, transaction activity and wallet ending balances. |
| Offline/PWA | Installable app icon, service worker shell caching, online/offline indicator, last-synced read-only data for up to 12 minutes, refresh action. |

## Folder structure

```text
ka-warqabe-finance/
├── index.html
├── manifest.webmanifest
├── service-worker.js
├── assets/
│   ├── finance-mark.svg
│   ├── icon-192.png
│   └── icon-512.png
├── css/styles.css
├── js/
│   ├── app.js
│   ├── auth.js
│   ├── calculations.js
│   ├── data.js
│   ├── device-accounts.js
│   ├── device-avatar.js
│   ├── firebase.js
│   ├── i18n.js
│   ├── xlsx-export.js
│   ├── xlsx-import.js
│   ├── offline-cache.js
│   ├── password-policy.js
│   ├── ui.js
│   └── views.js
├── functions/
│   ├── index.js
│   └── package.json
├── firestore.rules
├── storage.rules
├── firebase.json
├── .firebaserc
├── tests/finance-smoke.test.mjs
├── package.json
└── README.md
```

## Firebase project

The web configuration in `js/firebase.js` points to project `ka-warqabe` and uses Firebase JS SDK `13.5.1`. The Firebase web API key is a public client identifier; do not put Admin SDK credentials or service-account keys in frontend files.

### 1. Enable email/password authentication

In Firebase Console → **Authentication** → **Sign-in method**, enable **Email/Password**. Do not enable the Phone provider for this app. Registration does not send phone OTP or phone-confirmation SMS. Firebase email/password accounts are created without an email-verification step in this code. A password-reset email is sent only when the user explicitly requests a reset.

Add your local development hostname and the production Hosting domain in Authentication → **Settings** → **Authorized domains**.

### 2. Create Firestore and publish security rules

Create a Cloud Firestore database in project `ka-warqabe`, then publish `firestore.rules` from Firebase Console → Firestore → Rules or using the CLI below.

User-owned data is stored under:

```text
users/{uid}
  wallets/{walletId}
  transactions/{transactionId}
  transfers/{transferId}
  budgets/{budgetId}
  debts/{debtId}/payments/{paymentId}
  recurringTransactions/{recordId}
  billReminders/{recordId}
  walletReconciliations/{recordId}
  notifications/{notificationId}
  auditLogs/{auditId}
  settings/{settingId}

Firebase Storage
  users/{uid}/receipts/{transactionId}/{fileName}

phoneLoginAliases/{sha256-of-normalized-phone}  # server-only
phoneLoginRateLimits/{rate-limit-key}           # server-only
```

Firestore rules deny client access to phone-alias and rate-limit collections. Application operations use Firestore transactions/batched writes for multi-record money operations. Wallet balances are derived from opening balances and ledger records, not from a client-submitted current-balance total. Recurring schedules, bill reminders and reconciliation history are stored in separate per-user collections. Reconciliation records are append-only. Receipt binaries live in Firebase Storage; Firestore stores their metadata and download URL.

### 3. Enable Firebase Storage for receipts

The app's receipt attachment feature requires Firebase Storage. In Firebase Console for `ka-warqabe`, open **Storage**, create/enable the default bucket, then publish `storage.rules`. The rules restrict receipt files to the signed-in account owner and limit each file to 5 MB. The accepted client file types are PDF, JPG, PNG and WEBP.

Deploy the Firestore and Storage rules together:

```bash
firebase deploy --only firestore:rules,storage
```

Receipt files are not embedded in the JSON backup export. The backup contains transaction metadata; keep a separate copy of important receipt files if you need an independent archive.

### 4. Email and phone login behavior

**Email login works directly** after Email/Password is enabled.

The phone field during registration is optional and is saved as a contact/login alias. Phone ownership is deliberately not verified because you asked for no OTP or confirmation message. This means the app cannot prove that the entered phone number belongs to the person registering. The alias is unique within this app, and the account password is still required.

For phone + password login, the project includes two Cloud Functions:

- `savePhoneLoginNumber`: stores or changes the signed-in user's phone alias.
- `loginWithPhoneAndPassword`: looks up the server-only alias, verifies the supplied password with Firebase Authentication's password endpoint, and returns a Firebase custom token for that same UID. The client signs in with `signInWithCustomToken()`.

This server-side exchange is needed because Firebase's standard web email/password sign-in expects an email identifier, while custom username/password sign-in needs a trusted server to verify credentials and issue the Firebase token. See the official [Firebase Auth REST API](https://firebase.google.com/docs/reference/rest/auth) and [Create Custom Tokens](https://firebase.google.com/docs/auth/admin/create-custom-tokens) documentation.

**Important billing requirement:** deploying Firebase Cloud Functions requires the Firebase **Blaze (pay-as-you-go)** plan. This is a Firebase platform requirement, not an app subscription. If you want to remain on the free Spark plan, do not deploy the Functions; email login will work, but new phone-alias login will not. Check [Cloud Functions billing requirements](https://firebase.google.com/docs/functions/faq-and-troubleshooting) before upgrading. Set a Google Cloud budget alert if you choose Blaze; a budget alert is not a hard spending cap.

If you enable Blaze and want phone login:

1. Install Node.js 22 and Firebase CLI.
2. In the project root, authenticate and select project `ka-warqabe`.
3. Install Functions dependencies and deploy Functions plus rules.

```bash
npm install -g firebase-tools
firebase login
firebase use ka-warqabe
cd functions
npm install
cd ..
firebase deploy --only functions,firestore:rules,storage
```

For new signups, the app attempts to link the optional phone number after creating the Firebase account. If you deploy Functions later, the user can open **Profile → Edit**, save their phone number again, and the alias will be created. To change/remove a phone login, edit the phone in Profile and save. No OTP is sent.

Legacy accounts made by an older phone-auth release retain the compatibility sign-in path where possible. Do not delete the old Firebase Auth account until you have confirmed that the user can sign in to the new email-based account.

### 5. Run locally

Do not open `index.html` through `file://`. Use an HTTP development server:

1. Open this extracted folder in VS Code.
2. Start Live Server on `index.html` or use any static HTTP server.
3. Make sure the development hostname is in Firebase Authorized domains.
4. Enable Email/Password in Firebase Authentication.
5. Register using an email and password. Phone is optional.

The frontend does not require `npm install`; the root `package.json` is only for local tests. The Functions dependencies are installed separately inside `functions/` only when deploying phone login.

### 6. Deploy the website

From the project root:

```bash
npm install -g firebase-tools
firebase login
firebase use ka-warqabe
firebase deploy --only hosting,firestore:rules,storage
```

If deploying phone login as well, use `firebase deploy --only functions,firestore:rules,storage,hosting` after configuring Blaze and running `npm install` in `functions/`.

### 7. Install in Chrome

Host the site on Firebase Hosting (HTTPS), open it in Chrome, then select **Settings → Install app** inside the app. If Chrome does not show the in-app install prompt, open Chrome's `⋮` menu and choose **Install app** or **Add to Home screen**. Chrome documents this installation path in its [web app help page](https://support.google.com/chrome/answer/9658361).

The PWA uses `manifest.webmanifest`, `service-worker.js` and the finance-symbol app icons. It opens in standalone display mode where supported.

## Offline behavior and privacy

- When the app has internet access, it saves the most recently loaded account dataset to browser IndexedDB (with a localStorage fallback).
- If connectivity drops, the app changes the status indicator to red and provides read-only access to that snapshot for **up to 12 minutes from its last successful sync**. The banner shows the age of the saved data.
- After 12 minutes, the app blocks access to the expired snapshot until it can reconnect and refresh from Firebase.
- Writes and edits are disabled while offline. When the browser reports that the connection is back, the app attempts to refresh from Firebase.
- A Firebase sign-out clears the saved offline snapshot and removes that account from this device's quick-switch list. Other saved account sessions remain signed in.
- **Local-device caution:** the offline snapshot is stored in the browser's local database, not encrypted by a separate app-level key. Use a device profile protected by a device password/biometric lock, avoid shared/public computers, and use Firebase sign-out when finished on a shared device.

Offline access is intentionally time-limited and read-only so an offline browser cannot create conflicting wallet balances or un-synced financial records.

## Persistent sign-in, account switching and languages

- Every successful sign-in uses Firebase **local persistence**. The signed-in state is restored before the app decides whether to show the login screen, and normally remains active across page refreshes and browser restarts until the user explicitly signs out. Clearing browser site data or a Firebase account/security action can still end a session.
- Device account switching uses Firebase's own per-account Auth session. The quick account-switch list stores only non-secret account labels and the named Firebase app identifier; app passwords are never written to localStorage, IndexedDB or Firestore.
- Profile photos are saved in this browser's IndexedDB under the account UID only. They are not uploaded to Firebase or included in backups; the photo will not automatically appear on another device or browser profile.
- First-time profiles default to **English**. Existing profiles keep their saved language choice. Language switching on the login/register page preserves entered fields.
- Theme switching updates immediately and does not show a loading spinner. The preference is synchronized in the background.

## Feature behavior and currency rules

- Each wallet has one native currency: **USD** or **SOS**. A wallet's currency cannot be changed after it is created; create another wallet for the other currency.
- Each transaction and debt payment records its own currency and the exchange rate used at the time. Historical transaction USD-equivalents therefore do not change when the reporting rate in Settings changes.
- Wallet balances are shown in the wallet's native currency. Combined dashboard totals and monthly income/expense reporting use USD equivalents; wallet-ending USD equivalents use the current SOS-per-USD rate from Settings.
- For a transfer between different currencies, enter both the amount sent and amount received. The app stores the conversion and both wallet-native amounts.
- Recurring entries are processed when a signed-in user opens the app while online. Up to 12 overdue occurrences per schedule are caught up per app launch. This is not a guaranteed background scheduler; true background execution requires a separately deployed scheduled Cloud Function.
- Bill reminders create in-app notifications when the app is opened online. Marking a bill paid records an expense on the payment date when a wallet is selected; without a selected wallet, the reminder is marked paid but no wallet expense is created.
- Wallet reconciliation only records a comparison between the ledger and the actual amount. It does not change the opening balance or automatically create an adjustment transaction.
- CSV/XLSX import currently imports income and expense rows only. Wallet names in the file must match an existing wallet exactly, or choose a default wallet for rows that do not name one. Review the preview and invalid rows before importing.
- Monthly statements can be printed or saved as PDF through the browser's print dialog, or downloaded as an Excel workbook.

## Financial calculation rules

- Wallet balance = opening balance + income credits + incoming transfers − expenses − outgoing transfers.
- Internal transfer principal is neither income nor expense. A transfer fee is an expense from the source wallet.
- Debt principal repayments reduce the wallet and the remaining debt but are excluded from normal income/expense totals to prevent double counting.
- Net savings = recorded normal income − recorded normal expenses.
- Deleted/reversed entries are excluded from financial totals; normal in-app edits/deletions create audit records.
- Daily, weekly and monthly spending alerts use recorded expenses and transfer fees. The minimum monthly savings target compares monthly net savings with the user's target.

## Tests and checks

Run from the project root with Node.js 20 or later:

```bash
npm test
npm run check
node --check functions/index.js
```

The smoke suite checks all 18 application pages in English and Somali, calculations, wallet/transfer/debt accounting, spending targets, password policy, charts, reports, mobile transaction cards, fixed header layout, per-page Income/Expenses Excel and CSV export controls, recurring entries, bill reminders, reconciliation, import/export, USD/SOS calculations and monthly statements, persistent auth initialization, the removed phone OTP/reCAPTCHA flow, phone-login function wiring and PWA assets. These are local syntax and smoke tests; they do not sign in to your Firebase project, send email, deploy Cloud Functions, compile/deploy Firestore Rules, or prove live production behavior.

## Remaining real-world checks

Before adding real financial history, test the app in your own Firebase project with a low-value sample transaction. Verify Email/Password provider status, create/read/edit/delete permissions, wallet/transfer/debt operations, a profile phone change and actual deployment of Cloud Functions if phone login is required. No EVC Plus, eDahab or Jeeb payment-provider integration is included; the app is a manual financial ledger and does not claim to verify mobile-money payments.


## Network and local hosting notes

- The Bootstrap Icons and Chart.js CDN dependencies have been removed. Icons are rendered from local SVG markup and charts use the browser canvas API.
- The PWA manifest uses paths relative to this project folder, so the app can be served from either the domain root or a subfolder such as `/ka-warqabe-finance/`.
- Firebase SDK modules are loaded from `esm.sh` first, with the official Firebase CDN as a fallback. The first launch and all Firebase Authentication / Firestore operations still require internet access. The browser/network must allow `esm.sh`, `www.gstatic.com`, and the Firebase service endpoints. If both SDK hosts are unreachable, the app displays a recovery message instead of a blank screen.


## Latest UI and session update

- The global app header is fixed to the viewport on desktop and mobile. The content area includes a matching top offset so page headings are not hidden underneath it.
- Income and Expenses pages each have independent **Excel** and **CSV** buttons. They export the currently displayed page's search-filtered records, include a summary worksheet in Excel, and preserve native currency, USD equivalent and the transaction's recorded exchange rate.
- Firebase sign-in now waits for the Auth instance's initial state to restore and enforces local persistence for each named account. There is no session-only login checkbox; the user signs out explicitly from the app menu.
