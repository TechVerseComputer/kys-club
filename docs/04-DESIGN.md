# 04 — Design System & Motion

**Mood:** stadium at night — dark base, floodlight glow, one electric accent, bold condensed type, diagonal cuts.

## Colour tokens
```css
:root {
  --bg:        #0B0F14;   /* night pitch */
  --surface:   #131A22;   /* cards */
  --line:      #22303D;
  --text:      #F2F5F7;
  --muted:     #8A9AA9;
  --accent:    #C6FF00;   /* volt — CTAs, live, highlights */
  --accent-2:  #FF4D2E;   /* flame — LIVE badge, wickets/goals */
  --grade-a:   #FFC83D;   /* gold   — Group A */
  --grade-b:   #3DD9FF;   /* cyan   — Group B */
  --grade-c:   #B39DFF;   /* violet — Group C */
  --radius:    14px;
  --cut:       polygon(0 0, 100% 0, 100% 85%, 92% 100%, 0 100%);  /* sporty corner clip */
}
```
Contrast: text on `--bg` and black text on `--accent` both pass WCAG AA.

## Type
- **Display:** one condensed variable font, self-hosted & subset to Latin (e.g. *Anton*, *Oswald* or *Bebas Neue*, all free/OFL), `font-display: swap`, ≤ 30 KB. Uppercase, tight tracking, for headings and scoreboard numbers.
- **Body:** system stack `system-ui, -apple-system, Segoe UI, Roboto, sans-serif` — zero download.
- Scores use `font-variant-numeric: tabular-nums` so digits don't jump.

## Signature elements
| Element | How (no heavy libs) |
|---|---|
| **3D player cutouts** (hero, player cards) | Transparent WebP/AVIF cutouts in 3 layers (background graphic, player, foreground particles). Container gets `perspective: 1000px`; layers use `translateZ()` depths. On pointer move (desktop) / device tilt (mobile), a ~15-line script sets `--rx`/`--ry` CSS variables → `transform: rotateX(var(--rx)) rotateY(var(--ry))`. Player "breaks out" of the card by overflowing the clipped frame. |
| **Player cards (FIFA-style)** | Grade-coloured gradient border (`--grade-a/b/c`), shine sweep on hover via animated `linear-gradient` pseudo-element, same tilt effect. |
| **Scroll reveals** | CSS `animation-timeline: view()` (scroll-driven animations). Fallback: `IntersectionObserver` adds `.in` class (~10 lines). |
| **Page transitions** | View Transitions API (`@view-transition { navigation: auto; }`) — native, 0 KB. Player photo morphs from list to profile with `view-transition-name`. |
| **Live score** | Score digit flip (CSS keyframes) + flame pulse on LIVE badge. "This over" strip of ball chips sliding in: `•` dot (muted), `4` (volt), `6` (volt, burst), `W` (flame, shake), `Wd/Nb` (outlined). Big "FOUR!" / "SIX!" / "OUT!" splash (transform + opacity only, 900 ms, skipped with reduced motion). |
| **Cricket textures** | Pitch-stripe gradients for section backgrounds, seam-stitch SVG divider, ball spin loader (CSS rotate). |
| **Diagonal sections** | `clip-path` slants and skewed stripe backgrounds (CSS gradients, no images). |
| **Counters** (players, teams, matches) | Count-up with `requestAnimationFrame`, triggered on view. |
| **Floodlight glow** | Radial gradients + `filter: blur` on a fixed pseudo-element; no video backgrounds. |

## Motion rules
1. Animate only `transform` and `opacity` (GPU, no layout jank).
2. Durations: micro 150 ms · UI 250–400 ms · hero 600–900 ms. Easing `cubic-bezier(.2,.8,.2,1)`.
3. Nothing blocks content: text is visible even if JS/animation fails.
4. `@media (prefers-reduced-motion: reduce)` → disable tilt, parallax, scroll reveals; keep simple fades.
5. Max one "big" motion per screen; the rest is subtle.
6. Disable tilt on low-end devices (`navigator.hardwareConcurrency <= 4`) and touch-only if it feels janky.

## Image rules (speed)
- Cutouts: export at 2 sizes (600w / 1200w), AVIF + WebP, `srcset` + `sizes`, explicit `width`/`height`.
- Hero cutout preloaded (`<link rel="preload" as="image" fetchpriority="high">`); everything else lazy.
- User uploads compressed in-browser to 512px WebP (~40–80 KB) before upload.
- Icons: inline SVG sprite, no icon font.

## Components (MVP)
Button (primary volt / ghost) · Card (cut corner) · Player card (grade-coloured, shows role icon: bat / ball / gloves / all-rounder) · Team badge · Scoreboard (`142/6 (18.2)`, CRR, RRR, target) · This-over ball strip · Batting & bowling scorecard tables · LIVE badge · Fixture row · Points table (P W L T NR Pts NRR) · Stat leaderboard (Orange/Purple-cap style: most runs / most wickets) · Form inputs · Toast · Modal (`<dialog>`) · Tabs · Payment panel (QR + UPI button + UTR field) · Admin data table.

### Scorer screen (most important screen — used outdoors, one-handed)
- Portrait phone, high contrast (works in sunlight), buttons ≥ 64px.
- Top: score, over.ball, striker* / non-striker, bowler. Middle: run pad `0 1 2 3 4 6`. Bottom row: `Wd Nb B Lb W` and a big **Undo**.
- Extras and wickets open a small sheet (runs on the extra / dismissal type, who's out, fielder).
- End of over → prompt for next bowler (current bowler hidden). Wicket → prompt for new batter.
- Haptic tick (`navigator.vibrate(10)`) on each tap; offline taps queue and retry (Phase 6).

## Layout
Mobile-first; breakpoints 640 / 1024 / 1280. Bottom tab bar on mobile (Home · Live · Tournaments · Me). Max content width 1200px.
