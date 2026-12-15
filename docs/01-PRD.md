# 01 — Product Requirements

## Goal
Run the society's cricket tournament (Season 2: one day, 26 Jan 2027, 3–4 teams of 7–8 players) online: sign-up → pay → get graded → join a team → play → follow live scores and stats.

**Private:** society members only — no outsiders. Flat number is checked by the admin before a payment is verified.

## Roles
| Role | Can do |
|---|---|
| **Visitor** | See home, tournaments, fixtures, live scores, results, public player cards |
| **Player** | Register profile, pay registration fee, join a team (by captain invite), see own stats & grade |
| **Captain** | A player who registers a team in a tournament, adds players, pays entry fee |
| **Selector** | The admin entering the captains' agreed ratings in the rating meeting → system suggests Group A/B/C |
| **Scorer** | Runs the live-score screen for assigned matches |
| **Admin** | Everything: tournaments, fixtures, verify payments, confirm grades, approve teams, assign roles |

## Features (MVP)

### 1. Player registration
- **Sign in with Google — Gmail accounts only** (database rejects any other email at sign-up).
- **Required:** full name, contact number, clear front-facing photo (compressed to WebP in the browser), flat number, T-shirt size, T&C accepted. Payment is blocked until all are filled.
- Optional: date of birth, playing role (batter / bowler / all-rounder / wicket-keeper), batting hand, bowling style.
- **Fee: ₹299, non-refundable, includes the Season 2 T-shirt.**
- Status: `registered` → `paid` → `graded`.

### 2. Player selection — Group A / B / C
- **All captains sit together** in one rating meeting (no trial day for Season 2) and agree a score for each player 1–10 on **batting, bowling and fielding** (3 aspects, decided).
- **Overall = 50% × stronger of (batting, bowling) + 25% × the other one + 25% × fielding.** All-rounders score highest (Group A = best all-rounders / top performers); a star specialist with good fielding can still reach A (e.g. 10 bat, 3 bowl, 8 field = 7.75).
- Overall suggests a group: **A (best) ≥ 7.5 · B (average) ≥ 5.0 · C (normal) < 5.0**.
- The admin enters the agreed scores on a shared screen (one rating per player) and can adjust the group if the captains agree. Admin then **locks** groups before the draw. Groups are hidden from players until the draw. The rating meeting happens after captain registration closes. Assessment history is kept.
- Uses: balanced team drafts, group-only tournaments (e.g. "Group B Cup"), team caps (e.g. max 3 Group A players per team).

### 2b. Team selection — online lucky draw (Season 2)
- Captains do **not** pick players. Admin opens a live **Draft Room** (big screen + captains watching on phones).
- Each "Draw" reveals one player card and assigns it to a team: all Group A first, then B, then C, dealt equally across teams.
- The captain counts in their own group (an A-grade captain's team draws one fewer A).
- If a group doesn't divide evenly, leftovers go one each to teams chosen by lot — no team gets two extra.
- The shuffle is generated and its fingerprint published **before** the draw, so anyone can verify it afterwards.
- Teams are published after the draw; captains can't swap players.

### 3. Team registration with entry fee
- Captain creates a team for an open tournament (name, logo).
- Captain adds registered players; a player can be in only **one team per tournament**.
- Captain pays the **₹999 team entry fee (non-refundable, T&C apply)** → admin verifies → team `approved`. Captain must have a complete profile and accepted T&C. **The ₹999 covers the captain's own player registration** — captains cannot pay the ₹299 player fee; verifying the team entry marks the captain registered.
- Tournament rules enforced: max teams, min/max squad size, registration deadline, optional group caps.

### 4. Money collection
- Phase 1 (0% fee): payer sees UPI QR + "Pay with UPI app" button pre-filled with amount and a reference (e.g. `KYS-T12-TEAM45`). After paying, enters the **UTR / transaction ID** (+ optional screenshot). Admin verifies against bank statement → `verified`.
- Duplicate UTRs are rejected by the database.
- Phase 2 (optional): Razorpay checkout → webhook auto-verifies.
- Admin dashboard: collected vs pending per tournament, CSV export.

### 5. Tournaments & fixtures
- Admin creates tournament: format (league / knockout / groups+knockout), **overs per innings** (default 20), **players per side** (default 11; e.g. 6 or 8 for box cricket), dates, venue, fees, squad limits.
- Fixtures generated (round-robin or bracket) or entered manually. Overs can be reduced per match (rain).

### 6. Live cricket scoring & stats
- **Toss:** scorer records toss winner and bat/bowl → match goes live.
- **Ball by ball:** scorer picks striker, non-striker, bowler, then taps one button per ball:
  `0 1 2 3 4 6` · `Wd` · `Nb` · `B` · `Lb` · `W` (bowled, caught, LBW, stumped, hit wicket, run out, retired) · **Undo**.
- Server does the cricket maths: over.ball numbering (extras don't count as balls), innings switch after all-out or overs done, target, chase result (“Tigers won by 4 wickets / by 12 runs / Match tied”).
- Strike rotation and "new over → pick bowler" handled in the scorer screen.
- **Public match page** (live via Realtime): score `142/6 (18.2)`, CRR / RRR, target, ball-by-ball of the current over, batting & bowling scorecards, partnership, last wicket.
- **Stats:** per-tournament batting (runs, balls, 4s, 6s, HS, average, strike rate) and bowling (overs, runs, wickets, economy) leaderboards; **points table with NRR** (win 2, tie/no result 1); player profile career stats.
- Out of scope for MVP: DLS, super over, bowler over-limits, wagon wheel (can be added later).

### 7. Public site
- Home (hero with 3D player cutouts, live-now strip, upcoming fixtures), Tournaments, Teams, Players, Live, Results, Gallery, Contact.

## Out of scope for MVP (later, if asked)
Push notifications, chat, merchandise shop, multi-club SaaS, native apps (the site will be a PWA, installable).

## Non-functional
- First load < 2 s on 4G mobile (see performance budget in 02).
- Works on cheap Android phones; mobile-first.
- `prefers-reduced-motion` respected.
- Personal data (phone, DOB) visible only to the player and admins.
