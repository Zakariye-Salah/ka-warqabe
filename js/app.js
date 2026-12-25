import { getDeviceAccounts, saveDeviceAccount, removeDeviceAccount } from './device-accounts.js';
import { getDeviceAvatar, saveDeviceAvatar, removeDeviceAvatar } from './device-avatar.js';
import { saveOfflineSnapshot, readOfflineSnapshot, clearOfflineSnapshot } from './offline-cache.js';
import {
  watchAuth, loginWithIdentifier, registerWithEmail, requestPasswordReset,
  logoutFromFirebase, changePasswordWithCurrent, savePhoneLoginNumber, validatePhone,
  activateSavedAccount, prepareAddAccountLogin, getCurrentUser, getCurrentAccountAppName, updateProfile
} from './auth.js?v=kw-2026-12-25.13';
import { iconMarkup } from './icons.js';
import { inspectPassword } from './password-policy.js';
import {
  ensureUserProfile, loadAll, saveTransaction, deleteTransaction, saveTransfer,
  deleteTransfer, saveWallet, archiveWallet, saveBudget, deleteBudget, saveDebt,
  payDebt, saveProfile, savePreferences, addNotification, markNotificationRead,
  resetFinancialData, restoreBackup, saveRecurringTransaction, deleteRecurringTransaction, processDueRecurringTransactions,
  saveBillReminder, markBillPaid, snoozeBill, saveWalletReconciliation, attachTransactionReceipt, removeTransactionReceipt
} from './data.js';
import { getTotals, getWalletSummaries, getWalletBalancesAtDate, toISODate, money, transactionRows, budgetStatus } from './calculations.js';
import { downloadXlsx } from './xlsx-export.js';
import { parseImportFile, mapImportRows } from './xlsx-import.js';
import { incomeCategories, expenseCategories, translate } from './i18n.js';
import { renderPage, pageTitle, pageDescription, esc, t } from './views.js';

const APP_BUILD = 'kw-2026-12-25.22';
document.documentElement.dataset.kwBuild = APP_BUILD;
const n = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
const live = (item) => item?.status !== 'deleted' && item?.status !== 'archived';
const baseUSD = (item) => Number.isFinite(Number(item?.baseAmountUSD)) ? Number(item.baseAmountUSD) : (item?.currency === 'SOS' ? n(item.amount) / Math.max(0.000001, n(item.exchangeRate) || 10000) : n(item?.amount));
const root = document.getElementById('app');
const toastRegion = document.getElementById('toast-region');
const state = {
  user: null, data: null, page: 'dashboard', language: 'en', theme: 'light',
  offline: !navigator.onLine, lastSyncedAt: 0, offlineExpired: false,
  initializedUid: null, authBusy: false,
  authMode: 'login', registerStage: 'details', registration: null,
  search: '', pageSearch: '', filters: {}, reportPeriod: 'monthly', reportDate: toISODate(),
  quickOpen: false, moreOpen: false, loading: false, headerMenuOpen: false,
  notificationsOpen: false, switcherOpen: false, localAvatarUrl: null,
  importPreview: null, importFileName: '', statementMonth: toISODate().slice(0,7)
};
let chartInstances = [];

// Keep the auth-screen icon helper local to this module. This avoids a
// cross-module binding failure in renderAuth() even if an older ui.js was cached.
function icon(name) {
  const value = String(name || '');
  const safeName = /^[a-z0-9-]+$/i.test(value) ? value : 'question-circle';
  return iconMarkup(safeName);
}

const navGroups = [
  { label: 'overview', pages: ['dashboard'] },
  { label: 'finance', pages: ['income', 'expenses', 'transfers', 'transactions'] },
  { label: 'management', pages: ['wallets', 'budgets', 'debts', 'recurring', 'reminders', 'reconcile', 'reports', 'statements', 'import', 'analytics'] },
  { label: 'preferences', pages: ['notifications', 'settings', 'profile'] }
];
const navIcons = {
  dashboard: 'grid-1x2', income: 'arrow-down-left-circle', expenses: 'arrow-up-right-circle', transfers: 'arrow-left-right',
  transactions: 'receipt', wallets: 'wallet2', budgets: 'pie-chart', debts: 'people', reports: 'file-earmark-bar-graph',
  analytics: 'graph-up-arrow', recurring: 'arrow-repeat', reminders: 'calendar2-check', reconcile: 'clipboard-check', import: 'file-earmark-arrow-up', statements: 'file-earmark-text', notifications: 'bell', settings: 'gear', profile: 'person-circle'
};

function toast(message, kind = 'success') {
  const item = document.createElement('div');
  item.className = `toast ${kind === 'error' ? 'error' : ''}`;
  item.textContent = message;
  toastRegion.appendChild(item);
  setTimeout(() => item.remove(), 3600);
}

