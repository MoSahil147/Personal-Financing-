const express = require('express');
const supabase = require('../services/supabase');
const { todayISO } = require('../services/date');
const { reportRange, addDays, startsSalaryMonth } = require('../services/period');
const { getSettings } = require('../services/balances');
const { money } = require('../services/bucketMath');

const router = express.Router();

// Paying the card bill isn't new spending - the purchases were already counted
// when they were made on the card - so it's kept out of every spending total
// (same rule as the Excel report).
const isCardBill = (e) => e.type === 'expense' && e.category === 'Credit Card Payment';
const methodKey = (e) => (e.payment_method === 'credit' ? 'credit' : e.payment_method === 'cash' ? 'cash' : 'debit');

function monthRange(year, month) {
  const start = `${year}-${String(month).padStart(2, '0')}-01`;
  const end = new Date(Number(year), Number(month), 1).toISOString().slice(0, 10);
  return { start, end };
}

router.get('/monthly', async (req, res) => {
  const year = Number(req.query.year);
  const month = Number(req.query.month);
  if (!year || !month) return res.status(400).json({ error: 'year and month are required' });

  const { start, end } = monthRange(year, month);
  const { data: entries, error } = await supabase
    .from('entries')
    .select('*')
    .gte('entry_date', start)
    .lt('entry_date', end);

  if (error) return res.status(500).json({ error: error.message });

  const income = entries.filter((e) => e.type === 'income').reduce((s, e) => s + Number(e.amount), 0);
  const spending = entries.filter((e) => e.type === 'expense' && !isCardBill(e));
  const expense = spending.reduce((s, e) => s + Number(e.amount), 0);
  const cardBillPaid = entries.filter(isCardBill).reduce((s, e) => s + Number(e.amount), 0);

  const byCategory = {};
  const expenseByAccount = {};
  const byClassification = { need: 0, want: 0, luxury: 0 };
  const expenseByMethod = { debit: 0, credit: 0, cash: 0 };
  let investedThisMonth = 0;
  for (const e of spending) {
    byCategory[e.category] = (byCategory[e.category] || 0) + Number(e.amount);
    expenseByAccount[e.bank_account] = (expenseByAccount[e.bank_account] || 0) + Number(e.amount);
    if (e.classification && byClassification[e.classification] !== undefined) {
      byClassification[e.classification] += Number(e.amount);
    }
    if (e.classification === 'investment') investedThisMonth += Number(e.amount);
    expenseByMethod[methodKey(e)] += Number(e.amount);
  }

  const { data: yearEntries, error: yearErr } = await supabase
    .from('entries')
    .select('amount, classification')
    .eq('classification', 'investment')
    .gte('entry_date', `${year}-01-01`)
    .lt('entry_date', `${year + 1}-01-01`);
  if (yearErr) return res.status(500).json({ error: yearErr.message });
  const investedThisYear = yearEntries.reduce((s, e) => s + Number(e.amount), 0);

  const { data: budgets, error: budgetErr } = await supabase.from('budgets').select('*');
  if (budgetErr) return res.status(500).json({ error: budgetErr.message });

  // Savings target is a nice-to-have on top of the core numbers above - if the
  // settings row/column isn't there yet, don't take down the whole dashboard.
  const { data: settings } = await supabase
    .from('settings')
    .select('monthly_savings_target')
    .eq('id', 'main')
    .single();

  const savings = income - expense;
  const savingsTarget = Number(settings?.monthly_savings_target) || 0;
  const savingsPercent = savingsTarget > 0 ? Math.round((savings / savingsTarget) * 100) : null;

  // A budget's category can be a single name ("Groceries") or a comma-separated
  // group ("Groceries, Shopping, Clothing") that shares one combined cap.
  const budgetStatus = budgets.map((b) => {
    let spent;
    if (b.category === 'overall') {
      spent = expense;
    } else {
      const members = b.category.split(',').map((c) => c.trim().toLowerCase());
      spent = Object.entries(byCategory)
        .filter(([cat]) => members.includes(cat.toLowerCase()))
        .reduce((s, [, total]) => s + total, 0);
    }
    const percent = Math.round((spent / Number(b.limit_amount)) * 100);
    return { category: b.category, limit: Number(b.limit_amount), spent, percent };
  });

  const alerts = budgetStatus
    .filter((b) => b.percent >= 80)
    .map((b) => ({
      category: b.category,
      percent: b.percent,
      level: b.percent >= 100 ? 'over' : 'near',
      message:
        b.percent >= 100
          ? `You've gone over your ${b.category} budget by ${money(b.spent - b.limit)}.`
          : `You're at ${b.percent}% of your ${b.category} budget.`,
    }));

  const today = new Date();
  const isCurrentMonth = today.getFullYear() === year && today.getMonth() + 1 === month;
  if (isCurrentMonth && savingsTarget > 0) {
    const daysInMonth = new Date(year, month, 0).getDate();
    const expectedPaceAmount = (savingsTarget / daysInMonth) * today.getDate();
    if (savings < expectedPaceAmount - savingsTarget * 0.1) {
      alerts.push({
        category: 'Savings goal',
        percent: savingsPercent,
        level: 'near',
        message: `You're behind pace on your ${money(savingsTarget)} savings goal - saved ${money(savings)} so far.`,
      });
    }
  }

  res.json({
    income,
    expense,
    cardBillPaid,
    expenseByMethod,
    expenseByAccount,
    savings,
    savingsTarget,
    savingsPercent,
    investedThisMonth,
    investedThisYear,
    byCategory: Object.entries(byCategory).map(([category, total]) => ({ category, total })),
    byClassification,
    budgetStatus,
    alerts,
  });
});

