// Supabase Edge Function "notify": sends phone notifications. Admins only.
// POST { to: 'all' | uuid[], title, body, url }  →  { sent }
// Secrets (Supabase → Edge Functions → Secrets): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY.
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    // who is asking? (their own token, so has_role sees them)
    const asCaller = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    });
    const { data: isAdmin } = await asCaller.rpc('has_role', { r: 'admin' });
    if (isAdmin !== true) return reply(403, { error: 'Admins only' });

    const { to, title, body, url } = await req.json();
    if (!title || String(title).length > 80 || String(body ?? '').length > 300) return reply(400, { error: 'Title (max 80) and message (max 300) please' });

    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    let q = admin.from('push_subscriptions').select('endpoint, p256dh, auth');
    if (to !== 'all') q = q.in('user_id', Array.isArray(to) ? to : []);
    const { data: subs, error } = await q;
    if (error) return reply(500, { error: error.message });

    webpush.setVapidDetails('https://kysckalwa.vercel.app', Deno.env.get('VAPID_PUBLIC_KEY')!, Deno.env.get('VAPID_PRIVATE_KEY')!);
    const msg = JSON.stringify({ title, body: body ?? '', url: url ?? '/me/' });
    let sent = 0;
    await Promise.all((subs ?? []).map(async (s) => {
      try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, msg); sent++; }
      catch (e) { if ([404, 410].includes((e as { statusCode?: number }).statusCode ?? 0)) await admin.from('push_subscriptions').delete().eq('endpoint', s.endpoint); }
    }));
    return reply(200, { sent });
  } catch (e) {
    return reply(500, { error: String((e as Error).message ?? e) });
  }
});
