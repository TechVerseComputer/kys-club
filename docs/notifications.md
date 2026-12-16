# Phone notifications: one-time setup

Members turn notifications on in **My profile → Notifications**. The phone then gets:
- "Payment approved ✓" or "Payment not accepted" when an admin checks their payment.
- Any message an admin sends from **admin → Settings → Send a phone notification**.

Sending needs a small Supabase server function called `notify`. Set it up once:

## 1. Run the SQL
In Supabase → **SQL Editor**, run `docs/migrations/020-push.sql`.

## 2. Add the two keys as secrets
In Supabase → **Edge Functions → Secrets** (Manage secrets), add:

| Name | Value |
|---|---|
| `VAPID_PUBLIC_KEY` | the `VAPID_PUBLIC_KEY=` line in your local `.env` file |
| `VAPID_PRIVATE_KEY` | the `VAPID_PRIVATE_KEY=` line in your local `.env` file |

The private key is a secret: it goes only here. Never paste it into the website code, a chat or GitHub.
(`.env` is not uploaded to GitHub.) The public key is also built into `src/lib/push.ts`. The two must match.

## 3. Create the function
In Supabase → **Edge Functions → Deploy a new function → Via Editor**:
- Name: `notify`
- Delete the sample code and paste all of `supabase/functions/notify/index.ts`
- Press **Deploy**. Leave "Verify JWT" on.

(With the Supabase CLI instead: `supabase functions deploy notify`.)

## 4. Try it
1. On your phone, open the app, sign in, go to **Profile → Notifications → Turn on** and allow.
   On iPhone, first add the app to the Home Screen (Share → Add to Home Screen) and open it from there.
2. On a computer, go to admin → **Settings → Send a phone notification** and send a test.
   It says "Sent to 1 phone" and your phone shows it.

If it says the function is missing, check that its name is exactly `notify`.
