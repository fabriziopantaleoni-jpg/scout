'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + '_' + (crypto.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36));
const debounce = (f, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms); }; };
const W = 680, H = 1050;

let S = { schemaVersion: 1, settings: {}, matches: [], lastBackup: null };
let cur = null, team = 'A', favFilter = 'all', draft = null;
const T = () => cur.teams[team];

/* ---------- Storage: gestito da cloud-state.js ---------- */
const saveSoon = () => { void save(); };
const touch = () => { if (readOnly || !cur) return; cur.updatedAt = new Date().toISOString(); saveSoon(); badge(); };

let tt;
function toast(m) { const t = $('toast'); t.textContent = m; t.classList.add('show'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('show'), 2600); }

/* ---------- Navigazione ---------- */
const titles = { matches: 'Partite', match: 'Partita', favorites: 'Preferiti', settings: 'Impostazioni', admin: 'Gestione scout' };
function show(v) {
  if (readOnly && v === 'settings') v = 'matches';
  if (v === 'admin' && profile?.role !== 'admin') v = 'matches';
  document.querySelectorAll('.view').forEach(e => e.classList.toggle('active', e.id === 'view-' + v));
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.view === (v === 'match' ? 'matches' : v)));
  $('screen-title').textContent = titles[v]; $('btn-back').hidden = v !== 'match';
  if (v === 'matches') renderMatches(); if (v === 'favorites') renderFavs(); if (v === 'settings') renderSettings(); if (v === 'admin') void renderAdmin();
  applyMode();
  scrollTo(0, 0);
}
document.querySelectorAll('.tab').forEach(t => t.onclick = () => show(t.dataset.view));
$('btn-back').onclick = () => show('matches');

