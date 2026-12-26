import { buildItems, formatDate, money, monthOf } from './dates.js';
import { createStore, isDemo, today } from './store.js';
import { pushStatus, registerWorker, turnOff, turnOn } from './push.js';

const app = document.getElementById('app');
let store;
let data = { bills: [], payments: [] };
let push = 'off';
let onHome = false;
let showPaid = false;
let undo = null;

// Builds an element. Text always goes in as text, never as HTML.
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== false));
  return node;
}

const show = (...nodes) => app.replaceChildren(...nodes.flat().filter(Boolean));

// Runs a save, blocks double taps, and says so if it fails.
async function attempt(button, work, alertBox) {
  button.disabled = true;
  if (alertBox) alertBox.hidden = true;
  try {
    await work();
  } catch (error) {
    console.error(error);
    const text = error.friendly || "That didn't work. Check your internet connection and try again.";
    if (alertBox) {
      alertBox.textContent = text;
      alertBox.hidden = false;
    } else {
      app.querySelector('.banner')?.remove();
      app.prepend(el('p', { class: 'alert banner', role: 'alert' }, text));
      window.scrollTo(0, 0);
    }
  } finally {
    button.disabled = false;
  }
}

async function refresh() {
  data = await store.load();
  home();
}

function dueText(item) {
  const date = formatDate(item.due, { month: 'short', day: 'numeric' });
  if (item.days < 0) return `Late, was due ${date}`;
  if (item.days === 0) return 'Today';
  if (item.days === 1) return 'Tomorrow';
  return `In ${item.days} days, ${date}`;
}

function setPaid(item, paid) {
  return (event) => attempt(event.currentTarget, async () => {
    await store.setPaid(item.bill.id, item.month, item.amount, paid);
    undo = paid ? item : null;
    await refresh();
  });
}

function undoBar() {
  const { bill } = undo;
  return el('div', { class: 'undo', role: 'status' },
    el('span', {}, `${bill.name} is marked paid.`),
    el('button', { type: 'button', 'aria-label': `Undo, ${bill.name} is not paid`, onclick: setPaid(undo, false) }, 'Undo'));
}

function row(item) {
  const { bill } = item;
  const date = formatDate(item.due, { weekday: 'short', month: 'short', day: 'numeric' });
  return el('li', { class: 'row' },
    el('div', { class: 'line' }, el('span', { class: 'label' }, bill.name), el('span', { class: 'cost' }, money(item.amount))),
    el('div', { class: 'line' },
      el('span', { class: 'date' }, item.days < 0 && !item.paid ? `Late, ${date}` : date),
      el('button', { class: 'pill', type: 'button', 'aria-label': `Edit ${bill.name}`, onclick: () => billForm(bill) }, 'Edit'),
      el('button', { class: `pill ${item.paid ? '' : 'strong'}`, type: 'button', 'aria-label': item.paid ? `${bill.name} is not paid` : `I paid ${bill.name}`, onclick: setPaid(item, !item.paid) }, item.paid ? 'Not paid' : 'I paid this')));
}

const section = (title, items) => items.length > 0
  && el('section', {}, el('h2', {}, title), el('ul', { class: 'list' }, items.map(row)));

function paidSection(items) {
  if (!items.length) return false;
  return el('section', {},
    el('button', { class: 'btn quiet', type: 'button', 'aria-expanded': String(showPaid), onclick: () => { showPaid = !showPaid; home(); } },
      showPaid ? 'Hide paid bills' : `Show paid bills (${items.length})`),
    showPaid && el('ul', { class: 'list paid' }, items.map(row)));
}

