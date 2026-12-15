// Live lucky draw. The pick itself happens in the database (draw_next, admins only); this page just shows it.
// Updates itself: Supabase Realtime on team_players, plus a 5 s refresh as a fallback.
import { sb } from '../lib/supabase';
import { esc } from '../lib/scoreboard';

type Row = Record<string, any>;
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const say = (msg: string | null) => { $('#alert').hidden = !msg; $('#alert').textContent = msg ?? ''; };
const gLabel = (g: string | null) => (g ? `Group ${g}` : 'Not graded');
const chip = (g: string | null) => `<span class="g g-${esc(g ?? '')}">${esc(g ?? '–')}</span>`;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

let season: Row | null = null;
let seen: Set<string> | null = null;   // drawn picks already shown; null until the first load
let pool: Row[] = [];
let busy = false;
let isAdmin = false;

async function load() {
  if (!season) {
    const { data } = await sb.from('tournaments').select('id, name, selection_at').neq('status', 'draft').order('starts_on', { ascending: false }).limit(1).maybeSingle();
    if (!data) return say('No season yet.');
    season = data;
    $('#season').textContent = `${data.name} · Player selection`;
  }
  const sid = season.id;
  const [tm, tp, pl, lg] = await Promise.all([
    sb.from('teams').select('id, name, captain_id').eq('tournament_id', sid).eq('status', 'approved').order('id'),
    sb.from('team_players').select('team_id, player_id, drawn_at').eq('tournament_id', sid),
    sb.rpc('draw_pool', { p_tournament: sid }),
    sb.from('draw_log').select('id, player_id, team_id, grade, drawn_at').eq('tournament_id', sid).order('id'),
  ]);
  const err = tm.error ?? tp.error ?? pl.error ?? lg.error;
  if (err) return say(err.message);
  const teams = tm.data!, squads = tp.data!;
  const prevPool = pool;
  pool = pl.data as Row[];
  const log = lg.data!;
  const ids = [...new Set([...squads.map((s) => s.player_id), ...teams.map((t) => t.captain_id), ...log.map((l) => l.player_id)])];
  const { data: people } = ids.length ? await sb.from('public_players').select('id, full_name, grade').in('id', ids) : { data: [] as Row[] };
  const who = new Map((people ?? []).map((p) => [p.id, p]));
  const name = (id: string) => who.get(id)?.full_name ?? '?';

  // newest pick that this screen hasn't shown yet
  const drawn = squads.filter((s) => s.drawn_at).sort((a, b) => a.drawn_at.localeCompare(b.drawn_at));
  const fresh = seen ? drawn.filter((s) => !seen!.has(s.player_id)) : [];
  seen = new Set(drawn.map((s) => s.player_id));
  const latest = fresh.at(-1) ?? null;

  if (latest) {
    const g = who.get(latest.player_id)?.grade ?? null;
    const reel = prevPool.filter((p) => (p.grade ?? null) === g).map((p) => p.full_name);
    await reveal(name(latest.player_id), gLabel(g), teams.find((t) => t.id === latest.team_id)?.name ?? '', reel);
  } else if (!busy && !$('#st-name').textContent) idle(drawn.length);

  $('#admin').hidden = !isAdmin || !pool.length;
  const groups = [...new Set(pool.map((p) => p.grade ?? null))].sort((a, b) => (a ?? 'Z').localeCompare(b ?? 'Z'));
  $('#pots').innerHTML = pool.length
    ? groups.map((g) => {
        const ps = pool.filter((p) => (p.grade ?? null) === g);
        return `<div class="pot"><b>${chip(g)} ${gLabel(g)} · ${ps.length}</b>${ps.map((p) => `<span class="chip">${esc(p.full_name)}</span>`).join('')}</div>`;
      }).join('')
    : '<p class="empty">Nobody left: every paid player is in a team.</p>';

  const order = (g: string | null) => (g ?? 'Z');
  $('#teams').innerHTML = teams.length
    ? teams.map((t) => {
        const mem = squads.filter((s) => s.team_id === t.id && s.player_id !== t.captain_id)
          .sort((a, b) => order(who.get(a.player_id)?.grade).localeCompare(order(who.get(b.player_id)?.grade)) || name(a.player_id).localeCompare(name(b.player_id)));
        return `<article class="team"><h3>${esc(t.name)}</h3><span class="muted">${chip(who.get(t.captain_id)?.grade ?? null)} Captain: ${esc(name(t.captain_id))}</span>
          <ul>${mem.map((s) => `<li${fresh.some((f) => f.player_id === s.player_id) ? ' class="new"' : ''}>${chip(who.get(s.player_id)?.grade ?? null)}${esc(name(s.player_id))}${s.drawn_at ? '' : ' <span class="hand">placed by hand</span>'}</li>`).join('') || '<li class="muted">No players yet</li>'}</ul></article>`;
      }).join('')
    : '<p class="empty">No approved teams yet.</p>';

  // every pick ever made; a player who is no longer where the draw put them is flagged
  const tName = (id: number) => teams.find((t) => t.id === id)?.name ?? 'a removed team';
  const ist = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', second: '2-digit' });
  $('#log').innerHTML = log.length
    ? log.map((l) => {
        const now = squads.find((s) => s.player_id === l.player_id);
        const moved = !now ? ' <span class="hand">later taken out by hand</span>' : now.team_id !== l.team_id ? ` <span class="hand">later moved by hand to ${esc(tName(now.team_id))}</span>` : '';
        return `<li><span class="muted">${ist(l.drawn_at)}</span> ${chip(l.grade)} <b>${esc(name(l.player_id))}</b> → ${esc(tName(l.team_id))}${moved}</li>`;
      }).join('')
    : '<li class="muted">No picks yet.</li>';

}

