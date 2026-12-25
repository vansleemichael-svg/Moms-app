import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';
import { addMonths, localNow, monthOf } from './dates.js';

export const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York';
export const today = () => localNow(timeZone).date;
export const isDemo = !SUPABASE_URL;

export async function createStore() {
  return isDemo ? demoStore() : supabaseStore();
}

async function supabaseStore() {
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
  const client = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
  const check = ({ data, error }) => {
    if (error) throw error;
    return data;
  };
  return {
    async signedIn() {
      return Boolean(check(await client.auth.getSession()).session);
    },
    async signIn(email, password) {
      check(await client.auth.signInWithPassword({ email, password }));
    },
    async signOut() {
      check(await client.auth.signOut({ scope: 'local' }));
    },
    async load() {
      const since = `${addMonths(monthOf(today()), -1)}-01`;
      const [bills, payments] = await Promise.all([
        client.from('bills').select('id,name,amount,due_day,kind,starts_on'),
        client.from('payments').select('bill_id,month,amount').gte('month', since),
      ]);
      return { bills: check(bills), payments: check(payments) };
    },
    async saveBill(id, fields) {
      const query = id
        ? client.from('bills').update(fields).eq('id', id)
        : client.from('bills').insert({ ...fields, starts_on: `${monthOf(today())}-01` });
      return check(await query.select('id').single()).id;
    },
    async deleteBill(id) {
      check(await client.from('bills').delete().eq('id', id));
    },
    async setPaid(billId, month, amount, paid) {
      const day = `${month}-01`;
      check(paid
        ? await client.from('payments').upsert({ bill_id: billId, month: day, amount })
        : await client.from('payments').delete().eq('bill_id', billId).eq('month', day));
    },
    async saveSubscription(sub) {
      const { endpoint, keys } = sub.toJSON();
      check(await client.from('push_subscriptions').upsert({
        endpoint, p256dh: keys.p256dh, auth: keys.auth, time_zone: timeZone,
        updated_at: new Date().toISOString(),
      }));
    },
    async deleteSubscription(endpoint) {
      check(await client.from('push_subscriptions').delete().eq('endpoint', endpoint));
    },
    async reminders(action) {
      return check(await client.functions.invoke('reminders', { body: { action } }));
    },
  };
}

function demoStore() {
  const starts_on = `${addMonths(monthOf(today()), 0)}-01`;
  let next = 1;
  const bill = (name, amount, due_day, kind = 'bill') => ({ id: String(next++), name, amount, due_day, kind, starts_on });
  let bills = [
    bill('Rent', 950, 3), bill('Phone', 65, 5), bill('TV streaming', 18, 8, 'streaming'),
    bill('Electric', 142, 14), bill('Music streaming', 11.99, 15, 'streaming'), bill('Internet', 70, 18),
    bill('Water', 48, 21), bill('Movie streaming', 15.99, 24, 'streaming'), bill('Car insurance', 121, 28),
  ];
  const day = Number(today().slice(8));
  let payments = bills.filter((b) => b.due_day < day)
    .map((b) => ({ bill_id: b.id, month: starts_on, amount: b.amount }));
  return {
    async signedIn() { return true; },
    async signIn() {},
    async signOut() {},
    async load() { return { bills: [...bills], payments: [...payments] }; },
    async saveBill(id, fields) {
      if (id) {
        bills = bills.map((b) => (b.id === id ? { ...b, ...fields } : b));
        return id;
      }
      const added = { id: String(next++), starts_on, ...fields };
      bills.push(added);
      return added.id;
    },
    async deleteBill(id) { bills = bills.filter((b) => b.id !== id); },
    async setPaid(billId, month, amount, paid) {
      payments = payments.filter((p) => !(p.bill_id === billId && monthOf(p.month) === month));
      if (paid) payments.push({ bill_id: billId, month: `${month}-01`, amount });
    },
  };
}