function setTheme(theme) {
  state.theme = theme;
  const actual = theme === 'system' ? (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme;
  document.documentElement.dataset.theme = actual;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', actual === 'dark' ? '#0e1524' : '#10192d');
}

function brandMark(extraClass = '') {
  return `<span class="brand-mark ${extraClass}" aria-label="Personal finance"><img src="./assets/finance-mark.svg" alt="" aria-hidden="true"></span>`;
}
function brandCaption() {
  return state.language === 'so' ? 'Maaliyadda Qofka' : 'Personal Finance';
}

function loadingScreen(message = 'Personal Finance') {
  root.innerHTML = `<div class="boot-screen">${brandMark()}<p>${esc(message)}</p><span class="spinner"></span></div>`;
}

function navItem(page) {
  return `<button class="nav-item ${state.page === page ? 'active' : ''}" data-page="${page}">${icon(navIcons[page])}<span>${esc(t(state.language, page))}</span></button>`;
}

function sidebarHtml() {
  return `<aside class="sidebar"><div class="brand">${brandMark()}<div><div class="brand-name">${esc(brandCaption())}</div><div class="brand-sub">${state.language === 'so' ? 'Maamul dakhli, kharash iyo kayd' : 'Income, spending and savings'}</div></div></div>
    ${navGroups.map((group) => `<div class="nav-label">${esc(t(state.language, group.label))}</div><div class="nav-list">${group.pages.map(navItem).join('')}</div>`).join('')}
    <div class="sidebar-bottom"><div class="sidebar-tip"><strong>${state.language === 'so' ? 'Maaliyaddaada, gacantaada.' : 'Your money, under your control.'}</strong> ${state.language === 'so' ? 'Diiwaangeli lacag kasta oo soo gasha ama baxda si aad u ogaato halka ay ku dambayso.' : 'Record every amount coming in or going out so you can see where it goes.'}</div></div></aside>`;
}

function mobileNavHtml() {
  const pages = ['dashboard', 'transactions', 'wallets', 'reports'];
  const morePages = ['income','expenses','transfers','budgets','debts','recurring','reminders','reconcile','statements','import','analytics','notifications','settings','profile'];
  return `${state.moreOpen ? `<div class="mobile-more-menu">${morePages.map((page) => `<button data-page="${page}">${icon(navIcons[page])}${esc(t(state.language,page))}</button>`).join('')}</div>` : ''}<nav class="mobile-nav">${pages.map((page) => `<button class="${state.page === page ? 'active' : ''}" data-page="${page}">${icon(navIcons[page])}<span>${esc(t(state.language, page))}</span></button>`).join('')}<button class="${state.moreOpen ? 'active' : ''}" data-action="more-pages">${icon('three-dots')}<span>${esc(t(state.language, 'more'))}</span></button></nav>`;
}


const OFFLINE_WINDOW_MS = 12 * 60 * 1000;
let deferredInstallPrompt = window.__kwInstallPrompt || null;
function syncAgeLabel(timestamp) {
  if (!timestamp) return state.language === 'so' ? 'lama hayo xog kaydsan' : 'no saved sync available';
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
  return state.language === 'so' ? `${minutes} daqiiqo ka hor` : `${minutes} min ago`;
}
function renderOfflineExpired() {
  state.offlineExpired = true;
  root.innerHTML = `<div class="offline-expired-screen"><div class="offline-expired-card">${brandMark()}<span class="connection-status is-offline"><span class="connection-dot"></span>Offline</span><h2>${state.language === 'so' ? 'Xogtii offline-ka way dhacday' : 'Offline data window expired'}</h2><p>${state.language === 'so' ? 'Xogtii ugu dambeysay waxaa la isticmaali karaa 12 daqiiqo oo keliya. Ku xir internet-ka si aad xogta ammaan ugu cusboonaysiiso.' : 'The last saved data is available for 12 minutes only. Reconnect to refresh your financial data securely.'}</p><button class="btn" type="button" data-action="refresh-data">${icon('arrow-clockwise')}${state.language === 'so' ? 'Dib u tijaabi' : 'Try again'}</button></div></div>`;
}
function updateConnectionUI() {
  const status = document.getElementById('connection-status');
  if (status) {
    status.classList.toggle('is-offline', state.offline);
    status.classList.toggle('is-online', !state.offline);
    const label = status.querySelector('.connection-label');
    if (label) label.textContent = state.offline ? 'Offline' : 'Online';
  }
  const banner = document.getElementById('offline-banner');
  if (banner) {
    banner.classList.toggle('hidden', !state.offline);
    if (state.offline) banner.textContent = state.language === 'so'
      ? `Offline · Xogtii ugu dambeysay: ${syncAgeLabel(state.lastSyncedAt)}. Waxaa la isticmaali karaa 12 daqiiqo gudahood; wax ka beddel lama samayn karo.`
      : `Offline · Last synced ${syncAgeLabel(state.lastSyncedAt)}. Available for up to 12 minutes; changes are paused.`;
  }
  if (state.offline && state.data && state.lastSyncedAt && Date.now() - state.lastSyncedAt > OFFLINE_WINDOW_MS && !state.offlineExpired) renderOfflineExpired();
}

function headerMoreMenuHtml() {
  if (!state.headerMenuOpen) return '';
  const accountLabel = state.language === 'so' ? 'Beddel akoonka' : 'Switch account';
  const profileLabel = t(state.language, 'profile');
  const languageLabel = state.language === 'so' ? 'English' : 'Af-Soomaali';
  const refreshLabel = state.language === 'so' ? 'Cusboonaysii xogta' : 'Refresh data';
  return `<div class="header-more-menu" role="menu">
    <button data-action="switch-account" role="menuitem">${icon('arrow-left-right')}<span>${esc(accountLabel)}</span></button>
    <button data-page="profile" role="menuitem"><span class="menu-profile-avatar">${state.localAvatarUrl ? `<img src="${state.localAvatarUrl}" alt="">` : esc((state.data.profile.fullName || 'KW').trim().split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase())}</span><span>${esc(profileLabel)}</span></button>
    <button data-action="language-toggle-app" role="menuitem">${icon('translate')}<span>${esc(languageLabel)}</span></button>
    <button data-action="refresh-data" role="menuitem">${icon('arrow-clockwise')}<span>${esc(refreshLabel)}</span></button>
    <div class="header-menu-divider"></div>
    <button class="menu-signout" data-action="firebase-signout" role="menuitem">${icon('box-arrow-right')}<span>${esc(t(state.language, 'signOut'))}</span></button>
  </div>`;
}

function notificationPopoverHtml() {
  if (!state.notificationsOpen) return '';
  const items = (state.data.notifications || []).slice(0, 4);
  const empty = state.language === 'so' ? 'Ma jiraan ogeysiisyo cusub.' : 'No notifications yet.';
  const close = state.language === 'so' ? 'Xir' : 'Cancel';
  const viewAll = state.language === 'so' ? 'Arag dhammaan ogeysiisyada' : 'View all notifications';
  return `<section class="notification-popover" aria-label="${esc(t(state.language, 'notifications'))}">
    <div class="notification-popover-head"><strong>${esc(t(state.language, 'notifications'))}</strong><button class="popover-close" data-action="close-notifications" aria-label="${esc(close)}">${icon('x-lg')}</button></div>
    <div class="notification-popover-list">${items.length ? items.map((item) => `<div class="notification-popover-item"><span class="notification-popover-icon">${icon(item.kind === 'warning' ? 'exclamation-triangle' : item.kind === 'success' ? 'check2-circle' : 'bell')}</span><div><strong>${esc(item.title)}</strong><p>${esc(item.message)}</p>${!item.read ? `<button class="notification-mark-link" data-action="mark-read" data-id="${esc(item.id)}">${esc(t(state.language, 'markRead'))}</button>` : ''}</div></div>`).join('') : `<div class="notification-popover-empty">${esc(empty)}</div>`}</div>
    <div class="notification-popover-foot"><button data-action="close-notifications">${esc(close)}</button><button data-page="notifications">${esc(viewAll)}</button></div>
  </section>`;
}

function accountSwitcherHtml() {
  if (!state.switcherOpen) return '';
  const accounts = getDeviceAccounts();
  const activeAppName = getCurrentAccountAppName();
  const title = state.language === 'so' ? 'Beddel akoonka' : 'Switch account';
  const add = state.language === 'so' ? 'Ku dar akoon kale' : 'Add another account';
  const cancel = t(state.language, 'cancel');
  const intro = state.language === 'so'
    ? 'Akoonnada hore loogu galay qalabkan. Password mar kale looma baahna ilaa aad ka baxdo akoonka.'
    : 'Accounts previously signed in on this device. You will not need the password again unless you sign out of that account.';
  return `<div class="modal-backdrop account-switcher-backdrop" id="account-switcher-backdrop"><section class="account-switcher-card" role="dialog" aria-modal="true" aria-labelledby="account-switcher-title"><div class="confirm-icon">${icon('arrow-left-right')}</div><h3 id="account-switcher-title">${esc(title)}</h3><p>${esc(intro)}</p><div class="device-account-list">${accounts.length ? accounts.map((account) => `<button class="device-account-option ${account.appName === activeAppName ? 'current' : ''}" data-action="switch-device-account" data-app-name="${esc(account.appName)}"><span class="device-account-avatar">${esc(String(account.name || account.email || 'A').trim().split(/\s+/).slice(0,2).map(x => x[0] || '').join('').toUpperCase())}</span><span class="device-account-details"><strong>${esc(account.name || account.email || 'Account')}</strong><small>${esc(account.email || '')}</small></span>${account.appName === activeAppName ? `<span class="device-account-current">${state.language === 'so' ? 'Hadda' : 'Active'}</span>` : `${icon('chevron-right')}`}</button>`).join('') : `<div class="notification-popover-empty">${state.language === 'so' ? 'Weli akoon kale laguma darin qalabkan.' : 'No other accounts have been added to this device yet.'}</div>`}</div><button class="btn block account-add-button" data-action="add-device-account">${icon('person-plus')}${esc(add)}</button><button class="btn secondary block" data-action="close-switcher">${esc(cancel)}</button></section></div>`;
}

function shellHtml() {
  const currentPage = state.page;
  const notifCount = (state.data.notifications || []).filter((item) => !item.read).length;
  const quickMenu = `<div class="quick-wrap"><div class="quick-menu ${state.quickOpen ? 'open' : ''}"><button data-action="quick-income"><span style="color:var(--green)">${icon('plus-circle')}</span>${esc(t(state.language, 'addIncome'))}</button><button data-action="quick-expense"><span style="color:var(--red)">${icon('dash-circle')}</span>${esc(t(state.language, 'addExpense'))}</button><button data-action="quick-transfer"><span style="color:var(--blue)">${icon('arrow-left-right')}</span>${esc(t(state.language, 'addTransfer'))}</button></div><button class="quick-main" aria-label="Quick actions" data-action="quick-toggle">${icon(state.quickOpen ? 'x-lg' : 'plus-lg')}</button></div>`;
  return `<div class="app-shell">${sidebarHtml()}<main class="main-area">
    <header class="topbar"><div class="topbar-left"><div class="mobile-brand">${brandMark()}<span>${esc(brandCaption())}</span></div><div class="breadcrumb-title">${esc(pageTitle(currentPage, state.language))}</div></div>
      <div class="topbar-actions">
        <button class="icon-btn notification-trigger" title="${esc(t(state.language, 'notifications'))}" aria-label="${esc(t(state.language, 'notifications'))}" data-action="toggle-notifications">${icon('bell')}${notifCount ? `<span class="notification-count-dot"></span>` : ''}</button>
        <button class="icon-btn" title="${esc(t(state.language, 'theme'))}" aria-label="${esc(t(state.language, 'theme'))}" data-action="theme-toggle">${icon(state.theme === 'dark' ? 'sun' : 'moon-stars')}</button>
        <button class="icon-btn more-header-trigger" title="${esc(t(state.language, 'more'))}" aria-label="${esc(t(state.language, 'more'))}" aria-expanded="${state.headerMenuOpen ? 'true' : 'false'}" data-action="toggle-header-menu">${icon('three-dots')}</button>
      </div>${headerMoreMenuHtml()}${notificationPopoverHtml()}</header>
    <div class="offline-banner ${state.offline ? '' : 'hidden'}" id="offline-banner" role="status"></div><div class="content" id="page-content">${renderPage(currentPage, state.data, state.language, state.theme, { search: state.search || state.pageSearch, filters: state.filters, reportPeriod: state.reportPeriod, reportDate: state.reportDate, avatarUrl: state.localAvatarUrl, importPreview: state.importPreview, importFileName: state.importFileName, statementMonth: state.statementMonth })}</div>
    </main></div>${mobileNavHtml()}${quickMenu}${accountSwitcherHtml()}`;
}
function renderApp() {
  if (!state.user) return renderAuth();
  if (!state.data) return loadingScreen();
  document.documentElement.lang = state.language;
  setTheme(state.theme);
  root.innerHTML = shellHtml();
  updateConnectionUI();
  drawCharts();
}

function renderPageContent(preserveFocusId = null) {
  const content = document.getElementById('page-content');
  if (!content || !state.data) return;
  const active = document.activeElement;
  const focusId = preserveFocusId || (active && active.id);
  const start = active?.selectionStart;
  content.innerHTML = renderPage(state.page, state.data, state.language, state.theme, {
    search: state.search || state.pageSearch, filters: state.filters,
    reportPeriod: state.reportPeriod, reportDate: state.reportDate, avatarUrl: state.localAvatarUrl,
    importPreview: state.importPreview, importFileName: state.importFileName, statementMonth: state.statementMonth
  });
  if (focusId) {
    const next = document.getElementById(focusId);
    if (next) { next.focus(); if (typeof start === 'number' && next.setSelectionRange) next.setSelectionRange(start, start); }
  }
  drawCharts();
}

function destroyCharts() {
  chartInstances = [];
}

function drawLocalCanvasChart(canvas, config) {
  const width = Math.max(240, Math.floor(canvas.clientWidth || canvas.parentElement?.clientWidth || 320));
  const height = Math.max(190, Math.floor(canvas.clientHeight || canvas.parentElement?.clientHeight || 235));
  const ratio = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
  canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
  canvas.style.width = '100%'; canvas.style.height = `${height}px`;
  const ctx = canvas.getContext('2d'); if (!ctx) return;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0); ctx.clearRect(0, 0, width, height);
  const textColor = getComputedStyle(document.documentElement).getPropertyValue('--muted').trim() || '#7c879b';
  const lineColor = getComputedStyle(document.documentElement).getPropertyValue('--line').trim() || '#e8ecf3';
  const datasets = config?.data?.datasets || []; const labels = config?.data?.labels || [];
  if (!datasets.length) return;
  const type = config.type; const font = '10px system-ui, sans-serif';
  ctx.font = font; ctx.fillStyle = textColor; ctx.strokeStyle = lineColor; ctx.lineWidth = 1;
  if (type === 'doughnut') {
    const values = (datasets[0].data || []).map((v) => Math.max(0, Number(v) || 0));
    const total = values.reduce((a,b) => a+b, 0); const colors = datasets[0].backgroundColor || [];
    const cx = Math.round(width * .38), cy = Math.round(height * .42), radius = Math.min(width * .23, height * .31), thickness = Math.max(18, radius * .36);
    let angle = -Math.PI / 2;
    values.forEach((value, index) => { const slice = total ? value / total * Math.PI * 2 : 0; ctx.beginPath(); ctx.arc(cx, cy, radius, angle, angle + slice); ctx.strokeStyle = Array.isArray(colors) ? colors[index % colors.length] : colors || '#5576e9'; ctx.lineWidth = thickness; ctx.stroke(); angle += slice; });
    ctx.fillStyle = textColor; ctx.textAlign = 'center'; ctx.font = '700 13px system-ui, sans-serif'; ctx.fillText(total ? `$${total.toLocaleString(undefined,{maximumFractionDigits:0})}` : '$0', cx, cy + 4);
    const cols = width > 410 ? 2 : 1; const rows = Math.ceil(labels.length / cols); const legendTop = Math.min(height - rows * 15 - 2, cy + radius + 26);
    labels.forEach((label, index) => { const col = Math.floor(index / rows), row = index % rows, x = 12 + col * (width / cols), y = legendTop + row * 15; if (y > height - 5) return; ctx.fillStyle = Array.isArray(colors) ? colors[index % colors.length] : colors || '#5576e9'; ctx.fillRect(x, y - 7, 7, 7); ctx.fillStyle = textColor; ctx.textAlign = 'left'; ctx.font = '9px system-ui, sans-serif'; const short = String(label || 'Other').slice(0, 19); ctx.fillText(short, x + 12, y); });
    return;
  }
  const horizontal = config.options?.indexAxis === 'y';
  const left = horizontal ? 94 : 34, right = 12, top = 26, bottom = horizontal ? 12 : 33;
  const plotW = width - left - right, plotH = height - top - bottom;
  const allValues = datasets.flatMap((d) => (d.data || []).map((v) => Math.max(0, Number(v) || 0)));
  const max = Math.max(1, ...allValues) * 1.12;
  for (let n = 0; n <= 4; n++) { const y = top + plotH * n / 4; ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(width - right, y); ctx.strokeStyle = lineColor; ctx.stroke(); ctx.fillStyle = textColor; ctx.textAlign = 'right'; ctx.fillText(`$${Math.round(max * (1 - n/4)).toLocaleString()}`, left - 6, y + 3); }
  if (horizontal) {
    const values = datasets[0].data || []; const rowH = plotH / Math.max(1, values.length);
    values.forEach((raw, index) => { const value = Math.max(0, Number(raw) || 0), y = top + index * rowH + rowH * .2, barH = Math.max(5, rowH * .58), barW = plotW * value / max; ctx.fillStyle = datasets[0].backgroundColor || '#5576e9'; ctx.beginPath(); ctx.roundRect(left, y, barW, barH, 4); ctx.fill(); ctx.fillStyle = textColor; ctx.textAlign = 'right'; ctx.fillText(String(labels[index] || '').slice(0, 16), left - 8, y + barH * .75); });
  } else {
    const count = Math.max(1, labels.length), groupW = plotW / count, seriesCount = datasets.length;
    if (type === 'line') {
      datasets.forEach((dataset, seriesIndex) => { const values = dataset.data || []; ctx.beginPath(); values.forEach((raw, index) => { const x = left + groupW * (index + .5), y = top + plotH - plotH * Math.max(0, Number(raw)||0) / max; if (index === 0) ctx.moveTo(x,y); else ctx.lineTo(x,y); }); ctx.strokeStyle = dataset.borderColor || '#5576e9'; ctx.lineWidth = 2.5; ctx.stroke(); values.forEach((raw,index)=>{ const x=left+groupW*(index+.5), y=top+plotH-plotH*Math.max(0,Number(raw)||0)/max; ctx.beginPath();ctx.arc(x,y,3,0,Math.PI*2);ctx.fillStyle=dataset.borderColor||'#5576e9';ctx.fill(); }); });
    } else {
      datasets.forEach((dataset, seriesIndex) => (dataset.data || []).forEach((raw, index) => { const value=Math.max(0,Number(raw)||0), cluster=groupW*.68, barW=cluster/seriesCount, x=left+groupW*index+(groupW-cluster)/2+seriesIndex*barW, barH=plotH*value/max, y=top+plotH-barH; ctx.fillStyle=dataset.backgroundColor || '#5576e9'; ctx.beginPath(); ctx.roundRect(x,y,Math.max(2,barW-3),barH,[4,4,0,0]); ctx.fill(); }));
    }
    labels.forEach((label,index)=>{const x=left+groupW*(index+.5);ctx.fillStyle=textColor;ctx.textAlign='center';ctx.fillText(String(label||'').slice(0,9),x,height-10);});
  }
  const legends = datasets.filter((d)=>d.label); let legendX = 12;
  legends.forEach((dataset)=>{ctx.fillStyle=dataset.borderColor||dataset.backgroundColor||'#5576e9';ctx.fillRect(legendX,8,8,8);ctx.fillStyle=textColor;ctx.textAlign='left';ctx.fillText(String(dataset.label).slice(0,18),legendX+12,16);legendX+=Math.min(140,ctx.measureText(String(dataset.label)).width+28);});
}
function drawChart(id, config) {
  const canvas = document.getElementById(id);
  if (!canvas || typeof canvas.getContext !== 'function') return;
  const render = () => drawLocalCanvasChart(canvas, config);
  chartInstances.push({ canvas, render });
  render();
}
function drawCharts() {
  destroyCharts();
  if (!state.data) return;
  const textColor = getComputedStyle(document.documentElement).getPropertyValue('--muted').trim() || '#7c879b';
  const lineColor = getComputedStyle(document.documentElement).getPropertyValue('--line').trim() || '#e8ecf3';
  const trend = (() => {
    const labels = [], income = [], expenses = [];
    const base = new Date();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(base.getFullYear(), base.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;
      labels.push(d.toLocaleDateString(undefined, { month: 'short' }));
      income.push(state.data.transactions.filter(x => x.status !== 'deleted' && x.type === 'income' && !x.isDebtRepayment && String(x.date).startsWith(key)).reduce((s,x)=>s+baseUSD(x),0));
      expenses.push(state.data.transactions.filter(x => x.status !== 'deleted' && x.type === 'expense' && !x.isDebtRepayment && String(x.date).startsWith(key)).reduce((s,x)=>s+baseUSD(x),0));
    }
    return { labels, income, expenses };
  })();
  const categoryMap = new Map();
  state.data.transactions.filter(x => x.status !== 'deleted' && x.type === 'expense' && !x.isDebtRepayment).forEach((x) => categoryMap.set(x.category || 'Other', (categoryMap.get(x.category || 'Other') || 0) + baseUSD(x)));
  const cat = [...categoryMap.entries()].sort((a,b)=>b[1]-a[1]).slice(0,7);
  const commonScales = { x: { ticks: { color: textColor, font: { size: 10 } }, grid: { display: false } }, y: { ticks: { color: textColor, font: { size: 10 }, callback: (v) => `$${v}` }, grid: { color: lineColor }, beginAtZero: true } };
  drawChart('income-expense-chart', {
    type: 'bar',
    data: { labels: trend.labels, datasets: [
      { label: t(state.language, 'income'), data: trend.income, backgroundColor: '#20b889', borderRadius: 6, maxBarThickness: 20 },
      { label: t(state.language, 'expenses'), data: trend.expenses, backgroundColor: '#ed727a', borderRadius: 6, maxBarThickness: 20 }
    ] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { labels: { color: textColor, boxWidth: 10, font: { size: 10 } } } }, scales: commonScales }
  });
  drawChart('expense-breakdown-chart', {
    type: 'doughnut', data: { labels: cat.map(x => x[0]), datasets: [{ data: cat.map(x => x[1]), backgroundColor: ['#5576e9','#24b78a','#ef7a81','#eba94b','#7d69d9','#4aa4c5','#9ba7bb'], borderWidth: 0 }] },
    options: { responsive: true, maintainAspectRatio: false, cutout: '66%', plugins: { legend: { position: 'bottom', labels: { color: textColor, boxWidth: 9, padding: 12, font: { size: 9 } } } } }
  });
  drawChart('analytics-trend-chart', {
    type: 'line', data: { labels: trend.labels, datasets: [
      { label: t(state.language, 'income'), data: trend.income, borderColor: '#20b889', backgroundColor: 'rgba(32,184,137,.1)', fill: true, tension: .35 },
      { label: t(state.language, 'expenses'), data: trend.expenses, borderColor: '#ed727a', backgroundColor: 'rgba(237,114,122,.08)', fill: true, tension: .35 }
    ] }, options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { labels: { color: textColor, font: { size: 10 } } } }, scales: commonScales }
  });
  drawChart('analytics-category-chart', {
    type: 'doughnut', data: { labels: cat.map(x => x[0]), datasets: [{ data: cat.map(x => x[1]), backgroundColor: ['#5576e9','#24b78a','#ef7a81','#eba94b','#7d69d9','#4aa4c5','#9ba7bb'], borderWidth: 0 }] },
    options: { responsive: true, maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'bottom', labels: { color: textColor, boxWidth: 9, padding: 12, font: { size: 9 } } } } }
  });
  const incomeSourceMap = new Map();
  state.data.transactions.filter(x => x.status !== 'deleted' && x.type === 'income' && !x.isDebtRepayment).forEach((x) => { const key = x.source || 'Other'; incomeSourceMap.set(key, (incomeSourceMap.get(key) || 0) + baseUSD(x)); });
  const incomeSources = [...incomeSourceMap.entries()].sort((a,b)=>b[1]-a[1]).slice(0,7);
  drawChart('analytics-income-source-chart', {
    type: 'doughnut', data: { labels: incomeSources.map(x => x[0]), datasets: [{ data: incomeSources.map(x => x[1]), backgroundColor: ['#20b889','#5576e9','#eba94b','#7d69d9','#4aa4c5','#ed727a','#9ba7bb'], borderWidth: 0 }] },
    options: { responsive: true, maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'bottom', labels: { color: textColor, boxWidth: 9, padding: 12, font: { size: 9 } } } } }
  });
  const walletUsage = getWalletSummaries(state.data).filter(x => x.transactionCount > 0).sort((a,b)=>b.totalSent-a.totalSent).slice(0,7);
  drawChart('analytics-wallet-usage-chart', {
    type: 'bar', data: { labels: walletUsage.map(x => x.name), datasets: [{ label: t(state.language, 'totalExpenses'), data: walletUsage.map(x => x.totalOutflow), backgroundColor: '#5576e9', borderRadius: 6, maxBarThickness: 26 }] },
    options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { beginAtZero: true, ticks: { color: textColor, callback: (v) => `$${v}` }, grid: { color: lineColor } }, y: { ticks: { color: textColor, font: { size: 10 } }, grid: { display: false } } } }
  });
}

