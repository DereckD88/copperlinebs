import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders, json, fail } from '../_shared/http.ts';
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const hex = (bytes: Uint8Array) => [...bytes].map(x => x.toString(16).padStart(2,'0')).join('');
async function sha256(s: string) { return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))); }
Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return fail('Method not allowed', 405);
  try {
    const { token } = await req.json();
    if (typeof token !== 'string' || token.length < 40 || token.length > 100) return fail('This link is invalid or expired.', 404);
    const hash = await sha256(token);
    const { data: link, error } = await db.from('portal_links').select('id,snapshot,expires_at,revoked_at').eq('token_hash', hash).maybeSingle();
    if (error || !link || link.revoked_at || new Date(link.expires_at).getTime() <= Date.now()) {
      await db.from('portal_access_logs').insert({ portal_link_id: link?.id || null, outcome: 'denied', user_agent: req.headers.get('user-agent') || '' });
      return fail('This link is invalid, revoked or expired.', 404);
    }
    await db.from('portal_links').update({ last_accessed_at: new Date().toISOString() }).eq('id', link.id);
    await db.from('portal_access_logs').insert({ portal_link_id: link.id, outcome: 'allowed', user_agent: (req.headers.get('user-agent') || '').slice(0,500) });
    return json({ clientLabel: link.snapshot.clientLabel, expiresAt: link.expires_at, snapshot: link.snapshot });
  } catch (e) { console.error(e); return fail('Unable to validate this private link.', 500); }
});
