import { createClient } from 'npm:@supabase/supabase-js@2';
import { runReminders, sendToAll } from './core.js';
import { generateVapidKeys, sendPush } from './webpush.js';

// Push services use this to identify the sender.
const CONTACT = 'https://momsbills.mikeswebservice.com';

const secretKeys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
const admin = createClient(
  Deno.env.get('SUPABASE_URL')!,
  secretKeys.default ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-supabase-api-version',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });

// deno-lint-ignore no-explicit-any
function check({ data, error }: { data: any; error: any }) {
  if (error) throw error;
  return data;
}

async function secret(name: string): Promise<string | undefined> {
  return check(await admin.from('app_secrets').select('value').eq('name', name).maybeSingle())?.value;
}

// The key pair is made on first use and stays in the database.
async function vapidKeys() {
  let saved = await secret('vapid_keys');
  if (!saved) {
    const value = JSON.stringify(await generateVapidKeys());
    check(await admin.from('app_secrets').upsert({ name: 'vapid_keys', value }, { onConflict: 'name', ignoreDuplicates: true }));
    saved = await secret('vapid_keys');
  }
  return JSON.parse(saved!);
}

const db = {
  async subscriptions() {
    return check(await admin.from('push_subscriptions').select('*'));
  },
  async removeSubscription(sub: { user_id: string; endpoint: string }) {
    check(await admin.from('push_subscriptions').delete().eq('user_id', sub.user_id).eq('endpoint', sub.endpoint));
  },
  async userData(userId: string, since: string) {
    const bills = check(await admin.from('bills').select('id,name,amount,due_day,starts_on').eq('user_id', userId));
    const payments = check(await admin.from('payments').select('bill_id,month').eq('user_id', userId).gte('month', since));
    const ids = bills.map((b: { id: string }) => b.id);
    const reminders = ids.length
      ? check(await admin.from('reminders_sent').select('bill_id,month,kind').in('bill_id', ids).gte('month', since))
      : [];
    return { bills, payments, reminders };
  },
  async markSent(billId: string, month: string, kind: string) {
    check(await admin.from('reminders_sent').upsert({ bill_id: billId, month, kind }));
  },
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return reply({ error: 'Use POST' }, 405);
  try {
    const { action } = await req.json().catch(() => ({}));

    if (action === 'run') {
      const token = await secret('cron_token');
      if (!token || req.headers.get('x-cron-token') !== token) return reply({ error: 'Not allowed' }, 401);
      const keys = await vapidKeys();
      return reply(await runReminders(db, new Date(), (sub: unknown, message: unknown) => sendPush(sub, message, keys, CONTACT)));
    }

    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
    const { data } = token ? await admin.auth.getUser(token) : { data: { user: null } };
    if (!data.user) return reply({ error: 'Sign in first' }, 401);
    const keys = await vapidKeys();

    if (action === 'public-key') return reply({ publicKey: keys.publicKey });
    if (action === 'test') {
      const subs = check(await admin.from('push_subscriptions').select('*').eq('user_id', data.user.id));
      const message = { title: 'Reminders are working', body: "This is what you'll see before a bill is due.", tag: 'test' };
      return reply({ sent: await sendToAll(db, subs, message, (sub: unknown, m: unknown) => sendPush(sub, m, keys, CONTACT)) });
    }
    return reply({ error: 'Unknown action' }, 400);
  } catch (error) {
    console.error(error);
    return reply({ error: 'Something went wrong' }, 500);
  }
});