/* ---------- Risultato e marcatori ---------- */
// Dati opzionali: le partite della versione precedente restano invariate.
const scoreValue = x => {
  if (typeof x === 'string' && /^\d{1,3}$/.test(x)) x = Number(x);
  return Number.isInteger(x) && x >= 0 && x <= 999 ? x : null;
};
const matchGoals = m => Array.isArray(m?.goals) ? m.goals : [];
const goalCounts = m => {
  const count={A:0,B:0};
  for(const g of matchGoals(m))if(g?.team==='A'||g?.team==='B')count[g.team]++;
  return count;
};
const storedScore = m => ({A:scoreValue(m?.score?.A),B:scoreValue(m?.score?.B)});
// Per le partite della v2.1 preserviamo i risultati manuali discordanti dai gol.
// Un risultato già completo e coerente può passare alla modalità automatica.
const usesAutoScore = m => {
  if(m?.scoreMode==='auto')return true;
  if(m?.scoreMode==='manual')return false;
  const old=storedScore(m), goals=goalCounts(m);
  if(old.A===null && old.B===null)return true;
  return old.A===goals.A && old.B===goals.B;
};
function resultValues(m) {
  const old=storedScore(m);
  if(!usesAutoScore(m))return old;
  const counts=goalCounts(m);
  // Non attribuire 0-0 a partite storiche di risultato sconosciuto.
  if(!matchGoals(m).length && m?.scoreMode!=='auto' && old.A===null && old.B===null)return old;
  return counts;
}
const scoreText = m => {
  const {A:a,B:b}=resultValues(m);
  return a===null && b===null ? '' : (a ?? '–') + ' – ' + (b ?? '–');
};
function applyAutoScore(m) {m.scoreMode='auto';m.score=goalCounts(m);}
const teamLabel = (m,t) => m?.teams?.[t]?.name || 'Squadra '+t;
const minuteText = x => String(x ?? '').replace(/[’'′\s]/g,'').slice(0,12);
const validMinute = x => /^(?:\d{0,3}|\d{1,3}\+\d{0,3})$/.test(x);
function setScore(t,value) {
  if(readOnly || !cur || usesAutoScore(cur) || !['A','B'].includes(t))return;
  const n=scoreValue(value);
  if(value!=='' && value!==null && n===null)return;
  if(scoreValue(cur.score?.[t])===n)return;
  cur.scoreMode='manual';
  cur.score={...storedScore(cur),[t]:n};
  touch();
}
function chooseScoreMode(auto) {
  if(readOnly || !cur)return false;
  const current=resultValues(cur);
  if(auto){
    const counted=goalCounts(cur);
    if((current.A!==null||current.B!==null) && (current.A!==counted.A||current.B!==counted.B) &&
       !confirm('Il risultato diventerà '+counted.A+' – '+counted.B+' in base ai gol registrati. Continuare?'))return false;
    applyAutoScore(cur);
  }else{
    cur.scoreMode='manual';cur.score=current;
  }
  touch();return true;
}
function addGoal(t) {
  if(readOnly || !cur || !['A','B'].includes(t))return null;
  if(goalCounts(cur)[t]>=999){toast('Limite dei gol raggiunto.');return null;}
  const auto=usesAutoScore(cur);
  const goal={id:uid('g'),team:t,scorer:'',minute:''};
  cur.goals=[...matchGoals(cur),goal];
  if(auto)applyAutoScore(cur);
  else cur.scoreMode='manual';
  touch();return goal;
}
function changeGoal(id,field,value) {
  if(readOnly || !cur || !['scorer','minute'].includes(field))return false;
  const goal=matchGoals(cur).find(g=>g.id===id);
  if(!goal)return false;
  let next=String(value ?? '');
  if(field==='minute') {
    next=minuteText(next);
    if(!validMinute(next))return false;
  } else next=next.slice(0,160);
  if(goal[field]!==next){goal[field]=next;touch();}
  return true;
}
function removeGoal(id) {
  if(readOnly || !cur)return false;
  const list=matchGoals(cur);
  if(!list.some(g=>g.id===id))return false;
  const auto=usesAutoScore(cur);
  cur.goals=list.filter(g=>g.id!==id);
  if(auto)applyAutoScore(cur);
  else cur.scoreMode='manual';
  touch();return true;
}
function renderScoreNames() {
  if(!$('match-score') || !cur)return;
  for(const t of ['A','B']){
    const name=teamLabel(cur,t);
    $('score-name-'+t).textContent=name;
    $('goals-name-'+t).textContent=name;
    $('score-'+t).setAttribute('aria-label','Gol '+name);
    $('goal-add-'+t).setAttribute('aria-label','Aggiungi gol '+name);
  }
}
function renderGoalOptions() {
  if(!$('match-score') || !cur)return;
  for(const t of ['A','B']) {
    const names=[...new Set(cur.teams[t].players.map(p=>String(p.name || '').trim()).filter(Boolean))];
    $('goal-players-'+t).innerHTML=names.map(name=>'<option value="'+esc(name)+'"></option>').join('');
  }
}
function renderGoalLists() {
  if(!$('match-score') || !cur)return;
  for(const t of ['A','B']){
    const goals=matchGoals(cur).filter(g=>g.team===t);
    $('goals-'+t).innerHTML=goals.map(g=>`<li class="goal-row" data-goal="${esc(g.id)}">
      <input class="goal-scorer" data-goal-field="scorer" type="text" list="goal-players-${t}" maxlength="160" placeholder="Marcatore" aria-label="Nome del marcatore" value="${esc(g.scorer)}" autocomplete="off">
      <input class="goal-minute" data-goal-field="minute" type="text" maxlength="12" placeholder="45+2" aria-label="Minuto del gol (es. 45+2)" value="${esc(g.minute)}" autocomplete="off">
      <button class="goal-delete" type="button" data-goal-del="${esc(g.id)}" aria-label="Elimina gol">×</button>
    </li>`).join('');
    $('goals-empty-'+t).hidden=goals.length>0 || !readOnly;
    $('goals-columns-'+t).hidden=!goals.length;
  }
  applyMode();
}
function renderScoreControls() {
  if(!$('match-score') || !cur)return;
  const score=resultValues(cur),auto=usesAutoScore(cur);
  for(const t of ['A','B']){
    $('score-'+t).value=score[t] ?? '';
    $('score-'+t).disabled=readOnly || auto;
  }
  if($('score-auto')){
    $('score-auto').checked=auto;
    $('score-auto').disabled=readOnly;
    $('score-mode-hint').textContent=auto
      ? 'Il risultato si aggiorna aggiungendo o eliminando un gol.'
      : 'Risultato manuale: i gol registrati non modificano il punteggio.';
  }
}
function renderScore() {
  if(!$('match-score') || !cur)return;
  renderScoreNames();renderGoalOptions();renderGoalLists();
  renderScoreControls();
}
// Compatibile con una PWA eventualmente ancora in aggiornamento.
if($('score-auto'))$('score-auto').onchange=e=>{
  if(readOnly || !cur)return;
  chooseScoreMode(e.target.checked);
  renderScoreControls();applyMode();
};
if($('match-score')) for(const t of ['A','B']){
  $('score-'+t).oninput=e=>{
    if(readOnly || !cur || usesAutoScore(cur)){renderScoreControls();return;}
    const value=e.target.value;
    if(value!=='' && scoreValue(value)===null){e.target.value=scoreValue(cur.score?.[t]) ?? '';return;}
    setScore(t,value);
  };
  $('goal-add-'+t).onclick=()=>{
    const goal=addGoal(t);
    if(!goal)return;
    renderGoalLists();renderScoreControls();
    $('goals-'+t).querySelector('li[data-goal="'+goal.id+'"] .goal-scorer')?.focus();
  };
  $('goals-'+t).addEventListener('input',e=>{
    if(readOnly || !cur)return;
    const row=e.target.closest('[data-goal]'),field=e.target.dataset.goalField;
    if(!row || !field)return;
    const changed=changeGoal(row.dataset.goal,field,e.target.value);
    const goal=matchGoals(cur).find(g=>g.id===row.dataset.goal);
    if(goal && (!changed || field==='minute')) e.target.value=goal[field] ?? '';
  });
  $('goals-'+t).addEventListener('click',e=>{
    if(readOnly || !cur)return;
    const btn=e.target.closest('[data-goal-del]');
    if(btn && confirm('Eliminare questo gol?') && removeGoal(btn.dataset.goalDel)){renderGoalLists();renderScoreControls();}
  });
}

/* ---------- Sostituzioni (registrazione, senza modificare il modulo in campo) ---------- */
const matchSubs = m => Array.isArray(m?.substitutions) ? m.substitutions : [];
function addSub(t){
  if(readOnly||!cur||!['A','B'].includes(t))return null;
  if(matchSubs(cur).filter(x=>x.team===t).length>=100){toast('Limite delle sostituzioni raggiunto.');return null;}
  const sub={id:uid('sub'),team:t,out:'',in:'',minute:''};
  cur.substitutions=[...matchSubs(cur),sub];touch();return sub;
}
// Il numero o nome viene collegato solo se identifica un unico giocatore della squadra.
const subPlayerLabel = p => [p.number??'',p.name??''].map(v=>String(v).trim()).filter(Boolean).join(' ');
const subPlayerKey = value => String(value??'').normalize('NFD').replace(/\p{M}/gu,'').trim().replace(/\s+/g,' ').toLowerCase();
function resolveSubPlayer(players,value){
  const key=subPlayerKey(value);if(!key)return null;
  const matches=players.filter(p=>subPlayerKey(subPlayerLabel(p))===key||subPlayerKey(p.name)===key||subPlayerKey(p.number)===key);
  return matches.length===1?matches[0]:null;
}
function changeSub(id,field,value){
  if(readOnly||!cur||!['out','in','minute'].includes(field))return false;
  const sub=matchSubs(cur).find(x=>x.id===id);
  if(!sub)return false;
  const next=field==='minute'?minuteText(value):String(value??'').slice(0,160);
  if(field==='minute'&&!validMinute(next))return false;
  if(sub[field]!==next){
    sub[field]=next;
    if(field!=='minute'){
      const player=resolveSubPlayer(cur.teams[sub.team].players,next);
      if(player)sub[field+'PlayerId']=player.id;
      else delete sub[field+'PlayerId'];
    }
    touch();if(sub.team===team)renderTokens();
  }
  return true;
}
function removeSub(id){
  if(readOnly||!cur||!matchSubs(cur).some(x=>x.id===id))return false;
  cur.substitutions=matchSubs(cur).filter(x=>x.id!==id);touch();renderTokens();return true;
}
function renderSubNames(){
  if(!cur||!$('match-subs'))return;
  for(const t of ['A','B']){
    $('subs-name-'+t).textContent=teamLabel(cur,t);
    $('sub-add-'+t).setAttribute('aria-label','Aggiungi sostituzione '+teamLabel(cur,t));
  }
}
function renderSubOptions(){
  if(!cur||!$('match-subs'))return;
  for(const t of ['A','B']){
    const names=[...new Set(cur.teams[t].players.map(subPlayerLabel).filter(Boolean))];
    $('sub-players-'+t).innerHTML=names.map(name=>'<option value="'+esc(name)+'"></option>').join('');
  }
}
function renderSubs(){
  if(!cur||!$('match-subs'))return;
  renderSubNames();renderSubOptions();
  for(const t of ['A','B']){
    const list=matchSubs(cur).filter(x=>x.team===t);
    $('subs-'+t).innerHTML=list.map(x=>`<li class="sub-row" data-sub="${esc(x.id)}">
      <label class="sub-field sub-out"><span>↓ Esce</span><input data-sub-field="out" type="text" list="sub-players-${t}" maxlength="160" placeholder="N° e nome" value="${esc(x.out)}" autocomplete="off"></label>
      <label class="sub-field sub-in"><span>↑ Entra</span><input data-sub-field="in" type="text" list="sub-players-${t}" maxlength="160" placeholder="N° e nome" value="${esc(x.in)}" autocomplete="off"></label>
      <label class="sub-field sub-time"><span>Minuto</span><input class="goal-minute" data-sub-field="minute" type="text" maxlength="12" placeholder="45+2" value="${esc(x.minute)}" autocomplete="off"></label>
      <button class="goal-delete sub-delete" type="button" data-sub-del="${esc(x.id)}" aria-label="Elimina sostituzione">×</button>
    </li>`).join('');
    $('subs-empty-'+t).hidden=!!list.length||!readOnly;
  }
  applyMode();
}
if($('match-subs'))for(const t of ['A','B']){
  $('sub-add-'+t).onclick=()=>{
    const sub=addSub(t);if(!sub)return;
    renderSubs();$('subs-'+t).querySelector('li[data-sub="'+sub.id+'"] input')?.focus();
  };
  $('subs-'+t).addEventListener('input',e=>{
    if(readOnly||!cur)return;
    const row=e.target.closest('[data-sub]'),field=e.target.dataset.subField;
    if(!row||!field)return;
    const ok=changeSub(row.dataset.sub,field,e.target.value);
    const sub=matchSubs(cur).find(x=>x.id===row.dataset.sub);
    if(sub&&(!ok||field==='minute'))e.target.value=sub[field]??'';
  });
  $('subs-'+t).addEventListener('click',e=>{
    if(readOnly||!cur)return;
    const btn=e.target.closest('[data-sub-del]');
    if(btn&&confirm('Eliminare questa sostituzione?')&&removeSub(btn.dataset.subDel))renderSubs();
  });
}

/* ---------- Partite ---------- */
function renderMatches() {
  const l = [...S.matches].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  $('match-list').innerHTML = l.map(m => `<li data-id="${esc(m.id)}"><div><div class="title">${esc(m.title)}</div><div class="meta">${esc(m.date)} · ${m.teams.A.players.length + m.teams.B.players.length} giocatori</div>${scoreText(m) ? `<div class="archive-score" aria-label="Risultato">${esc(scoreText(m))}</div>` : ''}</div>${readOnly ? '' : `<button class="chip" data-del="${esc(m.id)}">Elimina</button>`}</li>`).join('');
  $('matches-empty').hidden = l.length > 0; badge();
}
$('match-list').onclick = e => {
  const d = e.target.closest('[data-del]');
  if (d) { if (readOnly) return; if (confirm('Eliminare la partita?')) { S.matches = S.matches.filter(m => m.id !== d.dataset.del); save(); renderMatches(); } return; }
  const li = e.target.closest('li'); if (li) openMatch(li.dataset.id);
};
function openMatch(id) {
  cur = S.matches.find(m => m.id === id); if (!cur) return; team = 'A'; sel = null;
  $('match-title').value = cur.title; $('match-date').value = cur.date; $('match-competition').value = cur.competition || '';
  renderMatchDocuments(false);
  renderScore(); renderSubs(); renderTeam(); show('match');
}
$('match-title').oninput = e => { if (readOnly) return; cur.title = e.target.value; touch(); };
$('match-date').oninput = e => { if (readOnly) return; cur.date = e.target.value; touch(); };
$('match-competition').oninput = e => { if (readOnly) return; cur.competition = e.target.value; touch(); };
document.querySelectorAll('.team-switch button').forEach(b => b.onclick = () => { team = b.dataset.team; renderTeam(); });
$('team-name').oninput = e => { if (readOnly) return; T().name = e.target.value; $('tab-team-' + team).textContent = e.target.value || 'Squadra ' + team; renderScoreNames(); renderSubNames(); touch(); };

/* ---------- Giocatori ---------- */
function renderTeam() {
  document.querySelectorAll('.team-switch button').forEach(b => {
    b.classList.toggle('active', b.dataset.team === team);
    b.textContent = cur.teams[b.dataset.team].name || 'Squadra ' + b.dataset.team;
  });
  $('team-name').value = T().name;
  $('player-list').innerHTML = T().players.map(p => `<li data-id="${p.id}"${p.id === sel ? ' class="sel"' : ''}>
    <input class="p-num" inputmode="numeric" value="${esc(p.number)}" placeholder="N°" aria-label="Numero">
    <input class="p-name" value="${esc(p.name)}" placeholder="Nome" autocapitalize="words" autocomplete="off" aria-label="Nome">
    <button class="star${p.favorite ? ' on' : ''}" aria-label="Preferito">★</button>
    <input class="p-note" value="${esc(p.note)}" placeholder="Note rapide" autocomplete="off" aria-label="Note"></li>`).join('');
  renderTokens(); updateFormationLabel(); updateCaption(); applyMode();
}
const pl = $('player-list');
pl.addEventListener('input', e => {
  if (readOnly) return;
  const li = e.target.closest('li'); if (!li) return;
  const p = T().players.find(x => x.id === li.dataset.id), c = e.target.classList;
  if (c.contains('p-num')) { const v = e.target.value.trim(); p.number = /^\d+$/.test(v) ? +v : v; renderTokens(); renderSubOptions(); }
  else if (c.contains('p-name')) { p.name = e.target.value; renderGoalOptions(); renderSubOptions(); renderTokens(); }
  else if (c.contains('p-note')) p.note = e.target.value;
  touch(); updateCaption();
});
pl.addEventListener('click', e => {
  if (readOnly) return;
  const b = e.target.closest('.star'); if (!b) return;
  const p = T().players.find(x => x.id === b.closest('li').dataset.id);
  p.favorite = !p.favorite; b.classList.toggle('on', p.favorite); renderTokens(); touch(); updateCaption();
});
pl.addEventListener('focusin', e => { const li = e.target.closest('li'); if (li && li.dataset.id !== sel) selectPlayer(li.dataset.id); });
// Aggiunta esplicita solo per una squadra completamente vuota, anche nelle partite storiche.
$('btn-fill-roster').onclick = () => {
  if (readOnly || !profile || !cur || busy || !S.matches.includes(cur) || T().players.length) return;
  T().players = blankRoster();
  renderTeam(); renderGoalOptions(); renderSubOptions(); touch();
};
$('btn-add-player').onclick = () => {
  if (readOnly) return;
  T().players.push({ id: uid('p'), number: '', name: '', note: '', favorite: false, pos: null });
  renderTeam(); renderGoalOptions(); renderSubOptions(); touch(); const n = pl.querySelectorAll('.p-num'); n[n.length - 1].focus();
};

/* ---------- Campo e gettoni ---------- */
const FORMATIONS = ['4-4-2', '4-3-3', '4-3-1-2', '4-3-2-1', '4-2-3-1', '3-5-2', '3-4-3', '3-4-2-1', '3-4-1-2'];
const lineX = k => {
  if (k === 1) return [.5]; if (k === 2) return [.33, .67];
  const w = [0, 0, 0, .3, .38, .4, .42][k] ?? .42;
  return Array.from({ length: k }, (_, j) => +(.5 - w + 2 * w * j / (k - 1)).toFixed(3));
};
function formationPos(f) { // ordine lista: portiere, poi dalla difesa all'attacco
  const lines = f.split('-').map(Number), n = lines.length, out = [{ x: .5, y: .92 }];
  lines.forEach((k, i) => lineX(k).forEach(x => out.push({ x, y: +(.76 - i * .52 / (n - 1)).toFixed(3) })));
  return out;
}
const benchPos = j => ({ x: .08 + .16 * (j % 6), y: .05 + .06 * Math.floor(j / 6) }); // riserve in alto
const defPos = i => i < 11 ? formationPos(T().formation || '4-4-2')[i] : benchPos(i - 11);
let sel = null;

$('formation').innerHTML = '<option value=""></option>' + FORMATIONS.map(f => `<option value="${f}">${f}</option>`).join('');
const updateFormationLabel = () => { $('formation').options[0].textContent = 'Modulo: ' + (T().formation || 'scegli…'); $('formation').value = ''; };
function layout(f) {
  if (readOnly) return;
  T().formation = f; const fp = formationPos(f);
  T().players.forEach((p, i) => p.pos = i < 11 ? fp[i] : benchPos(i - 11));
  renderTokens(); updateFormationLabel(); touch();
}
$('formation').onchange = e => { if (e.target.value) layout(e.target.value); else updateFormationLabel(); };

// Panchina: i gettoni nella fascia superiore occupano meno spazio.
// Preserva tutte le coordinate, anche quelle delle partite già archiviate.
function compactToken(i,pos) {
  if(pos.y < .20) return true;
  if(i<11) return false;
  const b=benchPos(i-11);
  return Math.abs(pos.x-b.x)<.001 && Math.abs(pos.y-b.y)<.001;
}
// Costruisce solo catene non ambigue (A→B→C), senza cambiare le posizioni salvate.
function substitutionGroups(players,subs){
  const byId=new Map(players.map((p,i)=>[p.id,{p,i}]));
  const resolve=(sub,field)=> {
    const id=sub[field+'PlayerId'];
    return id?byId.get(id)?.p||null:resolveSubPlayer(players,sub[field]);
  };
  const links=new Map(), incoming=new Map(), bad=new Set();
  for(const sub of subs){
    const out=resolve(sub,'out'),inc=resolve(sub,'in');
    if(!out||!inc||out.id===inc.id)continue;
    if(links.get(out.id)===inc.id&&incoming.get(inc.id)===out.id)continue;
    if(links.has(out.id)){bad.add(out.id);bad.add(links.get(out.id));bad.add(inc.id);}
    if(incoming.has(inc.id)){bad.add(inc.id);bad.add(incoming.get(inc.id));bad.add(out.id);}
    links.set(out.id,inc.id);incoming.set(inc.id,out.id);
  }
  // Propaga l'ambiguità all'intera catena: non nascondere mai gettoni incerti.
  let changed=true;
  while(changed){changed=false;for(const [a,b] of links)if(bad.has(a)||bad.has(b)){
    if(!bad.has(a)||!bad.has(b)){bad.add(a);bad.add(b);changed=true;}
  }}
  const groups=[];
  for(const [root] of links){
    if(incoming.has(root)||bad.has(root))continue;
    const ids=[root];let next=links.get(root);
    while(next&&!ids.includes(next)&&!bad.has(next)){ids.push(next);next=links.get(next);}
    if(next||ids.length<2||ids.length>12)continue;
    groups.push(ids.map(id=>byId.get(id)));
  }
  return groups;
}
const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));
function groupGeometry(count,pos){
  const cols=Math.min(3,count),rows=Math.ceil(count/cols),gap=52;
  const rx=(cols-1)*gap/2+27,ry=(rows-1)*gap/2+27;
  // Limite conservativo anche per rose anomale molto numerose.
  const padX=Math.min(rx,W/2),padY=Math.min(ry,H/2);
  return {x:clamp(pos.x*W,padX,W-padX),y:clamp(pos.y*H,padY,H-padY),rx:padX,ry:padY,cols,rows,gap};
}
function tokenMarkup(p,x,y,compact=false,groupRole=''){
  const cls=groupRole?' sub-token '+groupRole:compact?' bench':'';
  return `<g class="token team-${team}${cls}${p.favorite?' fav':''}${p.id===sel?' sel':''}" data-id="${esc(p.id)}" transform="translate(${x},${y})">${compact||groupRole?'<circle class="bench-hit" r="'+(groupRole?25:30)+'"/>':''}<circle class="halo" r="${groupRole?26:compact?31:46}"/><circle class="token-body" r="${groupRole?20:compact?22:34}"/><text>${esc(p.number===''?'·':p.number)}</text></g>`;
}
function renderTokens(){
  if(!cur)return;
  const players=T().players;
  const groups=substitutionGroups(players,matchSubs(cur).filter(x=>x.team===team));
  const grouped=new Set(groups.flatMap(g=>g.map(x=>x.p.id)));
  const normal=players.map((p,i)=>{
    if(grouped.has(p.id))return '';
    const pos=p.pos||defPos(i);return tokenMarkup(p,pos.x*W,pos.y*H,compactToken(i,pos));
  }).join('');
  const joined=groups.map(g=>{
    const anchor=g[0],pos=anchor.p.pos||defPos(anchor.i);
    const geo=groupGeometry(g.length,pos);
    const items=g.map(({p},i)=>{
      const row=Math.floor(i/geo.cols),rowCount=Math.min(geo.cols,g.length-row*geo.cols);
      const x=(i%geo.cols-(rowCount-1)/2)*geo.gap,y=(row-(geo.rows-1)/2)*geo.gap;
      return tokenMarkup(p,x,y,true,i===g.length-1?'sub-entered':'sub-exited');
    }).join('');
    return `<g class="sub-token-group" data-anchor="${esc(anchor.p.id)}" data-cx="${geo.x}" data-cy="${geo.y}" data-rx="${geo.rx}" data-ry="${geo.ry}" transform="translate(${geo.x},${geo.y})">${items}</g>`;
  }).join('');
  $('tokens').innerHTML=normal+joined;
  if($('pitch-sub-legend'))$('pitch-sub-legend').hidden=!groups.length;
}