function home() {
  onHome = true;
  const now = today();
  const items = buildItems(data.bills, data.payments, now);
  const month = items.filter((i) => i.offset === 0);
  const unpaid = items.filter((i) => !i.paid);
  const [next, ...rest] = unpaid;
  const sum = (list) => list.reduce((t, i) => t + i.amount, 0);
  const total = sum(month);
  const paidTotal = sum(month.filter((i) => i.paid));
  const streaming = data.bills.filter((b) => b.kind === 'streaming').reduce((t, b) => t + Number(b.amount), 0);
  const monthName = formatDate(now, { month: 'long' });

  show(
    el('div', { class: 'top' },
      el('div', {}, el('h1', {}, monthName), el('p', { class: 'muted' }, `Today is ${formatDate(now, { weekday: 'long', month: 'short', day: 'numeric' })}`)),
      el('button', { class: 'btn', type: 'button', onclick: () => billForm() }, 'Add a bill')),
    isDemo && el('p', { class: 'muted small' }, 'Demo with sample bills. Changes disappear when you close it.'),
    undo && undoBar(),
    next && el('section', { class: 'card next' },
      el('div', { class: 'split' }, el('span', {}, 'Due next'), el('span', {}, dueText(next))),
      el('div', { class: 'split' }, el('div', { class: 'name' }, next.bill.name), el('div', { class: 'amount' }, money(next.amount))),
      el('button', { class: 'btn dark', type: 'button', onclick: setPaid(next, true) }, 'I paid this')),
    !next && el('section', { class: 'card next' },
      el('div', { class: 'name' }, data.bills.length ? `Everything is paid for ${monthName}.` : 'Add your first bill to get started.')),
    !isDemo && push === 'off' && remindersCard(),
    data.bills.length > 0 && el('section', { class: 'card' },
      el('div', { class: 'split' }, el('span', {}, 'Total for the month'), el('span', { class: 'total' }, money(total))),
      el('div', { class: 'bar', 'aria-hidden': 'true' }, el('div', { style: `width:${total ? Math.round((paidTotal / total) * 100) : 0}%` })),
      el('div', { class: 'split' }, el('span', {}, `${money(paidTotal)} paid`), el('span', {}, `${money(total - paidTotal)} left to pay`)),
      streaming > 0 && el('p', { class: 'muted small' }, `Streaming is ${money(streaming)} a month, or ${money(streaming * 12)} a year.`)),
    section('Late from last month', rest.filter((i) => i.offset === -1)),
    section('Rest of the month', rest.filter((i) => i.offset === 0)),
    section('Early next month', rest.filter((i) => i.offset === 1)),
    paidSection(items.filter((i) => i.paid)),
    !isDemo && push !== 'off' && remindersCard(),
    !isDemo && el('button', { class: 'btn plain', type: 'button', onclick: (e) => attempt(e.currentTarget, async () => {
      await turnOff(store);
      await store.signOut();
      loginForm();
    }) }, 'Sign out'));
}

function remindersCard() {
  const status = el('p', { role: 'status' });
  const act = (label, work, style = '') => el('button', { class: `btn ${style}`, type: 'button', onclick: (e) => attempt(e.currentTarget, work) }, label);
  const card = el('section', { class: 'card' }, el('h2', { style: 'margin:0' }, 'Reminders'), status);
  if (push === 'on') {
    status.textContent = "On. You'll get a notification 3 days before a bill is due, and again that morning if it isn't marked paid.";
    card.append(
      act('Send me a test', async () => {
        const { sent } = await store.reminders('test');
        status.textContent = sent ? 'Sent. It should pop up in a few seconds.' : "The test didn't go through. Turn reminders off, then on again.";
      }),
      act('Turn off', async () => { await turnOff(store); push = 'off'; home(); }, 'plain'));
  } else if (push === 'blocked') {
    status.textContent = "Notifications are blocked for this app. Open your phone's settings for this site or app, allow notifications, then come back.";
  } else if (push === 'unsupported') {
    status.textContent = "This browser can't show reminders. On Android, open the app in Chrome. On iPhone, add it to your Home Screen first.";
  } else {
    status.textContent = "Off. Turn them on to get a notification before each bill is due.";
    card.append(act('Turn on reminders', async () => { push = await turnOn(store); home(); }));
  }
  return card;
}

