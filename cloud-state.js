'use strict';

let profile = null, readOnly = false, archiveOwner = null, ownMatches = null;
let pending = new Map(), revisions = new Map(), known = new Map(), conflicts = new Set();
let legacy = null, flushing = null, timer = null, problem = '', storageProblem = '', writeQueue = Promise.resolve();
let busy = false, releaseLock = null;
const blankSettings = () => ({});
const currentView = () => document.querySelector('.view.active')?.id.slice(5) || 'matches';
const clone = v => JSON.parse(JSON.stringify(v));
const canonical = v => Array.isArray(v) ? '['+v.map(canonical).join(',')+']' :
  v !== null && typeof v === 'object' ? '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}' : JSON.stringify(v);
const equal = (a,b) => canonical(a) === canonical(b);
const validID = x => typeof x === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(x);
const textField = x => x == null ? '' : String(x);
function matchData(raw) {
  if (!raw || typeof raw !== 'object' || !validID(raw.id) || !raw.teams?.A || !raw.teams?.B) throw new Error('Partita con struttura o ID non valido.');
  const m = clone(raw);
  if(m.documents!==undefined) BFDocs.validate(m.documents);
  for (const k of ['title','date','competition']) m[k] = textField(m[k]);
  if (m.sheetPhoto != null && (typeof m.sheetPhoto !== 'string' || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=\r\n]+$/i.test(m.sheetPhoto))) throw new Error('Foto distinta non valida nella partita ' + m.id);
  for (const t of ['A','B']) {
    const tm = m.teams[t]; tm.name = textField(tm.name);
    if (!Array.isArray(tm.players)) throw new Error('Elenco giocatori non valido nella partita ' + m.id);
    if (tm.formation && !FORMATIONS.includes(tm.formation)) throw new Error('Modulo non riconosciuto nella partita ' + m.id);
    const ids = new Set();
    tm.players.forEach(p => {
      if (!p || !validID(p.id) || ids.has(p.id)) throw new Error('ID giocatore non valido o duplicato nella partita ' + m.id);
      ids.add(p.id); p.name = textField(p.name); p.note = textField(p.note);
      p.number = typeof p.number==='number' && Number.isFinite(p.number) ? p.number : textField(p.number);
      p.favorite = !!p.favorite;
      if (p.pos != null && (!Number.isFinite(p.pos.x) || !Number.isFinite(p.pos.y) || p.pos.x<0 || p.pos.x>1 || p.pos.y<0 || p.pos.y>1)) throw new Error('Posizione gettone non valida nella partita '+m.id);
    });
  }
  // Risultato e marcatori sono opzionali e non vengono aggiunti alle vecchie partite.
  if(m.scoreMode!=null && !['auto','manual'].includes(m.scoreMode))throw new Error('Modalità risultato non valida nella partita '+m.id);
  if(m.score != null) {
    if(typeof m.score !== 'object' || Array.isArray(m.score))throw new Error('Risultato non valido nella partita '+m.id);
    for(const t of ['A','B']){
      const v=m.score[t];
      if(v != null && v!=='' && scoreValue(v)===null)throw new Error('Risultato non valido nella partita '+m.id);
      if(v!==undefined)m.score[t]=scoreValue(v);
    }
  }
  if(m.goals != null){
    if(!Array.isArray(m.goals))throw new Error('Marcatori non validi nella partita '+m.id);
    const ids=new Set();
    for(const g of m.goals){
      if(!g || !validID(g.id) || ids.has(g.id) || !['A','B'].includes(g.team))throw new Error('Gol non valido nella partita '+m.id);
      ids.add(g.id);
      g.scorer=textField(g.scorer).slice(0,160);
      g.minute=minuteText(g.minute);
      if(!validMinute(g.minute))throw new Error('Minuto gol non valido nella partita '+m.id);
    }
  }
  if(m.substitutions!=null){
    if(!Array.isArray(m.substitutions)||m.substitutions.length>200)throw new Error('Sostituzioni non valide nella partita '+m.id);
    const ids=new Set(),counts={A:0,B:0};
    for(const x of m.substitutions){
      if(!x||!validID(x.id)||ids.has(x.id)||!['A','B'].includes(x.team)||++counts[x.team]>100)
        throw new Error('Sostituzione non valida nella partita '+m.id);
      ids.add(x.id);
      x.out=textField(x.out).slice(0,160);x.in=textField(x.in).slice(0,160);
      for(const field of ['outPlayerId','inPlayerId'])if(x[field]!=null&&!validID(x[field]))throw new Error('Riferimento giocatore non valido nella partita '+m.id);
      x.minute=minuteText(x.minute);
      if(!validMinute(x.minute))throw new Error('Minuto sostituzione non valido nella partita '+m.id);
    }
  }
  return m;
}
function validateMatches(data) {
  if (!Array.isArray(data?.matches)) throw new Error('Il file non contiene un archivio BESTFOOT valido.');
  const ids = new Set();
  return data.matches.map(raw => {
    const m=matchData(raw);
    if(ids.has(m.id)) throw new Error('ID partita duplicato nel backup: '+m.id);
    ids.add(m.id); return m;
  });
}
function settingsData() { return {}; }
function database(name, store) {
  return new Promise((resolve,reject) => {
    const r=indexedDB.open(name,1);
    r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains(store))r.result.createObjectStore(store);};
    r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error);
    r.onblocked=()=>reject(new Error('Archivio locale bloccato da un’altra scheda.'));
  });
}
async function dbGet(name,store,key) {
  const d=await database(name,store);
  try {return await new Promise((resolve,reject)=>{const q=d.transaction(store).objectStore(store).get(key);q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);});}
  finally {d.close();}
}
async function dbPut(name,store,key,value) {
  const d=await database(name,store);
  try {return await new Promise((resolve,reject)=>{const t=d.transaction(store,'readwrite');t.objectStore(store).put(value,key);t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error);});}
  finally {d.close();}
}
const journalKey = id => 'account:'+window.BESTFOOT_CONFIG.url+':'+id;
function persistJournal() {
  if (!profile) return Promise.resolve();
  const key=journalKey(profile.id), value={settings:clone(S.settings),lastBackup:S.lastBackup,pending:clone([...pending])};
  writeQueue=writeQueue.catch(()=>{}).then(async()=>{
    try {
      await dbPut('bestfoot-cloud-v2','kv',key,value);
      storageProblem='';
    } catch(e) {storageProblem='Impossibile salvare la copia locale delle modifiche. Non chiudere l’app prima della sincronizzazione; esporta un backup.';}
    updateSync();
  });
  return writeQueue;
}
// Rimuove le vecchie credenziali senza cancellare partite o modifiche pendenti.
async function scrubSettings(name,store,predicate){
  const d=await database(name,store);
  try{await new Promise((resolve,reject)=>{
    const tx=d.transaction(store,'readwrite'),os=tx.objectStore(store);
    if(!os.openCursor){resolve();return;}
    const r=os.openCursor();
    r.onsuccess=()=>{const c=r.result;if(!c)return;const v=c.value;
      if(predicate(c.key)&&v?.settings&&Object.keys(v.settings).length)c.update({...v,settings:{}});
      c.continue();
    };
    tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
  });}finally{d.close();}
}
async function scrubLocalKeys(){
  try{await scrubSettings('bestfoot-cloud-v2','kv',k=>String(k).startsWith('account:'));}catch(_){}
  try{await scrubSettings('scout','kv',k=>k==='data');}catch(_){}
  try{const old=JSON.parse(localStorage.getItem('scout'));if(old?.settings&&Object.keys(old.settings).length)localStorage.setItem('scout',JSON.stringify({...old,settings:{}}));}catch(_){}
}
async function readLegacy() {
  let data;
  try { data=await dbGet('scout','kv','data'); } catch (_) {}
  if (!data) try { data=JSON.parse(localStorage.getItem('scout')); } catch (_) {}
  if(data?.settings)data.settings={};
  return data && Array.isArray(data.matches) ? data : null;
}
function rebuildKnown() { known=new Map(S.matches.map(m=>[m.id,canonical(m)])); }
function loadRemote(rows, includePending) {
  const ms=new Map(), rev=new Map();
  for (const row of rows) {
    const m=matchData(row.payload);
    if(m.id!==row.match_id || !Number.isInteger(row.revision) || row.revision<1) throw new Error('Partita cloud non valida: '+row.match_id);
    ms.set(m.id,m); rev.set(m.id,row.revision);
  }
  if(includePending) {
    revisions=rev;
    for(const [id,op] of pending) {
      if(op.payload===null) ms.delete(id); else ms.set(id,matchData(op.payload));
    }
  }
  S.matches=[...ms.values()]; rebuildKnown();
}
function updateSync() {
  const own=!!profile && !readOnly;
  let label = readOnly ? 'Consultazione · sola lettura' : 'Archivio cloud';
  if (own) {
    if (conflicts.size) label=conflicts.size+' conflitti da verificare';
    else if (flushing) label='Sincronizzazione in corso…';
    else if (pending.size) label=pending.size+' modifiche in attesa';
    else if (problem) label='Connessione da verificare';
    else label='Sincronizzato';
  }
  $('sync-status').textContent=label;
  const details=[conflicts.size?'Una partita è stata modificata anche su un altro dispositivo. La versione locale non è stata sovrascritta; esporta una copia JSON prima di ricaricare dal cloud.': '',problem,storageProblem].filter(Boolean).join(' ');
  $('sync-problem').hidden=!own||!details;
  $('sync-problem-text').textContent=details;
  $('btn-discard').hidden=!pending.size;
  $('btn-keep-local').hidden=!conflicts.size;
  $('btn-sync').disabled=busy||!!flushing;
  $('btn-sync').textContent=own && pending.size?'Sincronizza':'Aggiorna';
}
function applyMode() {
  document.body.classList.toggle('readonly',readOnly);
  $('archive-label').textContent=readOnly?'Archivio scout · sola lettura':'Il mio archivio';
  $('archive-email').textContent=archiveOwner?.email || profile?.email || '';
  $('btn-own').hidden=!readOnly;
  $('admin-tab').hidden=profile?.role!=='admin';
  document.querySelector('.tabbar').classList.toggle('admin',profile?.role==='admin');
  document.querySelector('[data-view="settings"]').disabled=readOnly;
  $('btn-doc-match').hidden=readOnly;
  $('btn-add-match-docs').hidden=readOnly;
  $('btn-manual-match').hidden=readOnly;
  $('btn-add-player').hidden=readOnly;
  $('btn-fill-roster').hidden=readOnly||!profile||!cur||!S.matches.includes(cur)||T().players.length!==0;
  for (const el of document.querySelectorAll('#match-title,#match-date,#match-competition,#team-name,#formation,#player-list input,#player-list .star,#fav-list textarea,#fav-list .star,#match-score input,#match-score .goal-add,#match-score .goal-delete')) el.disabled=readOnly;
  for(const el of document.querySelectorAll('#match-score .goal-add,#match-score .goal-delete'))el.hidden=readOnly;
  for(const el of document.querySelectorAll('#match-subs input,#match-subs .sub-add,#match-subs .sub-delete'))el.disabled=readOnly;
  for(const el of document.querySelectorAll('#match-subs .sub-add,#match-subs .sub-delete'))el.hidden=readOnly;
  // Non riabilitare per errore i due campi calcolati automaticamente.
  if(cur && typeof usesAutoScore==='function' && $('match-score')){
    for(const t of ['A','B'])$('score-'+t).disabled=readOnly || usesAutoScore(cur);
  }
  updateSync();
}
function setBusy(on) {
  busy=on;
  $('app').classList.toggle('busy',on);
  $('app').inert=on; document.querySelector('.tabbar').inert=on;
  $('btn-back').disabled=on; updateSync();
}
function save() {
  if (!profile || readOnly) return Promise.resolve();
  const next=new Map();
  for(const m of S.matches) {
    const encoded=canonical(m); next.set(m.id,encoded);
    if(known.get(m.id)!==encoded) pending.set(m.id,{expected:pending.get(m.id)?.expected ?? revisions.get(m.id) ?? 0,payload:clone(m)});
  }
  for(const [id] of known) {
    if(!next.has(id)) pending.set(id,{expected:pending.get(id)?.expected ?? revisions.get(id) ?? 0,payload:null});
  }
  known=next; updateSync();
  const local=persistJournal();
  clearTimeout(timer);
  if(pending.size) timer=setTimeout(()=>void flush(),700);
  return local;
}
async function flush() {
  if(flushing) return flushing;
  if(!profile || readOnly || !pending.size) return;
  const owner=profile.id;
  clearTimeout(timer);
  flushing=(async()=>{
    problem='';
    for(const id of [...pending.keys()]) {
      if(profile?.id!==owner || readOnly) break;
      const op=pending.get(id); if(!op) continue;
      let rev;
      try {
        rev=await BF.apply(id,op.expected,op.payload);
      } catch(e) {
        if(e.code==='40001' || /BESTFOOT_CONFLICT/.test(e.message)) {
          try {
            const row=await BF.get(owner,id);
            // Ripetizione sicura dopo richiesta riuscita senza risposta.
            if(op.payload===null && !row) rev=0;
            else if(row && op.payload!==null && equal(matchData(row.payload),matchData(op.payload))) rev=row.revision;
            else {conflicts.add(id); continue;}
          } catch(err) { problem=btnError(err);break; }
        } else {problem=btnError(e);break;}
      }
      if (!Number.isInteger(rev)) {problem='Risposta del database inattesa.';break;}
      conflicts.delete(id);
      if(rev===0) revisions.delete(id); else revisions.set(id,rev);
      if(pending.get(id)===op) pending.delete(id);
      else if(pending.has(id)) pending.set(id,{...pending.get(id),expected:rev});
      await persistJournal();
    }
  })().finally(()=>{
    flushing=null; updateSync();
    // Se l'utente ha modificato una partita durante l'invio, sincronizzala.
    if(!problem && pending.size && [...pending.keys()].some(id=>!conflicts.has(id))) {
      clearTimeout(timer); timer=setTimeout(()=>void flush(),500);
    }
  });
  updateSync();
  return flushing;
}
function btnError(e) {
  if(e?.status===401 || e?.status===403 || e?.code==='42501') return 'Sessione scaduta o account non autorizzato. Esporta eventuali modifiche e accedi nuovamente.';
  return String(e?.message || e || 'Errore di connessione.').slice(0,350);
}
function redraw(view) {
  if(view==='match' && cur) {
    const oldId=cur.id, oldTeam=team; const found=S.matches.find(m=>m.id===oldId);
    if(found) {openMatch(oldId);team=oldTeam;renderTeam();return;}
    view='matches';
  }
  show(view);
}
async function reloadArchive() {
  if(busy||!profile) return;
  setBusy(true);
  try {
    const view=currentView();
    if(!readOnly) {
      await save(); await flush();
      if(pending.size) {toast('Modifiche ancora in attesa.');return;}
    }
    await BF.me();
    const rows=await BF.list(archiveOwner.id);
    loadRemote(rows,!readOnly);
    problem=''; conflicts.clear();
    redraw(view);
    toast('Archivio aggiornato');
  } catch(e) {problem=btnError(e);toast(problem);}
  finally {setBusy(false);}
}
$('btn-sync').onclick=()=>void reloadArchive();
$('btn-discard').onclick=async()=>{
  if(readOnly||busy||!pending.size) return;
  if(!confirm('Eliminare le modifiche locali non sincronizzate? Prima salva un backup JSON se vuoi conservarle.')) return;
  setBusy(true);
  try {
    await flushing;
    const rows=await BF.list(profile.id);
    // Validazione prima di cancellare il giornale locale.
    const validated=rows.map(r=>({...r,payload:matchData(r.payload)}));
    pending.clear(); conflicts.clear(); problem='';
    loadRemote(validated,true); await persistJournal();
    cur=null; show('matches'); toast('Archivio cloud ripristinato');
  }catch(e){toast(btnError(e));}
  finally{setBusy(false);}
};