function updateCaption() {
  const p = T().players.find(x => x.id === sel);
  $('cap-text').textContent = p ? `${p.number === '' ? '–' : p.number} · ${p.name || 'Senza nome'}${p.favorite ? ' ★' : ''}` : 'Tocca un gettone per vedere il giocatore';
  $('cap-go').hidden = !p;
}
function selectPlayer(id) {
  sel = id;
  document.querySelectorAll('#tokens .token').forEach(g => g.classList.toggle('sel', g.dataset.id === id));
  document.querySelectorAll('#player-list li').forEach(li => li.classList.toggle('sel', li.dataset.id === id));
  updateCaption();
}
$('cap-go').onclick = () => {
  const li = document.querySelector(`#player-list li[data-id="${sel}"]`);
  if (li) li.scrollIntoView({ behavior: 'smooth', block: 'center' });
};

const pitch = $('pitch'); let drag = null;
function svgPt(e) { const pt = pitch.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY; return pt.matrixTransform(pitch.getScreenCTM().inverse()); }
pitch.addEventListener('pointerdown', e => {
  const g=e.target.closest('.token');if(!g||drag)return;
  if(readOnly){selectPlayer(g.dataset.id);return;}
  const group=g.closest('.sub-token-group'),node=group||g;
  drag={g,node,id:g.dataset.id,anchor:group?.dataset.anchor||g.dataset.id,sx:e.clientX,sy:e.clientY,moved:false,pointer:e.pointerId};
  if(group){
    const pt=svgPt(e);drag.dx=Number(group.dataset.cx)-pt.x;drag.dy=Number(group.dataset.cy)-pt.y;
    drag.rx=Number(group.dataset.rx);drag.ry=Number(group.dataset.ry);
  }else{drag.dx=0;drag.dy=0;drag.rx=34;drag.ry=34;}
  node.parentNode.appendChild(node);pitch.setPointerCapture(e.pointerId);e.preventDefault();
});
pitch.addEventListener('pointermove',e=>{
  if(!drag||readOnly||e.pointerId!==drag.pointer)return;
  if(!drag.moved){if(Math.hypot(e.clientX-drag.sx,e.clientY-drag.sy)<8)return;drag.moved=true;drag.node.classList.add('dragging');}
  const p=svgPt(e);
  drag.x=clamp(p.x+drag.dx,drag.rx,W-drag.rx);drag.y=clamp(p.y+drag.dy,drag.ry,H-drag.ry);
  drag.node.setAttribute('transform',`translate(${drag.x},${drag.y})`);
});
const endDrag=e=>{
  if(!drag||e.pointerId!==drag.pointer)return;
  const d=drag;drag=null;d.node.classList.remove('dragging');
  if(e.type==='pointercancel'||readOnly){renderTokens();return;}
  if(d.moved){
    const anchor=T().players.find(p=>p.id===d.anchor);
    if(anchor){anchor.pos={x:+(d.x/W).toFixed(4),y:+(d.y/H).toFixed(4)};touch();}
    renderTokens();
  }else selectPlayer(d.id);
};
pitch.addEventListener('pointerup',endDrag);pitch.addEventListener('pointercancel',endDrag);

