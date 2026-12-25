import { money, dateLabel, getTotals, getWalletSummaries, transactionRows, monthSeries, breakdown, budgetStatus, topPeopleAndPlaces, averageDailyExpense, rangeTotals, getTotalBalanceAtDate, getWalletBalancesAtDate, toISODate } from './calculations.js';
import { incomeCategories, expenseCategories, translate } from './i18n.js';
import { icon } from './ui.js';

export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const t = (lang, key) => translate(lang, key);
const fmtDate = (value, lang) => dateLabel(value, lang === 'so' ? 'so-SO' : 'en-US');
const numberMoney = (value) => money(value, 'USD');
const transactionUSD = (item, preferences = {}) => Number.isFinite(Number(item?.baseAmountUSD)) ? Number(item.baseAmountUSD) : ((item?.currency || 'USD') === 'SOS' ? Number(item?.amount || 0) / Math.max(0.000001, Number(item?.exchangeRate || preferences.sosPerUsd || 10000)) : Number(item?.amount || 0));
const live = (x) => x.status !== 'deleted' && x.status !== 'archived';
const initials = (name) => String(name || 'KW').trim().split(/\s+/).slice(0, 2).map((s) => s[0] || '').join('').toUpperCase();
const categoryName = (lang, value) => { const found = [...incomeCategories, ...expenseCategories].find(([label]) => label === value); return found ? t(lang, found[1]) : (value || '—'); };

export function pageTitle(page, lang) {
  return t(lang, page);
}

export function pageDescription(page, lang) {
  const map = {
    dashboard: 'dashboardDesc', recurring: 'recurringDesc', reminders: 'remindersDesc', reconcile: 'reconcileDesc', import: 'importDesc', statements: 'statementsDesc', income: 'incomeDesc', expenses: 'expensesDesc', transfers: 'transfersDesc',
    transactions: 'transactionsDesc', wallets: 'walletsDesc', budgets: 'budgetsDesc', debts: 'debtsDesc',
    reports: 'reportsDesc', analytics: 'analyticsDesc', notifications: 'notificationsDesc', settings: 'settingsDesc', profile: 'profileDesc'
  };
  return t(lang, map[page] || 'dashboardDesc');
}

function header(title, description, actions = '') {
  return `<div class="page-heading"><div><h1>${esc(title)}</h1><p>${esc(description)}</p></div><div class="heading-actions">${actions}</div></div>`;
}
function statCard(label, value, iconName, tone = '', foot = '') {
  return `<div class="stat-card"><div class="stat-top"><span class="stat-label">${esc(label)}</span><span class="stat-icon ${tone}">${icon(iconName)}</span></div><div class="stat-value ${esc(tone)}" title="${esc(value)}">${esc(value)}</div>${foot ? `<div class="stat-foot">${esc(foot)}</div>` : ''}</div>`;
}
function emptyState(lang, key = 'noRecords') {
  return `<div class="empty">${icon('inbox')}<strong>${esc(t(lang, key))}</strong></div>`;
}
function walletName(data, id) {
  return data.wallets.find((wallet) => wallet.id === id)?.name || '—';
}
function typePill(type, lang) {
  if (type === 'income') return `<span class="pill income">${esc(t(lang, 'incomeType'))}</span>`;
  if (type === 'expense') return `<span class="pill expense">${esc(t(lang, 'expenseType'))}</span>`;
  return `<span class="pill transfer">${esc(t(lang, 'transfer'))}</span>`;
}
function amountCell(item) {
  const amount = money(item.amount, item.currency || 'USD');
  if (item.type === 'income') return `<span class="amount-positive">+${esc(amount)}</span>`;
  if (item.type === 'expense') return `<span class="amount-negative">−${esc(amount)}</span>`;
  return `<span class="amount-neutral">${esc(amount)}</span>`;
}
function txTable(data, lang, list, showActions = true, compactMobile = false) {
  if (!list.length) return emptyState(lang);
  const rows = list.map((item) => {
    const transfer = item.rowType === 'transfer';
    const subtitle = transfer
      ? `${walletName(data, item.fromWalletId)} → ${walletName(data, item.toWalletId)}`
      : (item.receiverName || item.senderName || item.source || item.description || '—');
    const sender = transfer ? walletName(data, item.fromWalletId) : (item.senderName || item.source || '—');
    const receiver = transfer ? walletName(data, item.toWalletId) : (item.receiverName || '—');
    const wallet = transfer
      ? `${walletName(data, item.fromWalletId)} → ${walletName(data, item.toWalletId)}`
      : walletName(data, item.walletId);
    const amount = transfer ? `<span class="amount-neutral">${esc(money(item.fromAmount ?? item.amount, item.fromCurrency || 'USD'))}${item.toCurrency && item.toCurrency !== (item.fromCurrency || 'USD') ? ` → ${esc(money(item.toAmount, item.toCurrency))}` : ''}</span>` : amountCell(item);
    const editAction = transfer ? 'edit-transfer' : 'edit-transaction';
    const deleteAction = transfer ? 'delete-transfer' : 'delete-transaction';
    const managedByTransfer = Boolean(item.linkedTransferId);
    const managedByDebt = Boolean(item.linkedDebtId || item.isDebtRepayment);
    const managedByBill = Boolean(item.linkedBillId || item.isBillPayment);
    const managedLabel = managedByTransfer ? t(lang, 'managedByTransfer') : managedByDebt ? t(lang, 'managedByDebt') : managedByBill ? featureText(lang,'Managed by bill','Biilka ayaa maamula') : '';
    const actionMarkup = !showActions ? '' : managedLabel
      ? `<span class="pill">${esc(managedLabel)}</span>`
      : `<div class="table-actions">${item.receipt?.url ? `<button title="${featureText(lang,'View receipt','Eeg rasiidka')}" data-action="view-receipt" data-id="${esc(item.id)}">${icon('paperclip')}</button>` : ''}<button title="${esc(t(lang,'edit'))}" data-action="${editAction}" data-id="${esc(item.id)}">${icon('pencil')}</button><button title="${esc(t(lang,'delete'))}" data-action="${deleteAction}" data-id="${esc(item.id)}">${icon('trash3')}</button></div>`;
    const detail = item.description || subtitle || '—';
    const dateTime = `${fmtDate(item.date, lang)}${item.time ? ` · ${item.time}` : ''}`;
    const category = categoryName(lang, item.category);
    const ref = item.referenceNumber || '—';
    const mobile = compactMobile
      ? `<article class="mobile-tx-card mobile-tx-card-compact">
          <div class="mobile-tx-compact-main"><div class="mobile-tx-compact-copy">${typePill(item.type, lang)}<div class="mobile-tx-title">${esc(detail)}</div><div class="mobile-tx-compact-meta">${esc(fmtDate(item.date, lang))} · ${esc(wallet)}</div></div><strong>${amount}</strong></div>
          ${showActions ? `<div class="mobile-tx-actions">${actionMarkup}</div>` : ''}
        </article>`
      : `<article class="mobile-tx-card">
          <div class="mobile-tx-top"><div>${typePill(item.type, lang)}<div class="mobile-tx-id">${esc(item.id)}</div></div><strong>${amount}</strong></div>
          <div class="mobile-tx-title">${esc(detail)}</div>
          <div class="mobile-tx-grid">
            <div><small>${esc(t(lang,'category'))}</small><span>${esc(category)}</span></div>
            <div><small>${esc(t(lang,'paymentMethod'))}</small><span>${esc(wallet)}</span></div>
            <div><small>${esc(t(lang,'senderName'))}</small><span>${esc(sender)}</span></div>
            <div><small>${esc(t(lang,'receiverName'))}</small><span>${esc(receiver)}</span></div>
            <div><small>${esc(t(lang,'date'))}</small><span>${esc(dateTime)}</span></div>
            <div><small>${esc(t(lang,'reference'))}</small><span>${esc(ref)}</span></div>
          </div>
          ${item.location ? `<div class="mobile-tx-location">${icon('geo-alt')} ${esc(item.location)}</div>` : ''}
          ${showActions ? `<div class="mobile-tx-actions">${actionMarkup}</div>` : ''}
        </article>`;
    return {
      desktop: `<tr>
        <td class="tx-id">${esc(item.id)}</td>
        <td>${typePill(item.type, lang)}</td>
        <td><div class="cell-primary">${esc(detail)}</div><div class="cell-muted">${esc(item.description ? subtitle : '')}</div></td>
        <td>${esc(category)}</td><td>${esc(sender)}</td><td>${esc(receiver)}</td>
        <td>${esc(wallet)}</td><td><div>${esc(fmtDate(item.date, lang))}</div><div class="cell-muted">${esc(item.time || '')}</div></td>
        <td>${amount}</td>${showActions ? `<td>${actionMarkup}</td>` : ''}
      </tr>`,
      mobile
    };
  });
  return `<div class="desktop-tx-table table-wrap"><table><thead><tr>
      <th>${esc(t(lang,'transactionId'))}</th><th>${esc(t(lang, 'type'))}</th><th>${esc(t(lang, 'description'))}</th>
      <th>${esc(t(lang, 'category'))}</th><th>${esc(t(lang, 'senderName'))}</th><th>${esc(t(lang, 'receiverName'))}</th>
      <th>${esc(t(lang, 'paymentMethod'))}</th><th>${esc(t(lang, 'date'))} / ${esc(t(lang, 'time'))}</th>
      <th>${esc(t(lang, 'amount'))}</th>${showActions ? `<th>${esc(t(lang, 'actions'))}</th>` : ''}
    </tr></thead><tbody>${rows.map((row) => row.desktop).join('')}</tbody></table></div>
    <div class="mobile-tx-cards">${rows.map((row) => row.mobile).join('')}</div>`;
}
function walletCards(data, lang) {
  const summaries = getWalletSummaries(data);
  if (!summaries.length) return emptyState(lang, 'noWallets');
  const sym = { 'EVC Plus': 'phone', eDahab: 'wallet2', Jeeb: 'wallet', 'Cash USD': 'cash-stack' };
  const historyLabel = t(lang, 'history');
  const editLabel = t(lang, 'edit');
  return `<div class="grid wallet-grid">${summaries.map((wallet) => `<div class="wallet-card"><div class="wallet-top"><div class="wallet-heading"><div class="wallet-name">${esc(wallet.name)}</div><div class="wallet-meta">${esc(t(lang, 'currentBalance'))}</div></div><span class="wallet-symbol">${icon(sym[wallet.name] || wallet.icon || 'wallet2')}</span></div><div class="wallet-balance">${esc(money(wallet.balance, wallet.currency || 'USD'))}</div><div class="wallet-meta">${esc(t(lang, 'received'))}: ${esc(money(wallet.totalReceived, wallet.currency || 'USD'))}</div><div class="wallet-meta">${esc(t(lang, 'transferredOut'))}: ${esc(money(wallet.totalSent, wallet.currency || 'USD'))}</div><div class="wallet-meta">${esc(t(lang, 'totalExpenses'))}: ${esc(money(wallet.totalExpenses, wallet.currency || 'USD'))}</div><div class="wallet-card-footer"><span class="pill">${esc(wallet.currency || 'USD')} · ${wallet.transactionCount} ${esc(t(lang, 'records'))}</span><div class="wallet-card-actions"><button class="wallet-icon-action" type="button" title="${esc(historyLabel)}" aria-label="${esc(historyLabel)}" data-action="wallet-history" data-id="${esc(wallet.id)}">${icon('clock-history')}<span class="wallet-action-label">${esc(historyLabel)}</span></button><button class="wallet-icon-action" type="button" title="${esc(editLabel)}" aria-label="${esc(editLabel)}" data-action="edit-wallet" data-id="${esc(wallet.id)}">${icon('pencil')}<span class="wallet-action-label">${esc(editLabel)}</span></button></div></div></div>`).join('')}</div>`;
}


