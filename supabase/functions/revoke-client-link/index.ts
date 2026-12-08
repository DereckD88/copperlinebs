import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders, json, fail } from '../_shared/http.ts';
const url = Deno.env.get('SUPABASE_URL')!; const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return fail('Method not allowed', 405);
  try {
    const auth = req.headers.get('Authorization') || '';
    const userClient = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    const { data: { user } } = await userClient.auth.getUser(); if (!user) return fail('Sign-in required', 401);
    const { linkId } = await req.json(); if (!linkId) return fail('linkId is required');
    const { data: member } = await admin.from('organization_members').select('organization_id').eq('user_id', user.id).in('role', ['owner','admin']).maybeSingle();
    if (!member) return fail('Administrator access required', 403);
    const { error } = await admin.from('portal_links').update({ revoked_at: new Date().toISOString() }).eq('id', linkId).eq('organization_id', member.organization_id).is('revoked_at', null);
    if (error) throw error;
    return json({ revoked: true });
  } catch (e) { console.error(e); return fail('Could not revoke link', 500); }
});