/* ---------- Preferiti ---------- */
const favs = () => { const o = []; S.matches.forEach(m => ['A', 'B'].forEach(t => m.teams[t].players.forEach(p => p.favorite && o.push({ m, t, p })))); return o; };
const badge = () => $('fav-count').textContent = favs().length;
function renderFavs() {
  const all = favs(), q = $('fav-search').value.trim().toLowerCase();
  const ms = [...new Map(all.map(f => [f.m.id, f.m])).values()];
  if (favFilter !== 'all' && !ms.some(m => m.id === favFilter)) favFilter = 'all';
  $('fav-filters').innerHTML = [['all', 'Tutti'], ...ms.map(m => [m.id, m.title])].map(([k, t]) => `<button class="chip${favFilter === k ? ' on' : ''}" data-k="${k}">${esc(t)}</button>`).join('');
  const l = all.filter(f => (favFilter === 'all' || f.m.id === favFilter) && (!q || [f.p.name, f.p.note, f.m.teams[f.t].name, f.m.title].join(' ').toLowerCase().includes(q)));
  $('fav-list').innerHTML = l.map(f => `<li data-m="${f.m.id}" data-t="${f.t}" data-p="${f.p.id}"><div class="f-head"><span class="f-num">${esc(f.p.number)}</span><span class="f-name">${esc(f.p.name || 'Senza nome')}</span><button class="star on" aria-label="Rimuovi dai preferiti">★</button></div><div class="f-where">${esc(f.m.teams[f.t].name || 'Squadra ' + f.t)} · ${esc(f.m.title)} (${esc(f.m.date)})</div><textarea rows="2" placeholder="Note">${esc(f.p.note)}</textarea></li>`).join('');
  $('fav-empty').hidden = l.length > 0; badge(); applyMode();
}
const favP = li => S.matches.find(m => m.id === li.dataset.m).teams[li.dataset.t].players.find(p => p.id === li.dataset.p);
$('fav-search').oninput = renderFavs;
$('fav-filters').onclick = e => { const c = e.target.closest('.chip'); if (c) { favFilter = c.dataset.k; renderFavs(); } };
$('fav-list').addEventListener('input', e => { if (!readOnly && e.target.tagName === 'TEXTAREA') { favP(e.target.closest('li')).note = e.target.value; saveSoon(); } });
$('fav-list').addEventListener('click', e => { const b = e.target.closest('.star'); if (b && !readOnly) { favP(b.closest('li')).favorite = false; save(); renderFavs(); } });

