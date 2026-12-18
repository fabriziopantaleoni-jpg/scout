'use strict';
// Client REST Supabase: nessuna dipendenza esterna da scaricare nella PWA.
const BF = (() => {
  const cfg = window.BESTFOOT_CONFIG || {};
  const root = String(cfg.url || '').trim().replace(/\/+$/, '');
  const key = String(cfg.publicKey || '').trim();
  const valid = /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(root) && !!key &&
    !key.startsWith('sb_secret_') && (() => {
      if (!key.includes('.')) return key.startsWith('sb_publishable_');
      try { return JSON.parse(atob(key.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).role === 'anon'; } catch (_) { return false; }
    })();
  const redirect = location.origin + location.pathname;
  const storeKey = 'bestfoot-session-v2:' + root;
  let session = null, refreshing = null;
  try { session = JSON.parse(localStorage.getItem(storeKey)); } catch (_) {}
  const account = () => session?.user?.id || null;
  const retain = (s) => {
    session = s;
    try { if (s) localStorage.setItem(storeKey, JSON.stringify(s)); else localStorage.removeItem(storeKey); } catch (_) {}
    return session;
  };
  const error = (status, data) => Object.assign(new Error(data?.msg || data?.message || data?.error_description || data?.error || ('Errore HTTP ' + status)), { status, code: data?.code || data?.error_code });
  async function req(path, { method = 'GET', body, token, prefer, timeoutMs = 45000 } = {}) {
    if (!valid) throw new Error('Configura URL e chiave pubblica in cloud-config.js.');
    const headers = { apikey: key, Accept: 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (prefer) headers.Prefer = prefer;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const r = await fetch(root + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal, cache: 'no-store' });
      const raw = await r.text();
      let d; try { d = raw ? JSON.parse(raw) : null; } catch (_) { d = { message: raw.slice(0, 300) }; }
      if (!r.ok) throw error(r.status, d);
      return d;
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('Richiesta scaduta. Riprova con una connessione stabile.');
      throw e;
    } finally { clearTimeout(timeout); }
  }
  const normalized = (s, needsPassword = false) => ({ ...s, expires_at: Number(s.expires_at) || Math.floor(Date.now()/1000) + Number(s.expires_in || 3600), needsPassword });
  async function login(email, password) {
    const s = await req('/auth/v1/token?grant_type=password', {method:'POST', body:{email,password}});
    return retain(normalized(s));
  }
  async function verify(hash, type) {
    const s = await req('/auth/v1/verify', {method:'POST',body:{token_hash:hash,type}});
    return retain(normalized(s, true));
  }
  async function acceptRedirect(params) {
    const access_token = params.get('access_token'), refresh_token = params.get('refresh_token');
    if (!access_token || !refresh_token) throw new Error('Link non valido o scaduto.');
    const user = await req('/auth/v1/user',{token:access_token});
    return retain(normalized({access_token,refresh_token,user,expires_in:params.get('expires_in'),expires_at:params.get('expires_at')}, true));
  }
  async function token(force = false) {
    if (!session) throw error(401,{message:'Accedi di nuovo.'});
    // L'altra scheda potrebbe avere già rinnovato il token.
    try {
      const stored = JSON.parse(localStorage.getItem(storeKey));
      if (stored?.user?.id === account() && stored.expires_at > session.expires_at) session = stored;
    } catch (_) {}
    if (!force && session.expires_at > Date.now()/1000 + 60) return session.access_token;
    if (!refreshing) {
      const before = session;
      refreshing = req('/auth/v1/token?grant_type=refresh_token',{method:'POST',body:{refresh_token:before.refresh_token}})
        .then(s => { if (account() !== before.user.id) throw error(401,{message:'Sessione cambiata.'}); return retain(normalized(s,before.needsPassword)).access_token; })
        .catch(e => { if ([400,401,403].includes(e.status) && account() === before.user.id) retain(null); throw e; })
        .finally(() => {refreshing=null;});
    }
    return refreshing;
  }
  async function authed(path, options = {}) {
    let t = await token();
    try { return await req(path,{...options,token:t}); }
    catch (e) { if (e.status !== 401) throw e; t = await token(true); return req(path,{...options,token:t}); }
  }
  async function setPassword(password) {
    const user = await authed('/auth/v1/user',{method:'PUT',body:{password}});
    retain({...session,user,needsPassword:false});
  }
  async function recover(email) {
    return req('/auth/v1/recover?redirect_to='+encodeURIComponent(redirect),{method:'POST',body:{email}});
  }
  async function logout() {
    try { if(session) await authed('/auth/v1/logout?scope=local',{method:'POST'}); }
    finally { retain(null); }
  }
  const eq = value => encodeURIComponent('eq.' + value);
  async function me() {
    const user = await authed('/auth/v1/user');
    if (user.id !== account()) throw new Error('Sessione non valida.');
    const rows = await authed('/rest/v1/bf_profiles?select=id,email,role,active&id='+eq(user.id));
    if (!rows?.[0]?.active) throw error(403,{message:'Account non abilitato. Contatta un amministratore.'});
    return rows[0];
  }
  async function list(owner) {
    const rows = [];
    // Carichiamo poche partite per chiamata: possono contenere fotografie.
    for (let offset=0;;offset+=3) {
      const page = await authed('/rest/v1/bf_matches?select=match_id,payload,revision&owner_id='+eq(owner)+'&order=match_id.asc&limit=3&offset='+offset);
      rows.push(...page); if (page.length < 3) return rows;
    }
  }
  async function get(owner,id) {
    const rows = await authed('/rest/v1/bf_matches?select=match_id,payload,revision&owner_id='+eq(owner)+'&match_id='+eq(id));
    return rows?.[0] || null;
  }
  async function apply(id, expected, payload) {
    return authed('/rest/v1/rpc/bf_apply_match',{method:'POST',body:{p_id:id,p_expected:expected,p_payload:payload}});
  }
  async function users() { return authed('/rest/v1/bf_profiles?select=id,email,role,active&order=email.asc'); }
  async function setActive(id, active) { return authed('/rest/v1/rpc/bf_set_scout_active',{method:'POST',body:{p_id:id,p_active:active}}); }
  async function invite(email) { return authed('/functions/v1/bestfoot-invite',{method:'POST',body:{email}}); }
  const rpc=(name,body={})=>authed('/rest/v1/rpc/'+name,{method:'POST',body});
  const vision=documents=>authed('/functions/v1/bestfoot-vision',{method:'POST',body:{documents},timeoutMs:145000});
  const aiStatus=()=>rpc('bf_ai_my_status');
  const aiStats=()=>rpc('bf_ai_admin_stats');
  const aiUpdate=(id,enabled,limit)=>rpc('bf_ai_admin_update',{p_id:id,p_enabled:enabled,p_limit:limit});
  return {vision,aiStatus,aiStats,aiUpdate,valid,redirect,account,session:()=>session,login,verify,acceptRedirect,setPassword,recover,logout,forget:()=>retain(null),me,list,get,apply,users,setActive,invite};
})();
