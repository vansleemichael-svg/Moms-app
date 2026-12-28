# My Bills

A private bill and streaming tracker. It shows what's due next, the rest of the month and the monthly total, and sends phone notifications before each bill is due. It never connects to a bank.

Plain HTML, CSS and JavaScript, with no build step. Until `public/config.js` is filled in, it runs as a demo with sample bills.

## Set up

1. **Supabase project.** Create one and run `supabase/migrations/20261225000000_init.sql` in the SQL Editor.
2. **Reminder function.** Deploy `supabase/functions/reminders` with JWT verification off. It checks its own callers.
3. **Hourly check.** Put the project's reference ID in `supabase/schedule.sql`, then run it.
4. **Login.** Under Authentication, turn off new sign-ups, then add the user by hand with "Auto Confirm User" checked. The person using the app should type their own password.
5. **App settings.** Put the project URL and publishable key in `public/config.js`. Never put a secret key there.
6. **Hosting.** Import this repo into Cloudflare (Workers & Pages) as `moms-app`, with the default deploy command. `wrangler.jsonc` points it at the `public` folder. (`netlify.toml` does the same for Netlify.)
7. **Subdomain.** Add `momsbills.mikeswebservice.com` as a custom domain on the host, then add the DNS record it gives you.

## On the phone (Android)

1. Open the site in Chrome and sign in.
2. From Chrome's menu, choose "Add to Home screen".
3. Open the app, tap "Turn on reminders", allow notifications, then tap "Send me a test".

## Good to know

- Bills repeat monthly. Yearly or twice-a-year bills aren't supported yet.
- A bill due on the 31st is due on the last day of shorter months.
- Reminders go out 3 days before the due date, and again that day if the bill isn't marked paid. They're sent from about 9 AM in the phone's time zone.
- Supabase pauses free projects after a week of low activity. If that happens, reminders stop until it's resumed from the dashboard.

## Tests

`npm test` (Node 20 or later, nothing to install). If you change `public/dates.js`, copy it over `supabase/functions/reminders/dates.js`.
