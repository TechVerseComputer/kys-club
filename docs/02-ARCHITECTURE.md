# 02 — Architecture & $0 Stack

```
 Browser (Astro static pages + small TS islands, PWA)
    │  HTML/CSS/JS/images from CDN
    ▼
 Cloudflare Pages (free)  ──────────────┐
    │  supabase-js (HTTPS + WebSocket)  │ GitHub push → auto build & deploy
    ▼                                   │
 Supabase (free tier)                   GitHub repo (free)
   ├─ Postgres + Row Level Security  ← all business rules live here
   ├─ Auth (magic link, Google)
   ├─ Storage (player photos, team logos, payment proofs)
   ├─ Realtime (live score push)
   └─ Edge Functions (Phase 2: Razorpay webhook)
```

No custom server. The browser talks to Supabase directly; **Row Level Security (RLS) is the security boundary** — every table has RLS on (see `03-schema.sql`). Privileged actions (verify payment, set grade, record score) go through `SECURITY DEFINER` RPC functions that check the caller's role.

## Free-tier limits (check before launch — vendors change these)

| Service | Free limit (approx.) | Our expected use |
|---|---|---|
| Cloudflare Pages | Unlimited bandwidth, 500 builds/month | Fine |
| Supabase DB | 500 MB | Years of club data |
| Supabase Storage | 1 GB | ~10k photos at ~80 KB WebP |
| Supabase egress | 5 GB/month | Keep images on CDN-friendly sizes |
| Supabase Realtime | ~200 concurrent connections | Fine for a club; big finals may need a "refresh every 10 s" fallback |
| Supabase Auth | 50k monthly active users | Fine |

**Known catch:** free Supabase projects **pause after 7 days with no activity**. Fix: a free GitHub Actions cron that calls the API once a day (`.github/workflows/keepalive.yml`).

## Pages & rendering

| Page | Rendering | JS |
|---|---|---|
| Home, About, Gallery, Contact | Static at build | ~0 (motion is CSS) |
| Tournaments, Teams, Results, Players | Static shell + fetch on load (or rebuild on change) | small |
| Live match | Static shell + Realtime subscription | ~40 KB (supabase-js realtime) |
| Register / Dashboard / Admin / Scorer | Client-side island behind login | loaded only on those pages |

## Money collection

**Phase 1 — UPI, 0% fee**
1. App creates a `payments` row (`pending`) with reference `KYS-<purpose>-<id>`.
2. Shows QR + deep link: `upi://pay?pa=<club-vpa>&pn=KYS%20Club&am=<amount>&cu=INR&tn=<reference>`.
3. Payer submits UTR (+ optional screenshot to Storage).
4. Admin opens "Pending payments", matches UTR to bank/UPI app statement, clicks Verify → RPC `verify_payment` marks it verified and updates the team/player status.
- DB enforces unique UTR, so one payment can't be claimed twice.
- Cost: ₹0. Trade-off: manual verification (a few seconds each).

**Phase 2 — Razorpay (optional)** ~2% per transaction, no setup/monthly fee. Checkout on the client; a Supabase Edge Function receives the webhook, **checks the signature**, and calls the same verify logic. Never trust the browser's "payment success" alone.

## Live cricket scoring flow
1. Scorer records toss → RPC `start_match(match, toss_winner, 'bat'|'bowl')` → match `live`.
2. Every ball → RPC `record_ball(match, striker, non_striker, bowler, runs_bat, extra_type, extras, wicket_type, dismissed, fielder)`.
   It checks players belong to the right teams, numbers the ball (over.ball), inserts into `deliveries`,
   then `recalc_match()` recomputes runs/wickets/balls for both sides, switches innings, and sets the result when the chase ends.
3. Viewers subscribe to the `matches` row + `deliveries` inserts via Realtime → UI updates in < 1 s.
4. Undo = RPC `undo_last_ball` deletes the last delivery and recalculates (also re-opens a match ended by mistake).
5. Scorecards, leaderboards and the points table (with NRR) are SQL views over `deliveries` — nothing stored twice, so they can never disagree with the ball-by-ball record.

Recalculating from all deliveries each ball is ~250 rows for a T20 — trivial for Postgres, and far less error-prone than incremental counters.

## Performance budget (target: < 2 s first load on 4G)

| Item | Budget |
|---|---|
| HTML + critical CSS (inlined) | < 30 KB gzip |
| JS on home page | < 20 KB gzip (none if possible) |
| Hero images (AVIF/WebP, responsive `srcset`) | < 150 KB total above the fold |
| Fonts | 1 display font, self-hosted, subset, `font-display: swap`; body uses system font stack |
| Largest Contentful Paint | < 1.8 s · CLS < 0.1 |

Rules: no Three.js / GSAP / jQuery / UI kits on public pages; images always have width/height; below-the-fold images `loading="lazy"`; supabase-js loaded only on pages that need data. Check every release with Lighthouse (mobile) ≥ 90.

## Security checklist
- RLS on every table; no table writable by `anon`.
- Roles changed only by admin RPC; users cannot update their own `role` or `grade` (column privileges revoked).
- Phone/DOB private; public pages read the `public_players` view.
- Storage buckets: `avatars` public-read, `payment-proofs` private (owner + admin).
- Service-role key never in the frontend — only in Edge Functions secrets.
- Validate inputs in the DB (checks/constraints), not just in forms.