/* ---------- Distinte: nuova partita e allegati a partita esistente ---------- */
function matchDocuments(m){
  if(m.documents?.length)return m.documents;
  if(!m.sheetPhoto)return [];
  const original=m.sheetPhoto.replace(/\s/g,'').replace(/^data:image\/[^;]+;base64,/i,h=>h.toLowerCase());
  const ext=original.startsWith('data:image/png')?'png':original.startsWith('data:image/webp')?'webp':'jpg';
  return [{name:'Distinta originale.'+ext,original}];
}
function renderMatchDocuments(expand){
  if(!cur)return;
  const docs=matchDocuments(cur);
  $('match-photo-details').hidden=!docs.length;
  $('match-photo-details').open=!!expand&&!!docs.length;
  renderDocuments($('match-docs'),docs,false);
}

function renderDocuments(box,docs,editable){
  box.replaceChildren();
  docs.forEach((d,i)=>{
    const row=document.createElement('div');row.className='doc-row';
    const meta=document.createElement('div');meta.className='doc-meta';
    const info=BFDocs.split(d.original);
    const label=document.createElement('strong');label.textContent=(i+1)+'. '+d.name;meta.append(label);
    const sub=document.createElement('small');sub.textContent=(info.media_type==='application/pdf'?'PDF multipagina':'Immagine')+' · '+Math.ceil(info.bytes/1024)+' KB';meta.append(sub);
    if(info.media_type!=='application/pdf'){const img=document.createElement('img');img.src=d.original;img.alt=d.name;meta.append(img);}
    row.append(meta);
    const controls=document.createElement('div');controls.className='doc-controls';
    function button(text,action,disabled=false){const b=document.createElement('button');b.className='chip';b.type='button';b.textContent=text;b.disabled=disabled;b.onclick=action;controls.append(b);}
    button('Apri',()=>{const url=URL.createObjectURL(BFDocs.blob(d));window.open(url,'_blank','noopener,noreferrer');setTimeout(()=>URL.revokeObjectURL(url),120000);});
    button('Salva',()=>void saveBlob(BFDocs.blob(d),d.name));
    if(editable && i>=(draft.originalCount||0)){
      button('↑',()=>moveDoc(i,-1),i===(draft.originalCount||0)||draft.working);
      button('↓',()=>moveDoc(i,1),i===docs.length-1||draft.working);
      button('Rimuovi',()=>{if(!draft.working){draft.documents.splice(i,1);clearExistingPreview();refreshDraft();}},draft.working);
    }
    row.append(controls);box.append(row);
  });
}
function moveDoc(i,delta){if(!draft||draft.working)return;const j=i+delta;if(i<(draft.originalCount||0)||j<(draft.originalCount||0)||j>=draft.documents.length)return;[draft.documents[i],draft.documents[j]]=[draft.documents[j],draft.documents[i]];clearExistingPreview();refreshDraft();}
function refreshDraft(){
  if(!draft)return;
  const existing=!!draft.matchId;
  renderDocuments($('draft-docs'),draft.documents,true);
  for(const id of ['photo-input','gallery-input','pdf-input','sheet-cancel','d-nameA','d-nameB','d-A','d-B']){
    const el=$(id);if(el)el.disabled=!!draft.working;
  }
  $('d-ai').disabled=!!draft.working||!draft.documents.length;
  if(existing)updateExistingPreview();
  else $('sheet-ok').disabled=!!draft.working;
}
for(const id of ['photo-input','gallery-input','pdf-input'])$(id).onchange=async e=>{
  const files=Array.from(e.target.files);e.target.value='';
  if(!files.length||readOnly||!draft||draft.working)return;
  const active=draft;active.working=true;refreshDraft();
  try{const docs=await BFDocs.load(files,active.documents);if(draft===active){active.documents=docs;clearExistingPreview();$('draft-status').textContent=docs.length+' allegati pronti.';}}
  catch(err){if(draft===active)$('draft-status').textContent=err.message;}
  finally{if(draft===active){active.working=false;refreshDraft();}}
};
function openSheet() {
  if(readOnly)return;
  draft={documents:[],working:false};$('existing-ai-preview').hidden=true;
  $('sheet-title').textContent='Distinta e giocatori';$('sheet-ok').textContent='Crea partita';$('sheet-body').hidden=false;$('d-ai').hidden=false;
  const ph='Un giocatore per riga, es. 10 Rossi Marco';
  $('sheet-body').innerHTML=`<p class="hint">Lascia vuoto l’elenco della squadra senza distinta: verranno creati 20 posti numerati modificabili.</p><input id="d-nameA" placeholder="Nome Squadra A" style="margin:6px 0"><textarea id="d-A" rows="7" placeholder="${ph}" style="margin:6px 0"></textarea>
    <input id="d-nameB" placeholder="Nome Squadra B" style="margin:6px 0"><textarea id="d-B" rows="7" placeholder="${ph}" style="margin:6px 0"></textarea>`;
  $('draft-status').textContent='';$('sheet').hidden=false;refreshDraft();
}
function openMatchDocuments(){
  if(readOnly||!profile||!cur||busy||draft)return;
  const docs=matchDocuments(cur);
  try{BFDocs.validate(docs);}catch(err){toast(err.message);return;}
  draft={documents:docs.map(d=>({...d})),originalCount:docs.length,matchId:cur.id,ownerId:profile.id,base:canonical(docs),baseTeams:canonical(cur.teams),working:false};
  $('sheet-title').textContent='Aggiungi distinta';
  $('sheet-ok').textContent='Salva allegati';
  $('sheet-body').hidden=true;$('d-ai').hidden=false;$('existing-ai-preview').hidden=true;
  $('draft-status').textContent='Aggiungi file oppure analizza con AI le distinte già presenti. Puoi salvare i soli allegati.';
  $('sheet').hidden=false;refreshDraft();
}
$('btn-add-match-docs').onclick=openMatchDocuments;
$('btn-doc-match').onclick=openSheet;
$('btn-manual-match').onclick=openSheet;
$('d-ai').onclick=()=>void extract();
const parse = t => t.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
  const m = l.match(/^(\d{1,3})[\s.\-:)]+(.+)$/) || l.match(/^(\d{1,3})$/);
  return m ? { number: +m[1], name: (m[2] || '').trim() } : { number: '', name: l };
});
const mk = a => a.map(x => ({ id: uid('p'), number: x.number ?? '', name: x.name || '', note: '', favorite: false, pos: null }));
// Numeri provvisori 1–20; nessun nome inventato. Posizioni gestite dal campo esistente.
const blankRoster = () => mk(Array.from({length:20},(_,i)=>({number:i+1,name:''})));
// Importazione non distruttiva: unico numero/nome, o nuovo giocatore.
function mergeRoster(players,incoming){
  const next=players.map(p=>({...p}));
  let filled=0,added=0,known=0,conflicts=0;
  const conflictRows=[];
  function conflict(x){conflicts++;conflictRows.push(subPlayerLabel(x));}
  for(const x of incoming){
    const name=String(x.name||'').trim(),num=String(x.number??'').trim();
    if(!name)continue;
    if(num&&incoming.some(y=>String(y.number??'').trim()===num&&subPlayerKey(y.name)!==subPlayerKey(name))){
      conflict(x);continue;
    }
    const sameName=next.filter(p=>subPlayerKey(p.name)===subPlayerKey(name));
    const sameNumber=num?next.filter(p=>String(p.number??'').trim()===num):[];
    if(sameName.length){
      if(sameName.length===1&&(!num||String(sameName[0].number??'')===num))known++;
      else conflict(x);
      continue;
    }
    if(sameNumber.length){
      if(sameNumber.length===1&&!String(sameNumber[0].name||'').trim()){
        sameNumber[0].name=name;filled++;
      }else conflict(x);
      continue;
    }
    next.push(...mk([{number:x.number,name}]));added++;
  }
  return {players:next,filled,added,known,conflicts,conflictRows};
}
function clearExistingPreview(){
  if(!draft?.matchId)return;
  draft.preview=false;$('existing-ai-preview').hidden=true;
  $('ai-merge-summary').textContent='';
}
function existingPlan(){
  const result={plans:[],invalid:false};
  if(!draft?.matchId||!draft.preview||!cur)return result;
  const targets=new Set();
  for(const t of ['A','B']){
    const target=$('ai-target-'+t).value;
    if(!['A','B'].includes(target))continue;
    const incoming=parse($('ai-players-'+t).value).filter(p=>p.name);
    if(!incoming.length)continue;
    if(targets.has(target)){result.invalid=true;continue;}
    targets.add(target);
    result.plans.push({target,...mergeRoster(cur.teams[target].players,incoming)});
  }
  return result;
}
function updateExistingPreview(){
  const plan=existingPlan(),addedDocs=draft.documents.length>draft.originalCount;
  const changes=plan.plans.some(p=>p.filled||p.added);
  $('sheet-ok').textContent=changes?'Salva e aggiorna rose':'Salva allegati';
  $('sheet-ok').disabled=!!draft.working||plan.invalid||(!addedDocs&&!changes);
  if(!draft.preview)return;
  for(const t of ['A','B'])for(const id of ['ai-target-','ai-players-'])$(id+t).disabled=!!draft.working;
  $('ai-merge-summary').textContent=plan.invalid?'Assegna ogni elenco a una squadra diversa.':plan.plans.length?
    plan.plans.map(p=>teamLabel(cur,p.target)+': '+p.filled+' nomi completati, '+p.added+' nuovi, '+p.known+' già presenti, '+p.conflicts+' conflitti ignorati.'+(p.conflictRows.length?' Da verificare: '+p.conflictRows.join('; ')+'.':'')).join(' '):
    'Seleziona la squadra di destinazione per aggiornare la rosa.';
}
for(const t of ['A','B']){
  $('ai-target-'+t).onchange=()=>{if(draft?.matchId)updateExistingPreview();};
  $('ai-players-'+t).oninput=()=>{if(draft?.matchId)updateExistingPreview();};
}
function showExistingPreview(lineups){
  draft.preview=true;$('existing-ai-preview').hidden=false;
  for(const t of ['A','B']){
    const source=lineups[t],name=String(source.name||'').trim(),players=source.players;
    $('ai-roster-'+t).hidden=!players.length;
    $('ai-roster-title-'+t).textContent=name||('Elenco '+t+' riconosciuto');
    $('ai-players-'+t).value=players.map(p=>`${p.number??''} ${p.name}`.trim()).join('\n');
    const select=$('ai-target-'+t);
    select.innerHTML='<option value="">Non importare</option>'+['A','B'].map(k=>'<option value="'+k+'">'+esc(teamLabel(cur,k))+'</option>').join('');
    const matching=['A','B'].filter(k=>name&&subPlayerKey(cur.teams[k].name)===subPlayerKey(name));
    select.value=players.length&&matching.length===1?matching[0]:'';
  }
  updateExistingPreview();
}
const makeRoster = text => {
  const players = parse(text);
  return players.length ? mk(players) : blankRoster();
};
$('sheet-cancel').onclick = () => { $('sheet').hidden = true; draft = null; };
$('sheet-ok').onclick = () => {
  if (readOnly || !draft || draft.working) return;
  if(draft.matchId){
    if(!profile||profile.id!==draft.ownerId||!cur||cur.id!==draft.matchId||!S.matches.includes(cur)||busy){
      toast('Partita non disponibile. Riaprila e riprova.');return;
    }
    if(canonical(matchDocuments(cur))!==draft.base){toast('Le distinte sono cambiate. Annulla e riapri la partita.');return;}
    const plan=existingPlan(),newDocs=draft.documents.length>draft.originalCount;
    const changes=plan.plans.some(p=>p.filled||p.added);
    if(plan.invalid||(!newDocs&&!changes))return;
    if(changes&&canonical(cur.teams)!==draft.baseTeams){toast('La rosa è cambiata. Riapri la partita e riprova.');return;}
    try{BFDocs.validate(draft.documents);}catch(err){$('draft-status').textContent=err.message;return;}
    if(changes&&!confirm('Aggiornare le rose selezionate? I giocatori già nominati e i loro dati restano invariati.'))return;
    if(newDocs){
      cur.documents=draft.documents.map(d=>({...d}));
      // La foto storica è stata copiata negli allegati senza ricodificarne i byte.
      cur.sheetPhoto=null;
    }
    for(const p of plan.plans)if(p.filled||p.added)cur.teams[p.target].players=p.players;
    $('sheet').hidden=true;draft=null;
    touch();renderMatchDocuments(true);
    if(changes){renderTeam();renderGoalOptions();renderSubOptions();}
    toast(changes?'Rose aggiornate. Verifica la sincronizzazione.':'Distinta aggiunta. Verifica la sincronizzazione.');
    return;
  }
  const nA = $('d-nameA').value.trim(), nB = $('d-nameB').value.trim(), now = new Date().toISOString();
  const m = {
    id: uid('m'), title: nA && nB ? `${nA} - ${nB}` : 'Nuova partita', date: now.slice(0, 10), competition: '',
    createdAt: now, updatedAt: now, sheetPhoto: null, documents: draft.documents,
    teams: { A: { name: nA, players: makeRoster($('d-A').value) }, B: { name: nB, players: makeRoster($('d-B').value) } }
  };
  S.matches.push(m); save(); $('sheet').hidden = true; draft = null; openMatch(m.id);
};

