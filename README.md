# KYS Club — Sports Club & Tournament Platform

Fully online club + tournament platform: player registration, skill grading (Group A/B/C),
team registration with entry fees, online money collection, fixtures, live scores and stats.

**Constraints:** $0 running cost · first load under 2 seconds · modern sporty look with motion and 3D cutouts.

## The plan in one page

| Area | Decision | Why |
|---|---|---|
| Frontend | **Astro** (static HTML, near-zero JS) + small vanilla-TS islands | Fastest way to hit < 2 s; only interactive bits ship JS |
| Hosting | **Cloudflare Pages** (free, unlimited bandwidth, global CDN) | $0, fast everywhere |
| Backend / DB / Auth / Files | **Supabase free tier** (Postgres + Auth + Storage + Realtime) | One free service covers everything; Row Level Security does the access control |
| Live score | **Ball-by-ball cricket scoring** pushed by **Supabase Realtime** (`matches` / `deliveries`) | Push updates, no polling, no server to run |
| Money collection | **Phase 1: UPI QR / deep link + UTR verification by admin (0% fee)**. Phase 2 (optional): Razorpay (~2% per payment, no monthly fee) | Only truly $0 option; gateway added when volume justifies it |
| Login | Email magic link / OTP + Google sign-in | Free (SMS OTP costs money) |
| Motion / 3D | CSS 3D transforms, layered WebP cutouts, scroll-driven CSS animations, View Transitions | Rich feel without Three.js/heavy libraries |

The only cost that may appear: a custom domain (~$10/yr). The site runs free on Vercel at `https://kysckalwa.vercel.app`.

## Run locally

```
npm install
npm run dev        # http://localhost:4321
npm run build      # static site → dist/
npm run test:db    # database logic tests (in-memory Postgres)
```

## One-time setup (accounts — all free)

1. **GitHub:** create a private repo `kys-club`, push this folder.
2. **Supabase:** new project (region nearest your players, e.g. Mumbai) → SQL Editor → paste & run `docs/03-schema.sql`.
   Sign up on the site later, then make yourself admin (last line of the schema file).
   Copy *Project URL* and *anon key* (Project Settings → API) into `.env` (see `.env.example`).
3. **Cloudflare Pages:** Workers & Pages → Create → Pages → connect the GitHub repo.
   Framework preset **Astro**, build command `npm run build`, output `dist`. Add the two `PUBLIC_SUPABASE_*` variables.
   Every push to `main` now deploys to `https://<project>.pages.dev`.
4. **Keep-alive:** GitHub repo → Settings → Secrets → Actions: add `SUPABASE_URL` and `SUPABASE_ANON_KEY`.
   `.github/workflows/keepalive.yml` then pings Supabase daily so the free project never pauses.

## Docs

1. [Product requirements](docs/01-PRD.md) — users, roles, features, flows
2. [Architecture & $0 stack](docs/02-ARCHITECTURE.md) — services, free-tier limits, payments, live score, performance budget
3. [Database schema](docs/03-schema.sql) — tables, Row Level Security, RPCs (run in Supabase SQL editor). Logic tested by [tests/schema.test.mjs](tests/schema.test.mjs)
4. [Design system & motion](docs/04-DESIGN.md) — theme, type, colours, animation rules, 3D cutouts
5. [Roadmap](docs/05-ROADMAP.md) — phased build plan with done-criteria

## Season 2 rules (decided)

- **Private society tournament** — members only, no outsiders. Players give their flat number; the admin checks it before approving payment.
- **Captain:** ₹999 team entry fee per team — non-refundable, T&C apply. **Captains pay ₹999 only**: it covers their own player registration (no ₹299).
- **Player:** ₹299 registration — non-refundable, includes a T-shirt. **Gmail sign-in only**; name, contact number, clear photo (+ flat number, T-shirt size).
- **One-day tournament on Tuesday 26 Jan 2027** (Season 2): max **3 teams** (admin can raise it), **7–8 players per team** including the captain. Overs per side (placeholder 6) still to confirm. Season facts live in `src/data/season.ts`.
- **Dates:** registration closes **5 Jan**, payment deadline **10 Jan** (admin can extend both in the dashboard → Settings), **player selection Sun 24 Jan, 7 PM** (venue set by the admin and shown to registered players and captains).
- **Groups:** A = best / all-rounders and top performers, B = average, C = rising (learners). **All captains rate together** in one meeting, from their own knowledge (no trial day): for each player they agree one score per aspect, which the admin enters on a shared screen. Groups stay hidden from players until the draw. The random draw means no captain gains by rating unfairly.
- **Team selection = online lucky draw**, not captain picks. After the groups are locked, the admin runs a live Draft Room on a big screen; each click reveals the next player and drops them into a team. All A first, then B, then C, dealt equally across teams. The captain counts in their own group. Leftovers in a group go one each to teams chosen by lot (never two extra to one team). The shuffle is fixed and published before the draw, so anyone can check it wasn't changed.
- Terms & conditions: `/terms` — **draft, needs committee review** (items in [brackets]).

## Open questions (answers change the build)

1. ~~Which sport?~~ **Cricket** (decided). Default format T20, 11-a-side; overs and players-per-side are set per tournament (box/tape-ball cricket works too).
2. ~~Country / currency?~~ **India / INR / UPI** (decided).
3. **Grading** — captains rate together, from knowledge (decided). Rated on **batting, bowling, fielding** (decided). Formula proposed: 50% stronger of batting/bowling + 25% the other + 25% fielding; A ≥ 7.5, B ≥ 5.0. Group size shares (e.g. ~25% A / 35% B / 40% C) — still to confirm.
4. ~~Fees?~~ **Both**: ₹999 per team (captain) + ₹299 per player (decided). Captain pays **₹999 only** (decided).
5. T&C open items: refund if a non-member pays by mistake; refund if the whole tournament is cancelled; T-shirt size cut-off and collection; organiser contact.