function renderAuthError(message) {
  const node = document.getElementById('auth-error');
  if (node) { node.textContent = message; node.classList.remove('hidden'); }
}
function authMessage(error) {
  const code = error?.code || '';
  const messages = state.language === 'en' ? {
    'app/invalid-login-identifier': 'Enter a valid email address or the phone number used by your previous account.',
    'app/invalid-email': 'Enter a valid email address.',
    'app/password-policy': 'Use at least 8 characters, including uppercase, lowercase and a number.',
    'app/phone-login-not-enabled': 'Phone sign-in is not set up yet. Please sign in with your email until the Phone Login Cloud Function is deployed.',
    'app/invalid-phone': 'Enter a valid phone number, for example 0617125558.',
    'functions/unauthenticated': 'The phone number or password is incorrect.',
    'functions/resource-exhausted': 'Too many phone sign-in attempts. Please try again later.',
    'functions/already-exists': 'This phone number is already linked to another account.',
    'functions/unavailable': 'Phone sign-in service is unavailable. Try email login or retry later.',
    'auth/invalid-credential': 'The email/phone or password is incorrect.',
    'auth/user-not-found': 'No account was found. Check your email or create an account.',
    'auth/wrong-password': 'The password is incorrect.',
    'auth/email-already-in-use': 'This email already has an account. Please sign in instead.',
    'auth/invalid-email': 'The email address is not valid.',
    'auth/weak-password': 'Use a stronger password with at least 8 characters.',
    'auth/operation-not-allowed': 'Enable Email/Password in Firebase Console → Authentication → Sign-in method.',
    'auth/unauthorized-domain': 'Add this domain to Firebase Authentication → Settings → Authorized domains.',
    'auth/too-many-requests': 'Too many attempts. Please try again later.',
    'auth/network-request-failed': 'Check your internet connection and try again.'
  } : {
    'app/invalid-login-identifier': 'Geli email sax ah ama lambarkii akoonkii hore.',
    'app/invalid-email': 'Geli email sax ah.',
    'app/password-policy': 'Password-ku ha ahaado ugu yaraan 8 xaraf, kuna jira xaraf weyn, xaraf yar iyo lambar.',
    'app/phone-login-not-enabled': 'Phone Login weli lama diyaarin. Email-ka ku gal ilaa Phone Login Cloud Function la deploy-gareeyo.',
    'app/invalid-phone': 'Geli telefoon sax ah, tusaale 0617125558.',
    'functions/unauthenticated': 'Telefoonka ama password-ku waa khaldan yahay.',
    'functions/resource-exhausted': 'Isku-dayo badan ayaa dhacay. Mar dambe isku day.',
    'functions/already-exists': 'Lambarkan waxaa hore ugu xiran akoon kale.',
    'functions/unavailable': 'Adeegga Phone Login hadda ma shaqeynayo. Email-ka ku gal ama mar dambe isku day.',
    'auth/invalid-credential': 'Email/telefoon ama password-ku waa khaldan yahay.',
    'auth/user-not-found': 'Akoon lama helin. Hubi email-ka ama samee akoon cusub.',
    'auth/wrong-password': 'Password-ku waa khaldan yahay.',
    'auth/email-already-in-use': 'Email-kan akoon ayaa hore loogu sameeyay. Fadlan gal.',
    'auth/invalid-email': 'Email-ku sax ma aha.',
    'auth/weak-password': 'Dooro password adag oo ugu yaraan 8 xaraf ah.',
    'auth/operation-not-allowed': 'Firebase Console → Authentication → Sign-in method ka daar Email/Password.',
    'auth/unauthorized-domain': 'Domain-kan ku dar Firebase Authentication → Settings → Authorized domains.',
    'auth/too-many-requests': 'Isku-day badan ayaa dhacay. Mar dambe isku day.',
    'auth/network-request-failed': 'Internet-ka hubi oo mar kale isku day.'
  };
  return messages[code] || error?.message || t(state.language, 'failed');
}

function renderAuth(preservedValues = null) {
  document.documentElement.lang = state.language;
  setTheme(state.theme || 'light');
  const isLogin = state.authMode === 'login';
  const isRecover = state.authMode === 'recover';
  const subtitle = isLogin
    ? (state.language === 'so' ? 'Ku gal email-kaaga ama lambarka telefoonka iyo password-ka.' : 'Sign in with your email address or phone number and password.')
    : isRecover
      ? (state.language === 'so' ? 'Waxaan email-kaaga kuugu diri doonaa link aad password-ka ku beddesho.' : 'We will email you a secure password reset link.')
      : (state.language === 'so' ? 'Samee akoon cusub adigoo adeegsanaya email iyo password.' : 'Create an account with your email and password.');

  let form = '';
  if (isLogin) {
    form = `<form id="login-form" class="auth-form" novalidate>
      <div class="form-field"><label class="auth-label">${icon('person-badge')}${state.language === 'so' ? 'Email ama telefoon' : 'Email address or phone'}</label><input name="identifier" type="text" autocomplete="username" placeholder="name@example.com / 0617125558" required></div>
      <div class="form-field"><label class="auth-label">${icon('shield-lock')}${esc(t(state.language, 'password'))}</label><div class="password-wrap"><input name="password" type="password" id="login-password" autocomplete="current-password" required><button type="button" data-action="toggle-password" data-target="login-password">${icon('eye')}</button></div></div>
      <div class="auth-note">${state.language === 'so' ? 'Akoontu wuu furnaanayaa qalabkan ilaa aad si cad uga baxdo.' : 'You will stay signed in on this device until you sign out.'}</div>
      <div class="form-error hidden" id="auth-error"></div><button class="btn block auth-submit" type="submit">${state.language === 'so' ? 'Gal akoonka' : 'Sign in'} ${icon('arrow-right')}</button>
      <div class="auth-switch auth-forgot"><button class="link-btn" type="button" data-action="forgot-password">${esc(t(state.language, 'forgotPassword'))}</button></div></form>`;
  } else if (isRecover) {
    form = `<form id="recover-email-form" class="auth-form" novalidate>
      <div class="form-field"><label class="auth-label">${icon('envelope')}Email address</label><input name="email" type="email" autocomplete="email" placeholder="name@example.com" required></div>
      <div class="auth-note">${state.language === 'so' ? 'Link ammaan ah ayaa laguugu soo diri doonaa email-kaaga. SMS lama dirayo.' : 'A secure reset link will be sent to your email. No SMS will be sent.'}</div>
      <div class="form-error hidden" id="auth-error"></div><button class="btn block auth-submit" type="submit">${state.language === 'so' ? 'Dir reset link' : 'Send reset link'} ${icon('envelope')}</button></form>`;
  } else {
    form = `<form id="register-form" class="auth-form" novalidate>
      <div class="form-field"><label class="auth-label">${icon('person')}${esc(t(state.language, 'fullName'))}</label><input name="fullName" autocomplete="name" required maxlength="120" placeholder="${state.language === 'so' ? 'Magacaaga oo buuxa' : 'Your full name'}"></div>
      <div class="form-field"><label class="auth-label">${icon('envelope')}Email address <span class="required-mark">*</span></label><input name="email" type="email" autocomplete="email" placeholder="name@example.com" required></div>
      <div class="form-field"><label class="auth-label">${icon('telephone')}${state.language === 'so' ? 'Telefoon (ikhtiyaari)' : 'Phone number (optional)'}</label><input name="phone" type="tel" autocomplete="tel" placeholder="+252 61 234 5678"></div>
      <div class="form-field"><label class="auth-label">${icon('shield-lock')}${esc(t(state.language, 'password'))}</label><div class="password-wrap"><input name="password" type="password" id="register-password" autocomplete="new-password" required minlength="8" aria-describedby="password-minimum"><button type="button" data-action="toggle-password" data-target="register-password">${icon('eye')}</button></div>
        <div class="password-strength" id="password-strength" aria-live="polite"><div class="strength-bars"><span></span><span></span><span></span></div><small id="password-strength-label">${state.language === 'so' ? 'Xoogga password-ka: geli password' : 'Password strength: enter a password'}</small></div>
        <small class="password-minimum" id="password-minimum">${state.language === 'so' ? 'Ugu yaraan 8 xaraf, hal xaraf weyn, hal xaraf yar iyo hal lambar.' : 'Minimum 8 characters, one uppercase, one lowercase and one number.'}</small>
      </div>
      <div class="form-field"><label class="auth-label">${icon('check2-circle')}${esc(t(state.language, 'confirmPassword'))}</label><input name="confirmPassword" type="password" id="register-confirm-password" autocomplete="new-password" required minlength="8" aria-describedby="password-match-message">
        <small id="password-match-message" class="password-match neutral">${state.language === 'so' ? 'Ku celi password-kaaga.' : 'Re-enter your password.'}</small>
      </div>
      <div class="auth-note">${state.language === 'so' ? 'Akoontu wuu furnaanayaa qalabkan ilaa aad si cad uga baxdo. Lambarka telefoonka waa ikhtiyaari. OTP, SMS ama xaqiijin telefoon lama dirayo. Haddii Phone Login Function la deploy-gareeyo, lambarka iyo password-ka ayaad ku geli kartaa.' : 'Your account stays signed in on this device until you sign out. Phone number is optional. No OTP, SMS or phone confirmation is sent. After deploying the Phone Login Function, you can sign in using the number and password.'}</div>
      <div class="form-error hidden" id="auth-error"></div><div class="registration-feedback" id="registration-feedback" aria-live="polite">${state.language === 'so' ? 'Buuxi xogta oo taabo Samee akoon.' : 'Complete the fields, then select Create account.'}</div><button class="btn block auth-submit" type="submit" id="register-submit">${state.language === 'so' ? 'Samee akoon' : 'Create account'} ${icon('person-plus')}</button></form>`;
  }
  const title = isLogin
    ? (state.language === 'so' ? 'Ku soo dhowow' : 'Welcome back')
    : isRecover
      ? (state.language === 'so' ? 'Beddel password-ka' : 'Reset password')
      : (state.language === 'so' ? 'Samee akoonkaaga' : 'Create your account');
  const footer = isRecover
    ? `<div class="auth-switch">${state.language === 'so' ? 'Ma xasuusataa password-ka?' : 'Remember your password?'} <button class="link-btn" data-action="back-to-login">${esc(t(state.language, 'login'))}</button></div>`
    : `<div class="auth-switch">${esc(isLogin ? t(state.language, 'noAccount') : t(state.language, 'haveAccount'))} <button class="link-btn" data-action="switch-auth">${esc(isLogin ? t(state.language, 'register') : t(state.language, 'login'))}</button></div>`;
  const savedAccounts = isLogin ? getDeviceAccounts() : [];
  const savedAccountsPanel = savedAccounts.length ? `<section class="auth-saved-accounts"><div class="auth-saved-title">${state.language === 'so' ? 'Akoonnada hore loo kaydiyay qalabkan' : 'Accounts saved on this device'}</div>${savedAccounts.map((account) => `<button type="button" class="auth-saved-account" data-action="switch-device-account" data-app-name="${esc(account.appName)}"><span class="device-account-avatar">${esc(String(account.name || account.email || 'A').trim().split(/\s+/).slice(0,2).map((x) => x[0] || '').join('').toUpperCase())}</span><span class="device-account-details"><strong>${esc(account.name || account.email || 'Account')}</strong><small>${esc(account.email || '')}</small></span>${icon('arrow-right-circle')}</button>`).join('')}</section>` : '';

  root.innerHTML = `<div class="auth-screen"><section class="auth-visual"><div class="brand">${brandMark()}<div><div class="brand-name">${esc(brandCaption())}</div><div class="brand-sub">${state.language === 'so' ? 'Maamul dakhli, kharash iyo kayd' : 'Income, spending and savings'}</div></div></div><div class="auth-hero"><h1>${state.language === 'so' ? 'Maamul lacagtaada. Faham mustaqbalkaaga.' : 'Manage your money. Understand your future.'}</h1><p>${state.language === 'so' ? 'Hal meel ku diiwaangeli dakhliga, kharashka, wallet-yada iyo wareejinnada. Ogaaw lacagta kuu soo gasha iyo meesha ay ku baxdo.' : 'Record income, expenses, wallets and transfers in one place. See what comes in and where your money goes.'}</p></div><div class="auth-feature">${icon('shield-check')}${state.language === 'so' ? 'Akoonka waxaa ilaaliya Firebase Authentication iyo Firestore Rules.' : 'Your account is protected by Firebase Authentication and Firestore Rules.'}</div></section>
    <section class="auth-panel"><div class="auth-box">${brandMark()}<div class="connection-status ${state.offline ? 'is-offline' : 'is-online'}" id="connection-status"><span class="connection-dot"></span><span class="connection-label">${state.offline ? 'Offline' : 'Online'}</span></div><h2>${esc(title)}</h2><p>${esc(subtitle)}</p>${form}${footer}${savedAccountsPanel}
      <div class="auth-switch" style="margin-top:10px"><button class="link-btn" data-action="language-toggle">${state.language === 'so' ? 'English' : 'Somali'}</button></div></div></section></div>`;
  if (preservedValues && typeof preservedValues === 'object') {
    const activeForm = root.querySelector('.auth-form');
    if (activeForm) for (const [name, value] of Object.entries(preservedValues)) {
      const field = activeForm.elements.namedItem(name);
      if (!field) continue;
      if (field.type === 'checkbox') field.checked = value === 'on' || value === true;
      else field.value = String(value ?? '');
    }
  }
  if (!isLogin && !isRecover) updateRegistrationFeedback();
}

function updateRegistrationFeedback() {
  const form = document.getElementById('register-form');
  if (!form) return;
  const password = form.elements.password?.value || '';
  const confirmPassword = form.elements.confirmPassword?.value || '';
  const quality = inspectPassword(password);
  const bars = form.querySelectorAll('.strength-bars span');
  const label = document.getElementById('password-strength-label');
  const match = document.getElementById('password-match-message');
  const submit = document.getElementById('register-submit');
  const levelText = state.language === 'so'
    ? { easy: 'Fudud / Daciif', medium: 'Dhexdhexaad', hard: 'Adag / Xooggan' }
    : { easy: 'Easy / Weak', medium: 'Medium', hard: 'Hard / Strong' };
  const levelBars = quality.level === 'hard' ? 3 : quality.level === 'medium' ? 2 : (password ? 1 : 0);
  bars.forEach((bar, index) => { bar.className = index < levelBars ? `filled ${quality.level}` : ''; });
  if (label) label.textContent = `${state.language === 'so' ? 'Xoogga password-ka' : 'Password strength'}: ${password ? levelText[quality.level] : (state.language === 'so' ? 'Geli password' : 'Enter a password')}`;
  if (match) {
    if (!confirmPassword) {
      match.className = 'password-match neutral';
      match.textContent = state.language === 'so' ? 'Ku celi password-kaaga.' : 'Re-enter your password.';
    } else if (password === confirmPassword) {
      match.className = 'password-match matched';
      match.textContent = state.language === 'so' ? '✓ Password-yadu way is waafaqaan.' : '✓ Passwords match.';
    } else {
      match.className = 'password-match mismatched';
      match.textContent = state.language === 'so' ? '✕ Password-yadu isma laha.' : '✕ Passwords do not match.';
    }
  }
  const email = String(form.elements.email?.value || '').trim();
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const nameValid = Boolean(String(form.elements.fullName?.value || '').trim());
  if (submit) submit.disabled = Boolean(state.authBusy);
  const feedback = document.getElementById('registration-feedback');
  if (feedback) {
    const complete = quality.valid && password === confirmPassword && Boolean(confirmPassword) && emailValid && nameValid;
    feedback.textContent = complete
      ? (state.language === 'so' ? 'Xogtu waa sax. Waad samayn kartaa akoonka.' : 'Details look good. You can create the account.')
      : (state.language === 'so' ? 'Password-ku ha yeesho 8+ xaraf, xaraf weyn, xaraf yar iyo lambar; email sax ah geli, labada password-na ha is waafaqaan.' : 'Use 8+ characters with uppercase, lowercase and a number; enter a valid email and matching passwords.');
    feedback.classList.toggle('is-ready', complete);
  }
}

