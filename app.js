'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + '_' + (crypto.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36));
const debounce = (f, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms); }; };
const W = 680, H = 1050;

let S = { schemaVersion: 1, settings: { provider: 'none', apiKey: '', model: '' }, matches: [], lastBackup: null };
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
  $('match-photo-details').hidden=!cur.sheetPhoto; $('match-photo-details').open=false; if (cur.sheetPhoto) $('match-photo').src=cur.sheetPhoto; else $('match-photo').removeAttribute('src');
  renderScore(); renderTeam(); show('match');
}
$('match-title').oninput = e => { if (readOnly) return; cur.title = e.target.value; touch(); };
$('match-date').oninput = e => { if (readOnly) return; cur.date = e.target.value; touch(); };
$('match-competition').oninput = e => { if (readOnly) return; cur.competition = e.target.value; touch(); };
document.querySelectorAll('.team-switch button').forEach(b => b.onclick = () => { team = b.dataset.team; renderTeam(); });
$('team-name').oninput = e => { if (readOnly) return; T().name = e.target.value; $('tab-team-' + team).textContent = e.target.value || 'Squadra ' + team; renderScoreNames(); touch(); };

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
  if (c.contains('p-num')) { const v = e.target.value.trim(); p.number = /^\d+$/.test(v) ? +v : v; renderTokens(); }
  else if (c.contains('p-name')) { p.name = e.target.value; renderGoalOptions(); }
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
$('btn-add-player').onclick = () => {
  if (readOnly) return;
  T().players.push({ id: uid('p'), number: '', name: '', note: '', favorite: false, pos: null });
  renderTeam(); renderGoalOptions(); touch(); const n = pl.querySelectorAll('.p-num'); n[n.length - 1].focus();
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

function renderTokens() {
  $('tokens').innerHTML = T().players.map((p,i) => { const pos = p.pos || defPos(i); return `<g class="token team-${team}${p.favorite ? ' fav' : ''}${p.id === sel ? ' sel' : ''}" data-id="${p.id}" transform="translate(${pos.x * W},${pos.y * H})"><circle class="halo" r="46"/><circle r="34"/><text>${esc(p.number === '' ? '·' : p.number)}</text></g>`; }).join('');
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
  const g = e.target.closest('.token'); if (!g) return;
  if (readOnly) { selectPlayer(g.dataset.id); return; }
  drag = { g, id: g.dataset.id, sx: e.clientX, sy: e.clientY, moved: false };
  g.parentNode.appendChild(g); pitch.setPointerCapture(e.pointerId); e.preventDefault();
});
pitch.addEventListener('pointermove', e => {
  if (!drag || readOnly) return;
  if (!drag.moved) { if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 8) return; drag.moved = true; drag.g.classList.add('dragging'); }
  const p = svgPt(e);
  drag.x = Math.min(W - 34, Math.max(34, p.x)); drag.y = Math.min(H - 34, Math.max(34, p.y));
  drag.g.setAttribute('transform', `translate(${drag.x},${drag.y})`);
});
const endDrag = () => {
  if (!drag) return; drag.g.classList.remove('dragging');
  if (drag.moved && !readOnly) { T().players.find(p => p.id === drag.id).pos = { x: +(drag.x / W).toFixed(4), y: +(drag.y / H).toFixed(4) }; touch(); }
  else selectPlayer(drag.id); // tocco semplice: collega il gettone alla riga della lista
  drag = null;
};
pitch.addEventListener('pointerup', endDrag); pitch.addEventListener('pointercancel', endDrag);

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

/* ---------- Nuova partita: foto / manuale ---------- */
function shrink(f) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(f), i = new Image();
    i.onload = () => {
      const k = Math.min(1, 1600 / Math.max(i.width, i.height)), c = document.createElement('canvas');
      c.width = Math.round(i.width * k); c.height = Math.round(i.height * k);
      c.getContext('2d').drawImage(i, 0, 0, c.width, c.height); URL.revokeObjectURL(u); res(c.toDataURL('image/jpeg', .8));
    };
    i.onerror = rej; i.src = u;
  });
}
$('photo-input').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f || readOnly) return;
  try { draft = { photo: await shrink(f) }; openSheet(); } catch (_) { toast('Foto non leggibile'); }
};
$('btn-manual-match').onclick = () => { if (readOnly) return; draft = { photo: null }; openSheet(); };
function openSheet() {
  const im = $('sheet-photo'); im.hidden = !draft.photo; if (draft.photo) im.src = draft.photo;
  const ph = 'Un giocatore per riga, es. 10 Rossi Marco';
  const ai = S.settings.provider !== 'none' && draft.photo;
  $('sheet-body').innerHTML = `<input id="d-nameA" placeholder="Nome Squadra A" style="margin:6px 0"><textarea id="d-A" rows="7" placeholder="${ph}" style="margin:6px 0"></textarea>
    <input id="d-nameB" placeholder="Nome Squadra B" style="margin:6px 0"><textarea id="d-B" rows="7" placeholder="${ph}" style="margin:6px 0"></textarea>
    ${ai ? '<button class="btn" id="d-ai">Leggi la distinta con AI</button>' : ''}`;
  $('sheet').hidden = false; if ($('d-ai')) $('d-ai').onclick = extract;
}
const parse = t => t.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
  const m = l.match(/^(\d{1,3})[\s.\-:)]+(.+)$/) || l.match(/^(\d{1,3})$/);
  return m ? { number: +m[1], name: (m[2] || '').trim() } : { number: '', name: l };
});
const mk = a => a.map(x => ({ id: uid('p'), number: x.number ?? '', name: x.name || '', note: '', favorite: false, pos: null }));
$('sheet-cancel').onclick = () => { $('sheet').hidden = true; draft = null; };
$('sheet-ok').onclick = () => {
  if (readOnly || !draft) return;
  const nA = $('d-nameA').value.trim(), nB = $('d-nameB').value.trim(), now = new Date().toISOString();
  const m = {
    id: uid('m'), title: nA && nB ? `${nA} - ${nB}` : 'Nuova partita', date: now.slice(0, 10), competition: '',
    createdAt: now, updatedAt: now, sheetPhoto: draft.photo,
    teams: { A: { name: nA, players: mk(parse($('d-A').value)) }, B: { name: nB, players: mk(parse($('d-B').value)) } }
  };
  S.matches.push(m); save(); $('sheet').hidden = true; draft = null; openMatch(m.id);
};

