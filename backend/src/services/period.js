// Works out which dates a monthly report covers. Pure date math on
// "YYYY-MM-DD" strings, so it can be tested without a database.

function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

// 'calendar': the 1st to the last day of the month (or today, if it isn't over).
// 'salary':   from the salary logged in that month up to the day before the
//             next salary (or today, if the next one hasn't come yet) - the
//             salary arrives near the end of the month, so this is the real
//             budget month. `salaryDates` are every salary's entry_date.
// `to` is inclusive; `inProgress` means the period hasn't finished yet.
function reportRange({ year, month, cycle, today, salaryDates = [] }) {
  const mm = String(month).padStart(2, '0');
  const monthStart = `${year}-${mm}-01`;
  const nextMonthStart = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;

  if (cycle === 'salary') {
    const sorted = [...salaryDates].sort();
    const from = sorted.filter((d) => d >= monthStart && d < nextMonthStart).pop();
    if (!from) return { error: 'No salary was logged in that month.' };
    const next = sorted.find((d) => d > from);
    const to = next ? addDays(next, -1) : today;
    return { from, to: to < from ? from : to, inProgress: !next };
  }

  const lastDay = addDays(nextMonthStart, -1);
  const inProgress = today >= monthStart && today < lastDay;
  return { from: monthStart, to: inProgress ? today : lastDay, inProgress };
}

// Whether an income entry is the full monthly salary that opens a new
// financial month. The minimum amount and the day window live in Supabase
// (settings.full_salary_min, salary_day_from, salary_day_to). With no minimum
// configured, any Salary entry counts, which is the previous behaviour.
function startsSalaryMonth({ category, amount, entry_date }, settings = {}) {
  if (category !== 'Salary') return false;
  const min = Number(settings.full_salary_min);
  if (!(min > 0)) return true;
  if (!(Number(amount) >= min)) return false;
  const day = Number(String(entry_date || '').slice(8, 10));
  const from = Number(settings.salary_day_from) || 1;
  const to = Number(settings.salary_day_to) || 31;
  return day >= from && day <= to;
}

module.exports = { reportRange, addDays, startsSalaryMonth };