async function enterApp(user) {
  if (!user) return;
  if (state.loading) return;
  state.loading = true;
  state.user = user;
  loadingScreen();
  try {
    let remoteLoaded = false;
    if (navigator.onLine) {
      try {
        await ensureUserProfile(user, state.registration?.phone || user.phoneNumber || '');
        state.data = await loadAll(user.uid);
        const recurringCreated = await processDueRecurringTransactions(user.uid, toISODate());
        if (recurringCreated) state.data = await loadAll(user.uid);
        for (const bill of (state.data.billReminders || [])) {
          if (bill.status !== 'active') continue;
          const daysUntilDue = Math.round((new Date(`${bill.dueDate}T12:00:00`).getTime() - new Date(`${toISODate()}T12:00:00`).getTime()) / 86400000);
          if (daysUntilDue <= Number(bill.reminderDays || 0)) {
            const key = `bill-due-${bill.id}-${bill.dueDate}`;
            if (!(state.data.notifications || []).some((item) => item.key === key)) await addNotification(user.uid, { key, title: daysUntilDue < 0 ? 'Bill overdue' : 'Bill due reminder', message: `${bill.name} · ${bill.amount} ${bill.currency || 'USD'} · ${bill.dueDate}`, kind: 'warning' });
          }
        }
        state.data = await loadAll(user.uid);
        state.lastSyncedAt = Date.now();
        await saveOfflineSnapshot(user.uid, state.data, state.lastSyncedAt);
        remoteLoaded = true;
      } catch (remoteError) {
        console.warn('[Finance] Online load failed; trying the recent offline snapshot.', remoteError);
      }
    }
    if (!remoteLoaded) {
      const cached = await readOfflineSnapshot(user.uid, 12 * 60 * 1000);
      if (!cached) throw new Error(navigator.onLine ? 'Firebase is unreachable and no recent offline data is available.' : 'Offline data is not available or its 12-minute window has expired.');
      state.data = cached.data;
      state.lastSyncedAt = cached.syncedAt;
      state.offline = true;
      state.offlineExpired = false;
    } else {
      state.offline = false;
      state.offlineExpired = false;
    }
    const preferences = state.data.profile.preferences || {};
    state.language = preferences.language || 'en';
    state.theme = preferences.theme || localStorage.getItem('kw-theme') || 'light';
    saveDeviceAccount({ uid: user.uid, email: user.email || state.data.profile.email || '', name: state.data.profile.fullName || user.displayName || user.email || 'Account', appName: getCurrentAccountAppName() });
    await loadLocalAvatar(user.uid);
    state.initializedUid = user.uid;
    state.page = 'dashboard';
    state.loading = false;
    setTheme(state.theme);
    renderApp();
  } catch (error) {
    state.loading = false;
    root.innerHTML = `<div class="connection-error-screen"><div class="connection-error-card"><h2>Firebase connection error</h2><p>${esc(authMessage(error))}</p><button class="btn" data-action="retry-load">Retry</button></div></div>`;
  }
}

async function reloadData() {
  if (!state.user) return;
  if (!navigator.onLine) throw new Error(state.language === 'so' ? 'Internet ma jiro.' : 'You are offline.');
  state.data = await loadAll(state.user.uid);
  state.lastSyncedAt = Date.now();
  state.offline = false; state.offlineExpired = false;
  await saveOfflineSnapshot(state.user.uid, state.data, state.lastSyncedAt);
  renderApp();
}

function walletNameForSearch(data, id) { return data.wallets.find((wallet) => wallet.id === id)?.name || ''; }

function optionList(items, selected = '') {
  return items.map(([value, label]) => `<option value="${esc(value)}" ${String(value) === String(selected) ? 'selected' : ''}>${esc(label)}</option>`).join('');
}
function field(name, label, options = {}) {
  const { type = 'text', value = '', required = false, full = false, choices = null, placeholder = '', hint = '', step = '0.01', min = null, readonly = false, minlength = null } = options;
  const requiredAttr = required ? 'required' : '';
  const fullClass = full ? ' full' : '';
  let input = '';
  if (type === 'select') {
    input = `<select name="${esc(name)}" ${requiredAttr}><option value="">— ${esc(label)} —</option>${(choices || []).map((option) => `<option value="${esc(option.value)}" ${String(value) === String(option.value) ? 'selected' : ''}>${esc(option.label)}</option>`).join('')}</select>`;
  } else if (type === 'textarea') {
    input = `<textarea name="${esc(name)}" placeholder="${esc(placeholder)}" ${requiredAttr}>${esc(value)}</textarea>`;
  } else {
    input = `<input name="${esc(name)}" type="${esc(type)}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${requiredAttr} ${readonly ? 'readonly' : ''} ${minlength ? `minlength="${minlength}"` : ''} ${type === 'number' ? `step="${step}" min="${min ?? '0'}"` : ''}>`;
  }
  return `<div class="form-field${fullClass}"><label>${esc(label)}${required ? ' *' : ''}</label>${input}${hint ? `<div class="form-hint">${esc(hint)}</div>` : ''}</div>`;
}
function walletOptions(data, selected = '') {
  return data.wallets.filter((wallet) => wallet.status !== 'archived').map((wallet) => ({ value: wallet.id, label: wallet.name }));
}
function catOptions(categories) {
  return categories.map(([value, key]) => ({ value, label: t(state.language, key) }));
}
function openModal(kind, id = null) {
  const data = state.data;
  let record = null;
  if (id) {
    const source = kind === 'transfer' ? data.transfers : kind === 'wallet' || kind === 'reconcile-wallet' ? data.wallets : kind === 'budget' ? data.budgets : kind === 'debt' ? data.debts : kind === 'recurring' ? data.recurringTransactions : kind === 'bill' ? data.billReminders : data.transactions;
    record = source.find((item) => item.id === id) || null;
  }
  const isEdit = Boolean(id);
  const today = toISODate();
  const now = new Date();
  const timeNow = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;
  const wallets = walletOptions(data);
  let title = '';
  let fields = '';
  if (kind === 'income' || kind === 'expense') {
    const income = kind === 'income';
    title = t(state.language, income ? (isEdit ? 'edit' : 'addIncome') : (isEdit ? 'edit' : 'addExpense'));
    const selectedWallet = data.wallets.find((wallet) => wallet.id === (record?.walletId || data.profile.preferences?.defaultWalletId));
    fields = `${field('amount', t(state.language,'amount'), { type:'number', required:true, value:record?.amount || '', step:'0.01' })}
      ${field('currency','Currency',{type:'select',required:true,value:record?.currency || selectedWallet?.currency || 'USD',choices:[{value:'USD',label:'USD ($)'},{value:'SOS',label:'SOS (Somali Shilling)'}]})}
      ${field('exchangeRate','SOS per 1 USD',{type:'number',value:record?.exchangeRate || data.profile.preferences?.sosPerUsd || 10000,step:'0.01',hint:'Used only when the transaction currency is SOS.'})}
      ${field('category', t(state.language,'category'), { type:'select', required:true, value:record?.category || '', choices:catOptions(income ? incomeCategories : expenseCategories) })}
      ${income ? field('source',t(state.language,'source'),{value:record?.source || '',required:true}) : field('receiverName',t(state.language,'receiverName'),{value:record?.receiverName || ''})}
      ${income ? field('senderName',t(state.language,'senderName'),{value:record?.senderName || ''}) : field('receiverPhone',t(state.language,'receiverPhone'),{value:record?.receiverPhone || ''})}
      ${income ? field('senderPhone',t(state.language,'senderPhone'),{value:record?.senderPhone || ''}) : field('location',t(state.language,'location'),{value:record?.location || ''})}
      ${field('walletId',t(state.language,'wallet'),{type:'select',required:true,value:record?.walletId || data.profile.preferences?.defaultWalletId || '',choices:wallets})}
      ${field('date',t(state.language,'date'),{type:'date',required:true,value:record?.date || today})}
      ${field('time',t(state.language,'time'),{type:'time',value:record?.time || timeNow})}
      ${field('referenceNumber',t(state.language,'reference'),{value:record?.referenceNumber || ''})}
      ${field('description',t(state.language,'description'),{value:record?.description || '',full:true})}
      ${field('notes',t(state.language,'notes'),{type:'textarea',value:record?.notes || '',full:true})}
      <div class="form-field full"><label>Receipt attachment (PDF, JPG, PNG or WEBP · max 5 MB)</label><input name="receiptFile" type="file" accept="application/pdf,image/jpeg,image/png,image/webp">${record?.receipt?.url ? `<div class="form-hint"><a href="${esc(record.receipt.url)}" target="_blank" rel="noopener">${icon('paperclip')} ${esc(record.receipt.name || 'View receipt')}</a> <button type="button" class="link-btn" data-action="remove-receipt" data-id="${esc(record.id)}">Remove receipt</button></div>` : ''}</div>`;
  } else if (kind === 'transfer') {
    title = t(state.language, isEdit ? 'edit' : 'addTransfer');
    fields = `${field('fromWalletId',t(state.language,'fromWallet'),{type:'select',required:true,value:record?.fromWalletId || data.profile.preferences?.defaultWalletId || '',choices:wallets})}
      ${field('toWalletId',t(state.language,'toWallet'),{type:'select',required:true,value:record?.toWalletId || '',choices:wallets})}
      ${field('amount',t(state.language,'amount'),{type:'number',required:true,value:record?.amount || ''})}
      ${field('receivedAmount','Amount received (for different currencies)',{type:'number',value:record?.toAmount || '',hint:'Leave blank for same-currency transfers.'})}
      ${field('exchangeRate','Exchange rate (received / sent)',{type:'number',value:record?.exchangeRate || 1,step:'0.000001'})}
      ${field('fee',t(state.language,'transferFee'),{type:'number',value:record?.fee || 0})}
      ${field('date',t(state.language,'date'),{type:'date',required:true,value:record?.date || today})}
      ${field('time',t(state.language,'time'),{type:'time',value:record?.time || timeNow})}
      ${field('referenceNumber',t(state.language,'reference'),{value:record?.referenceNumber || ''})}
      ${field('description',t(state.language,'description'),{full:true,value:record?.description || ''})}
      <div class="form-hint full">${esc(t(state.language,'transferOwnWalletHint'))}</div>`;
  } else if (kind === 'wallet') {
    title = t(state.language, isEdit ? 'edit' : 'addWallet');
    fields = `${field('name',t(state.language,'wallet'),{required:true,value:record?.name || ''})}
      ${field('openingBalance',t(state.language,'openingBalance'),{type:'number',required:true,value:record?.openingBalance ?? 0})}
      ${field('currency','Wallet currency',{type:'select',required:true,value:record?.currency || 'USD',choices:[{value:'USD',label:'USD ($)'},{value:'SOS',label:'SOS (Somali Shilling)'}]})}
      ${field('exchangeRate','SOS per 1 USD',{type:'number',value:record?.exchangeRate || data.profile.preferences?.sosPerUsd || 10000,step:'0.01'})}
      ${field('icon',t(state.language,'iconLabel'),{value:record?.icon || 'wallet2'})}
      ${field('color',t(state.language,'colorLabel'),{type:'select',value:record?.color || 'blue',choices:[{value:'blue',label:t(state.language,'colorBlue')},{value:'green',label:t(state.language,'colorGreen')},{value:'purple',label:t(state.language,'colorPurple')},{value:'amber',label:t(state.language,'colorAmber')}]})}`;
  } else if (kind === 'reconcile-wallet') {
    title = t(state.language, 'reconcileWallet');
    const summary = getWalletSummaries(data).find((wallet) => wallet.id === id);
    fields = `${field('actualBalance',t(state.language,'actualBalance') + ` (${summary?.currency || 'USD'})`,{type:'number',required:true,value:summary?.balance ?? 0})}
      ${field('date',t(state.language,'date'),{type:'date',required:true,value:today})}
      ${field('notes',t(state.language,'notes'),{type:'textarea',full:true})}<div class="form-hint full">${esc(t(state.language,'reconcileWalletHelp'))}</div>`;
  } else if (kind === 'recurring') {
    title = isEdit ? 'Edit recurring transaction' : 'Add recurring transaction';
    fields = `${field('type','Transaction type',{type:'select',required:true,value:record?.type || 'expense',choices:[{value:'expense',label:'Expense'},{value:'income',label:'Income'}]})}
      ${field('amount',t(state.language,'amount'),{type:'number',required:true,value:record?.amount || '',step:'0.01'})}
      ${field('walletId',t(state.language,'wallet'),{type:'select',required:true,value:record?.walletId || data.profile.preferences?.defaultWalletId || '',choices:wallets,hint:'The selected wallet determines whether this schedule uses USD or SOS.'})}
      ${field('category',t(state.language,'category'),{required:true,value:record?.category || 'Other'})}
      ${field('frequency','Frequency',{type:'select',required:true,value:record?.frequency || 'monthly',choices:[{value:'weekly',label:'Weekly'},{value:'monthly',label:'Monthly'},{value:'yearly',label:'Yearly'}]})}
      ${field('startDate','First occurrence',{type:'date',required:true,value:record?.startDate || today})}
      ${field('endDate','End date (optional)',{type:'date',value:record?.endDate || ''})}
      ${field('exchangeRate','SOS per 1 USD',{type:'number',value:record?.exchangeRate || data.profile.preferences?.sosPerUsd || 10000,step:'0.01'})}
      ${field('source','Income source (optional)',{value:record?.source || ''})}
      ${field('description',t(state.language,'description'),{full:true,value:record?.description || ''})}`;
  } else if (kind === 'bill') {
    title = isEdit ? 'Edit bill reminder' : 'Add bill reminder';
    fields = `${field('name','Bill name',{required:true,value:record?.name || ''})}
      ${field('amount',t(state.language,'amount'),{type:'number',value:record?.amount ?? 0,step:'0.01'})}
      ${field('currency','Currency',{type:'select',required:true,value:record?.currency || 'USD',choices:[{value:'USD',label:'USD ($)'},{value:'SOS',label:'SOS (Somali Shilling)'}]})}
      ${field('dueDate','Due date',{type:'date',required:true,value:record?.dueDate || today})}
      ${field('reminderDays','Remind days before',{type:'number',value:record?.reminderDays ?? 1,step:'1',min:0})}
      ${field('walletId',t(state.language,'wallet'),{type:'select',value:record?.walletId || '',choices:wallets})}
      <div class="form-hint full">Choose a wallet if you want marking this bill as paid to also record an expense and reduce that wallet balance.</div>
      ${field('notes',t(state.language,'notes'),{type:'textarea',full:true,value:record?.notes || ''})}`;
  } else if (kind === 'budget') {
    title = t(state.language, isEdit ? 'edit' : 'addBudget');
    fields = `${field('category',t(state.language,'category'),{type:'select',required:true,value:record?.category || '',choices:catOptions(expenseCategories)})}
      ${field('month',t(state.language,'month'),{type:'month',required:true,value:record?.month || today.slice(0,7)})}
      ${field('limitAmount',t(state.language,'budgetLimit'),{type:'number',required:true,value:record?.limitAmount || ''})}
      ${field('notes',t(state.language,'notes'),{type:'textarea',full:true,value:record?.notes || ''})}`;
  } else if (kind === 'debt') {
    title = t(state.language, isEdit ? 'edit' : 'addDebt');
    fields = `${field('direction',t(state.language,'direction'),{type:'select',required:true,value:record?.direction || 'owed_to_me',choices:[{value:'owed_to_me',label:t(state.language,'owedToMe')},{value:'i_owe',label:t(state.language,'iOwe')}]})}
      ${field('personName',t(state.language,'personName'),{required:true,value:record?.personName || ''})}
      ${field('phone',t(state.language,'phoneNumber'),{value:record?.phone || ''})}
      ${field('originalAmount',t(state.language,'originalAmount'),{type:'number',required:true,value:record?.originalAmount || ''})}
      ${field('currency','Debt currency',{type:'select',required:true,value:record?.currency || 'USD',choices:[{value:'USD',label:'USD ($)'},{value:'SOS',label:'SOS (Somali Shilling)'}]})}
      ${field('exchangeRate','SOS per 1 USD',{type:'number',value:record?.exchangeRate || data.profile.preferences?.sosPerUsd || 10000,step:'0.01',hint:'Historical debt rate; payments use this debt currency.'})}
      ${field('borrowDate',t(state.language,'borrowDate'),{type:'date',required:true,value:record?.borrowDate || today})}
      ${field('expectedDate',t(state.language,'expectedDate'),{type:'date',value:record?.expectedDate || ''})}
      ${field('notes',t(state.language,'notes'),{type:'textarea',full:true,value:record?.notes || ''})}`;
  } else if (kind === 'debt-payment') {
    const debt = data.debts.find((item) => item.id === id);
    const debtCurrency = debt?.currency || 'USD';
    const matchingWallets = data.wallets.filter((wallet) => wallet.status !== 'archived' && (wallet.currency || 'USD') === debtCurrency).map((wallet) => ({ value: wallet.id, label: wallet.name }));
    const defaultMatchingWallet = matchingWallets.some((wallet) => wallet.value === data.profile.preferences?.defaultWalletId) ? data.profile.preferences.defaultWalletId : (matchingWallets[0]?.value || '');
    title = `${t(state.language,'makePayment')} · ${debt?.personName || ''} (${debtCurrency})`;
    fields = `${field('amount',`${t(state.language,'amount')} (${debtCurrency})`,{type:'number',required:true,value:debt?.remainingAmount || ''})}
      ${field('walletId',t(state.language,'wallet'),{type:'select',required:true,value:defaultMatchingWallet,choices:matchingWallets,hint:`Only ${debtCurrency} wallets can be used for this debt.`})}
      ${field('date',t(state.language,'date'),{type:'date',required:true,value:today})}
      ${field('time',t(state.language,'time'),{type:'time',value:timeNow})}
      ${field('notes',t(state.language,'notes'),{type:'textarea',full:true})}`;
  } else if (kind === 'profile') {
    title = t(state.language, 'profile');
    fields = `${field('fullName',t(state.language,'fullName'),{required:true,value:data.profile.fullName || ''})}
      ${field('phone',t(state.language,'phoneNumber'),{type:'tel',value:data.profile.phone || '',hint:state.language === 'so' ? 'Ikhtiyaari. OTP/SMS lama dirayo. Ku gal telefoonkan iyo password-ka haddii Phone Login Function la deploy-gareeyo.' : 'Optional. No OTP/SMS is sent. Sign in with this number and your password after deploying the Phone Login Function.'})}`;
  } else if (kind === 'change-password') {
    title = t(state.language, 'changePassword');
    fields = `${field('currentPassword',t(state.language,'currentPassword'),{type:'password',required:true})}
      ${field('newPassword',t(state.language,'newPassword'),{type:'password',required:true,minlength:8,hint:state.language === 'so' ? 'Ugu yaraan 8 xaraf, xaraf weyn, xaraf yar iyo lambar.' : 'At least 8 characters, uppercase, lowercase and a number.'})}
      ${field('confirmPassword',t(state.language,'confirmPassword'),{type:'password',required:true,minlength:8})}`;
  }
  const formKind = kind === 'debt-payment' ? 'debt-payment' : kind;
  document.body.insertAdjacentHTML('beforeend', `<div class="modal-backdrop" id="modal-backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><h3 id="modal-title">${esc(title)}</h3><button class="icon-btn" type="button" data-action="close-modal">${icon('x-lg')}</button></div><form id="app-modal-form" data-kind="${esc(formKind)}" data-id="${esc(id || '')}"><div class="modal-body"><div class="form-grid">${fields}</div><div class="form-error hidden" id="modal-error" style="margin-top:12px"></div></div><div class="modal-foot"><button class="btn secondary" type="button" data-action="close-modal">${esc(t(state.language,'cancel'))}</button><button class="btn" type="submit">${esc(t(state.language,'save'))}</button></div></form></section></div>`);
  const first = document.querySelector('#app-modal-form input:not([readonly]), #app-modal-form select');
  first?.focus();
}

