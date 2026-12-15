import { createClient } from '@supabase/supabase-js';

// Public values: they ship in the browser bundle anyway, and data is protected by RLS (docs/03-schema.sql),
// not by hiding them. Defaults here so any host (Vercel, Cloudflare) builds without extra setup; env vars override.
const url = import.meta.env.PUBLIC_SUPABASE_URL || 'https://qkjeqlxoizuibjjajkwm.supabase.co';
const key = import.meta.env.PUBLIC_SUPABASE_ANON_KEY || 'sb_publishable_Q9VPSdNW8kDvW-15PI59Gw_0SlQXAAo';

export const sb = createClient(url, key);
