import { addMonths, daysUntil, dueDate, formatDate, localNow, money, monthOf, paymentKey, reminderKind } from './dates.js';

const FIRST_HOUR = 9;
const LAST_HOUR = 21;

export function reminderMessage(bill, due, days) {
  const when = days === 0 ? 'today' : days === 1 ? 'tomorrow' : formatDate(due, { weekday: 'long' });
  return {
    title: `${bill.name} is due ${when}`,
    body: `${money(bill.amount)}, due ${formatDate(due, { month: 'short', day: 'numeric' })}`,
    tag: `${bill.id}-${due}`,
  };
}

// Sends one message to every device. Returns how many got it.
export async function sendToAll(db, subs, message, send) {
  let sent = 0;
  for (const sub of subs) {
    const result = await send(sub, message);
    if (result === 'ok') sent += 1;
    if (result === 'gone') await db.removeSubscription(sub);
  }
  return sent;
}

// A reminder is recorded only once a device has accepted it, so a failed one is
// tried again the next hour.
export async function runReminders(db, now, send) {
  const people = new Map();
  for (const sub of await db.subscriptions()) {
    if (!people.has(sub.user_id)) people.set(sub.user_id, []);
    people.get(sub.user_id).push(sub);
  }
  let sent = 0;
  for (const [userId, subs] of people) {
    try {
      const latest = subs.reduce((a, b) => (a.updated_at > b.updated_at ? a : b));
      const { date, hour } = localNow(latest.time_zone, now);
      if (hour < FIRST_HOUR || hour >= LAST_HOUR) continue;

      const { bills, payments, reminders } = await db.userData(userId, `${monthOf(date)}-01`);
      const paid = new Set(payments.map((p) => paymentKey(p.bill_id, monthOf(p.month))));
      const done = new Set(reminders.map((r) => `${paymentKey(r.bill_id, monthOf(r.month))}|${r.kind}`));
      for (const bill of bills) {
        for (const month of [monthOf(date), addMonths(monthOf(date), 1)]) {
          const due = dueDate(month, bill.due_day);
          const days = daysUntil(date, due);
          const kind = reminderKind(days);
          const key = paymentKey(bill.id, month);
          if (!kind || month < monthOf(bill.starts_on) || paid.has(key) || done.has(`${key}|${kind}`)) continue;
          if (await sendToAll(db, subs, reminderMessage(bill, due, days), send)) {
            await db.markSent(bill.id, `${month}-01`, kind);
            sent += 1;
          }
        }
      }
    } catch (error) {
      console.error('Reminders failed for one person', error);
    }
  }
  return { sent };
}