function closeModal() { document.getElementById('modal-backdrop')?.remove(); }
function modalError(message) { const node = document.getElementById('modal-error'); if (node) { node.textContent = message; node.classList.remove('hidden'); } }

async function refreshAfterMutation(message = null) {
  await reloadData();
  if (message) toast(message);
}

async function loadLocalAvatar(uid) {
  if (state.localAvatarUrl) URL.revokeObjectURL(state.localAvatarUrl);
  state.localAvatarUrl = null;
  try {
    const photo = await getDeviceAvatar(uid);
    if (photo) state.localAvatarUrl = URL.createObjectURL(photo);
  } catch (error) { console.warn('[Profile] Device-only photo could not be loaded.', error); }
}

function csvCell(value) {
  let text = String(value ?? '');
  if (typeof value === 'string' && /^[\s]*[=+@-]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}
function exportCsv() {
  const rows = transactionRows(state.data).map((item) => ({
    id: item.id, type: item.type, amount: item.rowType === 'transfer' ? (item.fromAmount ?? item.amount) : item.amount, currency: item.rowType === 'transfer' ? (item.fromCurrency || 'USD') : (item.currency || 'USD'),
    amountReceived: item.rowType === 'transfer' ? (item.toAmount ?? item.amount) : '', receivedCurrency: item.rowType === 'transfer' ? (item.toCurrency || item.fromCurrency || 'USD') : '',
    usdEquivalent: item.rowType === 'transfer' ? (Number.isFinite(Number(item.fromBaseAmountUSD)) ? Number(item.fromBaseAmountUSD) : ((item.fromCurrency || 'USD') === 'SOS' ? Number(item.fromAmount ?? item.amount ?? 0) / Math.max(0.000001, Number(item.fromExchangeRate || state.data.profile?.preferences?.sosPerUsd || 10000)) : Number(item.fromAmount ?? item.amount ?? 0))) : (Number.isFinite(Number(item.baseAmountUSD)) ? Number(item.baseAmountUSD) : ((item.currency || 'USD') === 'SOS' ? Number(item.amount || 0) / Math.max(0.000001, Number(item.exchangeRate || state.data.profile?.preferences?.sosPerUsd || 10000)) : Number(item.amount || 0))),
    category: item.category,
    sender: item.senderName || item.source || '', receiver: item.receiverName || '',
    wallet: item.rowType === 'transfer' ? `${item.fromWalletId} -> ${item.toWalletId}` : state.data.wallets.find(w => w.id === item.walletId)?.name || '',
    location: item.location || '', date: item.date || '', time: item.time || '', reference: item.referenceNumber || '', description: item.description || '', notes: item.notes || ''
  }));
  const headers = ['id','type','amount','currency','amountReceived','receivedCurrency','usdEquivalent','category','sender','receiver','wallet','location','date','time','reference','description','notes'];
  const csv = [headers, ...rows.map((row) => headers.map((key) => row[key]))].map((line) => line.map(csvCell).join(',')).join('\r\n');
  downloadBlob('\ufeff' + csv, `ka-warqabe-transactions-${toISODate()}.csv`, 'text/csv;charset=utf-8');
}

function getIncomeExpenseExportItems(type) {
  if (!['income', 'expense'].includes(type)) return [];
  const query = String(state.search || state.pageSearch || '').trim().toLowerCase();
  let items = (state.data?.transactions || []).filter((item) => live(item) && item.type === type && !item.isDebtRepayment);
  if (query) {
    items = items.filter((item) => [item.description, item.category, item.source, item.senderName, item.receiverName, item.location, item.referenceNumber]
      .join(' ').toLowerCase().includes(query));
  }
  return items.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.time || '').localeCompare(String(a.time || '')));
}

function incomeExpenseExportRows(type, items) {
  const isIncome = type === 'income';
  const headers = [
    'Transaction ID', 'Date', 'Time', 'Category', isIncome ? 'Income source' : 'Expense recipient',
    'Sender', 'Receiver', 'Wallet', 'Amount', 'Currency', 'USD equivalent',
    'Exchange rate (SOS per USD)', 'Reference', 'Location', 'Description', 'Notes'
  ];
  const walletNameById = (id) => state.data.wallets.find((wallet) => wallet.id === id)?.name || '';
  const rows = items.map((item) => [
    item.id || '', item.date || '', item.time || '', item.category || '',
    isIncome ? (item.source || '') : (item.receiverName || ''),
    item.senderName || '', item.receiverName || '', walletNameById(item.walletId),
    n(item.amount), item.currency || 'USD', baseUSD(item),
    item.currency === 'SOS' ? n(item.exchangeRate) : '', item.referenceNumber || '',
    item.location || '', item.description || '', item.notes || ''
  ]);
  return { headers, rows };
}

function exportIncomeExpenseCsv(type) {
  const items = getIncomeExpenseExportItems(type);
  const { headers, rows } = incomeExpenseExportRows(type, items);
  const csv = [headers, ...rows].map((line) => line.map(csvCell).join(',')).join('\r\n');
  const label = type === 'income' ? 'income-transactions' : 'expenses';
  downloadBlob('\ufeff' + csv, `ka-warqabe-${label}-${toISODate()}.csv`, 'text/csv;charset=utf-8');
  toast(state.language === 'so' ? `CSV-ga ${type === 'income' ? 'dakhliga' : 'kharashka'} waa la soo dejiyay.` : `${type === 'income' ? 'Income' : 'Expense'} CSV downloaded (${items.length} records).`);
}

function exportIncomeExpenseXlsx(type) {
  const items = getIncomeExpenseExportItems(type);
  const { headers, rows } = incomeExpenseExportRows(type, items);
  const label = type === 'income' ? 'Income' : 'Expenses';
  const totalUSD = items.reduce((sum, item) => sum + baseUSD(item), 0);
  const sheets = [
    { name: 'Summary', currencyColumns: [1], rows: [
      ['Ka Warqabe - ' + label + ' Export'],
      ['Report type', label],
      ['Generated at', new Date().toLocaleString()],
      ['Records', items.length],
      ['Total (USD equivalent)', totalUSD],
      [],
      ['Currency note', 'Original amount and currency are preserved; USD equivalent uses the transaction exchange-rate snapshot.']
    ] },
    { name: label, currencyColumns: [8, 10], rows: [headers, ...rows] }
  ];
  downloadXlsx(sheets, `ka-warqabe-${type === 'income' ? 'income-transactions' : 'expenses'}-${toISODate()}.xlsx`);
  toast(state.language === 'so' ? `Excel-ka ${type === 'income' ? 'dakhliga' : 'kharashka'} waa la soo dejiyay.` : `${label} Excel downloaded (${items.length} records).`);
}

function selectedReportRange() {
  const date = new Date(`${state.reportDate || toISODate()}T00:00:00`);
  if (state.reportPeriod === 'daily') return { start: toISODate(date), end: toISODate(date) };
  if (state.reportPeriod === 'weekly') {
    const start = new Date(date); start.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    const end = new Date(start); end.setDate(start.getDate() + 6);
    return { start: toISODate(start), end: toISODate(end) };
  }
  if (state.reportPeriod === 'yearly') return { start: `${date.getFullYear()}-01-01`, end: `${date.getFullYear()}-12-31` };
  const start = new Date(date.getFullYear(), date.getMonth(), 1);
  const end = new Date(date.getFullYear(), date.getMonth() + 1, 0);
  return { start: toISODate(start), end: toISODate(end) };
}
function exportReportCsv() {
  const { start, end } = selectedReportRange();
  const data = {
    transactions: state.data.transactions.filter((item) => live(item) && item.date >= start && item.date <= end),
    transfers: state.data.transfers.filter((item) => live(item) && item.date >= start && item.date <= end)
  };
  const rows = transactionRows(data).map((item) => ({
    id: item.id,
    type: item.type,
    amount: item.rowType === 'transfer' ? (item.fromAmount ?? item.amount) : item.amount,
    currency: item.rowType === 'transfer' ? (item.fromCurrency || 'USD') : (item.currency || 'USD'),
    amountReceived: item.rowType === 'transfer' ? (item.toAmount ?? item.amount) : '',
    receivedCurrency: item.rowType === 'transfer' ? (item.toCurrency || item.fromCurrency || 'USD') : '',
    category: item.category || (item.rowType === 'transfer' ? 'Wallet Transfer' : ''),
    sender: item.rowType === 'transfer' ? state.data.wallets.find((w) => w.id === item.fromWalletId)?.name || '' : item.senderName || item.source || '',
    receiver: item.rowType === 'transfer' ? state.data.wallets.find((w) => w.id === item.toWalletId)?.name || '' : item.receiverName || '',
    wallet: item.rowType === 'transfer' ? `${item.fromWalletId} -> ${item.toWalletId}` : state.data.wallets.find((w) => w.id === item.walletId)?.name || '',
    location: item.location || '', date: item.date || '', time: item.time || '',
    reference: item.referenceNumber || '', description: item.description || '', notes: item.notes || ''
  }));
  const headers = ['id','type','amount','currency','amountReceived','receivedCurrency','category','sender','receiver','wallet','location','date','time','reference','description','notes'];
  const csv = [headers, ...rows.map((row) => headers.map((key) => row[key]))].map((line) => line.map(csvCell).join(',')).join('\r\n');
  downloadBlob('\ufeff' + csv, `ka-warqabe-${state.reportPeriod}-report-${start}-to-${end}.csv`, 'text/csv;charset=utf-8');
}