function localISODate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function currentSpendSummary(data) {
  const today = new Date();
  const todayKey = toISODate();
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const weekStart = localISODate(monday);
  const monthStart = `${todayKey.slice(0, 7)}-01`;
  const expenses = (data.transactions || []).filter((item) => item.type === 'expense' && item.status !== 'deleted');
  const sumRange = (start, end, includeDebtRepayments = true) => expenses
    .filter((item) => String(item.date || '') >= start && String(item.date || '') <= end && (includeDebtRepayments || !item.isDebtRepayment))
    .reduce((sum, item) => sum + transactionUSD(item, data.profile?.preferences || {}), 0);
  const income = (data.transactions || []).filter((item) => item.type === 'income' && item.status !== 'deleted' && String(item.date || '').startsWith(todayKey.slice(0, 7)))
    .reduce((sum, item) => sum + transactionUSD(item, data.profile?.preferences || {}), 0);
  const monthSpend = sumRange(monthStart, todayKey);
  const monthPerformanceExpenses = sumRange(monthStart, todayKey, false);
  return {
    daily: sumRange(todayKey, todayKey),
    weekly: sumRange(weekStart, todayKey),
    monthly: monthSpend,
    monthlySavings: income - monthPerformanceExpenses
  };
}

function renderSpendingTargetAlerts(data, lang) {
  const targets = data.profile?.preferences?.spendingTargets || {};
  const spent = currentSpendSummary(data);
  const rows = [
    { key: 'dailyMax', label: lang === 'so' ? 'Xadka kharashka maanta' : 'Daily spending limit', current: spent.daily, unit: lang === 'so' ? 'maalintii' : 'today' },
    { key: 'weeklyMax', label: lang === 'so' ? 'Xadka kharashka toddobaadkan' : 'Weekly spending limit', current: spent.weekly, unit: lang === 'so' ? 'toddobaadkan' : 'this week' },
    { key: 'monthlyMax', label: lang === 'so' ? 'Xadka kharashka bishan' : 'Monthly spending limit', current: spent.monthly, unit: lang === 'so' ? 'bishan' : 'this month' }
  ].filter((row) => Number(targets[row.key] || 0) > 0);
  const alerts = rows.map((row) => {
    const limit = Number(targets[row.key]);
    const percent = limit > 0 ? row.current / limit * 100 : 0;
    if (percent < 80) return '';
    const exceeded = row.current >= limit;
    const status = exceeded ? (lang === 'so' ? 'Xadka waa dhaafay' : 'Limit exceeded') : (lang === 'so' ? 'Digniin: 80% waa la gaaray' : 'Warning: 80% reached');
    return `<div class="target-alert ${exceeded ? 'danger' : 'warning'}"><div class="target-alert-copy"><strong>${esc(row.label)}</strong><small>${esc(status)} · ${esc(numberMoney(row.current))} / ${esc(numberMoney(limit))}</small></div><div class="target-alert-progress"><span style="width:${Math.min(100, percent)}%"></span></div></div>`;
  }).filter(Boolean);
  const savingsTarget = Number(targets.monthlySavingsMin || 0);
  if (savingsTarget > 0 && spent.monthlySavings < savingsTarget) {
    const gap = savingsTarget - spent.monthlySavings;
    alerts.push(`<div class="target-alert savings"><div class="target-alert-copy"><strong>${lang === 'so' ? 'Kaydka ugu yar ee bishan' : 'Minimum monthly savings target'}</strong><small>${lang === 'so' ? `Weli waxaa kaa dhiman ${numberMoney(gap)} si aad u gaarto hadafka.` : `${numberMoney(gap)} remaining to reach your savings target.`} (${esc(numberMoney(spent.monthlySavings))} / ${esc(numberMoney(savingsTarget))})</small></div></div>`);
  }
  if (!alerts.length) return '';
  return `<section class="target-alerts" aria-live="polite">${alerts.join('')}</section>`;
}

export function renderDashboard(data, lang) {
  const totals = getTotals(data);
  const allRows = transactionRows(data).slice(0, 6);
  const actions = `<button class="btn ghost" data-page="transactions">${esc(t(lang, 'viewAll'))} ${icon('arrow-right')}</button>`;
  return `${header(`${t(lang, 'welcomeBack')}${data.profile.fullName ? `, ${data.profile.fullName.split(' ')[0]}` : ''}`, t(lang, 'dashboardDesc'), `<button class="btn" data-action="open-modal" data-kind="income">${icon('plus')} ${esc(t(lang, 'addIncome'))}</button>`)}
    ${renderSpendingTargetAlerts(data, lang)}
    <div class="grid stats-grid">
      ${statCard(t(lang, 'totalBalance'), numberMoney(totals.totalBalance), 'wallet2', 'blue', t(lang, 'currentBalance'))}
      ${statCard(t(lang, 'totalIncome'), numberMoney(totals.totalIncome), 'arrow-down-left-circle', 'green', t(lang, 'totalIncome'))}
      ${statCard(t(lang, 'totalExpenses'), numberMoney(totals.totalExpenses), 'arrow-up-right-circle', 'red', t(lang, 'totalExpenses'))}
      ${statCard(t(lang, 'totalSavings'), numberMoney(totals.totalSavings), 'piggy-bank', 'blue', t(lang, 'netSavings'))}
      ${statCard(t(lang, 'monthlyIncome'), numberMoney(totals.monthlyIncome), 'calendar2-check', 'green')}
      ${statCard(t(lang, 'monthlyExpenses'), numberMoney(totals.monthlyExpenses), 'calendar2-minus', 'red')}
      ${statCard(t(lang, 'todayIncome'), numberMoney(totals.todayIncome), 'sunrise', 'green')}
      ${statCard(t(lang, 'todayExpenses'), numberMoney(totals.todayExpenses), 'sunset', 'red')}
    </div>
    <div class="section-label"><h2>${esc(t(lang, 'walletBalances'))}</h2><span>${esc(t(lang, 'walletsDesc'))}</span></div>
    ${walletCards(data, lang)}
    <div class="grid two-col">
      <section class="panel"><div class="panel-header"><div><div class="panel-title">${esc(t(lang, 'incomeVsExpenses'))}</div><div class="panel-subtitle">${esc(t(lang, 'monthlyTrend'))}</div></div><span class="pill">${esc(t(lang, 'last6Months'))}</span></div><div class="panel-body"><div class="chart-wrap"><canvas id="income-expense-chart"></canvas></div></div></section>
      <section class="panel"><div class="panel-header"><div><div class="panel-title">${esc(t(lang, 'expenseCategories'))}</div><div class="panel-subtitle">${esc(t(lang, 'totalExpenses'))}</div></div></div><div class="panel-body"><div class="chart-wrap"><canvas id="expense-breakdown-chart"></canvas></div></div></section>
    </div>
    <section class="panel dashboard-recent-panel"><div class="panel-header"><div><div class="panel-title">${esc(t(lang, 'recentTransactions'))}</div><div class="panel-subtitle">${allRows.length} ${esc(t(lang, 'transactions').toLowerCase())}</div></div>${actions}</div>${txTable(data, lang, allRows, true, true)}</section>`;
}

export function renderIncomeExpense(data, lang, type, search = '') {
  const isIncome = type === 'income';
  const label = t(lang, isIncome ? 'income' : 'expenses');
  let list = (data.transactions || []).filter((item) => live(item) && item.type === type && !item.isDebtRepayment);
  const q = search.trim().toLowerCase();
  if (q) list = list.filter((item) => [item.description, item.category, item.source, item.senderName, item.receiverName, item.location, item.referenceNumber].join(' ').toLowerCase().includes(q));
  const total = list.reduce((sum, item) => sum + transactionUSD(item, data.profile?.preferences || {}), 0);
  const exportLabel = lang === 'so' ? 'Soo dejiso' : 'Export';
  const excelLabel = lang === 'so' ? 'Excel' : 'Excel';
  const csvLabel = lang === 'so' ? 'CSV' : 'CSV';
  return `${header(label, t(lang, isIncome ? 'incomeDesc' : 'expensesDesc'), `<button class="btn" data-action="open-modal" data-kind="${type}">${icon('plus')} ${esc(t(lang, isIncome ? 'addIncome' : 'addExpense'))}</button>`)}
    <div class="grid stats-grid" style="grid-template-columns:repeat(2,minmax(0,1fr))">${statCard(label, numberMoney(total), isIncome ? 'cash-coin' : 'cart-dash', isIncome ? 'green' : 'red')}${statCard(t(lang, 'transactions'), String(list.length), 'list-check', 'blue')}</div>
    <div class="filters"><input type="search" id="page-search" placeholder="${esc(t(lang, 'search'))}" value="${esc(search)}"></div>
    <section class="panel"><div class="panel-header income-expense-panel-header"><div class="panel-title">${esc(label)} (${list.length})</div><div class="income-expense-export-actions"><span class="export-group-label">${esc(exportLabel)}</span><button class="btn small secondary" data-action="export-type-xlsx" data-export-type="${type}" title="${esc(lang === 'so' ? 'Soo dejiso Excel' : 'Export Excel')}">${icon('file-earmark-excel')} ${esc(excelLabel)}</button><button class="btn small secondary" data-action="export-type-csv" data-export-type="${type}" title="${esc(lang === 'so' ? 'Soo dejiso CSV' : 'Export CSV')}">${icon('filetype-csv')} ${esc(csvLabel)}</button></div></div>${txTable(data, lang, list)}</section>`;
}

