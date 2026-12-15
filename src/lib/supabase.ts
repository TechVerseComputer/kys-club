import { createClient } from '@supabase/supabase-js';

// Public values (inlined at build). Data is protected by RLS in docs/03-schema.sql, not by hiding these.
const url = import.meta.env.PUBLIC_SUPABASE_URL;
const key = import.meta.env.PUBLIC_SUPABASE_ANON_KEY;
if (!url || !key) throw new Error('Set PUBLIC_SUPABASE_URL and PUBLIC_SUPABASE_ANON_KEY (see .env.example)');

export const sb = createClient(url, key);