function exportReportXlsx() {
  const selectedTypes = [...document.querySelectorAll('[data-report-export]:checked')].map((input) => input.dataset.reportExport);
  if (!selectedTypes.length) {
    toast(state.language === 'so' ? 'Fadlan dooro ugu yaraan hal qayb.' : 'Select at least one report section.', 'error');
    return;
  }

  const { start, end } = selectedReportRange();
  const wallets = state.data.wallets || [];
  const transactions = (state.data.transactions || []).filter((item) => live(item) && String(item.date || '') >= start && String(item.date || '') <= end);
  const transfers = (state.data.transfers || []).filter((item) => live(item) && String(item.date || '') >= start && String(item.date || '') <= end);
  const walletNameById = (id) => wallets.find((wallet) => wallet.id === id)?.name || '';
  const income = transactions.filter((item) => item.type === 'income' && !item.isDebtRepayment);
  const expenses = transactions.filter((item) => item.type === 'expense' && !item.isDebtRepayment);
  const sumUSD = (items) => items.reduce((total, item) => total + baseUSD(item), 0);
  const totalIncome = sumUSD(income);
  const totalExpenses = sumUSD(expenses);
  const walletBalances = getWalletBalancesAtDate(state.data, end);
  const endingBalanceUSD = walletBalances.reduce((total, wallet) => total + n(wallet.balanceUSD), 0);
  const summaryRows = [
    ['Ka Warqabe - Financial Report'],
    ['Report period', state.reportPeriod],
    ['Start date', start],
    ['End date', end],
    ['Generated at', new Date().toLocaleString()],
    ['Reporting currency', 'USD equivalent'],
    [],
    ['Metric', 'Amount (USD equivalent)']
  ];
  if (selectedTypes.includes('income')) summaryRows.push(['Total income', totalIncome]);
  if (selectedTypes.includes('expenses')) summaryRows.push(['Total expenses', totalExpenses]);
  if (selectedTypes.includes('income') && selectedTypes.includes('expenses')) summaryRows.push(['Net savings', totalIncome - totalExpenses]);
  if (selectedTypes.includes('balance')) summaryRows.push(['Ending wallet balance', endingBalanceUSD]);
  const sheets = [{ name: 'Summary', currencyColumns: [1], rows: summaryRows }];

  if (selectedTypes.includes('income')) {
    sheets.push({
      name: 'Income', currencyColumns: [8, 10],
      rows: [
        ['Transaction ID', 'Date', 'Time', 'Category', 'Source', 'Sender', 'Receiver', 'Wallet', 'Amount', 'Currency', 'USD equivalent', 'Exchange rate (SOS per USD)', 'Reference', 'Location', 'Description', 'Notes'],
        ...income.map((item) => [item.id || '', item.date || '', item.time || '', item.category || '', item.source || '', item.senderName || '', item.receiverName || '', walletNameById(item.walletId), n(item.amount), item.currency || 'USD', baseUSD(item), item.currency === 'SOS' ? n(item.exchangeRate) : '', item.referenceNumber || '', item.location || '', item.description || '', item.notes || ''])
      ]
    });
  }

  if (selectedTypes.includes('expenses')) {
    sheets.push({
      name: 'Expenses', currencyColumns: [7, 9],
      rows: [
        ['Transaction ID', 'Date', 'Time', 'Category', 'Receiver', 'Sender', 'Wallet', 'Amount', 'Currency', 'USD equivalent', 'Exchange rate (SOS per USD)', 'Reference', 'Location', 'Description', 'Notes'],
        ...expenses.map((item) => [item.id || '', item.date || '', item.time || '', item.category || '', item.receiverName || '', item.senderName || item.source || '', walletNameById(item.walletId), n(item.amount), item.currency || 'USD', baseUSD(item), item.currency === 'SOS' ? n(item.exchangeRate) : '', item.referenceNumber || '', item.location || '', item.description || '', item.notes || ''])
      ]
    });
  }

  if (selectedTypes.includes('balance')) {
    const throughDateTransactions = (state.data.transactions || []).filter((item) => live(item) && String(item.date || '') <= end);
    const throughDateTransfers = (state.data.transfers || []).filter((item) => live(item) && String(item.date || '') <= end);
    const activeWallets = wallets.filter((wallet) => live(wallet));
    const balanceRows = activeWallets.map((wallet) => {
      const currency = wallet.currency || 'USD';
      const walletTransactions = throughDateTransactions.filter((item) => item.walletId === wallet.id);
      const walletTransfers = throughDateTransfers;
      const received = walletTransfers.filter((item) => item.toWalletId === wallet.id).reduce((total, item) => total + n(item.toAmount ?? item.amount), 0);
      const sent = walletTransfers.filter((item) => item.fromWalletId === wallet.id).reduce((total, item) => total + n(item.fromAmount ?? item.amount), 0);
      const incomeNative = walletTransactions.filter((item) => item.type === 'income').reduce((total, item) => total + n(item.amount), 0);
      const expenseNative = walletTransactions.filter((item) => item.type === 'expense').reduce((total, item) => total + n(item.amount), 0);
      const balance = walletBalances.find((item) => item.id === wallet.id) || { balance: 0, balanceUSD: 0 };
      return [wallet.name, currency, n(wallet.openingBalance), incomeNative, expenseNative, received, sent, n(balance.balance), n(balance.balanceUSD)];
    });
    sheets.push({
      name: 'Wallet Balances', currencyColumns: [2, 3, 4, 5, 6, 7, 8],
      rows: [
        ['Wallet', 'Currency', 'Opening balance (native)', 'All-time income (native)', 'All-time expenses (native)', 'Transfers received (native)', 'Transfers sent (native)', `Balance as of ${end} (native)`, 'Balance USD equivalent'],
        ...balanceRows,
        [],
        ['TOTAL USD EQUIVALENT', '', '', '', '', '', '', '', balanceRows.reduce((total, row) => total + n(row[8]), 0)]
      ]
    });
  }

  const filename = `ka-warqabe-${state.reportPeriod}-report-${start}-to-${end}.xlsx`;
  downloadXlsx(sheets, filename);
  toast(state.language === 'so' ? 'Warbixinta Excel waa la soo dejiyay.' : 'Excel report downloaded successfully.');
}

async function runTransactionImport() {
  const records = state.importPreview?.records || [];
  if (!records.length) {
    toast(state.language === 'so' ? 'Ma jiraan safaf sax ah oo la soo gelin karo.' : 'There are no valid rows to import.', 'error');
    return;
  }
  const defaultWalletId = document.getElementById('import-default-wallet')?.value || '';
  let imported = 0;
  let skipped = 0;
  const failures = [];
  const walletByName = new Map((state.data.wallets || []).map((wallet) => [String(wallet.name || '').trim().toLowerCase(), wallet]));
  for (const row of records) {
    const wallet = row.walletName
      ? walletByName.get(row.walletName.trim().toLowerCase())
      : state.data.wallets.find((item) => item.id === defaultWalletId);
    if (!wallet) { skipped += 1; failures.push(`${row.sourceSheet} row ${row.sourceRow}: choose a default wallet or map the wallet name.`); continue; }
    const currency = row.currency || wallet.currency || 'USD';
    if ((wallet.currency || 'USD') !== currency) { skipped += 1; failures.push(`${row.sourceSheet} row ${row.sourceRow}: ${wallet.name} uses ${wallet.currency || 'USD'}, but this row is ${currency}.`); continue; }
    const identitySource = [row.sourceSheet, row.sourceRow, row.type, row.date, row.amount, currency, wallet.id, row.referenceNumber || '', row.description || ''].join('|');
    let hashA = 2166136261;
    let hashB = 0x9e3779b9;
    for (let index = 0; index < identitySource.length; index += 1) {
      const code = identitySource.charCodeAt(index);
      hashA = Math.imul(hashA ^ code, 16777619) >>> 0;
      hashB = Math.imul(hashB ^ (code + index), 2246822519) >>> 0;
    }
    const importKey = `file-row-${hashA.toString(16).padStart(8,'0')}${hashB.toString(16).padStart(8,'0')}`;
    if ((state.data.transactions || []).some((item) => item.importKey === importKey)) { skipped += 1; continue; }
    try {
      await saveTransaction(state.user.uid, {
        type: row.type, amount: row.amount, currency, exchangeRate: n(row.exchangeRate) || (currency === 'SOS' ? n(state.data.profile.preferences?.sosPerUsd) || n(wallet.exchangeRate) || 10000 : 1),
        walletId: wallet.id, date: row.date, category: row.category, source: row.source,
        referenceNumber: row.referenceNumber, description: row.description, notes: row.notes, importKey
      });
      imported += 1;
    } catch (error) {
      skipped += 1;
      failures.push(`${row.sourceSheet} row ${row.sourceRow}: ${error?.message || 'Could not save row.'}`);
    }
  }
  await reloadData();
  state.importPreview = null;
  state.importFileName = '';
  renderApp();
  toast(state.language === 'so' ? `${imported} saf ayaa la soo geliyay; ${skipped} waa laga booday.` : `${imported} rows imported; ${skipped} skipped.`, skipped && !imported ? 'error' : 'success');
  if (failures.length) console.warn('[Import] Skipped rows:', failures);
}

function exportStatementXlsx() {
  const month = state.statementMonth || toISODate().slice(0,7);
  const [year, monthNumber] = month.split('-').map(Number);
  if (!Number.isInteger(year) || monthNumber < 1 || monthNumber > 12) {
    toast(state.language === 'so' ? 'Dooro bil sax ah.' : 'Choose a valid month.', 'error');
    return;
  }
  const start = `${month}-01`;
  const end = toISODate(new Date(year, monthNumber, 0));
  const monthly = rangeTotals(state.data, start, end);
  const balances = getWalletBalancesAtDate(state.data, end);
  const rows = transactionRows({ transactions: monthly.transactions, transfers: (state.data.transfers || []).filter((item) => live(item) && item.date >= start && item.date <= end) });
  const profile = state.data.profile || {};
  const sheets = [
    { name: 'Statement', currencyColumns: [1], rows: [
      ['Monthly Financial Statement'], ['Account holder', profile.fullName || ''], ['Email / Phone', profile.email || profile.phone || ''], ['Period', month], ['Start date', start], ['End date', end], ['Reporting currency', 'USD equivalent'], [],
      ['Metric', 'Amount (USD equivalent)'], ['Income', monthly.income], ['Expenses', monthly.expenses], ['Net savings', monthly.savings], ['Ending wallet balance', balances.reduce((total, wallet) => total + n(wallet.balanceUSD), 0)]
    ]},
    { name: 'Transactions', currencyColumns: [4, 6], rows: [
      ['Date', 'Time', 'Type', 'Description', 'Amount', 'Currency', 'USD equivalent', 'Wallet / Transfer', 'Reference', 'Notes'],
      ...rows.map((item) => {
        const transfer = item.rowType === 'transfer';
        const currency = transfer ? (item.fromCurrency || 'USD') : (item.currency || 'USD');
        const amount = transfer ? n(item.fromAmount ?? item.amount) : n(item.amount);
        const usd = transfer ? (currency === 'SOS' ? amount / Math.max(0.000001, n(item.fromExchangeRate) || n(state.data.profile.preferences?.sosPerUsd) || 10000) : amount) : baseUSD(item);
        const wallet = transfer ? `${walletNameForSearch(state.data,item.fromWalletId)} -> ${walletNameForSearch(state.data,item.toWalletId)}` : walletNameForSearch(state.data,item.walletId);
        return [item.date || '', item.time || '', item.type || '', item.description || item.category || '', amount, currency, usd, wallet, item.referenceNumber || '', item.notes || ''];
      })
    ]},
    { name: 'Wallet Balances', currencyColumns: [2, 3], rows: [
      ['Wallet', 'Currency', 'Ending balance (native)', 'Ending balance (USD equivalent)'],
      ...balances.map((item) => [item.name, item.currency, n(item.balance), n(item.balanceUSD)])
    ]}
  ];
  downloadXlsx(sheets, `ka-warqabe-monthly-statement-${month}.xlsx`);
  toast(state.language === 'so' ? 'Warbixinta bisha Excel waa la soo dejiyay.' : 'Monthly statement Excel downloaded.');
}

function jsonSafe(value) {
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (value && typeof value === 'object') {
    if (typeof value.toDate === 'function') return value.toDate().toISOString();
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonSafe(item)]));
  }
  return value;
}
function exportBackup() {
  const backup = { app: 'Ka Warqabe', version: 1, exportedAt: new Date().toISOString(), data: jsonSafe(state.data) };
  downloadBlob(JSON.stringify(backup, null, 2), `ka-warqabe-backup-${toISODate()}.json`, 'application/json');
  toast(t(state.language,'backupExported'));
}
function downloadBlob(content, filename, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}

async function handlePageChange(page) {
  if (!['dashboard','income','expenses','transfers','transactions','wallets','budgets','debts','recurring','reminders','reconcile','reports','statements','import','analytics','notifications','settings','profile'].includes(page)) return;
  state.page = page;
  if (page !== 'import') { state.importPreview = null; state.importFileName = ''; }
  state.quickOpen = false;
  state.headerMenuOpen = false;
  state.notificationsOpen = false;
  state.moreOpen = false;
  renderApp();
  if (page === 'reports' && state.reportPeriod === 'monthly' && state.reportDate.slice(0, 7) === toISODate().slice(0, 7)) {
    const key = `report-ready-${toISODate().slice(0, 7)}`;
    if (!(state.data.notifications || []).some((item) => item.key === key)) {
      try {
        await addNotification(state.user.uid, { key, title: t(state.language, 'reportReady'), message: state.reportDate.slice(0, 7), kind: 'info' });
        state.data = await loadAll(state.user.uid);
        state.lastSyncedAt = Date.now();
        await saveOfflineSnapshot(state.user.uid, state.data, state.lastSyncedAt);
        if (state.page === 'reports') renderApp();
      } catch (error) { toast(authMessage(error), 'error'); }
    }
  }
}


function confirmDialog(message, title = '') {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-backdrop confirmation-backdrop';
    overlay.innerHTML = `<section class="confirmation-card" role="dialog" aria-modal="true"><div class="confirm-icon">${icon('question-circle')}</div><h3>${esc(title || (state.language === 'so' ? 'Xaqiiji' : 'Please confirm'))}</h3><p>${esc(message)}</p><div class="confirmation-actions"><button class="btn secondary" type="button" data-confirm="no">${esc(t(state.language,'cancel'))}</button><button class="btn danger" type="button" data-confirm="yes">${esc(t(state.language,'confirm') || (state.language === 'so' ? 'Haa, sii wad' : 'Continue'))}</button></div></section>`;
    const finish = (value) => { overlay.remove(); resolve(value); };
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) finish(false);
      const button = event.target.closest('[data-confirm]');
      if (button) finish(button.dataset.confirm === 'yes');
    });
    document.body.appendChild(overlay);
    overlay.querySelector('[data-confirm="no"]')?.focus();
  });
}

