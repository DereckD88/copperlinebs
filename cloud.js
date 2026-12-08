/* Copperline Supabase browser bridge. Only the anon/publishable key belongs here. */
(() => {
  const cfg = window.COPPERLINE_SUPABASE || {};
  const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(cfg.url || '') && !!cfg.anonKey && !String(cfg.anonKey).includes('YOUR_');
  let client = null, user = null, orgId = null, timer = null, ready = false, realtimeChannel = null;
  const $ = (s) => document.querySelector(s);
  const overlay = () => {
    let el = document.getElementById('copperlineAuth');
    if (el) return el;
    el = document.createElement('div'); el.id = 'copperlineAuth';
    el.innerHTML = `<div class="auth-card"><div class="brand"><span class="brand-mark">↗</span><span>COPPERLINE</span></div><h1>Sign in to Copperline</h1><p class="subtle">Your business workspace is protected by Supabase authentication.</p><form id="copperlineAuthForm"><label>Email address<input name="email" type="email" autocomplete="email" required></label><label>Password<input name="password" type="password" minlength="8" autocomplete="current-password" required></label><label id="businessNameWrap" hidden>Business name<input name="businessName" type="text" autocomplete="organization"></label><div class="actions"><button class="btn primary" type="submit" id="authSubmit">Sign in</button><button class="btn" type="button" id="authSignup">Create account</button></div><p id="authMessage" role="status"></p></form><small>New account creation makes a separate private business workspace. Keep your password private.</small></div>`;
    document.body.append(el);
    $('#copperlineAuthForm').addEventListener('submit', async e => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.currentTarget)); await signIn(v.email, v.password); });
    $('#authSignup').addEventListener('click', async () => { const f = $('#copperlineAuthForm'); const v = Object.fromEntries(new FormData(f)); if (!v.email || !v.password || v.password.length < 8) { $('#authMessage').textContent = 'Enter an email and a password with at least 8 characters.'; return; } const businessName = prompt('Business name for this Copperline workspace:', 'Copperline Business') || 'Copperline Business'; $('#authMessage').textContent = 'Creating your account…'; const { data, error } = await client.auth.signUp({ email: v.email, password: v.password, options: { data: { business_name: businessName } } }); if (error) $('#authMessage').textContent = error.message; else $('#authMessage').textContent = data.session ? 'Account created. Loading workspace…' : 'Account created. Check your email to confirm, then sign in.'; });
    return el;
  };
  function message(s) { const m = $('#authMessage'); if (m) m.textContent = s; }
  async function signIn(email, password) { message('Signing in…'); const { error } = await client.auth.signInWithPassword({ email, password }); if (error) message(error.message); }
  async function resolveOrg() { const { data, error } = await client.from('organization_members').select('organization_id').limit(1).maybeSingle(); if (error) throw error; if (!data?.organization_id) throw new Error('No business workspace is attached to this account. Contact the workspace owner.'); orgId = data.organization_id; }
  async function getState() { const { data, error } = await client.from('business_state').select('payload').eq('organization_id', orgId).maybeSingle(); if (error) throw error; return data?.payload || null; }
  async function saveNow(payload) { if (!ready || !orgId) return; const { error } = await client.from('business_state').upsert({ organization_id: orgId, payload, updated_at: new Date().toISOString(), updated_by: user.id }, { onConflict: 'organization_id' }); if (error) { console.error('Copperline cloud save failed', error); const el = document.getElementById('saveIndicator'); if (el) el.textContent = '● Cloud save failed'; throw error; } const el = document.getElementById('saveIndicator'); if (el) el.textContent = '● Synced securely'; }
  function scheduleSave(payload) { if (!ready) return; clearTimeout(timer); timer = setTimeout(() => saveNow(payload).catch(() => {}), 650); }
  async function uploadClientPhoto(clientId, projectId, category, fileName, blob) {
    const path = `${orgId}/${String(clientId)}/${crypto.randomUUID()}.jpg`;
    const { error: uploadError } = await client.storage.from('client-photos').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
    if (uploadError) throw uploadError;
    const { data, error } = await client.from('client_photos').insert({ organization_id: orgId, client_id: String(clientId), project_id: projectId || null, category, file_name: fileName, storage_path: path, content_type: 'image/jpeg', byte_size: blob.size, created_by: user.id }).select('*').single();
    if (error) { await client.storage.from('client-photos').remove([path]); throw error; }
    const { data: signed, error: signedError } = await client.storage.from('client-photos').createSignedUrl(path, 3600);
    if (signedError) throw signedError;
    return { ...data, signedUrl: signed.signedUrl };
  }
  async function listClientPhotos(clientId) {
    const { data, error } = await client.from('client_photos').select('*').eq('organization_id', orgId).eq('client_id', String(clientId)).order('created_at', { ascending: false });
    if (error) throw error;
    return await Promise.all((data || []).map(async p => { const { data: s } = await client.storage.from('client-photos').createSignedUrl(p.storage_path, 3600); return { ...p, signedUrl: s?.signedUrl || '' }; }));
  }
  async function deleteClientPhoto(photoId) {
    const { data: row, error: readError } = await client.from('client_photos').select('storage_path').eq('id', photoId).eq('organization_id', orgId).single();
    if (readError) throw readError;
    const { error: storageError } = await client.storage.from('client-photos').remove([row.storage_path]); if (storageError) throw storageError;
    const { error } = await client.from('client_photos').delete().eq('id', photoId).eq('organization_id', orgId); if (error) throw error;
  }
  async function issuePortalLink(clientId, days = 7, projectId = null) {
    const app = window.CopperlineApp; const d = app?.getData?.() || {};
    const { data, error } = await client.functions.invoke('issue-client-link', { body: { clientId: String(clientId), projectId: projectId ? String(projectId) : null, expiresInDays: Number(days), milestones: [], appointments: (d.events || []).filter(e => String(e.clientId) === String(clientId)).slice(0,20).map(e => ({ title: e.title, date: e.date, time: e.time })) } });
    if (error) throw error; return data;
  }
  async function revokePortalLink(linkId) { const { data, error } = await client.functions.invoke('revoke-client-link', { body: { linkId } }); if (error) throw error; return data; }
  async function listPortalLinks(clientId) { const { data, error } = await client.from('portal_links').select('id,client_id,project_id,expires_at,revoked_at,created_at,last_accessed_at').eq('organization_id', orgId).eq('client_id', String(clientId)).order('created_at',{ascending:false}); if (error) throw error; return data || []; }
  async function sendEmail(v) { const { data, error } = await client.functions.invoke('send-email', { body: { to: v.to, subject: v.subject, text: v.body, html: `<div style="white-space:pre-wrap;font-family:Arial,sans-serif">${String(v.body).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c])).replace(/\n/g,'<br>')}</div>` } }); if (error) throw error; return data; }
  async function init(onReady) {
    if (!configured || !window.supabase?.createClient) { onReady(null); return; }
    client = window.supabase.createClient(cfg.url, cfg.anonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
    const { data: { session } } = await client.auth.getSession();
    if (!session) { overlay().style.display = 'grid'; client.auth.onAuthStateChange((_event, next) => { if (next) setTimeout(() => finish(onReady).catch(e => message(e.message)), 0); else { ready = false; user = null; overlay().style.display = 'grid'; } }); return; }
    await finish(onReady);
    client.auth.onAuthStateChange((_event, next) => { if (!next) { ready = false; user = null; overlay().style.display = 'grid'; } });
  }
  async function finish(onReady) {
    user = (await client.auth.getUser()).data.user; if (!user) return;
    await resolveOrg();
    const remote = await getState();
    ready = true;
    if (realtimeChannel) await client.removeChannel(realtimeChannel);
    realtimeChannel = client.channel('copperline-state-' + orgId).on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'business_state', filter: `organization_id=eq.${orgId}` }, payload => { if (timer) return; const next = payload.new?.payload; if (next && window.CopperlineApp) { window.CopperlineApp.setData(next); window.CopperlineApp.render?.(); } }).subscribe();
    const auth = document.getElementById('copperlineAuth'); if (auth) auth.remove();
    const logout = document.getElementById('cloudSignOut'); if (logout) logout.hidden = false;
    onReady(remote);
  }
  window.CopperlineCloud = { configured, init, scheduleSave, saveNow, uploadClientPhoto, listClientPhotos, deleteClientPhoto, issuePortalLink, revokePortalLink, listPortalLinks, sendEmail, get ready() { return ready; }, get orgId() { return orgId; }, signOut: async () => client?.auth.signOut() };
})();
