import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders, json, fail } from '../_shared/http.ts';
const url = Deno.env.get('SUPABASE_URL')!;
const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(url, service, { auth: { persistSession: false } });
const hex = (bytes: Uint8Array) => [...bytes].map(x => x.toString(16).padStart(2,'0')).join('');
async function sha256(s: string) { return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))); }
Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return fail('Method not allowed', 405);
  try {
    const auth = req.headers.get('Authorization') || '';
    const userClient = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    const { data: { user }, error: authError } = await userClient.auth.getUser();
    if (authError || !user) return fail('Sign-in required', 401);
    const body = await req.json();
    const clientId = String(body.clientId || '');
    const projectId = body.projectId ? String(body.projectId) : null;
    const days = Number(body.expiresInDays || 7);
    if (!clientId || ![1,7,14,30].includes(days)) return fail('Provide a client and expiry of 1, 7, 14 or 30 days.');
    const { data: member } = await admin.from('organization_members').select('organization_id,role').eq('user_id', user.id).in('role', ['owner','admin']).maybeSingle();
    if (!member) return fail('Administrator access required', 403);
    const { data: state, error: stateError } = await admin.from('business_state').select('payload').eq('organization_id', member.organization_id).maybeSingle();
    if (stateError || !state) return fail('Business data is not initialized', 500);
    const payload = state.payload || {};
    const client = (payload.clients || []).find((c: any) => String(c.id) === clientId);
    if (!client) return fail('Client was not found in this business account', 404);
    const project = (payload.projects || []).find((p: any) => String(p.clientId) === clientId && (!projectId || String(p.id) === projectId));
    if (projectId && !project) return fail('Project does not belong to this client', 400);
    const random = new Uint8Array(32); crypto.getRandomValues(random);
    const token = hex(random); const tokenHash = await sha256(token);
    const expiresAt = new Date(Date.now() + days * 86400000).toISOString();
    const snapshot = {
      clientLabel: String(client.name || 'Customer'),
      projectTitle: project?.title || null,
      status: project?.status || null,
      progress: Math.max(0, Math.min(100, Number(project?.progress) || 0)),
      latestUpdate: String(body.latestUpdate || '').slice(0, 1500),
      milestones: Array.isArray(body.milestones) ? body.milestones.slice(0, 30) : [],
      appointments: Array.isArray(body.appointments) ? body.appointments.slice(0, 30) : [],
    };
    const { data, error } = await admin.from('portal_links').insert({ organization_id: member.organization_id, client_id: clientId, project_id: projectId, token_hash: tokenHash, snapshot, expires_at: expiresAt, created_by: user.id }).select('id,expires_at').single();
    if (error) throw error;
    const base = (Deno.env.get('PORTAL_BASE_URL') || '').trim();
    if (!base) { await admin.from('portal_links').delete().eq('id', data.id); return fail('PORTAL_BASE_URL is not configured in Edge Function secrets', 500); }
    const link = `${base}${base.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
    return json({ link, expiresAt: data.expires_at, linkId: data.id });
  } catch (e) { console.error(e); return fail('Could not issue client portal link', 500); }
});