async function handleClick(event) {
  const pageButton = event.target.closest('[data-page]');
  if (pageButton) {
    pageButton.classList.add('is-loading');
    pageButton.setAttribute('aria-busy', 'true');
    try { await handlePageChange(pageButton.dataset.page); }
    finally { pageButton.classList.remove('is-loading'); pageButton.removeAttribute('aria-busy'); }
    return;
  }
  const actionButton = event.target.closest('[data-action]');
  if (!actionButton) {
    if (event.target.id === 'modal-backdrop') closeModal();
    if (event.target.id === 'account-switcher-backdrop') { state.switcherOpen = false; renderApp(); }
    return;
  }
  const action = actionButton.dataset.action;
  const id = actionButton.dataset.id;
  const immediateActions = new Set(['open-modal', 'close-modal', 'switch-auth', 'forgot-password', 'back-to-login', 'language-toggle', 'toggle-password', 'quick-toggle', 'more-pages', 'quick-income', 'quick-expense', 'quick-transfer', 'theme-toggle', 'language-toggle-app', 'refresh-data', 'install-app', 'toggle-header-menu', 'toggle-notifications', 'close-notifications', 'switch-account', 'close-switcher', 'add-device-account']);
  const shouldAnimate = !immediateActions.has(action);
  const blockedOfflineActions = new Set(['open-modal','delete-transaction','delete-transfer','archive-wallet','delete-budget','delete-debt','reset-data','save-spending-targets','restore-backup','mark-read','edit-transaction','edit-transfer','edit-wallet','edit-budget','edit-debt','pay-debt','toggle-recurring','delete-recurring','edit-recurring','edit-bill','mark-bill-paid','snooze-bill','run-transaction-import','save-exchange-rate','remove-receipt']);
  if (state.offline && blockedOfflineActions.has(action)) { toast(state.language === 'so' ? 'Offline: xogta waa la akhrin karaa oo keliya. Ku xir internet-ka si aad wax u beddesho.' : 'Offline: data is read-only. Reconnect to make changes.', 'error'); return; }
  if (action === 'open-modal' && state.offline) { toast(state.language === 'so' ? 'Offline: kuma dari kartid diiwaanno cusub.' : 'Offline: you cannot add or edit records.', 'error'); return; }
  const wasDisabled = actionButton.disabled;
  if (shouldAnimate) {
    actionButton.classList.add('is-loading');
    actionButton.setAttribute('aria-busy', 'true');
    actionButton.disabled = true;
  }
  try {
    switch (action) {
      case 'open-modal': openModal(actionButton.dataset.kind, id || null); break;
      case 'close-modal': closeModal(); break;
      case 'switch-auth': state.authMode = state.authMode === 'login' ? 'register' : 'login'; state.registerStage = 'details'; state.registration = null; renderAuth(); break;
      case 'forgot-password': state.authMode = 'recover'; state.registration = null; renderAuth(); break;
      case 'back-to-login': state.authMode = 'login'; state.registerStage = 'details'; state.registration = null; renderAuth(); break;
      case 'language-toggle': { const form = root.querySelector('.auth-form'); const values = form ? Object.fromEntries([...form.elements].filter((field) => field.name).map((field) => [field.name, field.type === 'checkbox' ? (field.checked ? 'on' : '') : field.value])) : null; state.language = state.language === 'so' ? 'en' : 'so'; renderAuth(values); break; }
      case 'toggle-password': {
        const input = document.getElementById(actionButton.dataset.target);
        if (input) { input.type = input.type === 'password' ? 'text' : 'password'; actionButton.innerHTML = `${icon(input.type === 'password' ? 'eye' : 'eye-slash')}`; }
        break;
      }
      case 'quick-toggle': state.quickOpen = !state.quickOpen; renderApp(); break;
      case 'more-pages': state.moreOpen = !state.moreOpen; state.quickOpen = false; renderApp(); break;
      case 'toggle-header-menu': state.headerMenuOpen = !state.headerMenuOpen; state.notificationsOpen = false; renderApp(); break;
      case 'toggle-notifications': state.notificationsOpen = !state.notificationsOpen; state.headerMenuOpen = false; renderApp(); break;
      case 'close-notifications': state.notificationsOpen = false; renderApp(); break;
      case 'switch-account': state.headerMenuOpen = false; state.notificationsOpen = false; state.switcherOpen = true; renderApp(); break;
      case 'close-switcher': state.switcherOpen = false; renderApp(); break;
      case 'switch-device-account': {
        const appName = actionButton.dataset.appName;
        if (!appName) throw new Error('This device account is missing its saved sign-in session. Add it again with your password.');
        state.switcherOpen = false; state.headerMenuOpen = false; state.notificationsOpen = false;
        state.user = null; state.data = null; state.initializedUid = null; state.loading = false;
        loadingScreen(state.language === 'so' ? 'Akoonka waa la beddelayaa...' : 'Switching account...');
        activateSavedAccount(appName);
        break;
      }
      case 'remove-profile-photo': {
        await removeDeviceAvatar(state.user.uid);
        await loadLocalAvatar(state.user.uid);
        renderApp();
        toast(state.language === 'so' ? 'Sawirka qalabka waa laga saaray.' : 'Device profile photo removed.');
        break;
      }
      case 'add-device-account': {
        state.switcherOpen = false; state.headerMenuOpen = false; state.notificationsOpen = false;
        state.user = null; state.data = null; state.initializedUid = null; state.loading = false; state.authMode = 'login';
        await prepareAddAccountLogin();
        renderAuth();
        break;
      }
      case 'quick-income': openModal('income'); state.quickOpen = false; break;
      case 'quick-expense': openModal('expense'); state.quickOpen = false; break;
      case 'quick-transfer': openModal('transfer'); state.quickOpen = false; break;
      case 'refresh-data': {
        if (!navigator.onLine) { toast(state.language === 'so' ? 'Internet ma jiro. Xogtii ugu dambeysay ayaa muuqata.' : 'You are offline. Showing the last synced data.', 'error'); break; }
        await reloadData(); toast(state.language === 'so' ? 'Xogta waa la cusboonaysiiyay.' : 'Data refreshed.'); break;
      }
      case 'install-app': {
        if (deferredInstallPrompt) {
          await deferredInstallPrompt.prompt();
          const choice = await deferredInstallPrompt.userChoice;
          deferredInstallPrompt = null;
          toast(choice?.outcome === 'accepted' ? (state.language === 'so' ? 'App-ka waa la rakibay.' : 'App installed.') : (state.language === 'so' ? 'Rakibidda waa la baajiyay.' : 'Installation dismissed.'));
        } else if (window.matchMedia?.('(display-mode: standalone)').matches) {
          toast(state.language === 'so' ? 'App-kan hore ayuu u rakiban yahay.' : 'This app is already installed.');
        } else {
          toast(state.language === 'so' ? 'Chrome: fur menu-ga oo dooro Install app ama Add to Home screen.' : 'Open the browser menu and choose Install app or Add to Home screen.', 'error');
        }
        break;
      }
      case 'theme-toggle': {
        // Theme changes are immediate: no spinner, network reload or page-level wait.
        state.theme = state.theme === 'dark' ? 'light' : 'dark';
        setTheme(state.theme);
        localStorage.setItem('kw-theme', state.theme);
        state.data.profile.preferences = { ...(state.data.profile.preferences || {}), theme: state.theme };
        renderApp();
        savePreferences(state.user.uid, { ...state.data.profile.preferences }).catch((error) => {
          console.warn('[Theme] Preference could not be synced yet.', error);
        });
        break;
      }
      case 'language-toggle-app': {
        state.language = state.language === 'so' ? 'en' : 'so';
        await savePreferences(state.user.uid, { ...(state.data.profile.preferences || {}), language: state.language });
        await reloadData(); break;
      }
      case 'firebase-signout':
        if (!await confirmDialog(state.language === 'so' ? 'Ma rabtaa inaad akoonkan ka baxdo qalabkan?' : 'Sign out of this account on this device?', state.language === 'so' ? 'Ka bax akoonka' : 'Sign out')) break;
        await clearOfflineSnapshot(state.user.uid);
        removeDeviceAccount(state.user.uid);
        state.user = null; state.data = null; state.initializedUid = null; state.localAvatarUrl && URL.revokeObjectURL(state.localAvatarUrl); state.localAvatarUrl = null;
        await logoutFromFirebase(); break;
      case 'retry-load': await enterApp(getCurrentUser()); break;
      case 'edit-transaction': {
        const item = state.data.transactions.find((x) => x.id === id);
        if (item) openModal(item.type, id); break;
      }
      case 'delete-transaction':
        if (await confirmDialog(t(state.language,'confirmDelete'), t(state.language,'delete'))) { await deleteTransaction(state.user.uid, id); await refreshAfterMutation(t(state.language,'deleted')); }
        break;
      case 'edit-transfer': openModal('transfer', id); break;
      case 'delete-transfer':
        if (await confirmDialog(t(state.language,'confirmDelete'), t(state.language,'delete'))) { await deleteTransfer(state.user.uid, id); await refreshAfterMutation(t(state.language,'deleted')); }
        break;
      case 'edit-wallet': openModal('wallet', id); break;
      case 'wallet-history': state.filters = { ...state.filters, wallet: id }; state.page = 'transactions'; renderApp(); break;
      case 'reconcile-wallet': openModal('reconcile-wallet', id); break;
      case 'archive-wallet': {
        const used = state.data.transactions.some((x) => x.walletId === id && x.status !== 'deleted') || state.data.transfers.some((x) => (x.fromWalletId === id || x.toWalletId === id) && x.status !== 'deleted');
        if (used) { toast(state.language === 'so' ? 'Wallet-kan wuxuu leeyahay taariikh maaliyadeed. Hay si diiwaannadaadu u badbaadaan.' : 'This wallet has financial history. Keep it to preserve your records.', 'error'); break; }
        if (await confirmDialog(t(state.language,'confirmArchive'), t(state.language,'archive'))) { await archiveWallet(state.user.uid, id); await refreshAfterMutation(t(state.language,'deleted')); }
        break;
      }
      case 'save-spending-targets': {
        const readTarget = (fieldId) => {
          const raw = document.getElementById(fieldId)?.value ?? '';
          const value = raw === '' ? 0 : Number(raw);
          if (!Number.isFinite(value) || value < 0 || value > 100000000) throw new Error(state.language === 'so' ? 'Geli xaddi sax ah oo aan tabanayn.' : 'Enter a valid non-negative amount.');
          return Math.round(value * 100) / 100;
        };
        const preferences = {
          ...(state.data.profile.preferences || {}),
          spendingTargets: {
            dailyMax: readTarget('target-daily-max'),
            weeklyMax: readTarget('target-weekly-max'),
            monthlyMax: readTarget('target-monthly-max'),
            monthlySavingsMin: readTarget('target-monthly-savings')
          }
        };
        await savePreferences(state.user.uid, preferences);
        await reloadData();
        toast(state.language === 'so' ? 'Xuduudaha kharashka iyo kaydka waa la kaydiyay.' : 'Spending limits and savings target saved.');
        break;
      }
      case 'edit-recurring': openModal('recurring', id); break;
      case 'toggle-recurring': {
        const item = state.data.recurringTransactions.find((entry) => entry.id === id);
        if (item) { await saveRecurringTransaction(state.user.uid, { ...item, status: item.status === 'paused' ? 'active' : 'paused' }, id); await refreshAfterMutation(t(state.language,'saved')); }
        break;
      }
      case 'delete-recurring': if (await confirmDialog(t(state.language,'confirmDelete'), t(state.language,'delete'))) { await deleteRecurringTransaction(state.user.uid,id); await refreshAfterMutation(t(state.language,'deleted')); } break;
      case 'edit-bill': openModal('bill', id); break;
      case 'mark-bill-paid': {
        const bill = state.data.billReminders.find((item) => item.id === id);
        if (bill && await confirmDialog(state.language === 'so' ? `Ma calaamadaynaysaa in ${bill.name} la bixiyay${bill.walletId && bill.amount > 0 ? ', kharashna ma laga diiwaangelinayaa wallet-ka?' : '?'} ` : `Mark ${bill.name} as paid${bill.walletId && bill.amount > 0 ? ' and record an expense from its selected wallet?' : '?'} `, state.language === 'so' ? 'Biil la bixiyay' : 'Mark bill paid')) {
          await markBillPaid(state.user.uid, id, toISODate());
          await refreshAfterMutation(t(state.language,'saved'));
        }
        break;
      }
      case 'snooze-bill': await snoozeBill(state.user.uid,id,1); await refreshAfterMutation(state.language==='so'?'Biilka hal maalin ayaa dib loo dhigay.':'Bill reminder snoozed for one day.'); break;
      case 'remove-receipt': if (await confirmDialog('Remove the receipt attachment?', 'Remove receipt')) { await removeTransactionReceipt(state.user.uid,id); closeModal(); await refreshAfterMutation('Receipt removed.'); } break;
      case 'view-receipt': { const item = state.data.transactions.find((entry)=>entry.id===id); if (item?.receipt?.url) window.open(item.receipt.url,'_blank','noopener'); break; }
      case 'save-exchange-rate': {
        const rate = Number(document.getElementById('setting-sos-rate')?.value);
        if (!(rate > 0) || !Number.isFinite(rate)) throw new Error('Enter a positive SOS per USD exchange rate.');
        await savePreferences(state.user.uid, { ...(state.data.profile.preferences || {}), sosPerUsd: rate });
        await reloadData(); toast('Exchange rate saved. Historical transaction rates are unchanged.'); break;
      }
      case 'run-transaction-import': await runTransactionImport(); break;
      case 'export-statement-xlsx': exportStatementXlsx(); break;
      case 'edit-budget': openModal('budget', id); break;
      case 'delete-budget': if (await confirmDialog(t(state.language,'confirmDelete'), t(state.language,'delete'))) { await deleteBudget(state.user.uid, id); await refreshAfterMutation(t(state.language,'deleted')); } break;
      case 'edit-debt': openModal('debt', id); break;
      case 'pay-debt': openModal('debt-payment', id); break;
      case 'mark-read': await markNotificationRead(state.user.uid, id); await reloadData(); break;
      case 'export-csv': exportCsv(); break;
      case 'export-type-csv': exportIncomeExpenseCsv(actionButton.dataset.exportType); break;
      case 'export-type-xlsx': exportIncomeExpenseXlsx(actionButton.dataset.exportType); break;
      case 'export-report-csv': exportReportCsv(); break;
      case 'export-report-xlsx': exportReportXlsx(); break;
      case 'export-backup': exportBackup(); break;
      case 'print-report': window.print(); break;
      case 'clear-filters': state.filters = {}; state.search = ''; state.pageSearch = ''; renderPageContent(); break;
      case 'reset-data':
        if (await confirmDialog(t(state.language,'confirmReset'), t(state.language,'resetData'))) { await resetFinancialData(state.user.uid); await refreshAfterMutation(t(state.language,'deleted')); }
        break;
      default: break;
    }
  } catch (error) {
    toast(authMessage(error), 'error');
  } finally {
    if (shouldAnimate) {
      actionButton.classList.remove('is-loading');
      actionButton.removeAttribute('aria-busy');
      if (actionButton.isConnected) actionButton.disabled = wasDisabled;
    }
  }
}

document.addEventListener('click', handleClick);

async function notifyOnce(key, title, message, kind = 'warning') {
  if ((state.data.notifications || []).some((item) => item.key === key)) return;
  await addNotification(state.user.uid, { key, title, message, kind });
}

async function checkLowWalletAlert(walletId, date = toISODate()) {
  const month = String(date || toISODate()).slice(0, 7);
  const wallet = getWalletSummaries(state.data).find((item) => item.id === walletId);
  if (wallet && wallet.balance <= 10) {
    await notifyOnce(`low-wallet-${wallet.id}-${month}`, t(state.language, 'lowWalletBalance'), `${wallet.name}: ${money(wallet.balance, 'USD')} remaining.`, 'warning');
  }
}

async function checkExpenseAlerts(values, transactionId) {
  const month = String(values.date || toISODate()).slice(0, 7);
  const amount = Number(values.amount || 0);
  if (amount >= 100 && transactionId) {
    await notifyOnce(`large-expense-${transactionId}`, t(state.language, 'largeExpense'), `${amount.toFixed(2)} USD · ${values.category || 'Expense'}`, 'warning');
  }
  await checkLowWalletAlert(values.walletId, values.date);
  for (const budget of state.data.budgets.filter((item) => item.month === month && item.category === values.category)) {
    const status = budgetStatus(state.data, budget);
    if (status.exceeded) await notifyOnce(`budget-over-${budget.id}-${month}`, t(state.language, 'budgetExceeded'), `${budget.category}: ${money(status.spent, 'USD')} / ${money(status.limit, 'USD')}.`, 'warning');
    else if (status.warning) await notifyOnce(`budget-80-${budget.id}-${month}`, t(state.language, 'budgetWarning'), `${budget.category}: ${Math.round(status.percent)}% used.`, 'warning');
  }
  await reloadData();
}

async function safeNotification(notification) {
  try { await addNotification(state.user.uid, notification); }
  catch (error) { toast(state.language === 'so' ? 'Diiwaanka waa la kaydiyay, balse ogeysiiska lama kaydin.' : 'The record was saved, but its notification could not be saved.', 'error'); }
}