router.get('/yearly', async (req, res) => {
  const year = Number(req.query.year);
  if (!year) return res.status(400).json({ error: 'year is required' });

  const { data: entries, error } = await supabase
    .from('entries')
    .select('*')
    .gte('entry_date', `${year}-01-01`)
    .lt('entry_date', `${year + 1}-01-01`);

  if (error) return res.status(500).json({ error: error.message });

  const months = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, income: 0, expense: 0, invested: 0 }));
  const byCategory = {};
  const expenseByAccount = {};
  const expenseByMethod = { debit: 0, credit: 0, cash: 0 };
  let investedThisYear = 0;
  let income = 0;
  let expense = 0;
  let cardBillPaid = 0;

  for (const e of entries) {
    const m = Number(e.entry_date.slice(5, 7)) - 1;
    const amount = Number(e.amount);
    if (e.type === 'income') {
      months[m].income += amount;
      income += amount;
    } else if (isCardBill(e)) {
      cardBillPaid += amount;
    } else {
      months[m].expense += amount;
      expense += amount;
      byCategory[e.category] = (byCategory[e.category] || 0) + amount;
      expenseByAccount[e.bank_account] = (expenseByAccount[e.bank_account] || 0) + amount;
      expenseByMethod[methodKey(e)] += amount;
      if (e.classification === 'investment') {
        months[m].invested += amount;
        investedThisYear += amount;
      }
    }
  }

  const withSavings = months.map((m) => ({ ...m, savings: m.income - m.expense }));

  res.json({
    income,
    expense,
    savings: income - expense,
    cardBillPaid,
    expenseByMethod,
    expenseByAccount,
    months: withSavings,
    investedThisYear,
    byCategory: Object.entries(byCategory).map(([category, total]) => ({ category, total })),
  });
});

// Everything for one month's Excel report: the entries, every box and card
// move dated in the period, and the boxes, cards and balances as they are now.
// cycle=salary reports salary-to-salary instead of the calendar month.
// Cards are optional - the report still works before the purses migration.
router.get('/export', async (req, res) => {
  const year = Number(req.query.year);
  const month = Number(req.query.month);
  const cycle = req.query.cycle === 'salary' ? 'salary' : 'calendar';
  if (!year || !month) return res.status(400).json({ error: 'year and month are required' });

  let salaryDates = [];
  if (cycle === 'salary') {
    const { data, error } = await supabase.from('entries').select('entry_date, amount, category').eq('type', 'income').eq('category', 'Salary');
    if (error) return res.status(500).json({ error: error.message });
    // Only full salaries open a salary month; partial ones stay inside it.
    let settings = {};
    try { settings = await getSettings(); } catch (err) { return res.status(500).json({ error: err.message }); }
    salaryDates = data.filter((e) => startsSalaryMonth(e, settings)).map((e) => e.entry_date);
  }
  const range = reportRange({ year, month, cycle, today: todayISO(), salaryDates });
  if (range.error) return res.status(400).json({ error: range.error });
  const after = addDays(range.to, 1);

  const [entries, boxMoves, buckets, settings, purses, purseMoves, bankAccounts, pockets] = await Promise.all([
    supabase.from('entries').select('*').gte('entry_date', range.from).lt('entry_date', after)
      .order('entry_date').order('created_at'),
    supabase.from('account_bucket_moves').select('*').gte('move_date', range.from).lt('move_date', after).order('created_at'),
    supabase.from('account_buckets').select('*').order('account_id').order('sort'),
    supabase.from('settings').select('*').eq('id', 'main').single(),
    supabase.from('purses').select('*').order('sort').order('name'),
    supabase.from('purse_moves').select('*').gte('move_date', range.from).lt('move_date', after).order('created_at'),
    supabase.from('bank_accounts').select('*').order('sort'),
    supabase.from('account_sub_buckets').select('*').order('account_id').order('parent_key').order('sort'),
  ]);
  const failed = [entries, boxMoves, buckets, settings, bankAccounts].find((r) => r.error);
  if (failed) return res.status(500).json({ error: failed.error.message });

  res.json({
    year,
    month,
    cycle,
    ...range,
    entries: entries.data,
    boxMoves: boxMoves.data,
    buckets: buckets.data.map((b) => ({ ...b, key: b.bucket_key })),
    bankAccounts: bankAccounts.data,
    settings: settings.data,
    purses: purses.error ? [] : purses.data,
    purseMoves: purseMoves.error ? [] : purseMoves.data,
    // Retired pockets (nothing a month, empty, not the default) are left out.
    pockets: pockets.error ? [] : pockets.data.filter((x) => Number(x.share) > 0 || Number(x.balance) !== 0 || x.is_default),
  });
});

module.exports = router;