/* ---------- Estrazione Vision (Claude / OpenAI) ---------- */
async function extract() {
  const { provider, apiKey, model } = S.settings;
  if (!apiKey) return toast('Inserisci la API Key nelle impostazioni');
  if (!model) return toast('Inserisci il nome esatto del modello AI nelle impostazioni');
  const requestDraft = draft;
  const btn = $('d-ai'); btn.disabled = true; btn.textContent = 'Lettura in corso…';
  const prompt = 'Questa è la distinta di una partita di calcio. Estrai i giocatori delle due squadre (A = prima squadra / sinistra, B = seconda). Includi titolari e riserve. Rispondi SOLO con JSON: {"A":{"name":"","players":[{"number":0,"name":""}]},"B":{"name":"","players":[{"number":0,"name":""}]}}. Usa null se il numero non è leggibile.';
  try {
    let txt, r, j;
    if (provider === 'claude') {
      r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
        body: JSON.stringify({ model: model, max_tokens: 2000, messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: draft.photo.split(',')[1] } }, { type: 'text', text: prompt }] }] })
      });
      j = await r.json(); if (!r.ok) throw new Error(j.error?.message || r.status);
      txt = j.content.map(c => c.text || '').join('');
    } else {
      r = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST', headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + apiKey },
        body: JSON.stringify({ model: model, messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: draft.photo } }] }] })
      });
      j = await r.json(); if (!r.ok) throw new Error(j.error?.message || r.status);
      txt = j.choices[0].message.content;
    }
    if (draft !== requestDraft || $('sheet').hidden) return;
    const d = JSON.parse(txt.match(/\{[\s\S]*\}/)[0]);
    ['A', 'B'].forEach(t => {
      $('d-name' + t).value = d[t]?.name || '';
      $('d-' + t).value = (d[t]?.players || []).map(p => `${p.number ?? ''} ${p.name || ''}`.trim()).join('\n');
    });
    toast('Controlla i dati e correggi se serve');
  } catch (err) { toast('Errore: ' + err.message); }
  btn.disabled = false; btn.textContent = 'Leggi la distinta con AI';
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
  $('set-provider').value = S.settings.provider; $('set-apikey').value = S.settings.apiKey; $('set-model').value = S.settings.model;
  $('backup-info').textContent = S.lastBackup ? 'Ultimo backup: ' + new Date(S.lastBackup).toLocaleString('it-IT') : 'Nessun backup ancora eseguito.';
  $('account-info').textContent = profile ? profile.email + (profile.role === 'admin' ? ' · Amministratore e scout' : ' · Scout') : '';
}
['provider', 'apikey', 'model'].forEach(k => $('set-' + k).onchange = e => {
  if (readOnly) return;
  S.settings[k === 'apikey' ? 'apiKey' : k] = e.target.value.trim(); void save();
});
$('btn-export').onclick = () => { if (!readOnly) void exportArchive(); };
$('btn-archive-json').onclick = () => void exportArchive();
$('btn-archive-xlsx').onclick = () => {
  if (!S.matches.length) return toast('Nessuna partita da esportare');
  if (typeof XLSX === 'undefined') return toast('Libreria Excel non caricata');
  const matches = S.matches.map(m => ({Partita:m.title,Data:m.date,Competizione:m.competition || '',Squadra_A:m.teams.A.name,Squadra_B:m.teams.B.name,Gol_A:resultValues(m).A ?? '',Gol_B:resultValues(m).B ?? '',Risultato:scoreText(m),Giocatori:m.teams.A.players.length+m.teams.B.players.length}));
  const players = S.matches.flatMap(m => ['A','B'].flatMap(t => m.teams[t].players.map(p => ({Partita:m.title,Data:m.date,Competizione:m.competition || '',Squadra:m.teams[t].name,Modulo:m.teams[t].formation || '',Numero:p.number,Nome:p.name,Note:p.note,Preferito:p.favorite ? 'Sì' : 'No',Posizione_X:p.pos?.x ?? '',Posizione_Y:p.pos?.y ?? ''}))));
  const goals = S.matches.flatMap(m => matchGoals(m).map(g=>({Partita:m.title,Data:m.date,Competizione:m.competition || '',Squadra:teamLabel(m,g.team),Marcatore:g.scorer,Minuto:g.minute})));
  const wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(matches),'Partite');
  XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(players),'Giocatori');
  XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(goals,{header:['Partita','Data','Competizione','Squadra','Marcatore','Minuto']}),'Marcatori');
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