/* ---------- Estrazione Vision (Claude / OpenAI) ---------- */
async function extract(){
  if(readOnly||!draft||draft.working||!draft.documents.length)return;
  if(draft.matchId&&(!profile||profile.id!==draft.ownerId||!cur||cur.id!==draft.matchId||!S.matches.includes(cur)||busy))return;
  if(!draft.matchId&&['d-nameA','d-nameB','d-A','d-B'].some(id=>$(id).value.trim())&&!confirm('Sostituire i dati già digitati con la lettura AI?'))return;
  if(!confirm('Inviare tutti gli allegati a Claude per estrarre le formazioni?'))return;
  const active=draft;clearExistingPreview();active.working=true;refreshDraft();$('draft-status').textContent='Analisi congiunta in corso…';
  try{
    const docs=[];for(const d of active.documents)docs.push(await BFDocs.aiBlock(d));
    const result=await BF.vision(docs);
    if(draft!==active||$('sheet').hidden||readOnly)return;
    if(active.matchId){
      if(!profile||profile.id!==active.ownerId||!cur||cur.id!==active.matchId||!S.matches.includes(cur))return;
      showExistingPreview(result.lineups);
      $('draft-status').textContent='Analisi completata. Verifica gli elenchi e la squadra di destinazione.';
      return;
    }
    for(const t of ['A','B']){
      $('d-name'+t).value=result.lineups[t].name;
      $('d-'+t).value=result.lineups[t].players.map(p=>`${p.number??''} ${p.name}`.trim()).join('\n');
    }
    $('draft-status').textContent='Controlla attentamente squadre, numeri e giocatori prima di creare la partita.';
  }catch(err){if(draft===active)$('draft-status').textContent='Analisi non riuscita: '+err.message;}
  finally{if(draft===active){active.working=false;refreshDraft();}}
}