function idle(done: number) {
  $('#st-k').textContent = pool.length ? (done ? 'Waiting for the next pick' : 'The draw starts soon') : done ? 'Draw complete!' : 'Nobody to draw yet';
  $('#st-team').textContent = pool.length ? `${pool.length} player${pool.length === 1 ? '' : 's'} in the draw` : '';
}

// spin through the names of that group, then land on the pick
async function reveal(who: string, group: string, team: string, reel: string[]) {
  busy = true;
  $<HTMLButtonElement>('#next').disabled = true;
  const nameEl = $('#st-name');
  $('#st-k').textContent = `Drawing from ${group}…`;
  $('#st-team').textContent = '';
  if (!calm && reel.length > 1) {
    nameEl.classList.add('spin');
    for (let i = 0, wait = 60; wait < 320; i++, wait *= 1.12) {
      nameEl.textContent = reel[i % reel.length];
      await new Promise((r) => setTimeout(r, wait));
    }
    nameEl.classList.remove('spin');
  }
  nameEl.textContent = who;
  nameEl.classList.remove('land'); void nameEl.offsetWidth; nameEl.classList.add('land');
  $('#st-k').textContent = group;
  $('#st-team').textContent = `→ ${team}`;
  if (!pool.length) $('#st-k').textContent = `${group} · Draw complete!`;
  busy = false;
  $<HTMLButtonElement>('#next').disabled = false;
}

let pending = false;
const refresh = async () => {
  if (pending || busy) return;
  pending = true;
  try { await load(); } catch (e) { say(String((e as Error)?.message ?? e)); }
  pending = false;
};

// admin: one tap = one pick
(async () => {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return;
  const { data: me } = await sb.from('profiles').select('role').eq('id', session.user.id).single();
  isAdmin = me?.role === 'admin';
  $('#admin').hidden = !isAdmin || !pool.length;
})();
$('#next').addEventListener('click', async () => {
  const b = $<HTMLButtonElement>('#next');
  b.disabled = true; say(null);
  const { error } = await sb.rpc('draw_next', { p_tournament: season?.id });
  if (error) say(error.message);
  await refresh();
  b.disabled = busy;
});

$('#full').addEventListener('click', () => (document.fullscreenElement ? document.exitFullscreen() : $('#draw').requestFullscreen()).catch(() => {}));

refresh();
sb.channel('draw').on('postgres_changes', { event: '*', schema: 'public', table: 'team_players' }, () => refresh()).subscribe();
setInterval(() => { if (!document.hidden) refresh(); }, 5_000);
