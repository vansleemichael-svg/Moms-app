// Date and money rules, shared by the app and the reminder function.
// supabase/functions/reminders/dates.js must stay an exact copy of this file.
// Dates are 'YYYY-MM-DD' strings and months are 'YYYY-MM' strings.

const pad = (n) => String(n).padStart(2, '0');

export function localNow(timeZone, now = new Date()) {
  const parts = {};
  for (const p of new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
  }).formatToParts(now)) parts[p.type] = p.value;
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

export const monthOf = (date) => date.slice(0, 7);

export function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

// A bill due on the 31st is due on the last day of shorter months.
export function dueDate(month, day) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${pad(Math.min(day, last))}`;
}

const utc = (date) => Date.parse(`${date}T00:00:00Z`);

export const daysUntil = (today, date) => Math.round((utc(date) - utc(today)) / 86400000);

export const formatDate = (date, options) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options }).format(new Date(utc(date)));

export const money = (n) => Number(n).toLocaleString('en-US', {
  style: 'currency', currency: 'USD',
  minimumFractionDigits: Math.round(Number(n) * 100) % 100 ? 2 : 0,
  maximumFractionDigits: 2,
});

export const paymentKey = (billId, month) => `${billId}|${month}`;

// One entry per bill per month: last month if it is still unpaid, all of this
// month, and next month's bills once they are a week away.
export function buildItems(bills, payments, today) {
  const paid = new Map(payments.map((p) => [paymentKey(p.bill_id, monthOf(p.month)), p]));
  const current = monthOf(today);
  const items = [];
  for (const bill of bills) {
    for (const offset of [-1, 0, 1]) {
      const month = addMonths(current, offset);
      if (month < monthOf(bill.starts_on)) continue;
      const due = dueDate(month, bill.due_day);
      const days = daysUntil(today, due);
      const payment = paid.get(paymentKey(bill.id, month));
      if (offset === -1 && payment) continue;
      if (offset === 1 && days > 7) continue;
      items.push({
        bill, month, due, days, offset,
        paid: Boolean(payment),
        amount: Number(payment ? payment.amount : bill.amount),
      });
    }
  }
  return items.sort((a, b) => a.due.localeCompare(b.due) || a.bill.name.localeCompare(b.bill.name));
}

// Which reminder is due when a bill is this many days away.
export function reminderKind(days) {
  if (days === 0) return 'today';
  if (days >= 1 && days <= 3) return 'before';
  return null;
}
