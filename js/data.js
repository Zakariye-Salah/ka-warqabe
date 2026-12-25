import {
  collection, doc, getDoc, getDocs, runTransaction, serverTimestamp,
  setDoc, updateDoc, writeBatch, query, orderBy, limit
} from './firebase-sdk.js';
import { getActiveFirebaseServices } from './firebase.js';
import { storageRef, uploadBytes, getDownloadURL, deleteObject } from './firebase-sdk.js';

const userRoot = (uid) => doc(getActiveFirebaseServices().db, 'users', uid);
const col = (uid, name) => collection(getActiveFirebaseServices().db, 'users', uid, name);
const ref = (uid, name, id) => doc(getActiveFirebaseServices().db, 'users', uid, name, id);
const cleanNumber = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
const active = (item) => item.status !== 'deleted' && item.status !== 'archived';

export async function ensureUserProfile(user, phone) {
  const profileRef = userRoot(user.uid);
  const snap = await getDoc(profileRef);
  if (!snap.exists()) {
    await setDoc(profileRef, {
      uid: user.uid,
      fullName: user.displayName || 'User',
      phone: phone || user.phoneNumber || '',
      email: user.email && !user.email.endsWith('@phone.ka-warqabe.app') ? user.email : '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      preferences: { language: 'en', theme: 'light', currency: 'USD', defaultWalletId: 'evc-plus' }
    });
  } else {
    const patch = { updatedAt: serverTimestamp() };
    const existing = snap.data() || {};
    if (phone && !existing.phone) patch.phone = phone;
    if (user.email && !user.email.endsWith('@phone.ka-warqabe.app') && !existing.email) patch.email = user.email;
    if ((!existing.fullName || existing.fullName === 'User') && user.displayName) patch.fullName = user.displayName;
    await updateDoc(profileRef, patch);
  }
  const wallets = await getDocs(col(user.uid, 'wallets'));
  if (wallets.empty) {
    const defaults = [
      { id: 'evc-plus', name: 'EVC Plus', openingBalance: 0, icon: 'phone', color: 'blue', status: 'active' },
      { id: 'edahab', name: 'eDahab', openingBalance: 0, icon: 'wallet2', color: 'green', status: 'active' },
      { id: 'jeeb', name: 'Jeeb', openingBalance: 0, icon: 'wallet', color: 'purple', status: 'active' },
      { id: 'cash-usd', name: 'Cash USD', openingBalance: 0, icon: 'cash-stack', color: 'amber', status: 'active' }
    ];
    const batch = writeBatch(getActiveFirebaseServices().db);
    defaults.forEach((wallet) => {
      const walletRef = ref(user.uid, 'wallets', wallet.id);
      batch.set(walletRef, { ...wallet, uid: user.uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    });
    await batch.commit();
  }
}

export async function loadAll(uid) {
  const names = ['wallets', 'transactions', 'transfers', 'budgets', 'debts', 'notifications', 'auditLogs', 'recurringTransactions', 'billReminders', 'walletReconciliations'];
  // Load the user's own subcollections; sorting is performed locally so legacy records remain visible.
  const safe = await Promise.all(names.map((name) => getDocs(col(uid, name))));
  const data = Object.fromEntries(names.map((name, index) => [name, safe[index].docs.map((d) => ({ id: d.id, ...d.data() }))]));
  for (const key of names) data[key] = data[key].filter(active);
  const profileSnap = await getDoc(userRoot(uid));
  data.profile = profileSnap.exists() ? { id: uid, ...profileSnap.data() } : {};
  const paymentGroups = await Promise.all(data.debts.map(async (debt) => {
    const paymentSnapshot = await getDocs(collection(getActiveFirebaseServices().db, 'users', uid, 'debts', debt.id, 'payments'));
    return paymentSnapshot.docs.map((payment) => ({ id: payment.id, debtId: debt.id, ...payment.data() }));
  }));
  data.debtPayments = paymentGroups.flat().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  data.transactions.sort((a, b) => `${b.date || ''} ${b.time || ''}`.localeCompare(`${a.date || ''} ${a.time || ''}`));
  data.transfers.sort((a, b) => `${b.date || ''} ${b.time || ''}`.localeCompare(`${a.date || ''} ${a.time || ''}`));
  data.wallets.sort((a, b) => a.name.localeCompare(b.name));
  data.notifications.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
  return data;
}

function makeAudit(uid, transaction, entity, entityId, action, before = null, after = null) {
  const auditRef = doc(col(uid, 'auditLogs'));
  transaction.set(auditRef, {
    entity, entityId, action,
    before: before ? JSON.parse(JSON.stringify(before)) : null,
    after: after ? JSON.parse(JSON.stringify(after)) : null,
    createdAt: serverTimestamp()
  });
}

function normalizedTransaction(uid, input, id, previous = {}) {
  const amount = cleanNumber(input.amount);
  if (!(amount > 0)) throw new Error('Lacagtu waa inay ka weyn tahay eber.');
  if (!['income', 'expense'].includes(input.type)) throw new Error('Nooca macaamilku sax ma aha.');
  if (!input.walletId) throw new Error('Dooro wallet-ka.');
  if (!input.date) throw new Error('Dooro taariikhda.');
  return {
    ...previous,
    id, uid,
    type: input.type,
    amount,
    currency: ['USD', 'SOS'].includes(input.currency) ? input.currency : 'USD',
    exchangeRate: Math.max(0.000001, cleanNumber(input.exchangeRate) || ((input.currency || 'USD') === 'SOS' ? 10000 : 1)),
    baseAmountUSD: (['USD', 'SOS'].includes(input.currency) ? input.currency : 'USD') === 'SOS' ? amount / Math.max(0.000001, cleanNumber(input.exchangeRate) || 10000) : amount,
    ...(input.importKey ? { importKey: String(input.importKey).slice(0, 100) } : {}),
    category: String(input.category || 'Other').slice(0, 80),
    source: String(input.source || '').slice(0, 120),
    senderName: String(input.senderName || '').slice(0, 120),
    senderPhone: String(input.senderPhone || '').slice(0, 40),
    receiverName: String(input.receiverName || '').slice(0, 120),
    receiverPhone: String(input.receiverPhone || '').slice(0, 40),
    location: String(input.location || '').slice(0, 160),
    walletId: String(input.walletId),
    date: String(input.date),
    time: String(input.time || '12:00'),
    timestamp: new Date(`${input.date}T${input.time || '12:00'}:00`).getTime(),
    referenceNumber: String(input.referenceNumber || '').slice(0, 100),
    description: String(input.description || '').slice(0, 500),
    notes: String(input.notes || '').slice(0, 1200),
    isDebtRepayment: Boolean(input.isDebtRepayment || false),
    linkedDebtId: input.linkedDebtId || null,
    linkedTransferId: input.linkedTransferId || null,
    linkedBillId: input.linkedBillId || null,
    status: 'active',
    updatedAt: serverTimestamp()
  };
}

export async function saveTransaction(uid, input, id = null) {
  const transactionId = id || doc(col(uid, 'transactions')).id;
  const transactionRef = ref(uid, 'transactions', transactionId);
  const walletRef = ref(uid, 'wallets', input.walletId);
  await runTransaction(getActiveFirebaseServices().db, async (tx) => {
    const oldSnap = id ? await tx.get(transactionRef) : null;
    const walletSnap = await tx.get(walletRef);
    if (!walletSnap.exists()) throw new Error('Wallet-ka la doortay lama helin.');
    const walletCurrency = walletSnap.data().currency || 'USD';
    const transactionCurrency = input.currency || walletCurrency;
    if (transactionCurrency !== walletCurrency) throw new Error(`Transaction currency must match this wallet (${walletCurrency}).`);
    if (id && (!oldSnap?.exists() || !active(oldSnap.data()))) throw new Error('Macaamilka lama helin ama waa la tirtiray.');
    const before = id ? oldSnap.data() : null;
    if (before?.linkedTransferId) throw new Error('Kharashka transfer-ka ka beddel qaybta Transfers.');
    if (before?.linkedDebtId || before?.isDebtRepayment) throw new Error('Dib-u-bixinta deynta ka maamul qaybta Debts.');
    if (before?.linkedBillId || before?.isBillPayment) throw new Error('Manage this payment from the Bill Reminders page.');
    const normalized = normalizedTransaction(uid, { ...input, currency: transactionCurrency, exchangeRate: cleanNumber(input.exchangeRate) || cleanNumber(walletSnap.data().exchangeRate) || (transactionCurrency === 'SOS' ? 10000 : 1) }, transactionId, before || {});
    tx.set(transactionRef, { ...normalized, createdAt: before?.createdAt || serverTimestamp() });
    makeAudit(uid, tx, 'transaction', transactionId, id ? 'update' : 'create', before, normalized);
  });
  return transactionId;
}

export async function deleteTransaction(uid, id) {
  const transactionRef = ref(uid, 'transactions', id);
  await runTransaction(getActiveFirebaseServices().db, async (tx) => {
    const snap = await tx.get(transactionRef);
    if (!snap.exists() || !active(snap.data())) throw new Error('Macaamilka lama helin.');
    const before = snap.data();
    if (before.linkedTransferId) throw new Error('Kharashka transfer-ka ka tirtir qaybta Transfers.');
    if (before.linkedDebtId || before.isDebtRepayment) throw new Error('Dib-u-bixinta deynta ka maamul qaybta Debts.');
    if (before.linkedBillId || before.isBillPayment) throw new Error('Manage this payment from the Bill Reminders page.');
    tx.update(transactionRef, { status: 'deleted', deletedAt: serverTimestamp(), updatedAt: serverTimestamp() });
    makeAudit(uid, tx, 'transaction', id, 'delete', before, { status: 'deleted' });
  });
}

export async function saveTransfer(uid, input, id = null) {
  const transferId = id || doc(col(uid, 'transfers')).id;
  const transferRef = ref(uid, 'transfers', transferId);
  const feeId = `transfer-fee-${transferId}`;
  const feeRef = ref(uid, 'transactions', feeId);
  if (!input.fromWalletId || !input.toWalletId || input.fromWalletId === input.toWalletId) throw new Error('Dooro laba wallet oo kala duwan.');
  const amount = cleanNumber(input.amount);
  const receivedAmountInput = input.receivedAmount === '' || input.receivedAmount == null ? amount : cleanNumber(input.receivedAmount);
  const fee = cleanNumber(input.fee);
  const exchangeRate = Math.max(0.000001, cleanNumber(input.exchangeRate) || 1);
  if (!(amount > 0) || !(receivedAmountInput > 0) || fee < 0) throw new Error('Geli lacag iyo khidmad sax ah.');
  if (!input.date) throw new Error('Dooro taariikhda.');
  const fromRef = ref(uid, 'wallets', input.fromWalletId);
  const toRef = ref(uid, 'wallets', input.toWalletId);
  await runTransaction(getActiveFirebaseServices().db, async (tx) => {
    const oldSnap = id ? await tx.get(transferRef) : null;
    const feeSnap = await tx.get(feeRef);
    const fromSnap = await tx.get(fromRef);
    const toSnap = await tx.get(toRef);
    if (!fromSnap.exists() || !toSnap.exists()) throw new Error('Mid ka mid ah wallet-yada lama helin.');
    const fromCurrency = fromSnap.data().currency || 'USD';
    const toCurrency = toSnap.data().currency || 'USD';
    const fromExchangeRate = Math.max(0.000001, cleanNumber(fromSnap.data().exchangeRate) || (fromCurrency === 'SOS' ? 10000 : 1));
    const toExchangeRate = Math.max(0.000001, cleanNumber(toSnap.data().exchangeRate) || (toCurrency === 'SOS' ? 10000 : 1));
    const receivedAmount = fromCurrency === toCurrency ? amount : receivedAmountInput;
    if (fromCurrency !== toCurrency && !(input.receivedAmount && exchangeRate > 0)) throw new Error('For a USD/SOS transfer, enter the amount received and the exchange rate.');
    if (id && (!oldSnap?.exists() || !active(oldSnap.data()))) throw new Error('Transfer-ka lama helin.');
    const before = id ? oldSnap.data() : null;
    const after = {
      id: transferId, uid,
      fromWalletId: input.fromWalletId,
      toWalletId: input.toWalletId,
      amount, fromAmount: amount, toAmount: receivedAmount, fromCurrency, toCurrency, exchangeRate: fromCurrency === toCurrency ? 1 : exchangeRate, fromExchangeRate, toExchangeRate,
      fromBaseAmountUSD: fromCurrency === 'SOS' ? amount / fromExchangeRate : amount,
      toBaseAmountUSD: toCurrency === 'SOS' ? receivedAmount / toExchangeRate : receivedAmount, fee,
      date: String(input.date), time: String(input.time || '12:00'),
      timestamp: new Date(`${input.date}T${input.time || '12:00'}:00`).getTime(),
      referenceNumber: String(input.referenceNumber || '').slice(0, 100),
      description: String(input.description || '').slice(0, 500),
      status: 'active', updatedAt: serverTimestamp(),
      createdAt: before?.createdAt || serverTimestamp()
    };
    tx.set(transferRef, after);
    if (fee > 0) {
      const feeData = normalizedTransaction(uid, {
        type: 'expense', amount: fee, currency: fromCurrency, exchangeRate: fromExchangeRate, category: 'Transfer Fee', walletId: input.fromWalletId,
        date: input.date, time: input.time || '12:00', description: `Transfer fee: ${input.description || 'Wallet transfer'}`,
        referenceNumber: input.referenceNumber || '', linkedTransferId: transferId
      }, feeId, feeSnap.exists() ? feeSnap.data() : {});
      tx.set(feeRef, { ...feeData, isTransferFee: true, createdAt: feeSnap.data()?.createdAt || serverTimestamp() });
    } else if (feeSnap.exists()) {
      tx.update(feeRef, { status: 'deleted', updatedAt: serverTimestamp() });
    }
    makeAudit(uid, tx, 'transfer', transferId, id ? 'update' : 'create', before, after);
  });
  return transferId;
}

export async function deleteTransfer(uid, id) {
  const transferRef = ref(uid, 'transfers', id);
  const feeRef = ref(uid, 'transactions', `transfer-fee-${id}`);
  await runTransaction(getActiveFirebaseServices().db, async (tx) => {
    const snap = await tx.get(transferRef);
    const feeSnap = await tx.get(feeRef);
    if (!snap.exists() || !active(snap.data())) throw new Error('Transfer-ka lama helin.');
    const before = snap.data();
    tx.update(transferRef, { status: 'deleted', deletedAt: serverTimestamp(), updatedAt: serverTimestamp() });
    if (feeSnap.exists()) tx.update(feeRef, { status: 'deleted', deletedAt: serverTimestamp(), updatedAt: serverTimestamp() });
    makeAudit(uid, tx, 'transfer', id, 'delete', before, { status: 'deleted' });
  });
}

export async function saveWallet(uid, input, id = null) {
  const walletId = id || doc(col(uid, 'wallets')).id;
  const walletRef = ref(uid, 'wallets', walletId);
  const name = String(input.name || '').trim();
  const openingBalance = cleanNumber(input.openingBalance);
  if (!name) throw new Error('Geli magaca wallet-ka.');
  if (!Number.isFinite(openingBalance)) throw new Error('Opening balance sax ma aha.');
  await runTransaction(getActiveFirebaseServices().db, async (tx) => {
    const snap = id ? await tx.get(walletRef) : null;
    if (id && (!snap?.exists() || snap.data().status === 'archived')) throw new Error('Wallet-ka lama helin.');
    const before = id ? snap.data() : null;
    const requestedCurrency = ['USD','SOS'].includes(input.currency) ? input.currency : (before?.currency || 'USD');
    if (before && (before.currency || 'USD') !== requestedCurrency) throw new Error('A wallet currency cannot be changed after creation because it would alter the meaning of existing records. Create a new wallet in the other currency instead.');
    const after = {
      id: walletId, uid, name, openingBalance, currency: requestedCurrency,
      exchangeRate: Math.max(0.000001, cleanNumber(input.exchangeRate) || cleanNumber(before?.exchangeRate) || (requestedCurrency === 'SOS' ? 10000 : 1)),
      icon: String(input.icon || before?.icon || 'wallet2'),
      color: String(input.color || before?.color || 'blue'),
      status: 'active',
      createdAt: before?.createdAt || serverTimestamp(), updatedAt: serverTimestamp()
    };
    tx.set(walletRef, after);
    makeAudit(uid, tx, 'wallet', walletId, id ? 'update' : 'create', before, after);
  });
  return walletId;
}

export async function archiveWallet(uid, id) {
  const walletRef = ref(uid, 'wallets', id);
  await runTransaction(getActiveFirebaseServices().db, async (tx) => {
    const snap = await tx.get(walletRef);
    if (!snap.exists()) throw new Error('Wallet-ka lama helin.');
    const before = snap.data();
    tx.update(walletRef, { status: 'archived', archivedAt: serverTimestamp(), updatedAt: serverTimestamp() });
    makeAudit(uid, tx, 'wallet', id, 'archive', before, { status: 'archived' });
  });
}

export async function saveBudget(uid, input, id = null) {
  const budgetId = id || doc(col(uid, 'budgets')).id;
  const budgetRef = ref(uid, 'budgets', budgetId);
  const limitAmount = cleanNumber(input.limitAmount);
  if (!(limitAmount > 0) || !input.category || !/^\d{4}-\d{2}$/.test(input.month)) throw new Error('Hubi qaybta, bisha iyo miisaaniyadda.');
  await runTransaction(getActiveFirebaseServices().db, async (tx) => {
    const snap = id ? await tx.get(budgetRef) : null;
    const before = id && snap?.exists() ? snap.data() : null;
    const after = {
      id: budgetId, uid, category: String(input.category), month: String(input.month),
      limitAmount, notes: String(input.notes || '').slice(0, 500), status: 'active',
      createdAt: before?.createdAt || serverTimestamp(), updatedAt: serverTimestamp()
    };
    tx.set(budgetRef, after);
    makeAudit(uid, tx, 'budget', budgetId, id ? 'update' : 'create', before, after);
  });
  return budgetId;
}

export async function deleteBudget(uid, id) {
  const budgetRef = ref(uid, 'budgets', id);
  await runTransaction(getActiveFirebaseServices().db, async (tx) => {
    const snap = await tx.get(budgetRef);
    if (!snap.exists()) return;
    const before = snap.data();
    tx.update(budgetRef, { status: 'deleted', deletedAt: serverTimestamp(), updatedAt: serverTimestamp() });
    makeAudit(uid, tx, 'budget', id, 'delete', before, { status: 'deleted' });
  });
}

export async function saveDebt(uid, input, id = null) {
  const debtId = id || doc(col(uid, 'debts')).id;
  const debtRef = ref(uid, 'debts', debtId);
  const originalAmount = cleanNumber(input.originalAmount);
  if (!['owed_to_me', 'i_owe'].includes(input.direction)) throw new Error('Nooca deynta sax ma aha.');
  if (!input.personName?.trim() || !(originalAmount > 0) || !input.borrowDate) throw new Error('Buuxi qofka, lacagta iyo taariikhda.');
  await runTransaction(getActiveFirebaseServices().db, async (tx) => {
    const snap = id ? await tx.get(debtRef) : null;
    if (id && (!snap?.exists() || !active(snap.data()))) throw new Error('Deynta lama helin.');
    const before = id ? snap.data() : null;
    if (before && before.direction !== input.direction && before.repaidAmount > 0) throw new Error('Nooca deynta lama beddeli karo marka lacag laga bixiyo.');
    const currency = ['USD', 'SOS'].includes(input.currency) ? input.currency : (before?.currency || 'USD');
    if (before && (before.currency || 'USD') !== currency) throw new Error('Currency-ga deynta lama beddeli karo marka deynta la sameeyo. Samee deyn cusub haddii currency-gu khaldan yahay.');
    const exchangeRate = currency === 'SOS' ? Math.max(0.000001, cleanNumber(input.exchangeRate || before?.exchangeRate || 10000)) : 1;
    const repaidAmount = cleanNumber(before?.repaidAmount);
    if (originalAmount + 0.00001 < repaidAmount) throw new Error('Lacagta asalka ahi kama yaraan karto lacagtii hore loo bixiyay.');
    const after = {
      id: debtId, uid, direction: input.direction,
      personName: String(input.personName).trim().slice(0, 120),
      phone: String(input.phone || '').slice(0, 40),
      originalAmount, currency, exchangeRate,
      baseOriginalAmountUSD: currency === 'SOS' ? originalAmount / exchangeRate : originalAmount,
      repaidAmount,
      remainingAmount: Math.max(0, originalAmount - repaidAmount),
      borrowDate: String(input.borrowDate), expectedDate: String(input.expectedDate || ''),
      notes: String(input.notes || '').slice(0, 1000), status: 'active',
      createdAt: before?.createdAt || serverTimestamp(), updatedAt: serverTimestamp()
    };
    tx.set(debtRef, after);
    makeAudit(uid, tx, 'debt', debtId, id ? 'update' : 'create', before, after);
  });
  return debtId;
}

export async function payDebt(uid, debtId, input) {
  const debtRef = ref(uid, 'debts', debtId);
  const paymentId = doc(collection(getActiveFirebaseServices().db, 'users', uid, 'debts', debtId, 'payments')).id;
  const paymentRef = doc(getActiveFirebaseServices().db, 'users', uid, 'debts', debtId, 'payments', paymentId);
  const transactionId = doc(col(uid, 'transactions')).id;
  const transactionRef = ref(uid, 'transactions', transactionId);
  const walletRef = ref(uid, 'wallets', input.walletId);
  const amount = cleanNumber(input.amount);
  if (!(amount > 0) || !input.walletId || !input.date) throw new Error('Geli lacag, wallet iyo taariikh sax ah.');
  await runTransaction(getActiveFirebaseServices().db, async (tx) => {
    const debtSnap = await tx.get(debtRef);
    const walletSnap = await tx.get(walletRef);
    if (!debtSnap.exists() || !active(debtSnap.data())) throw new Error('Deynta lama helin.');
    if (!walletSnap.exists()) throw new Error('Wallet-ka lama helin.');
    const debt = debtSnap.data();
    const debtCurrency = debt.currency || 'USD';
    const walletCurrency = walletSnap.data().currency || 'USD';
    if (walletCurrency !== debtCurrency) throw new Error(`Choose a ${debtCurrency} wallet to record this debt payment.`);
    const remaining = cleanNumber(debt.remainingAmount);
    if (amount > remaining + 0.00001) throw new Error('Lacagta aad gelisay waxay ka badan tahay inta hartay.');
    const type = debt.direction === 'owed_to_me' ? 'income' : 'expense';
    const exchangeRate = debtCurrency === 'SOS' ? Math.max(0.000001, cleanNumber(walletSnap.data().exchangeRate || debt.exchangeRate || 10000)) : 1;
    const transactionData = normalizedTransaction(uid, {
      type, amount, currency: debtCurrency, exchangeRate, category: debt.direction === 'owed_to_me' ? 'Debt Repayment' : 'Debt Payment',
      senderName: debt.direction === 'owed_to_me' ? debt.personName : '',
      receiverName: debt.direction === 'i_owe' ? debt.personName : '',
      walletId: input.walletId, date: input.date, time: input.time || '12:00',
      description: input.notes || `Debt payment — ${debt.personName}`,
      notes: input.notes || '', isDebtRepayment: true, linkedDebtId: debtId
    }, transactionId);
    tx.set(transactionRef, { ...transactionData, createdAt: serverTimestamp() });
    tx.set(paymentRef, {
      id: paymentId, debtId, transactionId, amount, currency: debtCurrency, exchangeRate,
      baseAmountUSD: debtCurrency === 'SOS' ? amount / exchangeRate : amount, walletId: input.walletId,
      date: String(input.date), time: String(input.time || '12:00'),
      notes: String(input.notes || ''), createdAt: serverTimestamp()
    });
    tx.update(debtRef, {
      repaidAmount: cleanNumber(debt.repaidAmount) + amount,
      remainingAmount: Math.max(0, remaining - amount),
      updatedAt: serverTimestamp()
    });
    makeAudit(uid, tx, 'debt', debtId, 'payment', debt, { amount, remainingAmount: Math.max(0, remaining - amount) });
  });
  return transactionId;
}

// --- Productivity and reconciliation features ---
function addMonthsISO(dateString, months, anchorDay = null) {
  const date = new Date(`${dateString}T12:00:00`);
  const preferredDay = Number(anchorDay) || date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() + months);
  const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  date.setDate(Math.min(preferredDay, lastDay));
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
function nextRecurringDate(dateString, frequency, anchorDay = null) {
  if (frequency === 'weekly') { const d = new Date(`${dateString}T12:00:00`); d.setDate(d.getDate() + 7); return d.toISOString().slice(0, 10); }
  if (frequency === 'yearly') return addMonthsISO(dateString, 12, anchorDay);
  return addMonthsISO(dateString, 1, anchorDay);
}

export async function saveRecurringTransaction(uid, input, id = null) {
  const recurringId = id || doc(col(uid, 'recurringTransactions')).id;
  const recurringRef = ref(uid, 'recurringTransactions', recurringId);
  const amount = cleanNumber(input.amount);
  if (!(amount > 0) || !['income','expense'].includes(input.type) || !input.walletId || !input.startDate) throw new Error('Enter a valid amount, type, wallet and start date.');
  if (!['weekly','monthly','yearly'].includes(input.frequency)) throw new Error('Choose weekly, monthly or yearly frequency.');
  const walletSnap = await getDoc(ref(uid, 'wallets', input.walletId));
  if (!walletSnap.exists()) throw new Error('Wallet not found.');
  const currency = walletSnap.data().currency || 'USD';
  const old = id ? await getDoc(recurringRef) : null;
  const before = old?.exists() ? old.data() : null;
  const after = {
    id: recurringId, uid, type: input.type, amount, currency,
    exchangeRate: Math.max(0.000001, cleanNumber(input.exchangeRate) || walletSnap.data().exchangeRate || (currency === 'SOS' ? 10000 : 1)),
    category: String(input.category || 'Other').slice(0,80),
    source: String(input.source || '').slice(0,120),
    walletId: String(input.walletId), frequency: input.frequency,
    startDate: String(input.startDate), nextDate: before?.nextDate || String(input.startDate),
    anchorDay: Number(before?.anchorDay) || new Date(`${input.startDate}T12:00:00`).getDate(),
    endDate: String(input.endDate || ''), description: String(input.description || '').slice(0,500),
    status: input.status === 'paused' ? 'paused' : 'active',
    createdAt: before?.createdAt || serverTimestamp(), updatedAt: serverTimestamp()
  };
  await setDoc(recurringRef, after);
  return recurringId;
}

export async function deleteRecurringTransaction(uid, id) {
  await updateDoc(ref(uid, 'recurringTransactions', id), { status: 'deleted', updatedAt: serverTimestamp(), deletedAt: serverTimestamp() });
}

export async function processDueRecurringTransactions(uid, today = new Date().toISOString().slice(0,10)) {
  const snapshot = await getDocs(col(uid, 'recurringTransactions'));
  let created = 0;
  for (const item of snapshot.docs) {
    let guard = 0;
    while (guard++ < 12) {
      const recurringRef = item.ref;
      const current = await getDoc(recurringRef);
      if (!current.exists()) break;
      const rule = current.data();
      if (rule.status !== 'active' || !rule.nextDate || rule.nextDate > today || (rule.endDate && rule.nextDate > rule.endDate)) break;
      const txId = `recurring-${rule.id}-${rule.nextDate}`.replace(/[^A-Za-z0-9_-]/g,'-').slice(0,150);
      const txRef = ref(uid, 'transactions', txId);
      const walletRef = ref(uid, 'wallets', rule.walletId);
      let wasCreated = false;
      await runTransaction(getActiveFirebaseServices().db, async (tx) => {
        const ruleSnap = await tx.get(recurringRef);
        const transactionSnap = await tx.get(txRef);
        const walletSnap = await tx.get(walletRef);
        if (!ruleSnap.exists() || !walletSnap.exists()) return;
        const latest = ruleSnap.data();
        if (latest.status !== 'active' || latest.nextDate !== rule.nextDate || latest.nextDate > today) return;
        if (!transactionSnap.exists()) {
          const normalized = normalizedTransaction(uid, {
            type: latest.type, amount: latest.amount, currency: latest.currency || 'USD', exchangeRate: latest.exchangeRate || 1,
            category: latest.category, source: latest.source, walletId: latest.walletId,
            date: latest.nextDate, description: latest.description || `Recurring: ${latest.category}`,
            referenceNumber: `REC-${latest.id}`
          }, txId);
          tx.set(txRef, { ...normalized, isRecurring: true, recurringId: latest.id, createdAt: serverTimestamp() });
          wasCreated = true;
        }
        const nextDate = nextRecurringDate(latest.nextDate, latest.frequency, latest.anchorDay);
        tx.update(recurringRef, {
          lastRunDate: latest.nextDate,
          nextDate,
          ...(latest.endDate && nextDate > latest.endDate ? { status: 'completed' } : {}),
          updatedAt: serverTimestamp()
        });
      });
      if (wasCreated) created += 1;
      const after = await getDoc(recurringRef);
      if (!after.exists() || after.data().nextDate === rule.nextDate) break;
    }
  }
  return created;
}

export async function saveBillReminder(uid, input, id = null) {
  const reminderId = id || doc(col(uid, 'billReminders')).id;
  const reminderRef = ref(uid, 'billReminders', reminderId);
  const amount = cleanNumber(input.amount);
  if (!String(input.name || '').trim() || !input.dueDate || !(amount >= 0)) throw new Error('Enter a bill name, due date and valid amount.');
  const beforeSnap = id ? await getDoc(reminderRef) : null;
  const before = beforeSnap?.exists() ? beforeSnap.data() : null;
  const currency = ['USD','SOS'].includes(input.currency) ? input.currency : 'USD';
  if (input.walletId && amount > 0) {
    const walletSnap = await getDoc(ref(uid, 'wallets', input.walletId));
    if (!walletSnap.exists()) throw new Error('The selected wallet does not exist.');
    if ((walletSnap.data().currency || 'USD') !== currency) throw new Error('Bill currency must match the selected wallet currency.');
  }
  const after = {
    id: reminderId, uid, name: String(input.name).trim().slice(0,120), amount,
    currency, category: String(input.category || 'Other Expenses').slice(0,80),
    dueDate: String(input.dueDate), reminderDays: Math.max(0, Math.min(30, Number(input.reminderDays) || 0)),
    walletId: String(input.walletId || ''), notes: String(input.notes || '').slice(0,500),
    status: before?.status === 'paid' ? 'paid' : 'active',
    createdAt: before?.createdAt || serverTimestamp(), updatedAt: serverTimestamp()
  };
  await setDoc(reminderRef, after);
  return reminderId;
}

export async function markBillPaid(uid, id, paidDate = new Date().toISOString().slice(0,10)) {
  const billRef = ref(uid, 'billReminders', id);
  const db = getActiveFirebaseServices().db;
  await runTransaction(db, async (tx) => {
    const billSnap = await tx.get(billRef);
    if (!billSnap.exists()) throw new Error('Bill reminder not found.');
    const bill = billSnap.data();
    if (bill.status === 'paid') return;
    let paidTransactionId = bill.paidTransactionId || null;
    if (cleanNumber(bill.amount) > 0 && bill.walletId) {
      const walletRef = ref(uid, 'wallets', bill.walletId);
      const walletSnap = await tx.get(walletRef);
      if (!walletSnap.exists()) throw new Error('The wallet selected for this bill no longer exists.');
      const currency = walletSnap.data().currency || 'USD';
      if (currency !== (bill.currency || 'USD')) throw new Error(`The bill currency (${bill.currency || 'USD'}) must match the selected wallet (${currency}).`);
      paidTransactionId = `bill-paid-${id}`.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 150);
      const transactionRef = ref(uid, 'transactions', paidTransactionId);
      const existingTransaction = await tx.get(transactionRef);
      if (!existingTransaction.exists()) {
        const normalized = normalizedTransaction(uid, {
          type: 'expense', amount: bill.amount, currency,
          exchangeRate: walletSnap.data().exchangeRate || (currency === 'SOS' ? 10000 : 1),
          category: bill.category || 'Other Expenses', walletId: bill.walletId,
          date: String(paidDate), time: '12:00', description: `${bill.name} · bill payment`,
          referenceNumber: `BILL-${id}`, notes: bill.notes || ''
        }, paidTransactionId);
        tx.set(transactionRef, { ...normalized, isBillPayment: true, linkedBillId: id, createdAt: serverTimestamp() });
        makeAudit(uid, tx, 'transaction', paidTransactionId, 'create', null, normalized);
      }
    }
    tx.update(billRef, { status: 'paid', paidDate: String(paidDate), paidAt: serverTimestamp(), paidTransactionId, updatedAt: serverTimestamp() });
    makeAudit(uid, tx, 'billReminder', id, 'mark-paid', bill, { status: 'paid', paidTransactionId });
  });
}

export async function snoozeBill(uid, id, days = 1) {
  const reminderRef = ref(uid, 'billReminders', id);
  const snap = await getDoc(reminderRef);
  if (!snap.exists()) throw new Error('Bill reminder not found.');
  const due = new Date(`${snap.data().dueDate}T12:00:00`);
  due.setDate(due.getDate() + Math.max(1, Math.min(30, Number(days) || 1)));
  await updateDoc(reminderRef, { dueDate: due.toISOString().slice(0,10), updatedAt: serverTimestamp() });
}

export async function saveWalletReconciliation(uid, input) {
  const walletSnap = await getDoc(ref(uid, 'wallets', input.walletId));
  if (!walletSnap.exists()) throw new Error('Wallet not found.');
  const wallet = walletSnap.data();
  const actualBalance = cleanNumber(input.actualBalance);
  if (actualBalance < 0) throw new Error('Actual balance cannot be negative.');
  const [history, transactionSnap, transferSnap] = await Promise.all([
    getDocs(col(uid, 'walletReconciliations')),
    getDocs(col(uid, 'transactions')),
    getDocs(col(uid, 'transfers'))
  ]);
  const previous = history.docs.map((x) => x.data()).filter((x) => x.walletId === input.walletId).sort((a,b) => String(b.date||'').localeCompare(String(a.date||'')))[0];
  const reconciliationDate = String(input.date || new Date().toISOString().slice(0,10));
  const txDelta = transactionSnap.docs.map((x) => x.data()).filter((item) => active(item) && item.walletId === input.walletId && String(item.date || '') <= reconciliationDate)
    .reduce((sum, item) => sum + (item.type === 'income' ? cleanNumber(item.amount) : -cleanNumber(item.amount)), 0);
  const transferDelta = transferSnap.docs.map((x) => x.data()).filter((item) => active(item) && String(item.date || '') <= reconciliationDate)
    .reduce((sum, item) => sum + (item.fromWalletId === input.walletId ? -cleanNumber(item.fromAmount ?? item.amount) : item.toWalletId === input.walletId ? cleanNumber(item.toAmount ?? item.amount) : 0), 0);
  const reconciliationRef = doc(col(uid, 'walletReconciliations'));
  const ledgerBalance = cleanNumber(wallet.openingBalance) + txDelta + transferDelta;
  const record = {
    id: reconciliationRef.id, uid, walletId: input.walletId, walletName: wallet.name,
    currency: wallet.currency || 'USD', date: reconciliationDate,
    ledgerBalance, actualBalance, difference: actualBalance - ledgerBalance,
    previousReconciliationId: previous?.id || null, notes: String(input.notes || '').slice(0,500),
    status: Math.abs(actualBalance - ledgerBalance) < 0.005 ? 'matched' : 'difference', createdAt: serverTimestamp()
  };
  await setDoc(reconciliationRef, record);
  return reconciliationRef.id;
}

export async function attachTransactionReceipt(uid, transactionId, file) {
  if (!file) return null;
  if (!['application/pdf','image/jpeg','image/png','image/webp'].includes(file.type)) throw new Error('Attach a PDF, JPG, PNG or WEBP receipt.');
  if (file.size > 5 * 1024 * 1024) throw new Error('Receipt must be 5 MB or smaller.');
  const transactionRef = ref(uid, 'transactions', transactionId);
  const transactionSnap = await getDoc(transactionRef);
  if (!transactionSnap.exists()) throw new Error('Transaction not found for receipt.');
  const safeName = String(file.name || 'receipt').replace(/[^A-Za-z0-9._-]/g, '_').slice(0,100);
  const path = `users/${uid}/receipts/${transactionId}/${Date.now()}-${safeName}`;
  const objectRef = storageRef(getActiveFirebaseServices().storage, path);
  await uploadBytes(objectRef, file, { contentType: file.type });
  const url = await getDownloadURL(objectRef);
  const old = transactionSnap.data().receipt;
  await updateDoc(transactionRef, { receipt: { path, url, name: safeName, type: file.type, size: file.size, uploadedAt: new Date().toISOString() }, updatedAt: serverTimestamp() });
  if (old?.path && old.path !== path) {
    try { await deleteObject(storageRef(getActiveFirebaseServices().storage, old.path)); } catch (error) { console.warn('[Receipt] Old file cleanup failed:', error); }
  }
  return url;
}

export async function removeTransactionReceipt(uid, transactionId) {
  const transactionRef = ref(uid, 'transactions', transactionId);
  const snap = await getDoc(transactionRef);
  if (!snap.exists()) return;
  const receipt = snap.data().receipt;
  if (receipt?.path) {
    try { await deleteObject(storageRef(getActiveFirebaseServices().storage, receipt.path)); } catch (error) { console.warn('[Receipt] Storage cleanup failed:', error); }
  }
  await updateDoc(transactionRef, { receipt: null, updatedAt: serverTimestamp() });
}

export async function saveProfile(uid, profile) {
  const allowed = {
    fullName: String(profile.fullName || '').trim().slice(0, 120),
    phone: String(profile.phone || '').slice(0, 40),
    ...(profile.email ? { email: String(profile.email).trim().toLowerCase().slice(0, 254) } : {}),
    updatedAt: serverTimestamp()
  };
  if (!allowed.fullName) throw new Error('Magaca buuxa waa muhiim.');
  await updateDoc(userRoot(uid), allowed);
}

export async function savePreferences(uid, preferences) {
  const profileRef = userRoot(uid);
  await updateDoc(profileRef, { preferences: { ...preferences }, updatedAt: serverTimestamp() });
}

export async function addNotification(uid, notification) {
  const notificationRef = doc(col(uid, 'notifications'));
  await setDoc(notificationRef, {
    id: notificationRef.id,
    title: String(notification.title || '').slice(0, 140),
    message: String(notification.message || '').slice(0, 500),
    kind: notification.kind || 'info',
    ...(notification.key ? { key: String(notification.key).slice(0, 180) } : {}),
    read: false,
    createdAt: serverTimestamp()
  });
}

export async function markNotificationRead(uid, id) {
  await updateDoc(ref(uid, 'notifications', id), { read: true, readAt: serverTimestamp() });
}

export async function resetFinancialData(uid) {
  // Clean attached receipt files when the user explicitly resets all financial records.
  const transactionFiles = await getDocs(col(uid, 'transactions'));
  for (const item of transactionFiles.docs) {
    const path = item.data()?.receipt?.path;
    if (path) {
      try { await deleteObject(storageRef(getActiveFirebaseServices().storage, path)); }
      catch (error) { console.warn('[Receipt] Cleanup during reset failed:', error); }
    }
  }
  // Delete nested debt-payment rows first; deleting a parent Firestore document does not remove subcollections.
  const debtsSnapshot = await getDocs(col(uid, 'debts'));
  for (const debt of debtsSnapshot.docs) {
    const payments = await getDocs(collection(getActiveFirebaseServices().db, 'users', uid, 'debts', debt.id, 'payments'));
    for (let start = 0; start < payments.docs.length; start += 400) {
      const batch = writeBatch(getActiveFirebaseServices().db);
      payments.docs.slice(start, start + 400).forEach((item) => batch.delete(item.ref));
      await batch.commit();
    }
  }
  const names = ['transactions', 'transfers', 'budgets', 'debts', 'notifications', 'recurringTransactions', 'billReminders', 'walletReconciliations'];
  for (const name of names) {
    const snapshot = await getDocs(col(uid, name));
    const docs = snapshot.docs;
    for (let start = 0; start < docs.length; start += 400) {
      const batch = writeBatch(getActiveFirebaseServices().db);
      docs.slice(start, start + 400).forEach((item) => batch.delete(item.ref));
      await batch.commit();
    }
  }
  const wallets = await getDocs(col(uid, 'wallets'));
  const batch = writeBatch(getActiveFirebaseServices().db);
  wallets.docs.forEach((item) => batch.update(item.ref, { openingBalance: 0, updatedAt: serverTimestamp() }));
  await batch.commit();
}

export async function restoreBackup(uid, backup) {
  if (!backup || backup.version !== 1 || !backup.data || typeof backup.data !== 'object') {
    throw new Error('Backup file-ka lama aqoonsan. Isticmaal JSON backup uu app-kan sameeyay.');
  }
  const allowedCollections = ['wallets', 'transactions', 'transfers', 'budgets', 'debts', 'notifications', 'recurringTransactions', 'billReminders', 'walletReconciliations'];
  for (const name of allowedCollections) {
    const items = Array.isArray(backup.data[name]) ? backup.data[name] : [];
    for (let start = 0; start < items.length; start += 400) {
      const batch = writeBatch(getActiveFirebaseServices().db);
      items.slice(start, start + 400).forEach((item) => {
        if (!item || typeof item.id !== 'string' || !/^[A-Za-z0-9_-]{1,150}$/.test(item.id)) return;
        const { uid: ignoredUid, ...safeData } = item;
        batch.set(ref(uid, name, item.id), { ...safeData, id: item.id, uid, restoredAt: serverTimestamp() }, { merge: true });
      });
      await batch.commit();
    }
  }
  const payments = Array.isArray(backup.data.debtPayments) ? backup.data.debtPayments : [];
  for (let start = 0; start < payments.length; start += 400) {
    const batch = writeBatch(getActiveFirebaseServices().db);
    payments.slice(start, start + 400).forEach((item) => {
      if (!item || typeof item.id !== 'string' || !/^[A-Za-z0-9_-]{1,150}$/.test(item.id) || typeof item.debtId !== 'string' || !/^[A-Za-z0-9_-]{1,150}$/.test(item.debtId)) return;
      const { uid: ignoredUid, debtId, ...safeData } = item;
      batch.set(doc(getActiveFirebaseServices().db, 'users', uid, 'debts', debtId, 'payments', item.id), { ...safeData, id: item.id, debtId, restoredAt: serverTimestamp() }, { merge: true });
    });
    await batch.commit();
  }
  if (backup.data.profile && typeof backup.data.profile === 'object') {
    const profile = backup.data.profile;
    await updateDoc(userRoot(uid), {
      ...(typeof profile.fullName === 'string' ? { fullName: profile.fullName.slice(0, 120) } : {}),
      ...(typeof profile.phone === 'string' ? { phone: profile.phone.slice(0, 40) } : {}),
      ...(profile.preferences && typeof profile.preferences === 'object' ? { preferences: { language: profile.preferences.language === 'en' ? 'en' : 'so', theme: ['light','dark','system'].includes(profile.preferences.theme) ? profile.preferences.theme : 'light', currency: 'USD', ...(Number(profile.preferences.sosPerUsd) > 0 ? { sosPerUsd: Number(profile.preferences.sosPerUsd) } : {}), ...(typeof profile.preferences.defaultWalletId === 'string' ? { defaultWalletId: profile.preferences.defaultWalletId } : {}) } } : {}),
      updatedAt: serverTimestamp()
    });
  }
}