$('btn-keep-local').onclick=async()=>{
  if(readOnly||busy||!conflicts.size)return;
  if(!confirm('Usare la tua versione locale per '+conflicts.size+' partite in conflitto? Le versioni cloud di quelle partite verranno sostituite (o eliminate se la modifica locale era una cancellazione).'))return;
  setBusy(true);
  try {
    await flushing;
    for(const id of [...conflicts]){
      const op=pending.get(id);if(!op)continue;
      const row=await BF.get(profile.id,id);
      pending.set(id,{...op,expected:row?.revision||0});conflicts.delete(id);
    }
    await persistJournal();await flush();
  }catch(e){problem=btnError(e);toast(problem);}
  finally{setBusy(false);}
};

function payloadForExport(matches,settings={}) {
  return {schemaVersion:1,exportedAt:new Date().toISOString(),settings:{},matches};
}
async function exportArchive() {
  const data=payloadForExport(S.matches,readOnly?{}:S.settings);
  await saveBlob(new Blob([JSON.stringify(data,null,1)],{type:'application/json'}),'bestfoot-backup-'+data.exportedAt.slice(0,10)+'.json');
  if(!readOnly){S.lastBackup=data.exportedAt;await persistJournal();renderSettings();}
}
$('btn-pending-export').onclick=()=>void exportArchive();
async function importMatches(data,migrate) {
  if(readOnly || !profile || busy) return;
  const matches=validateMatches(data);
  const existing=new Map(S.matches.map(m=>[m.id,m]));
  let duplicates=0,different=0;
  const additions=[];
  for(const m of matches) {
    if(existing.has(m.id)) {
      if(equal(existing.get(m.id),m)) duplicates++; else different++;
    } else additions.push(m);
  }
  if(!confirm((migrate?'Trasferire':'Importare')+' '+additions.length+' partite in '+profile.email+'? '+duplicates+' già presenti, '+different+' con lo stesso ID ma contenuto diverso (saranno lasciate intatte).'))return;
  setBusy(true);
  try {
    S.matches.push(...additions); await save(); await flush(); 
    toast(pending.size?'Partite accodate: attendi conferma della sincronizzazione.':additions.length+' partite importate. '+(duplicates+different)+' già presenti.');
    if(different) alert(different+' partite con lo stesso ID non sono state sovrascritte. Il backup originale è intatto; confronta le versioni prima di modificarle.');
    show('matches');
  } finally {setBusy(false);}
}
$('btn-migrate').onclick=async()=>{
  if(!legacy || profile?.role!=='admin')return;
  try {await importMatches(legacy,true);}catch(e){toast('Migrazione non eseguita: '+e.message);}
};
$('btn-legacy-export').onclick=async()=>{
  if(!legacy || profile?.role!=='admin')return;
  const data=payloadForExport(legacy.matches,settingsData(legacy.settings));
  await saveBlob(new Blob([JSON.stringify(data,null,1)],{type:'application/json'}),'bestfoot-backup-precedente-'+data.exportedAt.slice(0,10)+'.json');
};
async function renderAdmin() {
  if(profile?.role!=='admin')return;
  $('admin-status').textContent='Caricamento…';
  $('scout-list').replaceChildren();
  try {
    const users=await BF.users();
    $('admin-status').textContent=users.length+' utenti · '+users.filter(u=>u.active).length+' abilitati';
    for (const u of users) {
      const row=document.createElement('li');
      const detail=document.createElement('div');detail.className='scout-detail';
      const name=document.createElement('div');name.className='title';name.textContent=u.email || 'Utente senza email';
      const meta=document.createElement('div');meta.className='meta';
      meta.textContent=(u.role==='admin'?'Amministratore e scout':'Scout')+' · '+(u.active?'Abilitato':'Disattivato')+(u.id===profile.id?' · Tu':'');
      detail.append(name,meta);
      const actions=document.createElement('div');actions.className='scout-actions';
      const open=document.createElement('button');open.className='chip';open.textContent='Archivio';open.onclick=()=>void openArchive(u);actions.append(open);
      if(u.role==='scout') {
        const toggle=document.createElement('button');toggle.className='chip';toggle.textContent=u.active?'Disattiva':'Riattiva';
        toggle.onclick=async()=>{
          if(!confirm((u.active?'Disattivare ':'Riattivare ')+u.email+'? L’archivio rimarrà conservato.'))return;
          toggle.disabled=true;
          try{await BF.setActive(u.id,!u.active);await renderAdmin();toast('Account aggiornato');}
          catch(e){toggle.disabled=false;toast(btnError(e));}
        };actions.append(toggle);
      }
      row.append(detail,actions);$('scout-list').append(row);
    }
  }catch(e){$('admin-status').textContent=btnError(e);}
  await renderAiAdmin();
}
$('btn-admin-refresh').onclick=()=>void renderAdmin();
$('invite-form').onsubmit=async e=>{
  e.preventDefault();if(profile?.role!=='admin')return;
  const email=$('invite-email').value.trim(), button=e.target.querySelector('button');
  button.disabled=true;
  try{await BF.invite(email);$('invite-email').value='';toast('Invito inviato a '+email);await renderAdmin();}
  catch(err){toast(btnError(err));}
  finally{button.disabled=false;}
};
async function openArchive(u) {
  if(profile?.role!=='admin'||busy)return;
  if(u.id===profile.id){await returnOwn();return;}
  setBusy(true);
  try {
    if(!readOnly){await save();await flush();if(pending.size){toast('Sincronizza prima il tuo archivio.');return;}}
    const rows=await BF.list(u.id);
    // Non perdere l'archivio corrente se i dati remoti non sono validi.
    const checked=rows.map(r=>({...r,payload:matchData(r.payload)}));
    if(!readOnly) ownMatches=S.matches;
    readOnly=true;archiveOwner=u;loadRemote(checked,false);
    cur=null;favFilter='all';$('fav-search').value='';show('matches');
  }catch(e){toast(btnError(e));}
  finally{setBusy(false);}
}
async function returnOwn() {
  if(!readOnly){show('matches');return;}
  if(busy)return;
  readOnly=false;archiveOwner=profile;S.matches=ownMatches||[];ownMatches=null;
  rebuildKnown();cur=null;favFilter='all';$('fav-search').value='';show('matches');await reloadArchive();
}
$('btn-own').onclick=()=>void returnOwn();