/* ---------- Salvataggio file ed Excel ---------- */
async function saveBlob(blob, name) {
  const f = new File([blob], name, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [f] })) {
    try { await navigator.share({ files: [f], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 8000);
}
$('btn-fav-xlsx').onclick = () => {
  const all = favs(); if (!all.length) return toast('Nessun preferito da esportare');
  if (typeof XLSX === 'undefined') return toast('Libreria Excel non caricata');
  const rows = all.map(f => ({
    'Nome': f.p.name, 'Numero': f.p.number, 'Squadra': f.m.teams[f.t].name || 'Squadra ' + f.t,
    'Partita': f.m.title, 'Data': f.m.date, 'Competizione': f.m.competition || '', 'Note': f.p.note
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!cols'] = [{ wch: 24 }, { wch: 8 }, { wch: 22 }, { wch: 28 }, { wch: 12 }, { wch: 20 }, { wch: 60 }];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Preferiti');
  const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  saveBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'bestfoot-preferiti-' + new Date().toISOString().slice(0, 10) + '.xlsx');
};

/* ---------- Impostazioni e backup ---------- */
function renderSettings() {
  void renderAiOwn();
  $('backup-info').textContent = S.lastBackup ? 'Ultimo backup: ' + new Date(S.lastBackup).toLocaleString('it-IT') : 'Nessun backup ancora eseguito.';
  $('account-info').textContent = profile ? profile.email + (profile.role === 'admin' ? ' · Amministratore e scout' : ' · Scout') : '';
}
$('btn-export').onclick = () => { if (!readOnly) void exportArchive(); };
$('btn-archive-json').onclick = () => void exportArchive();
$('btn-archive-xlsx').onclick = () => {
  if (!S.matches.length) return toast('Nessuna partita da esportare');
  if (typeof XLSX === 'undefined') return toast('Libreria Excel non caricata');
  const matches = S.matches.map(m => ({Partita:m.title,Data:m.date,Competizione:m.competition || '',Squadra_A:m.teams.A.name,Squadra_B:m.teams.B.name,Gol_A:resultValues(m).A ?? '',Gol_B:resultValues(m).B ?? '',Risultato:scoreText(m),Giocatori:m.teams.A.players.length+m.teams.B.players.length}));
  const players = S.matches.flatMap(m => ['A','B'].flatMap(t => m.teams[t].players.map(p => ({Partita:m.title,Data:m.date,Competizione:m.competition || '',Squadra:m.teams[t].name,Modulo:m.teams[t].formation || '',Numero:p.number,Nome:p.name,Note:p.note,Preferito:p.favorite ? 'Sì' : 'No',Posizione_X:p.pos?.x ?? '',Posizione_Y:p.pos?.y ?? ''}))));
  const goals = S.matches.flatMap(m => matchGoals(m).map(g=>({Partita:m.title,Data:m.date,Competizione:m.competition || '',Squadra:teamLabel(m,g.team),Marcatore:g.scorer,Minuto:g.minute})));
  const subs=S.matches.flatMap(m=>matchSubs(m).map(x=>({Partita:m.title,Data:m.date,Competizione:m.competition||'',Squadra:teamLabel(m,x.team),Esce:x.out,Entra:x.in,Minuto:x.minute})));
  const wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(matches),'Partite');
  XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(players),'Giocatori');
  XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(goals,{header:['Partita','Data','Competizione','Squadra','Marcatore','Minuto']}),'Marcatori');
  XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(subs,{header:['Partita','Data','Competizione','Squadra','Esce','Entra','Minuto']}),'Sostituzioni');
  saveBlob(new Blob([XLSX.write(wb,{bookType:'xlsx',type:'array'})],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),'bestfoot-archivio-'+new Date().toISOString().slice(0,10)+'.xlsx');
};
$('import-input').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f || readOnly) return;
  try { await importMatches(JSON.parse(await f.text()), false); }
  catch(err) { toast('Importazione fallita: ' + err.message); }
};
$('btn-wipe').onclick = async () => {
  if (readOnly) return;
  if (confirm('Cancellare TUTTE le partite dal tuo archivio cloud? Fai prima un backup.')) { S.matches = []; cur = null; await save(); show('matches'); }
};
