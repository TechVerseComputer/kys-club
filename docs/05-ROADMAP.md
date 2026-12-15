# 05 — Roadmap

Each phase ends with something usable. Tick the done-criteria before moving on.

## Phase 0 — Setup (½ day)
- [~] Answer open questions in README — sport ✓ cricket; currency, grading formula, fees still open
- [ ] Create GitHub repo, Supabase project, Cloudflare Pages project (all free)
- [ ] Run `docs/03-schema.sql` in Supabase; make yourself admin
- [x] Astro project skeleton + design tokens + fonts + "coming soon" page (Lighthouse mobile: 100/100/100/100, LCP 0.9 s)
- [ ] Deploy to Cloudflare Pages
- [x] GitHub Actions keep-alive workflow (needs repo secrets)
- **Done when:** `kysckalwa.vercel.app` is live and scores ≥ 90 on mobile Lighthouse

## Phase 1 — Public site & look (3–4 days)
- [ ] Home: hero with 3D cutouts, counters, upcoming fixtures, CTA
- [ ] Tournaments list/detail, Teams, Players (public cards), Contact
- [ ] Motion system (tilt, scroll reveals, view transitions, reduced-motion)
- **Done when:** LCP < 1.8 s on throttled 4G, works on a cheap Android phone

## Phase 2 — Players & payments (3–4 days)
- [ ] Sign-in (magic link + Google), profile form, photo upload (WebP compression)
- [ ] Registration fee payment: UPI QR/deep link + UTR submit
- [ ] Admin: pending payments list → verify/reject; CSV export
- **Done when:** a real player can register and pay, admin verifies in < 10 s

## Phase 3 — Selection A/B/C (2 days)
- [ ] Rating-meeting screen (admin, on a shared screen): list players with photos, enter agreed batting/bowling/fielding 1–10, see suggested group live
- [ ] Admin confirms/overrides group; grade badge on player cards
- [ ] Admin locks groups; groups hidden from players/captains until the draw
- [ ] Draft Room: live lucky draw (A → B → C, equal per team, captain counts in own group, published shuffle)
- **Done when:** all registered players have a locked group and every approved team has its squad from the draw

## Phase 4 — Teams & entry fees (2–3 days)
- [ ] Captain creates team and pays entry fee (squad comes from the lucky draw, not captain picks)
- [ ] Rules enforced by DB: squad size, one team per player, Group A cap, deadline, max teams
- [ ] Admin approves teams; tournament page shows confirmed teams
- **Done when:** a full tournament fills up with paid, approved teams

## Phase 5 — Fixtures, live cricket scoring, stats (5–6 days)
- [ ] Fixture generator (round-robin / knockout bracket) + manual edit
- [ ] Scorer screen: toss, run pad, extras/wicket sheets, strike rotation, new bowler/batter prompts, undo
- [ ] Live match page with Realtime: scoreboard, CRR/RRR, this-over strip, scorecards; LIVE strip on home
- [ ] Points table with NRR, most-runs / most-wickets leaderboards, player stat pages
- **Done when:** one real T20 is scored ball-by-ball, the final scorecard matches the paper scorebook, viewers see each ball in < 1 s

## Phase 6 — Polish & launch (2 days)
- [ ] PWA (installable, offline shell), SEO meta + Open Graph images
- [ ] Accessibility pass (keyboard, contrast, alt text), error states
- [ ] Security pass: try every write as a normal user and as logged-out — must fail where expected
- [ ] Backups: weekly `pg_dump` via GitHub Action to a private repo/artifact (free)

## Later (only if needed)
DLS par score · super over · bowler over-limits · wagon wheel · Razorpay auto-verification · WhatsApp share cards for results · push notifications · multiple sports · photo gallery uploads by admins · custom domain (~$10/yr).

**Rough total: 3–4 weeks part-time for one developer.**