// Un solo editor per account nello stesso browser, quando Web Locks è disponibile.
async function acquireLock(id) {
  if(!navigator.locks?.request) return true;
  return new Promise(resolve=>{
    navigator.locks.request('bestfoot-editor:'+id,{ifAvailable:true},async lock=>{
      if(!lock){resolve(false);return;}
      resolve(true);await new Promise(r=>{releaseLock=r;});
    }).catch(()=>resolve(true));
  });
}
const authUI = (mode,message='') => {
  document.body.classList.add('locked');
  $('auth-title').textContent=mode==='password'?'Imposta password':mode==='verify'?'Conferma accesso':mode==='loading'?'Connessione…':'Accedi';
  $('auth-message').textContent=message||'Accesso riservato agli utenti invitati.';
  $('login-form').hidden=mode!=='login';
  $('password-form').hidden=mode!=='password';
  $('btn-verify').hidden=mode!=='verify';
  $('btn-auth-retry').hidden=mode!=='retry';
  $('btn-auth-exit').hidden=mode!=='retry';
  $('auth-help').hidden=mode!=='login';
};
async function unlock() {
  if(BF.session()?.needsPassword){authUI('password','Scegli una password per completare l’attivazione dell’account.');return;}
  authUI('loading','Verifica dell’account e caricamento del tuo archivio.');
  try {
    const who=await BF.me();
    if(!releaseLock && !(await acquireLock(who.id))) throw new Error('BESTFOOT è già aperto in un’altra scheda. Chiudila e riprova.');
    try{
      const data=await dbGet('bestfoot-cloud-v2','kv',journalKey(who.id));
      S.settings={};S.lastBackup=data?.lastBackup||null;
      pending=new Map(Array.isArray(data?.pending)?data.pending:[]);
    }catch(_){pending=new Map();storageProblem='Archivio locale non accessibile; tieni aperta l’app fino alla sincronizzazione.';}
    const rows=await BF.list(who.id);
    profile=who; archiveOwner=who; readOnly=false; conflicts.clear(); problem='';
    loadRemote(rows,true);
    await scrubLocalKeys();
    legacy=who.role==='admin'?await readLegacy():null;
    $('migration-panel').hidden=!legacy;
    $('migration-info').textContent=legacy?legacy.matches.length+' partite trovate sul dispositivo. Trasferiscile solo nell’account che deve esserne proprietario. La copia originale non sarà cancellata.':'';
    await persistJournal();
    document.body.classList.remove('locked');
    show('matches'); if(pending.size)void flush();
  } catch(e) {
    if(releaseLock){releaseLock();releaseLock=null;}
    profile=null;
    if(e.status===401||e.status===403){BF.forget();authUI('login',btnError(e));}
    else authUI('retry',btnError(e));
  }
}
$('login-form').onsubmit=async e=>{
  e.preventDefault();
  const btn=e.target.querySelector('[type=submit]');btn.disabled=true;
  try{authUI('loading','Autenticazione in corso…');await BF.login($('login-email').value.trim(),$('login-password').value);$('login-password').value='';await unlock();}
  catch(err){authUI('login',btnError(err));}
  finally{btn.disabled=false;}
};
$('btn-recover').onclick=async()=>{
  const email=$('login-email').value.trim();
  if(!email||!$('login-email').checkValidity()){toast('Inserisci prima una email valida.');$('login-email').focus();return;}
  $('btn-recover').disabled=true;
  try{await BF.recover(email);$('auth-message').textContent='Se l’indirizzo è registrato, riceverai un link per cambiare password.';}
  catch(e){$('auth-message').textContent=btnError(e);}
  finally{$('btn-recover').disabled=false;}
};
$('password-form').onsubmit=async e=>{
  e.preventDefault();
  const p=$('new-password').value;if(p.length<8){$('auth-message').textContent='La password deve contenere almeno 8 caratteri.';return;}if(p!==$('confirm-password').value){$('auth-message').textContent='Le password non coincidono.';return;}
  const btn=e.target.querySelector('[type=submit]');btn.disabled=true;
  try{await BF.setPassword(p);$('new-password').value='';$('confirm-password').value='';await unlock();}
  catch(err){authUI('password',btnError(err));}
  finally{btn.disabled=false;}
};
async function exitAuth(){try{await BF.logout();}catch(_){} location.reload();}
$('btn-auth-exit').onclick=()=>void exitAuth();
$('btn-password-cancel').onclick=()=>void exitAuth();
$('btn-auth-retry').onclick=()=>void unlock();
$('btn-logout').onclick=async()=>{
  if(!profile||readOnly||busy)return;
  setBusy(true);
  try{
    await save();await flush();await persistJournal();
    if(pending.size&&!confirm('Ci sono modifiche non inviate. '+(storageProblem?'La copia locale non è garantita: esporta un backup prima di uscire. ':'Restano nel giornale locale di questo account sul dispositivo. ')+'Uscire comunque?'))return;
    await exitAuth();
  }finally{setBusy(false);}
};
window.addEventListener('beforeunload',e=>{if(pending.size){e.preventDefault();e.returnValue='';}});
window.addEventListener('online',()=>{if(profile&&!readOnly&&pending.size)void flush();});
window.addEventListener('offline',()=>{if(profile&&!readOnly){problem='Connessione assente. Le modifiche verranno inviate al ritorno online.';updateSync();}});
window.addEventListener('storage',e=>{
  if(e.key?.startsWith('bestfoot-session-v2:') && !e.newValue && profile) {
    // Impedisci l'accesso a dati visibili dopo logout da una seconda scheda.
    document.body.classList.add('locked');location.reload();
  }
});
(async()=>{
  if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
  if(navigator.storage?.persist)navigator.storage.persist().catch(()=>{});
  if(!BF.valid){authUI('config','Configurazione iniziale necessaria. Segui LEGGIMI.md e inserisci URL Supabase e chiave pubblica in cloud-config.js.');return;}
  const query=new URLSearchParams(location.search), hash=new URLSearchParams(location.hash.slice(1));
  const tokenHash=query.get('token_hash'), type=query.get('type') || hash.get('type');
  const err=query.get('error_description')||hash.get('error_description');
  if(tokenHash||hash.has('access_token')||err)history.replaceState(null,'',location.pathname);
  if(err){authUI('login','Link non valido o scaduto. Richiedine uno nuovo.');return;}
  if(tokenHash && ['invite','recovery'].includes(type)){
    authUI('verify','Conferma il link ricevuto per impostare la password.');
    $('btn-verify').onclick=async()=>{
      $('btn-verify').disabled=true;
      try{await BF.verify(tokenHash,type);authUI('password','Scegli la tua password.');}
      catch(e){authUI('login','Link non utilizzabile: '+btnError(e));}
      finally{$('btn-verify').disabled=false;}
    };return;
  }
  if(hash.has('access_token') && ['invite','recovery'].includes(type)){
    try{authUI('loading','Verifica del link…');await BF.acceptRedirect(hash);authUI('password','Scegli la tua password.');}
    catch(e){authUI('login',btnError(e));}return;
  }
  if(BF.session()){await unlock();return;}
  authUI('login');
})();