export function renderTransfers(data, lang) {
  const list = (data.transfers || []).filter(live);
  const total = list.reduce((sum, item) => sum + (Number.isFinite(Number(item.fromBaseAmountUSD)) ? Number(item.fromBaseAmountUSD) : ((item.fromCurrency || 'USD') === 'SOS' ? Number(item.fromAmount ?? item.amount ?? 0) / Math.max(0.000001, Number(item.fromExchangeRate || data.profile?.preferences?.sosPerUsd || 10000)) : Number(item.fromAmount ?? item.amount ?? 0))), 0);
  return `${header(t(lang, 'transfers'), t(lang, 'transfersDesc'), `<button class="btn" data-action="open-modal" data-kind="transfer">${icon('arrow-left-right')} ${esc(t(lang, 'addTransfer'))}</button>`)}
    <div class="grid stats-grid" style="grid-template-columns:repeat(2,minmax(0,1fr))">${statCard(t(lang, 'transferVolume'), numberMoney(total), 'arrow-left-right', 'blue')}${statCard(t(lang, 'transfers'), String(list.length), 'repeat', 'blue')}</div>
    <section class="panel"><div class="panel-header"><div class="panel-title">${esc(t(lang, 'transfers'))}</div><span class="pill transfer">${esc(t(lang, 'transfer'))}</span></div>${list.length ? `<div class="table-wrap"><table><thead><tr><th>${esc(t(lang, 'fromWallet'))}</th><th>${esc(t(lang, 'toWallet'))}</th><th>${esc(t(lang, 'date'))}</th><th>${esc(t(lang, 'reference'))}</th><th>${esc(t(lang, 'amount'))}</th><th>${esc(t(lang, 'transferFee'))}</th><th>${esc(t(lang, 'actions'))}</th></tr></thead><tbody>${list.map((item) => `<tr><td>${esc(walletName(data, item.fromWalletId))}</td><td>${esc(walletName(data, item.toWalletId))}</td><td>${esc(fmtDate(item.date, lang))}<div class="cell-muted">${esc(item.time || '')}</div></td><td>${esc(item.referenceNumber || '—')}</td><td><span class="amount-neutral">${esc(money(item.fromAmount ?? item.amount,item.fromCurrency || 'USD'))}${item.toCurrency && item.toCurrency !== (item.fromCurrency || 'USD') ? ` → ${esc(money(item.toAmount,item.toCurrency))}` : ''}</span><div class="cell-muted">${esc(numberMoney(item.fromBaseAmountUSD ?? item.amount))} USD eq.</div></td><td>${esc(money(item.fee,item.fromCurrency || 'USD'))}</td><td><div class="table-actions"><button data-action="edit-transfer" data-id="${esc(item.id)}">${icon('pencil')}</button><button data-action="delete-transfer" data-id="${esc(item.id)}">${icon('trash3')}</button></div></td></tr>`).join('')}</tbody></table></div>` : emptyState(lang)}</section>`;
}