function billForm(bill) {
  onHome = false;
  undo = null;
  const day = Number(today().slice(8));
  const alertBox = el('p', { class: 'alert', role: 'alert', hidden: true });
  const name = el('input', { type: 'text', maxLength: 60, required: true, autocomplete: 'off', value: bill?.name ?? '' });
  const amount = el('input', { type: 'text', inputMode: 'decimal', required: true, autocomplete: 'off', value: bill ? String(bill.amount) : '' });
  const dueDay = el('input', { type: 'text', inputMode: 'numeric', required: true, autocomplete: 'off', value: bill ? String(bill.due_day) : '' });
  const streaming = el('input', { type: 'checkbox', checked: bill?.kind === 'streaming' });
  const already = el('input', { type: 'checkbox', checked: true });
  const alreadyRow = el('label', { class: 'tick', hidden: true }, already, "I already paid this month's");
  dueDay.addEventListener('input', () => { alreadyRow.hidden = Boolean(bill) || !(Number(dueDay.value) >= 1 && Number(dueDay.value) < day); });
  const save = el('button', { class: 'btn', type: 'submit' }, 'Save');

  const submit = (event) => {
    event.preventDefault();
    attempt(save, async () => {
      const fields = {
        name: name.value.trim(),
        amount: Number(amount.value.replace(/[$,\s]/g, '')),
        due_day: Number(dueDay.value),
        kind: streaming.checked ? 'streaming' : 'bill',
      };
      const fail = (friendly) => { throw Object.assign(new Error(friendly), { friendly }); };
      if (!fields.name) fail('What is the bill called?');
      if (!(fields.amount > 0 && fields.amount < 1000000)) fail('Enter the amount as a number, like 142 or 15.99.');
      if (!(Number.isInteger(fields.due_day) && fields.due_day >= 1 && fields.due_day <= 31)) fail('The due day is a number from 1 to 31.');
      fields.amount = Math.round(fields.amount * 100) / 100;
      const id = await store.saveBill(bill?.id, fields);
      if (!alreadyRow.hidden && already.checked) await store.setPaid(id, monthOf(today()), fields.amount, true);
      await refresh();
    }, alertBox);
  };

  const remove = bill && el('button', { class: 'btn plain', type: 'button', onclick: () => {
    remove.replaceWith(
      el('p', {}, `Delete ${bill.name} for good?`),
      el('button', { class: 'btn danger', type: 'button', onclick: (e) => attempt(e.currentTarget, async () => {
        await store.deleteBill(bill.id);
        await refresh();
      }, alertBox) }, 'Yes, delete it'));
  } }, 'Delete this bill');

  show(
    el('h1', {}, bill ? 'Change bill' : 'Add a bill'),
    el('form', { noValidate: true, onsubmit: submit },
      el('label', {}, 'What is it?', name),
      el('label', {}, 'How much each month?', amount),
      el('label', {}, 'What day of the month is it due?', dueDay),
      el('label', { class: 'tick' }, streaming, 'This is a streaming service'),
      alreadyRow, alertBox, save,
      el('button', { class: 'btn plain', type: 'button', onclick: home }, 'Cancel'),
      remove || null));
  window.scrollTo(0, 0);
  if (!bill) name.focus();
}

function loginForm() {
  onHome = false;
  undo = null;
  const alertBox = el('p', { class: 'alert', role: 'alert', hidden: true });
  const email = el('input', { type: 'email', name: 'email', autocomplete: 'username', required: true });
  const password = el('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true });
  const reveal = el('input', { type: 'checkbox', onchange: () => { password.type = reveal.checked ? 'text' : 'password'; } });
  const button = el('button', { class: 'btn', type: 'submit' }, 'Sign in');
  show(
    el('h1', {}, 'My Bills'),
    el('form', { onsubmit: (event) => {
      event.preventDefault();
      attempt(button, async () => {
        try {
          await store.signIn(email.value.trim(), password.value);
        } catch (error) {
          if (error.status === 400) error.friendly = "That email and password don't match. Try again.";
          throw error;
        }
        await start();
      }, alertBox);
    } },
    el('label', {}, 'Email', email), el('label', {}, 'Password', password),
    el('label', { class: 'tick' }, reveal, 'Show password'), alertBox, button),
    el('p', { class: 'muted small' }, 'Forgot your password? Ask the person who set up this app to reset it.'));
}

async function start() {
  await refresh();
  if (isDemo) return;
  try {
    push = await pushStatus(store);
  } catch (error) {
    console.error(error);
  }
  if (onHome) home();
}

async function boot() {
  try {
    store ??= await createStore();
    registerWorker().catch(console.error);
    if (await store.signedIn()) await start();
    else loginForm();
  } catch (error) {
    console.error(error);
    show(el('p', { class: 'alert', role: 'alert' }, "Your bills couldn't load. Check your internet connection."),
      el('button', { class: 'btn', type: 'button', onclick: boot }, 'Try again'));
  }
}

// Phones keep apps open for days, so catch up when it comes back on screen.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && onHome) refresh().catch(console.error);
});

boot();