async function renderAiOwn(){
  const target=$('ai-own-status');if(!profile||readOnly)return;
  const id=profile.id;
  try{const a=await BF.aiStatus();if(profile?.id===id)target.textContent=a.ai_enabled?'AI disponibile · '+a.today_count+'/'+a.ai_daily_limit+' richieste oggi (UTC).':'AI disabilitata dall’amministratore.';}
  catch(e){if(profile?.id===id)target.textContent='Stato AI non disponibile: '+btnError(e);}
}
$('btn-ai-status').onclick=()=>void renderAiOwn();
async function renderAiAdmin(){
  const box=$('ai-usage-list'), status=$('ai-admin-status');
  box.replaceChildren();if(profile?.role!=='admin')return;
  const id=profile.id;status.textContent='Caricamento statistiche AI…';
  try{
    const rows=await BF.aiStats();if(profile?.id!==id||profile.role!=='admin')return;
    const usd=n=>Number(n||0).toLocaleString('it-IT',{style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:4});
    status.textContent='Mese UTC · '+usd(rows.reduce((n,r)=>n+Number(r.month_cost||0),0))+' stimati · '+rows.reduce((n,r)=>n+Number(r.month_unknown||0),0)+' richieste senza costo noto. Incluse le richieste fallite.';
    for(const r of rows){
      const row=document.createElement('div');row.className='ai-user';
      const name=document.createElement('strong');name.textContent=r.email;row.append(name);
      const usage=document.createElement('small');usage.textContent='Oggi: '+r.today_count+'/'+r.ai_daily_limit+' · Mese: '+r.month_count+' richieste · '+r.month_input+' token input / '+r.month_output+' output · '+usd(r.month_cost)+' stimati · '+r.month_unknown+' senza costo noto';row.append(usage);
      const label=document.createElement('label'), enabled=document.createElement('input');enabled.type='checkbox';enabled.checked=r.ai_enabled;label.append(enabled,document.createTextNode(' Abilita AI'));row.append(label);
      const l=document.createElement('label'), limit=document.createElement('input');limit.type='number';limit.min=0;limit.max=100;limit.step=1;limit.value=r.ai_daily_limit;l.append(document.createTextNode('Limite giornaliero'),limit);row.append(l);
      const b=document.createElement('button');b.className='btn small';b.textContent='Salva impostazioni AI';b.onclick=async()=>{
        const n=Number(limit.value);if(!limit.value||!Number.isInteger(n)||n<0||n>100)return toast('Limite intero da 0 a 100.');
        b.disabled=true;try{await BF.aiUpdate(r.id,enabled.checked,n);await renderAiAdmin();toast('Impostazioni AI salvate.');}catch(e){b.disabled=false;toast(btnError(e));}
      };row.append(b);box.append(row);
    }
  }catch(e){if(profile?.id===id)status.textContent='Statistiche AI non disponibili: '+btnError(e);}
}