export function renderTransactions(data, lang, search = '', filters = {}) {
  let list = transactionRows(data);
  const categories = [...new Set((data.transactions || []).map((item) => item.category).filter(Boolean))].sort();
  const q = String(search || '').toLowerCase().trim();
  if (q) list = list.filter((item) => [item.id, item.type, item.category, item.source, item.senderName, item.senderPhone, item.receiverName, item.receiverPhone, item.location, item.description, item.referenceNumber, item.notes, item.amount, item.date, item.time, walletName(data, item.walletId), walletName(data, item.fromWalletId), walletName(data, item.toWalletId)].join(' ').toLowerCase().includes(q));
  if (filters.type) list = list.filter((item) => item.type === filters.type);
  if (filters.wallet) list = list.filter((item) => item.rowType === 'transfer' ? item.fromWalletId === filters.wallet || item.toWalletId === filters.wallet : item.walletId === filters.wallet);
  if (filters.from) list = list.filter((item) => item.date >= filters.from);
  if (filters.to) list = list.filter((item) => item.date <= filters.to);
  if (filters.month) list = list.filter((item) => String(item.date || '').startsWith(filters.month));
  if (filters.year) list = list.filter((item) => String(item.date || '').slice(0, 4) === String(filters.year));
  if (filters.category) list = list.filter((item) => item.category === filters.category);
  return `${header(t(lang, 'transactions'), t(lang, 'transactionsDesc'), `<button class="btn secondary" data-action="export-csv">${icon('filetype-csv')} ${esc(t(lang, 'exportCSV'))}</button><button class="btn ghost" data-action="print-report">${icon('printer')} ${esc(t(lang, 'print'))}</button>`)}
    <div class="filters"><input type="search" id="transaction-search" placeholder="${esc(t(lang, 'search'))}" value="${esc(search)}"><select id="tx-type"><option value="">${esc(t(lang, 'allTypes'))}</option><option value="income" ${filters.type === 'income' ? 'selected' : ''}>${esc(t(lang, 'incomeType'))}</option><option value="expense" ${filters.type === 'expense' ? 'selected' : ''}>${esc(t(lang, 'expenseType'))}</option><option value="transfer" ${filters.type === 'transfer' ? 'selected' : ''}>${esc(t(lang, 'transfer'))}</option></select><select id="tx-wallet"><option value="">${esc(t(lang, 'allWallets'))}</option>${data.wallets.map((w) => `<option value="${esc(w.id)}" ${filters.wallet === w.id ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select><select id="tx-category"><option value="">${esc(t(lang,'category'))}: ${esc(t(lang,'all'))}</option>${categories.map((category) => `<option value="${esc(category)}" ${filters.category === category ? 'selected' : ''}>${esc(categoryName(lang, category))}</option>`).join('')}</select><select id="tx-year" aria-label="${esc(t(lang,'year'))}"><option value="">${esc(t(lang,'year'))}: ${esc(t(lang,'all'))}</option>${[...new Set(transactionRows(data).map((item) => String(item.date || '').slice(0,4)).filter((year) => /^\d{4}$/.test(year)))].sort().reverse().map((year) => `<option value="${esc(year)}" ${String(filters.year || '') === year ? 'selected' : ''}>${esc(year)}</option>`).join('')}</select><input type="month" id="tx-month" value="${esc(filters.month || '')}" aria-label="${esc(t(lang,'month'))}"><input id="tx-from" type="date" value="${esc(filters.from || '')}" aria-label="${esc(t(lang, 'dateFrom'))}"><input id="tx-to" type="date" value="${esc(filters.to || '')}" aria-label="${esc(t(lang, 'dateTo'))}"></div>
    <section class="panel"><div class="panel-header"><div class="panel-title">${esc(t(lang, 'transactions'))} (${list.length})</div><button class="btn small secondary" data-action="clear-filters">${esc(t(lang, 'clearFilters'))}</button></div>${txTable(data, lang, list)}</section>`;
}

export function renderWallets(data, lang) {
  const summaries = getWalletSummaries(data);
  return `${header(t(lang, 'wallets'), t(lang, 'walletsDesc'), `<button class="btn" data-action="open-modal" data-kind="wallet">${icon('plus')} ${esc(t(lang, 'addWallet'))}</button>`)}
    ${walletCards(data, lang)}
    <section class="panel"><div class="panel-header"><div class="panel-title">${esc(t(lang, 'walletBalances'))}</div><span class="pill">${summaries.length} ${esc(t(lang, 'wallets').toLowerCase())}</span></div>
    ${summaries.length ? `<div class="table-wrap"><table><thead><tr><th>${esc(t(lang, 'wallet'))}</th><th>${esc(t(lang, 'openingBalance'))}</th><th>${esc(t(lang, 'received'))}</th><th>${esc(t(lang, 'transferredOut'))}</th><th>${esc(t(lang, 'totalExpenses'))}</th><th>${esc(t(lang, 'currentBalance'))}</th><th>${esc(t(lang, 'actions'))}</th></tr></thead><tbody>${summaries.map((w) => `<tr><td><div class="cell-primary">${esc(w.name)}</div><div class="cell-muted">${w.transactionCount} ${esc(t(lang, 'transactions').toLowerCase())}</div></td><td>${esc(money(w.openingBalance,w.currency))}</td><td class="amount-positive">${esc(money(w.totalReceived,w.currency))}</td><td class="amount-neutral">${esc(money(w.totalSent,w.currency))}</td><td class="amount-negative">${esc(money(w.totalExpenses,w.currency))}</td><td><strong>${esc(money(w.balance,w.currency))}</strong><div class="cell-muted">${esc(numberMoney(w.balanceUSD))} USD eq.</div></td><td><div class="table-actions"><button title="${esc(t(lang, 'walletHistory'))}" data-action="wallet-history" data-id="${esc(w.id)}">${icon('clock-history')}</button><button title="${esc(t(lang, 'edit'))}" data-action="edit-wallet" data-id="${esc(w.id)}">${icon('pencil')}</button><button title="${esc(t(lang, 'reconcile'))}" data-action="reconcile-wallet" data-id="${esc(w.id)}">${icon('sliders')}</button><button title="${esc(t(lang, 'archive'))}" data-action="archive-wallet" data-id="${esc(w.id)}">${icon('archive')}</button></div></td></tr>`).join('')}</tbody></table></div>` : emptyState(lang)}</section>`;
}

export function renderBudgets(data, lang) {
  const budgets = (data.budgets || []).filter(live).sort((a, b) => b.month.localeCompare(a.month));
  return `${header(t(lang, 'budgets'), t(lang, 'budgetsDesc'), `<button class="btn" data-action="open-modal" data-kind="budget">${icon('plus')} ${esc(t(lang, 'addBudget'))}</button>`)}
    ${budgets.length ? `<div class="grid three-col">${budgets.map((budget) => {
      const status = budgetStatus(data, budget);
      const tone = status.exceeded ? 'var(--red)' : status.warning ? 'var(--amber)' : 'var(--primary)';
      return `<div class="panel"><div class="panel-header"><div><div class="panel-title">${esc(categoryName(lang, budget.category))}</div><div class="panel-subtitle">${esc(budget.month)}</div></div><div class="table-actions"><button data-action="edit-budget" data-id="${esc(budget.id)}">${icon('pencil')}</button><button data-action="delete-budget" data-id="${esc(budget.id)}">${icon('trash3')}</button></div></div><div class="panel-body"><div class="row-between"><strong style="font:800 19px Manrope">${esc(numberMoney(status.spent))}</strong><span class="text-muted" style="font-size:10px">/ ${esc(numberMoney(status.limit))}</span></div><div class="progress"><span style="width:${Math.min(100, status.percent)}%;background:${tone}"></span></div><div class="row-between" style="margin-top:10px"><span class="text-muted" style="font-size:10px">${Math.round(status.percent)}% ${esc(t(lang, 'used'))}</span><strong style="font-size:10px;color:${tone}">${esc(numberMoney(status.remaining))} ${esc(t(lang, 'remaining'))}</strong></div>${status.warning ? `<div class="form-hint" style="color:${tone};margin-top:10px">${esc(status.exceeded ? t(lang, 'exceeded') : t(lang, 'warning80'))}</div>` : ''}</div></div>`;
    }).join('')}</div>` : `<section class="panel">${emptyState(lang, 'noBudget')}</section>`}`;
}

export function renderDebts(data, lang) {
  const debts = (data.debts || []).filter(live);
  const debtUSD = (debt, amount) => (debt.currency || 'USD') === 'SOS'
    ? Number(amount || 0) / Math.max(0.000001, Number(debt.exchangeRate || data.profile?.preferences?.sosPerUsd || 10000))
    : Number(amount || 0);
  const receivable = debts.filter((x) => x.direction === 'owed_to_me').reduce((s, x) => s + debtUSD(x, x.remainingAmount), 0);
  const payable = debts.filter((x) => x.direction === 'i_owe').reduce((s, x) => s + debtUSD(x, x.remainingAmount), 0);
  const payments = data.debtPayments || [];
  return `${header(t(lang, 'debts'), t(lang, 'debtsDesc'), `<button class="btn" data-action="open-modal" data-kind="debt">${icon('plus')} ${esc(t(lang, 'addDebt'))}</button>`)}
    <div class="grid stats-grid" style="grid-template-columns:repeat(2,minmax(0,1fr))">${statCard(t(lang, 'owedToMe'), numberMoney(receivable), 'hand-coins', 'green')}${statCard(t(lang, 'iOwe'), numberMoney(payable), 'cash-stack', 'red')}</div>
    <section class="panel"><div class="panel-header"><div class="panel-title">${esc(t(lang, 'debts'))}</div><span class="pill">${debts.length}</span></div>
    ${debts.length ? `<div class="table-wrap"><table><thead><tr><th>${esc(t(lang, 'personName'))}</th><th>${esc(t(lang, 'direction'))}</th><th>${esc(t(lang, 'originalAmount'))}</th><th>${esc(t(lang, 'repaidAmount'))}</th><th>${esc(t(lang, 'remainingAmount'))}</th><th>${esc(t(lang, 'expectedDate'))}</th><th>${esc(t(lang, 'actions'))}</th></tr></thead><tbody>${debts.map((debt) => `<tr><td><div class="cell-primary">${esc(debt.personName)}</div><div class="cell-muted">${esc(debt.phone || '')}</div></td><td><span class="pill ${debt.direction === 'owed_to_me' ? 'income' : 'expense'}">${esc(t(lang, debt.direction === 'owed_to_me' ? 'owedToMe' : 'iOwe'))}</span></td><td>${esc(money(debt.originalAmount, debt.currency || 'USD'))}</td><td>${esc(money(debt.repaidAmount, debt.currency || 'USD'))}</td><td><strong>${esc(money(debt.remainingAmount, debt.currency || 'USD'))}</strong></td><td>${esc(debt.expectedDate ? fmtDate(debt.expectedDate, lang) : '—')}</td><td><div class="table-actions"><button title="Edit" data-action="edit-debt" data-id="${esc(debt.id)}">${icon('pencil')}</button>${Number(debt.remainingAmount) > 0 ? `<button title="Payment" data-action="pay-debt" data-id="${esc(debt.id)}">${icon('cash-coin')}</button>` : `<span class="pill income">${esc(t(lang, 'paid'))}</span>`}</div></td></tr>`).join('')}</tbody></table></div>` : emptyState(lang, 'noDebt')}</section>
    <section class="panel" style="margin-top:18px"><div class="panel-header"><div class="panel-title">${esc(t(lang, 'paymentHistory'))}</div><span class="pill">${payments.length}</span></div>${payments.length ? `<div class="table-wrap"><table><thead><tr><th>${esc(t(lang,'personName'))}</th><th>${esc(t(lang,'date'))}</th><th>${esc(t(lang,'wallet'))}</th><th>${esc(t(lang,'amount'))}</th><th>${esc(t(lang, 'linkedTransaction'))}</th></tr></thead><tbody>${payments.map((payment) => { const debt = debts.find((item) => item.id === payment.debtId); return `<tr><td>${esc(debt?.personName || 'Archived debt')}</td><td>${esc(fmtDate(payment.date, lang))} <span class="cell-muted">${esc(payment.time || '')}</span></td><td>${esc(walletName(data, payment.walletId))}</td><td>${esc(money(payment.amount, payment.currency || debt?.currency || 'USD'))}</td><td><span class="pill">${esc(payment.transactionId || '—')}</span></td></tr>`; }).join('')}</tbody></table></div>` : emptyState(lang)}</section>`;
}

function getReportRange(period, selectedDate) {
  const date = new Date(`${selectedDate || toISODate()}T00:00:00`);
  if (period === 'daily') return { start: toISODate(date), end: toISODate(date), label: toISODate(date) };
  if (period === 'weekly') {
    const start = new Date(date); start.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    const end = new Date(start); end.setDate(start.getDate() + 6);
    return { start: toISODate(start), end: toISODate(end), label: `${toISODate(start)} — ${toISODate(end)}` };
  }
  if (period === 'yearly') {
    const year = date.getFullYear();
    return { start: `${year}-01-01`, end: `${year}-12-31`, label: String(year) };
  }
  const month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  return { start: `${month}-01`, end: `${month}-31`, label: month };
}

function previousMonthRange(selectedDate) {
  const date = new Date(`${selectedDate || toISODate()}T00:00:00`);
  const previous = new Date(date.getFullYear(), date.getMonth() - 1, 1);
  const start = toISODate(previous);
  const end = toISODate(new Date(previous.getFullYear(), previous.getMonth() + 1, 0));
  return { start, end, label: start.slice(0, 7) };
}

function changeLabel(current, previous, lang) {
  if (!previous) return lang === 'so' ? 'Isbarbardhig hore ma jiro' : 'No previous-period baseline';
  const change = ((current - previous) / Math.abs(previous)) * 100;
  const sign = change > 0 ? '+' : '';
  return `${sign}${change.toFixed(1)}% ${lang === 'so' ? 'marka loo eego muddadii hore' : 'vs previous period'}`;
}

export function renderReports(data, lang, period = 'monthly', selectedDate = toISODate()) {
  const range = getReportRange(period, selectedDate);
  const totals = rangeTotals(data, range.start, range.end);
  const list = totals.transactions;
  const transfers = (data.transfers || []).filter((item) => live(item) && item.date >= range.start && item.date <= range.end);
  const cat = breakdown({ transactions: list }, 'expense').slice(0, 6);
  const sources = breakdown({ transactions: list }, 'income', 'source').slice(0, 6);
  const destinations = breakdown({ transactions: list }, 'expense', 'location').filter((item) => item.name !== 'Unknown').slice(0, 6);
  const recipients = breakdown({ transactions: list }, 'expense', 'receiverName').filter((item) => item.name !== 'Unknown').slice(0, 6);
  const balanceAtEnd = getTotalBalanceAtDate(data, range.end);
  const walletBalances = getWalletBalancesAtDate(data, range.end);
  const walletRows = data.wallets.filter((wallet) => wallet.status !== 'archived').map((wallet) => {
    const txs = list.filter((item) => item.walletId === wallet.id);
    const toUSD = (item) => Number.isFinite(Number(item.baseAmountUSD)) ? Number(item.baseAmountUSD) : ((item.currency || 'USD') === 'SOS' ? Number(item.amount || 0) / Math.max(0.000001, Number(item.exchangeRate || wallet.exchangeRate || data.profile?.preferences?.sosPerUsd || 10000)) : Number(item.amount || 0));
    const income = txs.filter((item) => item.type === 'income' && !item.isDebtRepayment).reduce((sum, item) => sum + toUSD(item), 0);
    const expense = txs.filter((item) => item.type === 'expense' && !item.isDebtRepayment).reduce((sum, item) => sum + toUSD(item), 0);
    const transferIn = transfers.filter((item) => item.toWalletId === wallet.id).reduce((sum, item) => sum + (Number.isFinite(Number(item.toBaseAmountUSD)) ? Number(item.toBaseAmountUSD) : ((item.toCurrency || 'USD') === 'SOS' ? Number(item.toAmount ?? item.amount ?? 0) / Math.max(0.000001, Number(item.toExchangeRate || wallet.exchangeRate || data.profile?.preferences?.sosPerUsd || 10000)) : Number(item.toAmount ?? item.amount ?? 0))), 0);
    const transferOut = transfers.filter((item) => item.fromWalletId === wallet.id).reduce((sum, item) => sum + (Number.isFinite(Number(item.fromBaseAmountUSD)) ? Number(item.fromBaseAmountUSD) : ((item.fromCurrency || 'USD') === 'SOS' ? Number(item.fromAmount ?? item.amount ?? 0) / Math.max(0.000001, Number(item.fromExchangeRate || wallet.exchangeRate || data.profile?.preferences?.sosPerUsd || 10000)) : Number(item.fromAmount ?? item.amount ?? 0))), 0);
    return { wallet, income, expense, transferIn, transferOut, balance: walletBalances.find((item) => item.id === wallet.id)?.balanceUSD || 0 };
  });

  let annualHighlights = '';
  let weeklyBreakdown = '';
  if (period === 'weekly') {
    const startDate = new Date(`${range.start}T00:00:00`);
    const days = Array.from({ length: 7 }, (_, index) => { const day = new Date(startDate); day.setDate(startDate.getDate() + index); return toISODate(day); });
    weeklyBreakdown = `<section class="panel" style="margin-bottom:18px"><div class="panel-header"><div class="panel-title">${esc(t(lang,'dailyBreakdown'))}</div></div><div class="table-wrap"><table><thead><tr><th>${esc(t(lang,'day'))}</th><th>${esc(t(lang,'totalIncome'))}</th><th>${esc(t(lang,'totalExpenses'))}</th><th>${esc(t(lang,'savings'))}</th></tr></thead><tbody>${days.map((day) => { const dayTotals = rangeTotals(data, day, day); return `<tr><td>${esc(fmtDate(day,lang))}</td><td class="amount-positive">${esc(numberMoney(dayTotals.income))}</td><td class="amount-negative">${esc(numberMoney(dayTotals.expenses))}</td><td>${esc(numberMoney(dayTotals.savings))}</td></tr>`; }).join('')}</tbody></table></div></section>`;
  }
  if (period === 'yearly') {
    const byMonth = new Map();
    list.filter((item) => !item.isDebtRepayment && ['income', 'expense'].includes(item.type)).forEach((item) => {
      const month = String(item.date || '').slice(0, 7);
      if (!month) return;
      const current = byMonth.get(month) || { income: 0, expenses: 0 };
      current[item.type === 'income' ? 'income' : 'expenses'] += (Number.isFinite(Number(item.baseAmountUSD)) ? Number(item.baseAmountUSD) : ((item.currency || 'USD') === 'SOS' ? Number(item.amount || 0) / Math.max(0.000001, Number(item.exchangeRate || data.profile?.preferences?.sosPerUsd || 10000)) : Number(item.amount || 0)));
      byMonth.set(month, current);
    });
    const entries = [...byMonth.entries()];
    const highIncome = entries.slice().sort((a, b) => b[1].income - a[1].income)[0];
    const highExpense = entries.slice().sort((a, b) => b[1].expenses - a[1].expenses)[0];
    const monthName = (value) => value ? new Date(`${value}-01T00:00:00`).toLocaleDateString(lang === 'so' ? 'so-SO' : 'en-US', { month: 'long', year: 'numeric' }) : '—';
    const year = Number(range.start.slice(0,4));
    const comparisonRows = Array.from({ length: 12 }, (_, index) => { const month = `${year}-${String(index + 1).padStart(2,'0')}`; const values = byMonth.get(month) || { income: 0, expenses: 0 }; return `<tr><td>${esc(monthName(month))}</td><td class="amount-positive">${esc(numberMoney(values.income))}</td><td class="amount-negative">${esc(numberMoney(values.expenses))}</td><td>${esc(numberMoney(values.income - values.expenses))}</td></tr>`; }).join('');
    annualHighlights = `<div class="grid two-col" style="margin-bottom:18px">${statCard(t(lang, 'highestIncomeMonth'), highIncome ? `${monthName(highIncome[0])} · ${numberMoney(highIncome[1].income)}` : '—', 'calendar2-check', 'green')}${statCard(t(lang, 'highestSpendingMonth'), highExpense ? `${monthName(highExpense[0])} · ${numberMoney(highExpense[1].expenses)}` : '—', 'calendar2-minus', 'red')}</div><section class="panel" style="margin-bottom:18px"><div class="panel-header"><div class="panel-title">${esc(t(lang,'monthlyComparison'))}</div></div><div class="table-wrap"><table><thead><tr><th>${esc(t(lang,'month'))}</th><th>${esc(t(lang,'totalIncome'))}</th><th>${esc(t(lang,'totalExpenses'))}</th><th>${esc(t(lang,'savings'))}</th></tr></thead><tbody>${comparisonRows}</tbody></table></div></section>`;
  }

  let previousComparison = '';
  if (period === 'monthly') {
    const prev = previousMonthRange(selectedDate);
    const prevTotals = rangeTotals(data, prev.start, prev.end);
    previousComparison = `<section class="panel report-compare"><div class="panel-header"><div class="panel-title">${esc(t(lang,'previousMonthComparison'))}</div><span class="pill">${esc(prev.label)}</span></div><div class="grid three-col panel-body">
      <div class="insight-card"><div class="insight-k">${esc(t(lang,'totalIncome'))}</div><div class="insight-v">${esc(numberMoney(totals.income))}</div><div class="insight-note">${esc(changeLabel(totals.income, prevTotals.income, lang))}</div></div>
      <div class="insight-card"><div class="insight-k">${esc(t(lang,'totalExpenses'))}</div><div class="insight-v">${esc(numberMoney(totals.expenses))}</div><div class="insight-note">${esc(changeLabel(totals.expenses, prevTotals.expenses, lang))}</div></div>
      <div class="insight-card"><div class="insight-k">${esc(t(lang,'netSavings'))}</div><div class="insight-v">${esc(numberMoney(totals.savings))}</div><div class="insight-note">${esc(changeLabel(totals.savings, prevTotals.savings, lang))}</div></div>
    </div></section>`;
  }

  const destinationPanel = (title, items, key) => `<section class="panel"><div class="panel-header"><div class="panel-title">${esc(t(lang,key))}</div></div><div class="panel-body">${items.length ? items.map((item) => `<div class="budget-row"><div class="budget-row-top"><strong>${esc(item.name)}</strong><span>${esc(numberMoney(item.value))}</span></div></div>`).join('') : emptyState(lang)}</div></section>`;
  const transferFeeLabel = t(lang,'transferFees');
  return `${header(t(lang, 'reports'), t(lang, 'reportsDesc'), `<button class="btn secondary" data-action="export-report-csv">${icon('filetype-csv')} ${esc(t(lang, 'exportCSV'))}</button><button class="btn ghost" data-action="print-report">${icon('printer')} ${esc(t(lang, 'print'))}</button>`)}
    <div class="filters"><select id="report-period"><option value="daily" ${period === 'daily' ? 'selected' : ''}>${esc(t(lang, 'daily'))}</option><option value="weekly" ${period === 'weekly' ? 'selected' : ''}>${esc(t(lang, 'weekly'))}</option><option value="monthly" ${period === 'monthly' ? 'selected' : ''}>${esc(t(lang, 'monthly'))}</option><option value="yearly" ${period === 'yearly' ? 'selected' : ''}>${esc(t(lang, 'yearly'))}</option></select><input type="date" id="report-date" value="${esc(selectedDate)}"><span class="pill">${esc(range.label)}</span></div>
    <section class="panel report-export-panel"><div class="report-export-heading"><strong>${lang === 'so' ? 'Excel ku soo dejiso' : 'Export report to Excel'}</strong><small>${lang === 'so' ? 'Dooro hal ama dhowr qaybood oo aad rabto in faylka lagu daro.' : 'Choose one or more sections to include in the workbook.'}</small></div><div class="report-export-options"><label class="report-export-choice"><input type="checkbox" data-report-export="income" checked><span>${esc(t(lang,'income'))}</span></label><label class="report-export-choice"><input type="checkbox" data-report-export="expenses" checked><span>${esc(t(lang,'expenses'))}</span></label><label class="report-export-choice"><input type="checkbox" data-report-export="balance" checked><span>${lang === 'so' ? 'Hadhaaga jeebabka' : 'Wallet balances'}</span></label></div><button class="btn" type="button" data-action="export-report-xlsx">${icon('download')} ${lang === 'so' ? 'Soo dejiso Excel' : 'Download Excel'}</button></section>
    ${annualHighlights}${weeklyBreakdown}${previousComparison}
    <div class="grid stats-grid">${statCard(t(lang, 'totalIncome'), numberMoney(totals.income), 'arrow-down-left-circle', 'green')}${statCard(t(lang, 'totalExpenses'), numberMoney(totals.expenses), 'arrow-up-right-circle', 'red')}${statCard(t(lang, 'netSavings'), numberMoney(totals.savings), 'piggy-bank', 'blue')}${statCard(t(lang, 'transferVolume'), numberMoney(totals.transferVolume), 'arrow-left-right', 'blue')}${statCard(t(lang,'transferCount'), String(totals.transferCount), 'repeat', 'blue')}${statCard(t(lang,'endingBalance'), numberMoney(balanceAtEnd), 'wallet2', 'blue')}${statCard(transferFeeLabel, numberMoney(totals.transferFees), 'receipt', 'red')}</div>
    <div class="grid two-col">${destinationPanel(t(lang,'expenseCategories'), cat, 'expenseCategories')}${destinationPanel(t(lang,'incomeSource'), sources, 'incomeSource')}${destinationPanel(t(lang,'topLocation'), destinations, 'topLocation')}${destinationPanel(t(lang,'topReceiver'), recipients, 'topReceiver')}</div>
    <section class="panel" style="margin-top:18px"><div class="panel-header"><div class="panel-title">${esc(t(lang,'walletPerformance'))}</div></div><div class="table-wrap"><table><thead><tr><th>${esc(t(lang,'wallet'))}</th><th>${esc(t(lang,'totalIncome'))}</th><th>${esc(t(lang,'totalExpenses'))}</th><th>${esc(t(lang,'transferIn'))}</th><th>${esc(t(lang,'transferOut'))}</th><th>${esc(t(lang,'currentBalance'))}</th></tr></thead><tbody>${walletRows.map((row) => `<tr><td>${esc(row.wallet.name)}</td><td class="amount-positive">${esc(numberMoney(row.income))}</td><td class="amount-negative">${esc(numberMoney(row.expense))}</td><td>${esc(numberMoney(row.transferIn))}</td><td>${esc(numberMoney(row.transferOut))}</td><td><strong>${esc(numberMoney(row.balance))}</strong></td></tr>`).join('')}</tbody></table></div></section>
    <section class="panel" style="margin-top:18px"><div class="panel-header"><div class="panel-title">${esc(t(lang, 'transactions'))} · ${list.length + transfers.length}</div></div>${txTable(data, lang, transactionRows({ transactions: list, transfers }), false)}</section>`;
}
export function renderAnalytics(data, lang) {
  const total = getTotals(data);
  const top = topPeopleAndPlaces(data);
  const categories = breakdown(data, 'expense');
  const sources = breakdown(data, 'income', 'source');
  const highestCategory = categories[0];
  const highestSource = sources[0];
  const topPerson = top.people[0];
  const topPlace = top.places[0];
  const avg = averageDailyExpense(data, 30);
  const avgWeekly = avg * 7;
  const walletMostUsed = getWalletSummaries(data).sort((a, b) => b.transactionCount - a.transactionCount)[0];
  const spendRatio = total.totalIncome > 0 ? (total.totalExpenses / total.totalIncome) * 100 : total.totalExpenses > 0 ? 100 : 0;
  const spendingMoreThanIncome = total.totalExpenses > total.totalIncome;
  const debtUSD = (debt) => (debt.currency || 'USD') === 'SOS'
    ? Number(debt.remainingAmount || 0) / Math.max(0.000001, Number(debt.exchangeRate || data.profile?.preferences?.sosPerUsd || 10000))
    : Number(debt.remainingAmount || 0);
  const receivableDebt = data.debts.filter((debt) => debt.status !== 'deleted' && debt.direction === 'owed_to_me').reduce((sum, debt) => sum + debtUSD(debt), 0);
  const payableDebt = data.debts.filter((debt) => debt.status !== 'deleted' && debt.direction === 'i_owe').reduce((sum, debt) => sum + debtUSD(debt), 0);
  const netPosition = total.totalBalance + receivableDebt - payableDebt;
  return `${header(t(lang, 'analytics'), t(lang, 'analyticsDesc'), `<button class="btn ghost" data-action="print-report">${icon('printer')} ${esc(t(lang, 'print'))}</button>`)}
    <div class="grid three-col">
      <div class="insight-card"><div class="insight-k">${esc(t(lang, 'incomeSource'))}</div><div class="insight-v">${esc(highestSource?.name || '—')}</div><div class="insight-note">${esc(numberMoney(highestSource?.value || 0))}</div></div>
      <div class="insight-card"><div class="insight-k">${esc(t(lang, 'topSpending'))}</div><div class="insight-v">${esc(highestCategory?.name || '—')}</div><div class="insight-note">${esc(numberMoney(highestCategory?.value || 0))}</div></div>
      <div class="insight-card"><div class="insight-k">${esc(t(lang, 'topReceiver'))}</div><div class="insight-v">${esc(topPerson?.name || '—')}</div><div class="insight-note">${esc(numberMoney(topPerson?.value || 0))}</div></div>
      <div class="insight-card"><div class="insight-k">${esc(t(lang, 'topLocation'))}</div><div class="insight-v">${esc(topPlace?.name || '—')}</div><div class="insight-note">${esc(numberMoney(topPlace?.value || 0))}</div></div>
      <div class="insight-card"><div class="insight-k">${esc(t(lang, 'avgDaily'))}</div><div class="insight-v">${esc(numberMoney(avg))}</div><div class="insight-note">${esc(t(lang, 'last30Days'))}</div></div>
      <div class="insight-card"><div class="insight-k">${esc(t(lang, 'mostUsedWallet'))}</div><div class="insight-v">${esc(walletMostUsed?.name || '—')}</div><div class="insight-note">${walletMostUsed?.transactionCount || 0} ${esc(t(lang,'records'))}</div></div>
      <div class="insight-card"><div class="insight-k">${esc(t(lang, 'averageWeekly'))}</div><div class="insight-v">${esc(numberMoney(avgWeekly))}</div><div class="insight-note">${esc(t(lang, 'last30Days'))}</div></div>
      <div class="insight-card"><div class="insight-k">${esc(t(lang, 'monthlySavings'))}</div><div class="insight-v">${esc(numberMoney(total.monthlyIncome - total.monthlyExpenses))}</div><div class="insight-note">${esc(t(lang, 'monthlyIncome'))} − ${esc(t(lang, 'monthlyExpenses'))}</div></div>
      <div class="insight-card"><div class="insight-k">${esc(t(lang, 'netPosition'))}</div><div class="insight-v">${esc(numberMoney(netPosition))}</div><div class="insight-note">${esc(t(lang, 'netWorthFormula'))}</div></div>
      <div class="insight-card"><div class="insight-k">${esc(t(lang, 'receivableDebt'))}</div><div class="insight-v">${esc(numberMoney(receivableDebt))}</div></div>
      <div class="insight-card"><div class="insight-k">${esc(t(lang, 'payableDebt'))}</div><div class="insight-v">${esc(numberMoney(payableDebt))}</div></div>
    </div>
    <div class="grid two-col" style="margin-top:18px"><section class="panel"><div class="panel-header"><div class="panel-title">${esc(t(lang, 'monthlyTrend'))}</div></div><div class="panel-body"><div class="chart-wrap"><canvas id="analytics-trend-chart"></canvas></div></div></section><section class="panel"><div class="panel-header"><div class="panel-title">${esc(t(lang, 'expenseCategories'))}</div></div><div class="panel-body"><div class="chart-wrap"><canvas id="analytics-category-chart"></canvas></div></div></section><section class="panel"><div class="panel-header"><div class="panel-title">${esc(t(lang, 'incomeSources'))}</div></div><div class="panel-body"><div class="chart-wrap"><canvas id="analytics-income-source-chart"></canvas></div></div></section><section class="panel"><div class="panel-header"><div class="panel-title">${esc(t(lang, 'walletUsage'))}</div></div><div class="panel-body"><div class="chart-wrap"><canvas id="analytics-wallet-usage-chart"></canvas></div></div></section></div>
    <section class="panel"><div class="panel-header"><div class="panel-title">${esc(t(lang, 'financialPosition'))}</div></div><div class="panel-body"><div class="row-between"><span class="text-muted" style="font-size:11px">${esc(t(lang, 'totalIncome'))}</span><strong class="amount-positive">${esc(numberMoney(total.totalIncome))}</strong></div><div class="row-between" style="margin-top:10px"><span class="text-muted" style="font-size:11px">${esc(t(lang, 'totalExpenses'))}</span><strong class="amount-negative">${esc(numberMoney(total.totalExpenses))}</strong></div><div class="progress"><span style="width:${Math.max(0, Math.min(100, spendRatio))}%;background:${spendRatio > 100 ? 'var(--red)' : 'var(--primary)'}"></span></div><div class="form-hint" style="margin-top:9px">${spendRatio.toFixed(1)}% ${esc(t(lang, 'financialPositionNote'))}<br><strong style="color:${spendingMoreThanIncome ? 'var(--red)' : 'var(--green)'}">${esc(t(lang, spendingMoreThanIncome ? 'spendingMoreThanIncome' : 'spendingWithinIncome'))}</strong></div></div></section>`;
}

export function renderNotifications(data, lang) {
  const items = data.notifications || [];
  return `${header(t(lang, 'notifications'), t(lang, 'notificationsDesc'), `<button class="btn secondary" data-page="dashboard">${icon('x-lg')} ${esc(lang === 'so' ? 'Xir' : 'Cancel')}</button>`)}<section class="panel"><div class="panel-header"><div class="panel-title">${esc(t(lang, 'notifications'))}</div><span class="pill">${items.filter((x) => !x.read).length} ${esc(t(lang, 'unread'))}</span></div>
    ${items.length ? items.map((item) => `<div class="notification-item"><div class="notification-icon">${icon(item.kind === 'warning' ? 'exclamation-triangle' : item.kind === 'success' ? 'check2-circle' : 'bell')}</div><div class="notification-content"><strong>${esc(item.title)}</strong><p>${esc(item.message)}</p><time>${item.createdAt?.seconds ? new Date(item.createdAt.seconds * 1000).toLocaleString() : ''}</time></div>${item.read ? `<span class="pill">${esc(t(lang, 'read'))}</span>` : `<button class="btn small secondary" data-action="mark-read" data-id="${esc(item.id)}">${esc(t(lang, 'markRead'))}</button>`}</div>`).join('') : emptyState(lang)}</section>`;
}

export function renderSettings(data, lang, theme) {
  const preferences = data.profile.preferences || {};
  const targets = preferences.spendingTargets || {};
  const text = (so, en) => lang === 'so' ? so : en;
  const targetField = (id, label, hint, value) => `<div class="target-setting-field"><label for="${id}">${esc(label)}</label><small>${esc(hint)}</small><div class="currency-input"><span>$</span><input class="field-control" type="number" min="0" step="0.01" inputmode="decimal" id="${id}" value="${Number(value || 0) || ''}" placeholder="0.00"></div></div>`;
  return `${header(t(lang, 'settings'), t(lang, 'settingsDesc'))}
    <div class="grid two-col"><section class="panel"><div class="panel-header"><div class="panel-title">${esc(t(lang, 'appearance'))}</div></div><div class="panel-body settings-list">
      <div class="settings-row"><div><strong>${esc(t(lang, 'language'))}</strong><small>Somali / English</small></div><select class="field-control" id="setting-language"><option value="so" ${lang === 'so' ? 'selected' : ''}>Somali</option><option value="en" ${lang === 'en' ? 'selected' : ''}>English</option></select></div>
      <div class="settings-row"><div><strong>${esc(t(lang, 'theme'))}</strong><small>${esc(t(lang, 'light'))} / ${esc(t(lang, 'dark'))}</small></div><select class="field-control" id="setting-theme"><option value="light" ${theme === 'light' ? 'selected' : ''}>${esc(t(lang, 'light'))}</option><option value="dark" ${theme === 'dark' ? 'selected' : ''}>${esc(t(lang, 'dark'))}</option><option value="system" ${theme === 'system' ? 'selected' : ''}>${esc(t(lang, 'system'))}</option></select></div>
      <div class="settings-row"><div><strong>${esc(t(lang, 'currency'))}</strong><small>${esc(t(lang, 'reportingCurrency'))}</small></div><select class="field-control" id="setting-currency"><option value="USD" selected>USD ($)</option></select></div><div class="settings-row"><div><strong>${text('Sarifka SOS / USD','SOS per 1 USD')}</strong><small>${text('Qiimaha aad dejiso ayaa loo adeegsanayaa isu-beddelka warbixinnada. Diiwaannadii hore ma beddelmaan.','Your manually entered rate is used for USD-equivalent reporting. Historical transaction rates remain unchanged.')}</small></div><div class="fx-rate-control"><input class="field-control" id="setting-sos-rate" type="number" min="0.000001" step="0.01" value="${Number(preferences.sosPerUsd || 10000)}"><button class="btn small" data-action="save-exchange-rate">${text('Kaydi','Save')}</button></div></div>
      <div class="settings-row"><div><strong>${esc(t(lang, 'defaultWallet'))}</strong><small>${esc(t(lang, 'defaultWalletHelp'))}</small></div><select class="field-control" id="setting-default-wallet"><option value="">—</option>${data.wallets.filter((wallet) => wallet.status !== 'archived').map((wallet) => `<option value="${esc(wallet.id)}" ${preferences.defaultWalletId === wallet.id ? 'selected' : ''}>${esc(wallet.name)}</option>`).join('')}</select></div>
    </div></section>
    <section class="panel"><div class="panel-header"><div class="panel-title">${esc(t(lang, 'security'))}</div></div><div class="panel-body settings-list">
      <div class="settings-row"><div><strong>${esc(t(lang, 'changePassword'))}</strong><small>${esc(t(lang, 'verifyCurrentPassword'))}</small></div><button class="btn secondary small" data-action="open-modal" data-kind="change-password">${icon('key')} ${esc(t(lang, 'changePassword'))}</button></div>
      <div class="settings-row"><div><strong>${text('Ku rakib telefoonkaaga','Install on this device')}</strong><small>${text('Ku dar Chrome Home Screen si aad si degdeg ah u furto.','Add this app to Chrome Home Screen for quick access.')}</small></div><button class="btn secondary small" data-action="install-app">${icon('phone-plus')} ${text('Ku rakib','Install app')}</button></div>
    </div></section></div>
    <section class="panel spending-target-panel"><div class="panel-header"><div><div class="panel-title">${text('Xuduudaha kharashka iyo hadafka kaydka','Spending limits & savings goal')}</div><div class="panel-subtitle">${text('Digniin ayaa kuu imaanaysa marka 80% la gaaro ama xadka la dhaafo.','You will be warned at 80% and when a limit is exceeded.')}</div></div>${icon('bullseye')}</div><div class="panel-body">
      <div class="target-settings-grid">
        ${targetField('target-daily-max', text('Kharashka ugu badan maalintii','Maximum daily spending'), text('0 = dami xadkan','0 = disable this limit'), targets.dailyMax)}
        ${targetField('target-weekly-max', text('Kharashka ugu badan toddobaadkii','Maximum weekly spending'), text('0 = dami xadkan','0 = disable this limit'), targets.weeklyMax)}
        ${targetField('target-monthly-max', text('Kharashka ugu badan bishii','Maximum monthly spending'), text('0 = dami xadkan','0 = disable this limit'), targets.monthlyMax)}
        ${targetField('target-monthly-savings', text('Kaydka ugu yar bishii','Minimum monthly savings'), text('Lacagta aad rabto inaad meel dhigto','Amount you aim to set aside each month'), targets.monthlySavingsMin)}
      </div>
      <div class="target-settings-footer"><small>${text('Xisaabtu waxay ku salaysan tahay kharashaadka la diiwaangeliyay iyo khidmadaha wareejinta.','Calculations use recorded expenses and wallet transfer fees.')}</small><button class="btn" data-action="save-spending-targets">${icon('floppy')} ${text('Kaydi xuduudaha','Save targets')}</button></div>
    </div></section>
    <div class="grid two-col" style="margin-top:18px"><section class="panel"><div class="panel-header"><div class="panel-title">${esc(t(lang, 'backupRestore'))}</div></div><div class="panel-body"><p class="form-hint">${esc(t(lang, 'backupPrivacyNote'))}</p><div class="heading-actions"><button class="btn secondary" data-action="export-backup">${icon('download')} ${esc(t(lang, 'exportData'))}</button><label class="btn ghost" for="backup-file">${icon('upload')} ${esc(t(lang, 'restoreBackup'))}</label><input class="hidden" id="backup-file" type="file" accept="application/json"></div></div></section>
    <section class="panel"><div class="panel-header"><div class="panel-title">${esc(t(lang, 'account'))}</div></div><div class="panel-body"><p class="form-hint">${esc(data.profile.email || '')}${data.profile.phone ? ` · ${esc(data.profile.phone)}` : ''}</p><div class="heading-actions"><button class="btn danger" data-action="firebase-signout">${icon('box-arrow-right')} ${esc(t(lang, 'signOut'))}</button><button class="btn secondary" data-action="reset-data">${icon('trash3')} ${esc(t(lang, 'resetData'))}</button></div></div></section></div>`;
}

export function renderProfile(data, lang, avatarUrl = '') {
  const photo = avatarUrl ? `<img src="${esc(avatarUrl)}" alt="${esc(data.profile.fullName || 'Profile photo')}">` : esc(initials(data.profile.fullName));
  const photoActions = `<div class="profile-photo-actions"><label class="btn small secondary" for="profile-photo-file">${icon('camera')} ${esc(lang === 'so' ? 'Beddel sawirka' : 'Change photo')}</label><input class="hidden" id="profile-photo-file" type="file" accept="image/*">${avatarUrl ? `<button class="btn small ghost" data-action="remove-profile-photo">${icon('trash3')} ${esc(lang === 'so' ? 'Ka saar' : 'Remove')}</button>` : ''}</div>`;
  return `${header(t(lang, 'profile'), t(lang, 'profileDesc'), `<button class="btn" data-action="open-modal" data-kind="profile">${icon('pencil')} ${esc(t(lang, 'edit'))}</button>`)}
    <section class="panel"><div class="panel-body" style="padding:25px"><div class="row-between profile-main"><div class="profile-identity"><div class="avatar profile-avatar">${photo}</div><div><div class="panel-title" style="font-size:18px">${esc(data.profile.fullName || '—')}</div><div class="text-muted" style="font-size:11px;margin-top:5px">${esc(data.profile.email || '—')}<br>${esc(data.profile.phone || '')}</div>${photoActions}</div></div><span class="pill income">${esc(lang === 'so' ? 'Email account' : 'Email account')}</span></div><p class="profile-photo-note">${esc(lang === 'so' ? 'Sawirka waxaa lagu kaydiyaa qalabkan oo keliya; looma dirayo database-ka.' : 'Your photo is stored on this device only. It is not uploaded to the database.')}</p><div class="grid three-col" style="margin-top:24px"><div class="insight-card"><div class="insight-k">${esc(t(lang, 'wallets'))}</div><div class="insight-v">${data.wallets.length}</div></div><div class="insight-card"><div class="insight-k">${esc(t(lang, 'transactions'))}</div><div class="insight-v">${data.transactions.length}</div></div><div class="insight-card"><div class="insight-k">${esc(t(lang, 'debts'))}</div><div class="insight-v">${data.debts.length}</div></div></div></div></section>`;
}

function featureText(lang, en, so) { return lang === 'so' ? so : en; }
function featureAmount(value, currency = 'USD') { return money(Number(value || 0), currency); }

export function renderRecurring(data, lang) {
  const items = (data.recurringTransactions || []).filter((item) => !['deleted','completed'].includes(item.status)).sort((a,b) => String(a.nextDate || '').localeCompare(String(b.nextDate || '')));
  const dueCount = items.filter((item) => item.status === 'active' && item.nextDate <= toISODate()).length;
  return `${header(featureText(lang,'Recurring transactions','Macaamillada soo noqnoqda'), featureText(lang,'Automatically create scheduled income and expense entries when you open the app.','Si toos ah u samee diiwaannada dakhli iyo kharash marka aad furto app-ka.'), `<button class="btn" data-action="open-modal" data-kind="recurring">${icon('plus')} ${featureText(lang,'Add schedule','Jadwal ku dar')}</button>`)}
    <div class="grid stats-grid" style="grid-template-columns:repeat(2,minmax(0,1fr))">${statCard(featureText(lang,'Active schedules','Jadwallada shaqaynaya'), String(items.filter((item) => item.status === 'active').length), 'arrow-repeat', 'blue')}${statCard(featureText(lang,'Due now','Hadda la sugayo'), String(dueCount), 'calendar-check', dueCount ? 'amber' : 'green')}</div>
    <section class="panel"><div class="panel-header"><div class="panel-title">${featureText(lang,'Your schedules','Jadwalladaada')}</div><span class="pill">${items.length}</span></div>
      ${items.length ? `<div class="table-wrap"><table><thead><tr><th>${featureText(lang,'Type / Category','Nooc / Qayb')}</th><th>${featureText(lang,'Wallet','Wallet')}</th><th>${featureText(lang,'Amount','Lacag')}</th><th>${featureText(lang,'Frequency','Soo noqnoqosho')}</th><th>${featureText(lang,'Next date','Taariikhda xigta')}</th><th>${featureText(lang,'Status','Xaalad')}</th><th>${featureText(lang,'Actions','Falal')}</th></tr></thead><tbody>${items.map((item) => `<tr><td>${typePill(item.type,lang)}<div class="cell-muted">${esc(item.category || '—')}</div><div>${esc(item.description || '')}</div></td><td>${esc(walletName(data,item.walletId))}</td><td><strong>${esc(featureAmount(item.amount,item.currency))}</strong></td><td>${esc(item.frequency)}</td><td>${esc(fmtDate(item.nextDate,lang))}</td><td><span class="pill ${item.status === 'paused' ? 'warning' : item.nextDate <= toISODate() ? 'expense' : 'income'}">${esc(item.status === 'paused' ? featureText(lang,'Paused','Hakadsan') : item.status === 'active' ? featureText(lang,'Active','Shaqaynaya') : item.status)}</span></td><td><div class="table-actions"><button title="${featureText(lang,'Pause / resume','Hakii / wad')}" data-action="toggle-recurring" data-id="${esc(item.id)}">${icon(item.status === 'paused' ? 'play-fill' : 'pause-fill')}</button><button title="${t(lang,'delete')}" data-action="delete-recurring" data-id="${esc(item.id)}">${icon('trash3')}</button></div></td></tr>`).join('')}</tbody></table></div>` : emptyState(lang)}
    </section><p class="form-hint">${featureText(lang,'Schedules are processed once when the app is opened while online. For guaranteed background execution, deploy a Firebase scheduled Cloud Function.','Jadwallada waxaa la shaqaysiiyaa marka app-ka la furo iyadoo internet jiro. Si ay gadaal uga shaqeeyaan xitaa app-ku xiran yahay, waxaa loo baahan yahay Firebase scheduled Cloud Function.')}</p>`;
}

export function renderReminders(data, lang) {
  const items = (data.billReminders || []).filter((item) => item.status !== 'paid' && item.status !== 'deleted').sort((a,b) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')));
  const today = toISODate();
  const overdue = items.filter((item) => item.dueDate < today).length;
  const upcoming = items.filter((item) => item.dueDate >= today).length;
  return `${header(featureText(lang,'Bill reminders','Xusuusinta biilasha'), featureText(lang,'Track due dates for rent, electricity, internet and other regular bills.','La soco taariikhaha kirada, korontada, internet-ka iyo biilasha kale.'), `<button class="btn" data-action="open-modal" data-kind="bill">${icon('plus')} ${featureText(lang,'Add bill','Biil ku dar')}</button>`)}
    <div class="grid stats-grid" style="grid-template-columns:repeat(2,minmax(0,1fr))">${statCard(featureText(lang,'Overdue bills','Biilal dhacay'),String(overdue),'exclamation-circle',overdue?'red':'green')}${statCard(featureText(lang,'Upcoming bills','Biilal soo socda'),String(upcoming),'calendar2-event','blue')}</div>
    <section class="panel"><div class="panel-header"><div class="panel-title">${featureText(lang,'Outstanding bills','Biilasha aan la bixin')}</div><span class="pill">${items.length}</span></div>${items.length ? `<div class="feature-list">${items.map((item) => { const late = item.dueDate < today; const days = Math.max(0,Number(item.reminderDays)||0); return `<article class="feature-list-item"><div class="feature-list-main"><div class="feature-list-icon ${late?'danger':''}">${icon(late?'exclamation-circle':'calendar2')}</div><div><strong>${esc(item.name)}</strong><small>${esc(fmtDate(item.dueDate,lang))} · ${esc(item.walletId ? walletName(data,item.walletId) : featureText(lang,'No wallet selected','Wallet lama dooran'))}</small>${item.notes ? `<p>${esc(item.notes)}</p>` : ''}</div></div><div class="feature-list-side"><strong>${esc(featureAmount(item.amount,item.currency))}</strong><span class="pill ${late?'expense':'income'}">${late?featureText(lang,'Overdue','Wuu dhacay'):featureText(lang,'Due soon','Wuu soo dhow yahay')}</span><div class="table-actions"><button title="${featureText(lang,'Mark as paid','Calaamadee in la bixiyay')}" data-action="mark-bill-paid" data-id="${esc(item.id)}">${icon('check2-circle')}</button><button title="${featureText(lang,'Snooze 1 day','Dib u dhig maalin')}" data-action="snooze-bill" data-id="${esc(item.id)}">${icon('alarm')}</button><button title="${t(lang,'edit')}" data-action="edit-bill" data-id="${esc(item.id)}">${icon('pencil')}</button></div></div></article>`; }).join('')}</div>`:emptyState(lang)}</section>
    <section class="panel" style="margin-top:18px"><div class="panel-header"><div class="panel-title">${featureText(lang,'Paid bills','Biilasha la bixiyay')}</div></div>${(data.billReminders||[]).filter((item)=>item.status==='paid').length ? `<div class="table-wrap"><table><thead><tr><th>${featureText(lang,'Bill','Biil')}</th><th>${t(lang,'date')}</th><th>${t(lang,'amount')}</th><th>${t(lang,'status')}</th></tr></thead><tbody>${data.billReminders.filter((item)=>item.status==='paid').map((item)=>`<tr><td>${esc(item.name)}</td><td>${esc(fmtDate(item.paidDate || item.dueDate,lang))}</td><td>${esc(featureAmount(item.amount,item.currency))}</td><td><span class="pill income">${t(lang,'paid')}</span></td></tr>`).join('')}</tbody></table></div>`:emptyState(lang)}</section>`;
}

export function renderReconciliation(data, lang) {
  const summaries = getWalletSummaries(data);
  const records = (data.walletReconciliations || []).slice().sort((a,b)=>String(b.date||'').localeCompare(String(a.date||''))).slice(0,30);
  return `${header(featureText(lang,'Wallet reconciliation','Iswaafajinta wallet-yada'), featureText(lang,'Compare the app ledger with the real balance in your wallet and save a dated reconciliation record.','Is barbar dhig diiwaanka app-ka iyo lacagta dhabta ah ee wallet-ka, kuna kaydi warbixin taariikhaysan.'))}
    <div class="grid wallet-grid">${summaries.map((wallet)=>`<article class="wallet-card"><div class="wallet-top"><div class="wallet-heading"><div class="wallet-name">${esc(wallet.name)}</div><div class="wallet-meta">${featureText(lang,'Recorded ledger balance','Haraaga ku qoran app-ka')}</div></div><span class="wallet-symbol">${icon(wallet.icon||'wallet2')}</span></div><div class="wallet-balance">${esc(featureAmount(wallet.balance,wallet.currency))}</div><div class="wallet-meta">${esc(wallet.currency||'USD')}</div><div class="wallet-card-footer"><span class="pill">${wallet.transactionCount} ${t(lang,'records')}</span><button class="btn small" data-action="reconcile-wallet" data-id="${esc(wallet.id)}">${icon('clipboard-check')} ${featureText(lang,'Reconcile','Iswaafaji')}</button></div></article>`).join('')}</div>
    <section class="panel" style="margin-top:18px"><div class="panel-header"><div class="panel-title">${featureText(lang,'Reconciliation history','Taariikhda iswaafajinta')}</div><span class="pill">${records.length}</span></div>${records.length?`<div class="table-wrap"><table><thead><tr><th>${t(lang,'date')}</th><th>${t(lang,'wallet')}</th><th>${featureText(lang,'Ledger balance','Haraaga app-ka')}</th><th>${featureText(lang,'Actual balance','Haraaga dhabta ah')}</th><th>${featureText(lang,'Difference','Farqiga')}</th><th>${t(lang,'status')}</th><th>${t(lang,'notes')}</th></tr></thead><tbody>${records.map((item)=>`<tr><td>${esc(fmtDate(item.date,lang))}</td><td>${esc(item.walletName||walletName(data,item.walletId))}</td><td>${esc(featureAmount(item.ledgerBalance,item.currency))}</td><td>${esc(featureAmount(item.actualBalance,item.currency))}</td><td class="${item.difference<0?'amount-negative':'amount-positive'}">${esc(featureAmount(item.difference,item.currency))}</td><td><span class="pill ${item.status==='matched'?'income':'warning'}">${esc(item.status==='matched'?featureText(lang,'Matched','Isku mid'):featureText(lang,'Difference','Farqi'))}</span></td><td>${esc(item.notes||'—')}</td></tr>`).join('')}</tbody></table></div>`:emptyState(lang)}</section>`;
}

export function renderImportPage(data, lang, preview = null, fileName = '') {
  const wallets = data.wallets.filter((wallet)=>wallet.status!=='archived');
  const accepted = preview?.records || [];
  const issues = preview?.issues || [];
  return `${header(featureText(lang,'Import transactions','Soo geli macaamillo'),featureText(lang,'Import transactions from a CSV file or an Excel workbook. Your current records are not replaced.','Ka soo geli macaamillo CSV ama Excel. Diiwaannadaada hadda jira lama beddelayo.'))}
    <section class="panel"><div class="panel-header"><div class="panel-title">${featureText(lang,'Choose your file','Dooro faylka')}</div></div><div class="panel-body"><div class="import-dropzone">${icon('file-earmark-spreadsheet')}<strong>${featureText(lang,'Select CSV or Excel (.xlsx)','Dooro CSV ama Excel (.xlsx)')}</strong><small>${featureText(lang,'Use columns: Date, Type, Amount, Currency, Wallet, Category, Description, Source, Reference and Notes.','Isticmaal tiirar: Date, Type, Amount, Currency, Wallet, Category, Description, Source, Reference iyo Notes.')}</small><label class="btn secondary" for="transaction-import-file">${icon('upload')} ${featureText(lang,'Browse files','Dooro fayl')}</label><input class="hidden" id="transaction-import-file" type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></div>${fileName?`<p class="form-hint">${featureText(lang,'Selected file','Faylka la doortay')}: <strong>${esc(fileName)}</strong></p>`:''}
      ${preview?`<div class="import-preview"><div class="grid stats-grid" style="grid-template-columns:repeat(2,minmax(0,1fr))">${statCard(featureText(lang,'Valid rows','Safaf sax ah'),String(accepted.length),'check-circle','green')}${statCard(featureText(lang,'Rows to review','Safaf la hubinayo'),String(issues.length),'exclamation-circle',issues.length?'amber':'green')}</div><div class="form-field"><label>${featureText(lang,'Default wallet for rows without a wallet column','Wallet-ka safafka aan lahayn wallet')}</label><select id="import-default-wallet"><option value="">${featureText(lang,'Choose wallet','Dooro wallet')}</option>${wallets.map((wallet)=>`<option value="${esc(wallet.id)}">${esc(wallet.name)} (${esc(wallet.currency||'USD')})</option>`).join('')}</select></div><div class="table-wrap"><table><thead><tr><th>${t(lang,'date')}</th><th>${t(lang,'type')}</th><th>${t(lang,'category')}</th><th>${t(lang,'amount')}</th><th>${t(lang,'wallet')}</th></tr></thead><tbody>${accepted.slice(0,12).map((item)=>`<tr><td>${esc(item.date)}</td><td>${typePill(item.type,lang)}</td><td>${esc(item.category)}</td><td>${esc(featureAmount(item.amount,item.currency))}</td><td>${esc(item.walletName||'—')}</td></tr>`).join('')}</tbody></table></div>${issues.length?`<details class="import-issues"><summary>${featureText(lang,'Show invalid rows','Tus safafka aan saxda ahayn')}</summary>${issues.slice(0,30).map((issue)=>`<p>${esc(issue.sheet)} · ${featureText(lang,'row','saf')} ${issue.row}: ${esc(issue.reason)}</p>`).join('')}</details>`:''}<button class="btn" data-action="run-transaction-import" ${accepted.length?'':'disabled'}>${icon('database-add')} ${featureText(lang,'Import valid rows','Soo geli safafka saxda ah')} (${accepted.length})</button></div>`:''}</div></section>
    <section class="panel" style="margin-top:18px"><div class="panel-header"><div class="panel-title">${featureText(lang,'Import guide','Hagaha soo gelinta')}</div></div><div class="panel-body"><p>${featureText(lang,'Date must use YYYY-MM-DD. Type must be Income or Expense. Amount must be a positive number. Currency can be USD or SOS. Wallet names must match an existing wallet, or choose a default wallet above.','Taariikhdu ha ahaato YYYY-MM-DD. Nooca ha ahaado Income ama Expense. Lacagtu ha ka weynaatay eber. Currency waxay noqon kartaa USD ama SOS. Magaca wallet-ku waa inuu la mid noqdaa mid jira, ama dooro wallet caadi ah korka.')}</p><p class="form-hint">${featureText(lang,'Import skips existing rows with the same import identity, so re-importing the same file will not duplicate its rows.','Soo gelintu waxay ka boodayaa safaf hore loo soo geliyay oo isla aqoonsiga leh, sidaas darteed fayl isku mid ah laba jeer ma abuuro nuqullo.')}</p></div></section>`;
}

export function renderStatement(data, lang, month = toISODate().slice(0,7)) {
  const [year, monthNumber] = month.split('-').map(Number);
  const start = `${month}-01`;
  const end = toISODate(new Date(year, monthNumber, 0));
  const totals = rangeTotals(data,start,end);
  const rows = transactionRows({ transactions: totals.transactions, transfers: (data.transfers||[]).filter((item)=>live(item)&&item.date>=start&&item.date<=end) });
  const balances = getWalletBalancesAtDate(data,end);
  const profile = data.profile || {};
  return `${header(featureText(lang,'Monthly financial statement','Warbixinta maaliyadeed ee bisha'),featureText(lang,'A printable monthly statement with income, expenses, wallet movements and ending balances.','Warbixin bille ah oo la daabici karo: dakhli, kharash, wareejin iyo haraaga dhammaadka.'),`<button class="btn secondary" data-action="export-statement-xlsx">${icon('file-earmark-excel')} Excel</button><button class="btn" data-action="print-report">${icon('printer')} ${t(lang,'print')}</button>`)}
    <div class="filters"><label class="form-field"><span>${t(lang,'month')}</span><input id="statement-month" type="month" value="${esc(month)}"></label><span class="pill">${esc(start)} — ${esc(end)}</span></div>
    <article class="panel statement-paper"><div class="statement-brand"><div><h2>${esc(profile.fullName||'Ka Warqabe Finance')}</h2><p>${esc(profile.email||profile.phone||'Personal financial statement')}</p></div><span class="pill">${esc(month)}</span></div><div class="statement-summary grid stats-grid">${statCard(t(lang,'totalIncome'),featureAmount(totals.income,'USD'),'arrow-down-left-circle','green','USD equivalent')}${statCard(t(lang,'totalExpenses'),featureAmount(totals.expenses,'USD'),'arrow-up-right-circle','red','USD equivalent')}${statCard(t(lang,'netSavings'),featureAmount(totals.savings,'USD'),'piggy-bank','blue','USD equivalent')}${statCard(t(lang,'endingBalance'),featureAmount(balances.reduce((sum,item)=>sum+item.balanceUSD,0),'USD'),'wallet2','blue','USD equivalent')}</div>
    <section class="statement-section"><h3>${featureText(lang,'Transaction activity','Dhaqdhaqaaqa macaamillada')}</h3>${rows.length?`<div class="table-wrap"><table><thead><tr><th>${t(lang,'date')}</th><th>${t(lang,'description')}</th><th>${t(lang,'type')}</th><th>${t(lang,'wallet')}</th><th>${t(lang,'amount')}</th><th>USD equivalent</th></tr></thead><tbody>${rows.map((item)=>{const transfer=item.rowType==='transfer';const c=transfer?(item.fromCurrency||'USD'):(item.currency||'USD');const amount=transfer?(item.fromAmount??item.amount):item.amount;return `<tr><td>${esc(item.date)}</td><td>${esc(item.description||item.category||'—')}</td><td>${typePill(item.type,lang)}</td><td>${esc(transfer?`${walletName(data,item.fromWalletId)} → ${walletName(data,item.toWalletId)}`:walletName(data,item.walletId))}</td><td>${esc(featureAmount(amount,c))}</td><td>${esc(featureAmount(transfer?(Number.isFinite(Number(item.fromBaseAmountUSD))?Number(item.fromBaseAmountUSD):(c==='SOS'?amount/(Number(item.fromExchangeRate)||10000):amount)):Number.isFinite(Number(item.baseAmountUSD))?item.baseAmountUSD:(c==='SOS'?amount/(Number(item.exchangeRate)||Number(data.profile?.preferences?.sosPerUsd)||10000):amount),'USD'))}</td></tr>`;}).join('')}</tbody></table></div>`:emptyState(lang)}</section>
    <section class="statement-section"><h3>${featureText(lang,'Wallet ending balances','Haraaga wallet-yada')}</h3><div class="table-wrap"><table><thead><tr><th>${t(lang,'wallet')}</th><th>${featureText(lang,'Currency','Lacag')}</th><th>${featureText(lang,'Ending balance','Haraaga dhammaadka')}</th><th>USD equivalent</th></tr></thead><tbody>${balances.map((item)=>`<tr><td>${esc(item.name)}</td><td>${esc(item.currency)}</td><td>${esc(featureAmount(item.balance,item.currency))}</td><td>${esc(featureAmount(item.balanceUSD,'USD'))}</td></tr>`).join('')}</tbody></table></div></section><p class="statement-footnote">${featureText(lang,'Amounts in USD equivalent use the exchange rate recorded with each transaction. Wallet ending balances use the current rate in Settings.','Qiimaha u dhigma USD wuxuu adeegsanayaa sarifkii lagu qoray macaamil kasta. Haraaga wallet-yada wuxuu adeegsadaa sarifka hadda ku jira Settings.')}</p></article>`;
}

export function renderPage(page, data, lang, theme, extras = {}) {
  switch (page) {
    case 'dashboard': return renderDashboard(data, lang);
    case 'income': return renderIncomeExpense(data, lang, 'income', extras.search || '');
    case 'expenses': return renderIncomeExpense(data, lang, 'expense', extras.search || '');
    case 'transfers': return renderTransfers(data, lang);
    case 'transactions': return renderTransactions(data, lang, extras.search || '', extras.filters || {});
    case 'wallets': return renderWallets(data, lang);
    case 'budgets': return renderBudgets(data, lang);
    case 'debts': return renderDebts(data, lang);
    case 'recurring': return renderRecurring(data, lang);
    case 'reminders': return renderReminders(data, lang);
    case 'reconcile': return renderReconciliation(data, lang);
    case 'import': return renderImportPage(data, lang, extras.importPreview || null, extras.importFileName || '');
    case 'statements': return renderStatement(data, lang, extras.statementMonth || toISODate().slice(0,7));
    case 'reports': return renderReports(data, lang, extras.reportPeriod || 'monthly', extras.reportDate || toISODate());
    case 'analytics': return renderAnalytics(data, lang);
    case 'notifications': return renderNotifications(data, lang);
    case 'settings': return renderSettings(data, lang, theme);
    case 'profile': return renderProfile(data, lang, extras.avatarUrl || '');
    default: return renderDashboard(data, lang);
  }
}
