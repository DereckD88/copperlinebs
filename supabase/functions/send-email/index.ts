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
    const { data: member } = await admin.from('organization_members').select('organization_id').eq('user_id', user.id).maybeSingle();
    if (!member) return fail('Business membership required', 403);
    const { to, subject, html, text } = await req.json();
    if (typeof to !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || typeof subject !== 'string' || subject.length > 180 || typeof text !== 'string' || text.length > 12000) return fail('Valid recipient, subject and message are required.');
    const key = Deno.env.get('RESEND_API_KEY'), from = Deno.env.get('VERIFIED_FROM_EMAIL');
    if (!key || !from) return fail('Email provider is not configured. Set RESEND_API_KEY and VERIFIED_FROM_EMAIL.', 503);
    const response = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ from, to: [to], subject, html: typeof html === 'string' ? html.slice(0,30000) : undefined, text }) });
    const result = await response.json(); if (!response.ok) { console.error(result); return fail('Email provider rejected the message.', 502); }
    return json({ accepted: true, id: result.id });
  } catch (e) { console.error(e); return fail('Email could not be sent', 500); }
});
