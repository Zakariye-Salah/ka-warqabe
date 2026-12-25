const n = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
const baseUSD = (item) => Number.isFinite(Number(item?.baseAmountUSD)) ? n(item.baseAmountUSD) : ((item?.currency || 'USD') === 'SOS' ? n(item?.amount) / Math.max(0.000001, n(item?.exchangeRate) || 10000) : n(item?.amount));
const currencyRate = (wallet, data) => Math.max(0.000001, n(data?.profile?.preferences?.sosPerUsd) || n(wallet?.exchangeRate) || 10000);
const walletUSD = (wallet, balance, data) => (wallet.currency || 'USD') === 'SOS' ? balance / currencyRate(wallet, data) : balance;
const transferBaseUSD = (item) => Number.isFinite(Number(item.fromBaseAmountUSD)) ? Number(item.fromBaseAmountUSD) : ((item.fromCurrency || 'USD') === 'SOS' ? n(item.fromAmount ?? item.amount) / Math.max(0.000001, n(item.fromExchangeRate) || n(item.exchangeRate) || 10000) : n(item.fromAmount ?? item.amount));
const live = (item) => item.status !== 'deleted' && item.status !== 'archived';
const isNormalIncome = (item) => item.type === 'income' && !item.isDebtRepayment && live(item);
const isNormalExpense = (item) => item.type === 'expense' && !item.isDebtRepayment && live(item);

export function money(value, currency = 'USD') {
  const amount = n(value);
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
  } catch {
    return `$${amount.toFixed(2)}`;
  }
}

