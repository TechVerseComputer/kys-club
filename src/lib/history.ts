// Past seasons: champion, final, points table, results, top players and squads.
// Public data only, so the same view works on /history/ (everyone) and in the admin History tab.
import type { SupabaseClient } from '@supabase/supabase-js';
import { overs } from './score';

type Row = Record<string, any>;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const day = (d: string) => new Date(`${String(d).slice(0, 10)}T00:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
const isFinal = (m: Row) => /^\s*final\s*$/i.test(m.round ?? '');

/** Seasons that are over: every completed one, newest first. */
export async function loadHistory(sb: SupabaseClient): Promise<string> {
  const tr = await sb.from('tournaments').select('id, name, starts_on, venue, overs').eq('status', 'completed').order('starts_on', { ascending: false });
  if (tr.error) throw tr.error;
  if (!tr.data.length) return '<p class="hs-empty">No past seasons yet. Season 2 will be the first one here.</p>';
  const ids = tr.data.map((t) => t.id);
  const [tm, sq, mm, st, bs, bw] = await Promise.all([
    sb.from('teams').select('id, tournament_id, name, captain_id').in('tournament_id', ids).eq('status', 'approved'),
    sb.from('team_players').select('team_id, player_id').in('tournament_id', ids),
    sb.from('matches').select('*').in('tournament_id', ids).order('starts_at', { nullsFirst: false }).order('id'),
    sb.from('standings').select('*').in('tournament_id', ids),
    sb.from('batting_stats').select('*').in('tournament_id', ids).order('runs', { ascending: false }),
    sb.from('bowling_stats').select('*').in('tournament_id', ids).order('wickets', { ascending: false }),
  ]);
  const err = [tm, sq, mm, st, bs, bw].find((x) => x.error)?.error;
  if (err) throw err;
  const pl = await sb.from('public_players').select('id, full_name').in('id', [...new Set(sq.data!.map((x) => x.player_id))]);
  if (pl.error) throw pl.error;
  const who = new Map(pl.data.map((p) => [p.id, p.full_name]));
  const team = new Map(tm.data!.map((t) => [t.id, t.name]));

  return tr.data.map((s) => {
    const ms = mm.data!.filter((m) => m.tournament_id === s.id);
    const fin = ms.find(isFinal);
    // a tied or abandoned final goes to the league topper (team_a of the final)
    const champ = fin && (fin.status === 'completed' || fin.status === 'abandoned') ? fin.winner ?? fin.team_a : null;
    const table = st.data!.filter((r) => r.tournament_id === s.id)
      .sort((a, b) => b.pts - a.pts || Number(b.nrr ?? -99) - Number(a.nrr ?? -99));
    const bat = bs.data!.filter((r) => r.tournament_id === s.id).slice(0, 3);
    const bowl = bw.data!.filter((r) => r.tournament_id === s.id && r.wickets > 0).slice(0, 3);
    const score = (m: Row, x: 'a' | 'b') => `${m[`runs_${x}`]}/${m[`wkts_${x}`]} <small>(${overs(m[`balls_${x}`])})</small>`;
    const teams = tm.data!.filter((t) => t.tournament_id === s.id);
    return `<article class="hs-season">
      <header class="hs-head">
        <div><p class="hs-eyebrow">${esc(day(s.starts_on))}${s.venue ? ` · ${esc(s.venue)}` : ''} · ${s.overs} overs</p><h2>${esc(s.name)}</h2></div>
        <div class="hs-champ"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 3h10v2h3v3a4 4 0 0 1-4 4h-.3A5 5 0 0 1 13 14.9V18h3v3H8v-3h3v-3.1A5 5 0 0 1 8.3 12H8a4 4 0 0 1-4-4V5h3zm0 4H6v1a2 2 0 0 0 1 1.7zm10 0v2.7A2 2 0 0 0 18 8V7z"/></svg>
          <span><small>Champion</small><b>${esc(champ ? team.get(champ) : 'Not decided')}</b>${fin?.result ? `<em>Final: ${esc(fin.result)}</em>` : ''}</span></div>
      </header>
      <div class="hs-grid">
        <section><h3>Points table</h3><div class="hs-tw"><table><thead><tr><th>Team</th><th>P</th><th>W</th><th>L</th><th>Pts</th><th>NRR</th></tr></thead><tbody>${table
          .map((r) => `<tr><td><b>${esc(r.name)}</b></td><td>${r.played}</td><td>${r.won}</td><td>${r.lost}</td><td><b>${r.pts}</b></td><td>${r.nrr == null ? '–' : Number(r.nrr).toFixed(3)}</td></tr>`).join('')}</tbody></table></div></section>
        <section><h3>Top players</h3><ul class="hs-top">
          ${bat.map((r, i) => `<li><span class="hs-badge bat">${i === 0 ? 'Most runs' : 'Runs'}</span><b>${esc(who.get(r.player_id))}</b><span>${r.runs} runs · SR ${r.strike_rate ?? '–'}</span></li>`).join('')}
          ${bowl.map((r, i) => `<li><span class="hs-badge bowl">${i === 0 ? 'Most wickets' : 'Wickets'}</span><b>${esc(who.get(r.player_id))}</b><span>${r.wickets} wkts · econ ${r.economy ?? '–'}</span></li>`).join('')}
        </ul></section>
      </div>
      <details class="hs-more"><summary>All ${ms.length} results</summary><div class="hs-results">${ms
        .map((m) => `<a href="/live/?m=${m.id}"><span class="hs-round">${esc(m.round ?? '')}</span><span>${esc(team.get(m.team_a))} <span class="num">${score(m, 'a')}</span></span><span>${esc(team.get(m.team_b))} <span class="num">${score(m, 'b')}</span></span><em>${esc(m.result ?? (m.status === 'abandoned' ? 'No result' : ''))}</em></a>`).join('')}</div></details>
      <details class="hs-more"><summary>Squads</summary><div class="hs-squads">${teams
        .map((t) => `<div><h4>${esc(t.name)}</h4><ul>${sq.data!.filter((x) => x.team_id === t.id)
          .map((x) => `<li>${esc(who.get(x.player_id))}${x.player_id === t.captain_id ? ' <small>(c)</small>' : ''}</li>`).join('')}</ul></div>`).join('')}</div></details>
    </article>`;
  }).join('');
}