async function handleModalSubmit(form, event) {
  event.preventDefault();
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.classList.add('is-loading');
  button.setAttribute('aria-busy', 'true');
  const kind = form.dataset.kind;
  const id = form.dataset.id || null;
  const values = Object.fromEntries(new FormData(form).entries());
  let savedSuccessfully = false;
  try {
    if (kind === 'income' || kind === 'expense') {
      const savedTransactionId = await saveTransaction(state.user.uid, { ...values, type: kind }, id);
      form.dataset.savedTransactionId = savedTransactionId;
      const receiptFile = form.querySelector('input[name="receiptFile"]')?.files?.[0];
      if (receiptFile) { try { await attachTransactionReceipt(state.user.uid, savedTransactionId, receiptFile); } catch (receiptError) { toast(`${state.language === 'so' ? 'Macaamilka waa la kaydiyay, balse rasiidka lama gelin:' : 'Transaction saved, but the receipt could not be uploaded:'} ${authMessage(receiptError)}`, 'error'); } }
      await safeNotification({ title: kind === 'income' ? t(state.language, 'incomeSaved') : t(state.language, 'expenseSaved'), message: `${values.amount} USD · ${values.category || ''}`, kind: 'success' });
    } else if (kind === 'transfer') {
      await saveTransfer(state.user.uid, values, id);
      await safeNotification({ title: t(state.language, 'transferSaved'), message: `${values.amount} USD wallet transfer`, kind: 'success' });
    } else if (kind === 'wallet') {
      await saveWallet(state.user.uid, values, id);
    } else if (kind === 'reconcile-wallet') {
      const summary = getWalletSummaries(state.data).find((item) => item.id === id);
      if (!summary) throw new Error(t(state.language,'walletNotFound'));
      await saveWalletReconciliation(state.user.uid, { walletId: id, ledgerBalance: summary.balance, actualBalance: values.actualBalance, date: values.date, notes: values.notes });
    } else if (kind === 'recurring') {
      await saveRecurringTransaction(state.user.uid, values, id);
    } else if (kind === 'bill') {
      await saveBillReminder(state.user.uid, values, id);
    } else if (kind === 'budget') {
      await saveBudget(state.user.uid, values, id);
    } else if (kind === 'debt') {
      await saveDebt(state.user.uid, values, id);
    } else if (kind === 'debt-payment') {
      await payDebt(state.user.uid, id, values);
      await safeNotification({ title: state.language === 'so' ? 'Lacag-bixinta deynta waa la kaydiyay' : 'Debt payment saved', message: `${values.amount} ${state.data.debts.find((item) => item.id === id)?.currency || 'USD'}`, kind: 'success' });
    } else if (kind === 'profile') {
      const phoneChanged = String(values.phone || '').trim() !== String(state.data.profile.phone || '').trim();
      try { await savePhoneLoginNumber(values.phone || ''); }
      catch (phoneError) {
        if (phoneError?.code === 'functions/already-exists') throw new Error(state.language === 'so' ? 'Lambarkan akoon kale ayaa isticmaalaya.' : 'This phone number is already used by another account.');
        if (!['functions/not-found','functions/unavailable','functions/failed-precondition','functions/internal'].includes(phoneError?.code)) throw phoneError;
        if (phoneChanged) toast(state.language === 'so' ? 'Phone Login Function lama deploy-gareyn; telefoonka waxaa loo kaydinayaa xiriir ahaan.' : 'Phone Login Function is not deployed; the phone will be saved as contact information only.', 'error');
      }
      await saveProfile(state.user.uid, values);
      if (getCurrentUser()) {
        await updateProfile(getCurrentUser(), { displayName: values.fullName.trim() });
      }
    } else if (kind === 'change-password') {
      if (!inspectPassword(values.newPassword).valid) throw new Error(state.language === 'so'
        ? 'Password-ka cusub waa inuu ugu yaraan 8 xaraf ahaadaa, kuna jiraa xaraf weyn, xaraf yar iyo lambar.'
        : 'New password must be at least 8 characters and include uppercase, lowercase and a number.');
      if (values.newPassword !== values.confirmPassword) throw new Error(state.language === 'so' ? 'Password-yadu isma laha.' : 'Passwords do not match.');
      await changePasswordWithCurrent(getCurrentUser()?.email || state.data.profile.email || state.data.profile.phone, values.currentPassword, values.newPassword);
    }
    savedSuccessfully = true;
    closeModal();
    try { await refreshAfterMutation(t(state.language,'saved')); }
    catch { toast(state.language === 'so' ? 'Waa la kaydiyay, balse xogta dib looma soo cusboonaysiin. Dib u fur app-ka.' : 'Saved, but the latest data could not be reloaded. Refresh the app.', 'error'); return; }
    try {
      if (kind === 'expense') await checkExpenseAlerts(values, form.dataset.savedTransactionId || id);
      else if (kind === 'transfer') { await checkLowWalletAlert(values.fromWalletId, values.date); await reloadData(); }
      else if (kind === 'debt-payment') { const debt = state.data.debts.find((item) => item.id === id); if (debt?.direction === 'i_owe') { await checkLowWalletAlert(values.walletId, values.date); await reloadData(); } }
    } catch { toast(state.language === 'so' ? 'Diiwaanka waa la kaydiyay, balse ogeysiisyada lama cusboonaysiin.' : 'The record was saved, but alerts could not be updated.', 'error'); }
  } catch (error) {
    if (savedSuccessfully) { toast(authMessage(error), 'error'); return; }
    if (['income', 'expense', 'transfer', 'debt-payment'].includes(kind)) {
      try {
        await addNotification(state.user.uid, {
          title: state.language === 'so' ? 'Kaydinta macaamilka way fashilantay' : 'Transaction saving failed',
          message: authMessage(error), kind: 'warning'
        });
        state.data = await loadAll(state.user.uid);
      } catch { /* A network or permission failure can also prevent saving the alert. */ }
    }
    modalError(authMessage(error));
    button.disabled = false;
    button.classList.remove('is-loading');
    button.removeAttribute('aria-busy');
  }
}

document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  if (state.offline && ['app-modal-form'].includes(form.id)) {
    event.preventDefault();
    toast(state.language === 'so' ? 'Offline: dib ugu xir internet-ka si aad u kaydiso.' : 'Offline: reconnect to save changes.', 'error');
    return;
  }
  const submitIndicator = form.querySelector('button[type="submit"]');
  if (submitIndicator) {
    submitIndicator.classList.add('is-loading');
    submitIndicator.setAttribute('aria-busy', 'true');
  }
  try {
    if (form.id === 'login-form') {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(form).entries());
      const submit = form.querySelector('button[type="submit"]');
      if (submit) submit.disabled = true;
      await loginWithIdentifier(values.identifier, values.password);
    } else if (form.id === 'register-form') {
      event.preventDefault();
      if (state.authBusy) return;
      const values = Object.fromEntries(new FormData(form).entries());
      const quality = inspectPassword(values.password);
      if (!quality.valid) throw new Error(state.language === 'so'
        ? 'Password-ku ha ahaado ugu yaraan 8 xaraf, kuna jira xaraf weyn, xaraf yar iyo lambar.'
        : 'Password must be at least 8 characters and include uppercase, lowercase and a number.');
      if (values.password !== values.confirmPassword) throw new Error(state.language === 'so' ? 'Password-yadu isma laha.' : 'Passwords do not match.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(values.email || '').trim())) throw new Error(state.language === 'so' ? 'Geli email sax ah.' : 'Enter a valid email address.');
      if (String(values.phone || '').trim() && !validatePhone(values.phone)) throw new Error(state.language === 'so' ? 'Geli telefoon sax ah, tusaale 0617125558.' : 'Enter a valid phone number, for example 0617125558.');
      if (!String(values.fullName || '').trim()) throw new Error(state.language === 'so' ? 'Geli magacaaga.' : 'Enter your full name.');
      state.registration = { fullName: String(values.fullName).trim(), phone: String(values.phone || '').trim(), email: String(values.email).trim().toLowerCase() };
      state.authBusy = true;
      const registerButton = form.querySelector('#register-submit');
      if (registerButton) registerButton.disabled = true;
      try {
        const user = await registerWithEmail({ email: state.registration.email, password: values.password, fullName: state.registration.fullName });
        await enterApp(user);
        if (state.registration.phone) {
          try { await savePhoneLoginNumber(state.registration.phone); }
          catch (phoneError) {
            console.warn('[Finance] Phone login alias is not active yet:', phoneError);
            toast(state.language === 'so' ? 'Akoonka waa la sameeyay. Email-ka ku gal; Phone Login wuxuu shaqaynayaa marka Cloud Function la deploy-gareeyo.' : 'Account created. Use email to sign in until the Phone Login Cloud Function is deployed.', 'error');
          }
          try { state.data = await loadAll(user.uid); await saveOfflineSnapshot(user.uid, state.data, Date.now()); renderApp(); } catch { /* profile is already available */ }
        }
        state.registration = null;
      } catch (error) {
        if (getCurrentUser() && state.initializedUid !== getCurrentUser().uid) {
          try { await logoutFromFirebase(); } catch { /* best effort cleanup */ }
        }
        throw error;
      } finally {
        state.authBusy = false;
      }
    } else if (form.id === 'recover-email-form') {
      event.preventDefault();
      const { email } = Object.fromEntries(new FormData(form).entries());
      await requestPasswordReset(email);
      toast(state.language === 'so' ? 'Password reset link ayaa email-kaaga loo diray.' : 'Password reset link sent to your email.');
      state.authMode = 'login';
      renderAuth();
    } else if (form.id === 'app-modal-form') {
      await handleModalSubmit(form, event);
    }
  } catch (error) {
    renderAuthError(authMessage(error));
    const submit = form.querySelector('button[type="submit"]');
    if (submit) { submit.disabled = false; submit.classList.remove('is-loading'); submit.removeAttribute('aria-busy'); }
  }
});

// Keep searches, filters and reports reactive without unnecessary full-shell rerenders.
document.addEventListener('input', (event) => {
  const target = event.target;
  if (target.closest('#register-form')) {
    updateRegistrationFeedback();
  }
  if (target.id === 'transaction-search') {
    state.search = target.value; renderPageContent('transaction-search');
  } else if (target.id === 'page-search') {
    state.pageSearch = target.value; renderPageContent('page-search');
  }
});
document.addEventListener('change', async (event) => {
  const target = event.target;
  try {
    if (target.id === 'tx-type') { state.filters.type = target.value; renderPageContent(); }
    else if (target.id === 'tx-wallet') { state.filters.wallet = target.value; renderPageContent(); }
    else if (target.id === 'tx-category') { state.filters.category = target.value; renderPageContent(); }
    else if (target.id === 'tx-month') { state.filters.month = target.value; renderPageContent(); }
    else if (target.id === 'tx-year') { state.filters.year = target.value; renderPageContent(); }
    else if (target.id === 'tx-from') { state.filters.from = target.value; renderPageContent(); }
    else if (target.id === 'tx-to') { state.filters.to = target.value; renderPageContent(); }
    else if (target.id === 'report-period') { state.reportPeriod = target.value; renderPageContent(); }
    else if (target.id === 'report-date') { state.reportDate = target.value; renderPageContent(); }
    else if (target.id === 'setting-language') {
      state.language = target.value;
      await savePreferences(state.user.uid, { ...(state.data.profile.preferences || {}), language: state.language });
      await reloadData();
    } else if (target.id === 'setting-theme') {
      state.theme = target.value; localStorage.setItem('kw-theme', state.theme); setTheme(state.theme);
      await savePreferences(state.user.uid, { ...(state.data.profile.preferences || {}), theme: state.theme });
      await reloadData();
    } else if (target.id === 'setting-currency') {
      await savePreferences(state.user.uid, { ...(state.data.profile.preferences || {}), currency: target.value }); await reloadData();
    } else if (target.id === 'setting-default-wallet') {
      await savePreferences(state.user.uid, { ...(state.data.profile.preferences || {}), defaultWalletId: target.value });
      await reloadData(); toast(t(state.language, 'saved'));
    } else if (target.id === 'profile-photo-file' && target.files?.[0]) {
      const file = target.files[0];
      try {
        await saveDeviceAvatar(state.user.uid, file);
        await loadLocalAvatar(state.user.uid);
        renderApp();
        toast(state.language === 'so' ? 'Sawirka profile-ka qalabkan ayaa lagu kaydiyay oo keliya.' : 'Profile photo saved on this device only.');
      } finally { target.value = ''; }
    } else if (target.id === 'statement-month') {
      state.statementMonth = target.value || toISODate().slice(0,7); renderPageContent('statement-month');
    } else if (target.id === 'transaction-import-file' && target.files?.[0]) {
      const file = target.files[0];
      const parsedSheets = await parseImportFile(file);
      state.importPreview = mapImportRows(parsedSheets);
      state.importFileName = file.name;
      renderPageContent();
      toast(`${state.importPreview.records.length} valid rows found. Review before importing.`);
    } else if (target.id === 'backup-file' && target.files?.[0]) {
      const file = target.files[0];
      if (!await confirmDialog(state.language === 'so' ? 'Ma rabtaa inaad kaydkan ku soo celiso akoonkan? Diiwaannada leh ID isku mid ah waa la beddeli doonaa.' : 'Import this backup into the current account? Existing documents with the same IDs will be overwritten.', state.language === 'so' ? 'Soo celi kaydka' : 'Restore backup')) { target.value = ''; return; }
      const parsed = JSON.parse(await file.text());
      await restoreBackup(state.user.uid, parsed);
      target.value = '';
      await refreshAfterMutation(t(state.language,'backupRestored'));
    }
  } catch (error) { toast(authMessage(error), 'error'); }
});

watchAuth((user) => {
  try {
    if (state.authBusy) return;
    if (user) {
      if (state.initializedUid !== user.uid && !state.loading) void enterApp(user);
    } else {
      state.user = null; state.data = null; state.initializedUid = null; state.loading = false;
      renderAuth();
    }
  } catch (error) {
    console.error('[Ka Warqabe] Authentication screen failed to render:', error);
    root.innerHTML = `<div class="connection-error-screen"><div class="connection-error-card"><h2>App-ka lama furi karin</h2><p>Refresh garee bogga. Haddii qaladku sii jiro, hubi in faylasha patch-ka lagu beddelay folder-ka saxda ah.</p><p class="form-hint">${esc(error?.message || 'Unknown UI error')}</p><button class="btn" type="button" onclick="location.reload()">Refresh</button></div></div>`;
  }
});

// Respect system theme changes only when the user selected "system".
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
  if (state.theme === 'system') setTheme('system');
});

window.addEventListener('offline', () => {
  state.offline = true;
  updateConnectionUI();
  toast(state.language === 'so' ? 'Internet-ka wuu go’ay. Xogtii ugu dambeysay ayaa la isticmaalayaa ilaa 12 daqiiqo.' : 'You are offline. The last synced data is available for up to 12 minutes.', 'error');
});
window.addEventListener('online', async () => {
  state.offline = false;
  updateConnectionUI();
  if (state.user) {
    try { await reloadData(); toast(state.language === 'so' ? 'Internet-ka waa soo noqday; xogta waa la cusboonaysiiyay.' : 'Connection restored; data refreshed.'); }
    catch (error) { toast(authMessage(error), 'error'); }
  }
});
setInterval(updateConnectionUI, 30000);
window.addEventListener('resize', () => {
  chartInstances.forEach(({ render }) => { try { render(); } catch (error) { console.warn('[Charts] Could not resize chart.', error); } });
});
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  document.querySelector('[data-action="install-app"]')?.classList.add('install-ready');
});
window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  toast(state.language === 'so' ? 'App-ka si guul leh ayaa loo rakibay.' : 'App successfully installed.');
});