export function dateLabel(value, locale = 'en') {
  if (!value) return '—';
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function getWalletSummaries(data) {
  const wallets = (data.wallets || []).filter(live);
  return wallets.map((wallet) => {
    const transactions = (data.transactions || []).filter((item) => item.walletId === wallet.id && live(item));
    const transfers = (data.transfers || []).filter((item) => live(item) && (item.fromWalletId === wallet.id || item.toWalletId === wallet.id));
    const income = transactions.filter((item) => item.type === 'income').reduce((sum, item) => sum + n(item.amount), 0);
    const expense = transactions.filter((item) => item.type === 'expense').reduce((sum, item) => sum + n(item.amount), 0);
    const sent = transfers.filter((item) => item.fromWalletId === wallet.id).reduce((sum, item) => sum + n(item.fromAmount ?? item.amount), 0);
    const received = transfers.filter((item) => item.toWalletId === wallet.id).reduce((sum, item) => sum + n(item.toAmount ?? item.amount), 0);
    const balance = n(wallet.openingBalance) + income - expense - sent + received;
    return { ...wallet, currency: wallet.currency || 'USD', balance, balanceUSD: walletUSD(wallet, balance, data), totalReceived: income + received, totalSent: sent, totalExpenses: expense, totalOutflow: expense + sent, income, expense, sent, received, transactionCount: transactions.length + transfers.length };
  });
}

export function getTotals(data, referenceDate = new Date()) {
  const txs = (data.transactions || []).filter(live);
  const incomes = txs.filter(isNormalIncome);
  const expenses = txs.filter(isNormalExpense);
  const totalIncome = incomes.reduce((sum, item) => sum + baseUSD(item), 0);
  const totalExpenses = expenses.reduce((sum, item) => sum + baseUSD(item), 0);
  const today = toISODate(referenceDate);
  const month = today.slice(0, 7);
  const todayIncome = incomes.filter((item) => item.date === today).reduce((sum, item) => sum + baseUSD(item), 0);
  const todayExpenses = expenses.filter((item) => item.date === today).reduce((sum, item) => sum + baseUSD(item), 0);
  const monthIncome = incomes.filter((item) => String(item.date).startsWith(month)).reduce((sum, item) => sum + baseUSD(item), 0);
  const monthExpenses = expenses.filter((item) => String(item.date).startsWith(month)).reduce((sum, item) => sum + baseUSD(item), 0);
  const walletSummaries = getWalletSummaries(data);
  const totalBalance = walletSummaries.reduce((sum, item) => sum + item.balanceUSD, 0);
  const transferCount = (data.transfers || []).filter(live).length;
  return {
    totalIncome, totalExpenses, netSavings: totalIncome - totalExpenses,
    monthlyIncome: monthIncome, monthlyExpenses: monthExpenses,
    todayIncome, todayExpenses, totalBalance,
    transferCount, walletSummaries,
    totalSavings: totalIncome - totalExpenses
  };
}

export function toISODate(date = new Date()) {
  const d = new Date(date);
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

export function transactionRows(data) {
  const transactions = (data.transactions || []).filter(live).map((item) => ({ ...item, rowType: 'transaction' }));
  const transfers = (data.transfers || []).filter(live).map((item) => ({
    ...item, type: 'transfer', rowType: 'transfer',
    category: 'Wallet Transfer', amount: n(item.amount),
    description: item.description || 'Wallet transfer',
    walletId: item.fromWalletId
  }));
  return [...transactions, ...transfers].sort((a, b) => (n(b.timestamp) - n(a.timestamp)) || `${b.date || ''} ${b.time || ''}`.localeCompare(`${a.date || ''} ${a.time || ''}`));
}

export function monthSeries(data, count = 6, fromDate = new Date()) {
  const labels = [];
  const income = [];
  const expenses = [];
  const base = new Date(fromDate.getFullYear(), fromDate.getMonth(), 1);
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(base.getFullYear(), base.getMonth() - i, 1);
    const month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    labels.push(d.toLocaleDateString(undefined, { month: 'short' }));
    income.push((data.transactions || []).filter((item) => isNormalIncome(item) && String(item.date).startsWith(month)).reduce((s, x) => s + baseUSD(x), 0));
    expenses.push((data.transactions || []).filter((item) => isNormalExpense(item) && String(item.date).startsWith(month)).reduce((s, x) => s + baseUSD(x), 0));
  }
  return { labels, income, expenses };
}

export function breakdown(data, type = 'expense', field = 'category') {
  const list = (data.transactions || []).filter((item) => type === 'income' ? isNormalIncome(item) : isNormalExpense(item));
  const totals = new Map();
  list.forEach((item) => {
    const key = String(item[field] || (field === 'category' ? 'Other' : 'Unknown')).trim() || 'Other';
    totals.set(key, (totals.get(key) || 0) + baseUSD(item));
  });
  return [...totals.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
}

export function expensesByMonthAndCategory(data, month) {
  const result = new Map();
  (data.transactions || []).filter((item) => isNormalExpense(item) && String(item.date).startsWith(month)).forEach((item) => {
    result.set(item.category || 'Other', (result.get(item.category || 'Other') || 0) + baseUSD(item));
  });
  return result;
}

export function rangeTotals(data, start, end) {
  const items = (data.transactions || []).filter((item) => live(item) && item.date >= start && item.date <= end);
  const incomes = items.filter(isNormalIncome).reduce((s, x) => s + baseUSD(x), 0);
  const expenses = items.filter(isNormalExpense).reduce((s, x) => s + baseUSD(x), 0);
  const debtPayments = items.filter((x) => x.isDebtRepayment).reduce((s, x) => s + baseUSD(x), 0);
  const transfers = (data.transfers || []).filter((x) => live(x) && x.date >= start && x.date <= end);
  const fees = items.filter((x) => x.isTransferFee).reduce((s, x) => s + baseUSD(x), 0);
  return { income: incomes, expenses, savings: incomes - expenses, debtPayments, transferCount: transfers.length, transferVolume: transfers.reduce((s, x) => s + transferBaseUSD(x), 0), transferFees: fees, transactions: items };
}

export function budgetStatus(data, budget) {
  const spent = (data.transactions || []).filter((item) => isNormalExpense(item) && String(item.date || '').startsWith(budget.month) && item.category === budget.category).reduce((sum, item) => sum + baseUSD(item), 0);
  const limit = n(budget.limitAmount);
  const percent = limit > 0 ? (spent / limit) * 100 : 0;
  return { spent, limit, remaining: limit - spent, percent, exceeded: percent > 100, warning: percent >= 80 };
}

export function averageDailyExpense(data, days = 30, endDate = new Date()) {
  const end = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
  const start = new Date(end); start.setDate(start.getDate() - (days - 1));
  const total = (data.transactions || []).filter((item) => isNormalExpense(item) && item.date >= toISODate(start) && item.date <= toISODate(end)).reduce((sum, item) => sum + baseUSD(item), 0);
  return total / days;
}

export function topPeopleAndPlaces(data) {
  return {
    people: breakdown(data, 'expense', 'receiverName').filter((x) => x.name !== 'Unknown'),
    places: breakdown(data, 'expense', 'location').filter((x) => x.name !== 'Unknown')
  };
}


// Total wallet balance as at the end of a given day, based on the ledger.
// Debt repayments affect wallet cash movement even though they are excluded
// from ordinary income/expense performance totals.
export function getWalletBalancesAtDate(data, endDate) {
  const end = String(endDate || toISODate());
  return (data.wallets || []).filter(live).map((wallet) => {
    const txDelta = (data.transactions || [])
      .filter((item) => live(item) && item.walletId === wallet.id && String(item.date || '') <= end)
      .reduce((delta, item) => delta + (item.type === 'income' ? n(item.amount) : -n(item.amount)), 0);
    const transferDelta = (data.transfers || [])
      .filter((item) => live(item) && String(item.date || '') <= end)
      .reduce((delta, item) => {
        if (item.fromWalletId === wallet.id) return delta - n(item.fromAmount ?? item.amount);
        if (item.toWalletId === wallet.id) return delta + n(item.toAmount ?? item.amount);
        return delta;
      }, 0);
    const balance = n(wallet.openingBalance) + txDelta + transferDelta;
    return { id: wallet.id, name: wallet.name, currency: wallet.currency || 'USD', balance, balanceUSD: walletUSD(wallet, balance, data) };
  });
}

export function getTotalBalanceAtDate(data, endDate) {
  return getWalletBalancesAtDate(data, endDate).reduce((sum, wallet) => sum + wallet.balanceUSD, 0);
}
