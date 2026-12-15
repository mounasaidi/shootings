/* Dar Turki · Agenda des shootings — application web installable (PWA) */
(() => {
'use strict';

const CFG = Object.assign({ API_URL: '', OPEN_HOUR: 9, CLOSE_HOUR: 20, DEFAULT_DURATION: 60 }, window.APP_CONFIG || {});
const KEY = { token: 'dt_token', cache: 'dt_cache_v1', sync: 'dt_last_sync' };
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const DOW = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
const PAY = ['Non payé', '50%', 'Payé'];
const DURS = [30, 45, 60, 90, 120, 150, 180, 240, 300, 360, 480];

/* ---------- utilitaires ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const lsGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignoré */ } };
const lsDel = (k) => { try { localStorage.removeItem(k); } catch (e) { /* ignoré */ } };

const ymd = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
const todayStr = () => { const d = new Date(); return ymd(d.getFullYear(), d.getMonth(), d.getDate()); };
const parseYMD = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const hm2min = (s) => { const [h, m] = String(s).split(':').map(Number); return h * 60 + m; };
const min2hm = (n) => `${pad(Math.floor(n / 60) % 24)}:${pad(n % 60)}`;
const endHM = (it) => min2hm(hm2min(it.heure) + it.duree);
const fmtDur = (m) => { const h = Math.floor(m / 60), r = m % 60; return h ? `${h}h${r ? pad(r) : ''}` : `${r} min`; };
const fmtLong = (s) => parseYMD(s).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const fmtFR = (s) => s.split('-').reverse().join('/');
const fmtShort = (s) => { const p = s.split('-'); return `${p[2]}/${p[1]}`; };
const cmp = (a, b) => (a.date + a.heure).localeCompare(b.date + b.heure);
const fullName = (it) => `${it.prenom} ${it.nom}`.trim();
const active = (it) => it.statut !== 'Annulé';
const driveUrl = (id) => `https://drive.google.com/file/d/${id}/view`;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const money = (n) => (Math.round(n * 100) / 100).toLocaleString('fr-FR');

/* ---------- état ---------- */
const now0 = new Date();
const st = {
  token: lsGet(KEY.token) || '',
  items: [],
  tab: 'month',         // month | exports | settings
  y: now0.getFullYear(),
  m: now0.getMonth(),
  day: null,            // date affichée dans la vue « jour »
  expYear: now0.getFullYear(),
  offline: !navigator.onLine,
  info: null,
  sync: lsGet(KEY.sync) || '',
  loading: false,
  installEvt: null,
  lastErr: '',
};
try { st.items = (JSON.parse(lsGet(KEY.cache) || '[]') || []).map(normItem); } catch (e) { st.items = []; }

let form = null;                 // formulaire ouvert
const ctCache = new Map();       // images de contrat déjà chargées
const layers = [];               // pile « retour » Android

function normItem(i) {
  return Object.assign({}, i, {
    duree: Number(i.duree) || 60,
    prix: (i.prix === '' || i.prix == null) ? '' : Number(i.prix),
    contrats: Array.isArray(i.contrats) ? i.contrats : [],
    paiement: i.paiement || 'Non payé',
    statut: i.statut || 'Confirmé',
    notes: i.notes || '', telephone: i.telephone || '', nom: i.nom || '', prenom: i.prenom || '',
  });
}
function saveCache() { lsSet(KEY.cache, JSON.stringify(st.items)); }
function upsert(item) {
  const it = normItem(item);
  delete it._warning;
  const k = st.items.findIndex((x) => x.id === it.id);
  if (k >= 0) st.items[k] = it; else st.items.push(it);
  saveCache();
}

/* ---------- interface : toast / attente ---------- */
let toastT;
function toast(msg, isErr) {
  const t = $('#toast');
  t.textContent = msg; t.className = isErr ? 'err' : ''; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, isErr ? 4500 : 2400);
}
let busyN = 0;
function busy(msg) {
  busyN++; $('#busyMsg').textContent = msg || 'Patientez…'; $('#busy').hidden = false;
  return () => { busyN = Math.max(0, busyN - 1); if (!busyN) $('#busy').hidden = true; };
}
function setBusyMsg(m) { $('#busyMsg').textContent = m; }
function setOffline(v) { st.offline = v; $('#offline').hidden = !v; }

/* ---------- API ---------- */
async function api(action, payload, timeoutMs) {
  if (!CFG.API_URL || /^COLLER/.test(CFG.API_URL)) throw new Error('CONFIG');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs || 40000);
  let res;
  try {
    // Pas d'en-tête Content-Type : requête « simple » (text/plain), pas de pré-vérification CORS.
    res = await fetch(CFG.API_URL, {
      method: 'POST', redirect: 'follow', signal: ctrl.signal,
      body: JSON.stringify(Object.assign({ action, token: st.token }, payload || {})),
    });
  } catch (e) {
    throw new Error(navigator.onLine ? 'NETWORK' : 'OFFLINE');
  } finally { clearTimeout(timer); }
  let data = null;
  try { data = await res.json(); } catch (e) { data = null; }
  if (!data) throw new Error('NETWORK');
  if (!data.ok) {
    if (data.error === 'AUTH') { const err = new Error('AUTH'); throw err; }
    throw new Error(data.error || 'Erreur serveur');
  }
  setOffline(false);
  return data;
}
function errMsg(e) {
  switch (e.message) {
    case 'OFFLINE': return 'Hors ligne : action impossible pour le moment.';
    case 'NETWORK': return 'Serveur injoignable. Réessayez dans un instant.';
    case 'AUTH': return 'Code d\'accès incorrect.';
    case 'CONFIG': return 'Application non configurée (voir config.js).';
    default: return e.message;
  }
}
function handleAuth(e) {
  if (e && e.message === 'AUTH') { logout(true); return true; }
  return false;
}

async function refresh(manual) {
  if (st.loading || !st.token) return;
  st.loading = true;
  try {
    const r = await api('list');
    st.items = r.items.map(normItem);
    saveCache();
    st.sync = new Date().toISOString(); lsSet(KEY.sync, st.sync);
    if (manual) toast('À jour ✓');
  } catch (e) {
    if (handleAuth(e)) { st.loading = false; return; }
    if (e.message === 'OFFLINE' || e.message === 'NETWORK') setOffline(true);
    if (manual) toast(errMsg(e), true);
  } finally { st.loading = false; }
  if (!form) render();
}

/* ---------- navigation « retour » Android ---------- */
function push(kind) { layers.push(kind); try { history.pushState({ k: kind }, ''); } catch (e) { /* ignoré */ } }
function closeLayer(kind) {
  if (layers[layers.length - 1] === kind) { try { history.back(); return; } catch (e) { /* ignoré */ } }
  popped(kind);
}
function popped(kind) {
  if (kind === 'lb') { const lb = $('#lightbox'); lb.hidden = true; lb.innerHTML = ''; }
  else if (kind === 'form') { const sh = $('#sheet'); sh.hidden = true; sh.innerHTML = ''; form = null; render(); }
  else if (kind === 'day') { st.day = null; render(); }
}
window.addEventListener('popstate', () => { const k = layers.pop(); if (k) popped(k); });
window.addEventListener('online', () => { setOffline(false); refresh(); });
window.addEventListener('offline', () => setOffline(true));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && st.token && (!st.sync || Date.now() - new Date(st.sync).getTime() > 60000)) refresh();
});
setInterval(() => { if (document.visibilityState === 'visible' && st.token) refresh(); }, 120000);

/* ---------- logique : créneaux ---------- */
function conflicts(ds, heure, duree, ignoreId) {
  const s = hm2min(heure), e = s + duree;
  return st.items.filter((i) => i.date === ds && active(i) && i.id !== ignoreId && hm2min(i.heure) < e && s < hm2min(i.heure) + i.duree).sort(cmp);
}
function freeSlots(ds, ignoreId) {
  const open = CFG.OPEN_HOUR * 60, close = CFG.CLOSE_HOUR * 60;
  const busyI = st.items.filter((i) => i.date === ds && active(i) && i.id !== ignoreId)
    .map((i) => [hm2min(i.heure), hm2min(i.heure) + i.duree]).sort((a, b) => a[0] - b[0]);
  const out = []; let cur = open;
  for (const [s, e] of busyI) {
    if (cur >= close) break;
    if (s > cur) out.push([cur, Math.min(s, close)]);
    cur = Math.max(cur, e);
  }
  if (cur < close) out.push([cur, close]);
  return out.filter(([a, b]) => b - a >= 30);
}

/* ---------- rendu ---------- */
function render() {
  const view = $('#view');
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === st.tab));
  $('#tabs').hidden = !st.token;
  if (!st.token) { view.innerHTML = lockHTML(); return; }
  if (st.tab === 'exports') view.innerHTML = exportsHTML();
  else if (st.tab === 'settings') view.innerHTML = settingsHTML();
  else view.innerHTML = st.day ? dayHTML() : monthHTML();
}

function lockHTML(errText) {
  const missing = !CFG.API_URL || /^COLLER/.test(CFG.API_URL);
  return `<div class="lock">
    <h1>Dar Turki</h1><p>Agenda des shootings</p>
    ${missing ? '<p class="err">Application non configurée : renseignez l\'URL du script dans config.js.</p>' : `
    <div class="field"><input id="code" type="password" placeholder="Code d'accès" autocomplete="current-password" style="text-align:center"></div>
    <div class="err" id="lockErr">${esc(errText || '')}</div>
    <button class="btn" data-a="unlock">Entrer</button>`}
  </div>`;
}

function cardHTML(it, showDate) {
  const pi = Math.max(0, PAY.indexOf(it.paiement));
  const can = !active(it);
  return `<button class="card ${can ? 'cancel' : ''}" data-a="open" data-id="${esc(it.id)}">
    <div class="t">${esc(it.heure)}<small>${showDate ? esc(fmtShort(it.date)) : '→ ' + esc(endHM(it))}</small></div>
    <div class="m"><div class="n">${esc(fullName(it))}</div>
      <div class="s"><span>${esc(fmtDur(it.duree))}${it.prix !== '' ? ' · ' + esc(it.prix) + ' DT' : ''}</span>
      ${can ? '<span class="chip can">Annulé</span>' : `<span class="chip pay-${pi}">${esc(it.paiement)}</span>`}
      ${it.contrats.length ? `<span class="chip ct">📄 ${it.contrats.length}</span>` : ''}</div></div>
  </button>`;
}

function syncLabel() {
  if (!st.sync) return 'Pas encore synchronisé';
  const d = new Date(st.sync);
  return `Synchronisé à ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function monthHTML() {
  const { y, m } = st;
  const map = {};
  st.items.forEach((i) => { if (active(i)) (map[i.date] = map[i.date] || []).push(i); });
  const first = (new Date(y, m, 1).getDay() + 6) % 7;
  const dim = new Date(y, m + 1, 0).getDate();
  const today = todayStr();
  let cells = DOW.map((d) => `<div class="dow">${d}</div>`).join('');
  for (let i = 0; i < first; i++) cells += '<div class="day blank"></div>';
  for (let d = 1; d <= dim; d++) {
    const ds = ymd(y, m, d); const n = (map[ds] || []).length;
    cells += `<button class="day ${ds === today ? 'today' : ''} ${ds < today ? 'past' : ''} ${n ? 'has' : ''}" data-a="day" data-d="${ds}" aria-label="${d} ${MONTHS[m]}, ${n} shooting${n > 1 ? 's' : ''}">${d}${n ? `<span class="badge">${n}</span>` : ''}</button>`;
  }
  const mk = `${y}-${pad(m + 1)}`;
  const mi = st.items.filter((i) => i.date.startsWith(mk) && active(i));
  const total = mi.reduce((s, i) => s + (Number(i.prix) || 0), 0);
  const d0 = new Date();
  const nowKey = `${todayStr()}T${pad(d0.getHours())}:${pad(d0.getMinutes())}`;
  const up = st.items.filter((i) => active(i) && `${i.date}T${i.heure}` >= nowKey).sort(cmp).slice(0, 5);

  return `<div class="bar">
      <button class="ib" data-a="prevM" aria-label="Mois précédent">‹</button>
      <h1>${cap(MONTHS[m])} ${y}<small>${esc(syncLabel())}</small></h1>
      <button class="ib" data-a="nextM" aria-label="Mois suivant">›</button>
      <button class="ib" data-a="refresh" aria-label="Actualiser">⟳</button>
    </div>
    <div class="grid">${cells}</div>
    <div class="summary"><b>${mi.length}</b> shooting${mi.length > 1 ? 's' : ''} ce mois${total ? ` · ${money(total)} DT` : ''}</div>
    <div class="bar" style="gap:8px">
      <button class="pill ghost" data-a="today">Aujourd'hui</button>
      <button class="pill" data-a="xl" data-y="${y}" data-m="${m}">⬇ Excel de ${MONTHS[m]}</button>
    </div>
    <h2>À venir</h2>
    ${up.length ? `<div class="list">${up.map((i) => cardHTML(i, true)).join('')}</div>` : '<div class="empty">Aucun shooting à venir</div>'}`;
}

function dayHTML() {
  const ds = st.day;
  const items = st.items.filter((i) => i.date === ds).sort(cmp);
  const act = items.filter(active);
  const slots = freeSlots(ds);
  return `<div class="bar">
      <button class="ib" data-a="back" aria-label="Retour">‹</button>
      <h1>${esc(cap(fmtLong(ds)))}<small>${act.length} shooting${act.length > 1 ? 's' : ''}</small></h1>
    </div>
    <div class="lbl">Créneaux libres (${CFG.OPEN_HOUR}h–${CFG.CLOSE_HOUR}h)</div>
    <div class="slots">${slots.length ? slots.map(([a, b]) => `<span class="chip">${min2hm(a)} – ${b >= 1440 ? '24:00' : min2hm(b)}</span>`).join('') : '<span class="chip" style="background:var(--warn-soft);color:var(--warn)">Journée complète</span>'}</div>
    <h2>Shootings</h2>
    ${items.length ? `<div class="list">${items.map((i) => cardHTML(i, false)).join('')}</div>` : '<div class="empty">Aucun shooting ce jour.<br>Créneau entièrement disponible ✅</div>'}
    <button class="fab" data-a="new" data-d="${ds}">＋ Nouveau shooting</button>`;
}

function exportsHTML() {
  const y = st.expYear;
  const rows = MONTHS.map((name, m) => {
    const mk = `${y}-${pad(m + 1)}`;
    const all = st.items.filter((i) => i.date.startsWith(mk));
    const act = all.filter(active);
    const total = act.reduce((s, i) => s + (Number(i.prix) || 0), 0);
    return `<div class="mrow"><div class="m"><b>${name}</b><small>${act.length} shooting${act.length > 1 ? 's' : ''}${all.length > act.length ? ` · ${all.length - act.length} annulé${all.length - act.length > 1 ? 's' : ''}` : ''}${total ? ` · ${money(total)} DT` : ''}</small></div>
      <button class="pill" data-a="xl" data-y="${y}" data-m="${m}" ${all.length ? '' : 'disabled'}>⬇ Excel</button></div>`;
  }).join('');
  return `<div class="bar">
      <button class="ib" data-a="expPrev">‹</button><h1>Export Excel<small>Un fichier par mois</small></h1><button class="ib" data-a="expNext">›</button>
    </div>
    <div class="bar"><h1 style="text-align:center">${y}</h1></div>
    <div class="list">${rows}</div>`;
}

function settingsHTML() {
  const info = st.info || {};
  return `<div class="bar"><h1>Réglages<small>${esc(syncLabel())} · ${st.items.length} shooting${st.items.length > 1 ? 's' : ''} en mémoire</small></h1></div>
    <div class="set"><p>Récupérer les dernières données du serveur.</p><button class="btn alt" data-a="refresh">⟳ Actualiser maintenant</button></div>
    <div class="set"><p>${st.installEvt ? 'Installez l\'application sur l\'écran d\'accueil pour l\'ouvrir en un geste.' : 'Pour l\'installer : menu ⋮ de Chrome › « Installer l\'application » (ou « Ajouter à l\'écran d\'accueil »).'}</p>
      ${st.installEvt ? '<button class="btn" data-a="install">📲 Installer l\'application</button>' : ''}</div>
    <div class="set"><p>Vos données restent dans votre compte Google :</p>
      ${info.sheetUrl ? `<p><a href="${esc(info.sheetUrl)}" target="_blank" rel="noopener">📄 Tableur des shootings (Google Sheets)</a></p>` : ''}
      ${info.folderUrl ? `<p><a href="${esc(info.folderUrl)}" target="_blank" rel="noopener">📁 Dossier des contrats (Google Drive)</a></p>` : '<p>(liens disponibles une fois connecté)</p>'}
      <p>Rappels : Google Agenda ${info.telegram ? '+ Telegram ' : ''}+ e-mail.</p></div>
    <div class="set"><button class="btn danger" data-a="logout">Changer le code d'accès</button></div>`;
}

/* ---------- formulaire ---------- */
function openForm(item, dateStr, opts) {
  opts = opts || {};
  const isNew = !item;
  const ds = item ? item.date : dateStr;
  const slots = freeSlots(ds);
  const it = item || {
    prenom: '', nom: '', telephone: '', date: ds,
    heure: slots.length ? min2hm(slots[0][0]) : '10:00',
    duree: CFG.DEFAULT_DURATION, prix: '', paiement: 'Non payé', statut: 'Confirmé', notes: '', contrats: [],
  };
  form = { item: item ? normItem(item) : null, pending: opts.pending || [], cid: opts.cid || Math.random().toString(36).slice(2, 12) };
  const durs = DURS.includes(it.duree) ? DURS : DURS.concat([it.duree]).sort((a, b) => a - b);
  const sh = $('#sheet');
  sh.innerHTML = `<div class="wrap">
    <div class="bar"><button class="ib" data-a="closeForm" aria-label="Fermer">✕</button>
      <h1>${isNew ? 'Nouveau shooting' : 'Shooting'}<small>${esc(cap(fmtLong(ds)))}</small></h1></div>
    <div class="row2">
      <div class="field"><label for="f_prenom">Prénom</label><input id="f_prenom" value="${esc(it.prenom)}" autocomplete="off" autocapitalize="words"></div>
      <div class="field"><label for="f_nom">Nom</label><input id="f_nom" value="${esc(it.nom)}" autocomplete="off" autocapitalize="words"></div>
    </div>
    <div class="field"><label for="f_tel">Téléphone</label><input id="f_tel" type="tel" inputmode="tel" value="${esc(it.telephone)}" autocomplete="off"></div>
    <div class="row2">
      <div class="field"><label for="f_date">Date</label><input id="f_date" type="date" value="${esc(it.date)}"></div>
      <div class="field"><label for="f_heure">Heure</label><input id="f_heure" type="time" step="900" value="${esc(it.heure)}"></div>
    </div>
    <div class="row2">
      <div class="field"><label for="f_duree">Durée</label><select id="f_duree">${durs.map((d) => `<option value="${d}" ${d === it.duree ? 'selected' : ''}>${esc(fmtDur(d))}</option>`).join('')}</select></div>
      <div class="field"><label for="f_prix">Prix (DT)</label><input id="f_prix" type="number" inputmode="decimal" min="0" step="any" value="${esc(it.prix)}"></div>
    </div>
    <div id="avail" class="avail" hidden></div>
    <div class="field"><div class="lbl">Paiement</div><div class="seg">
      ${PAY.map((p) => `<label><input type="radio" name="pay" value="${esc(p)}" ${p === it.paiement ? 'checked' : ''}><span>${esc(p)}</span></label>`).join('')}
    </div></div>
    <div class="field"><div class="lbl">Statut</div><div class="seg">
      ${['Confirmé', 'Annulé'].map((p) => `<label><input type="radio" name="stat" value="${p}" ${p === it.statut ? 'checked' : ''}><span>${p}</span></label>`).join('')}
    </div></div>
    <div class="field"><label for="f_notes">Notes</label><textarea id="f_notes" rows="2">${esc(it.notes)}</textarea></div>
    <div class="field"><div class="lbl">Contrat signé</div>
      <div id="cts" class="contracts"></div>
      <div class="row2">
        <label class="btn alt" for="f_cam">📷 Scanner</label>
        <label class="btn alt" for="f_gal">🖼 Galerie</label>
      </div>
      <input id="f_cam" type="file" accept="image/*" capture="environment" hidden>
      <input id="f_gal" type="file" accept="image/*" multiple hidden>
    </div>
  </div>
  <div class="sticky"><div class="in">
    ${isNew ? '' : '<button class="btn danger sm" data-a="del">🗑</button>'}
    <button class="btn" data-a="save">Enregistrer</button>
  </div></div>`;
  sh.hidden = false; sh.scrollTop = 0;
  push('form');
  renderContracts();
  updateAvail();
}

function renderContracts() {
  const box = $('#cts'); if (!box || !form) return;
  const saved = (form.item ? form.item.contrats : []).map((c, i) => `<button class="chip" data-a="viewct" data-f="${esc(c.id)}">📄 Page ${i + 1}</button>`).join('');
  const pend = form.pending.map((_, i) => `<button class="chip pending" data-a="rmpending" data-i="${i}" title="Retirer">⏳ Photo ${i + 1} ✕</button>`).join('');
  box.innerHTML = (saved + pend) || '<span class="lbl" style="margin:0">Aucun contrat joint</span>';
  if (form.pending.length) box.insertAdjacentHTML('afterend', '');
}

function updateAvail() {
  const el = $('#avail'); if (!el || !form) return;
  const ds = $('#f_date').value, h = $('#f_heure').value, d = Number($('#f_duree').value);
  if (!ds || !h || !d) { el.hidden = true; return; }
  const c = conflicts(ds, h, d, form.item ? form.item.id : null);
  el.hidden = false;
  if (c.length) {
    el.className = 'avail bad';
    el.textContent = '⚠️ Chevauche : ' + c.map((i) => `${i.heure}–${endHM(i)} ${fullName(i)}`).join(' · ');
  } else {
    el.className = 'avail';
    el.textContent = `✅ Créneau libre (${h} – ${min2hm(hm2min(h) + d)})`;
  }
}

function readForm() {
  const g = (id) => $('#' + id).value.trim();
  const v = {
    prenom: g('f_prenom'), nom: g('f_nom'), telephone: g('f_tel'), date: g('f_date'), heure: g('f_heure'),
    duree: Number($('#f_duree').value), prix: g('f_prix'),
    paiement: $('input[name=pay]:checked').value, statut: $('input[name=stat]:checked').value, notes: g('f_notes'),
  };
  if (!v.prenom && !v.nom) throw new Error('Saisissez au moins un nom ou un prénom.');
  if (!v.date) throw new Error('Choisissez la date.');
  if (!v.heure) throw new Error('Choisissez l\'heure.');
  v.prix = v.prix === '' ? '' : Number(v.prix);
  return v;
}

async function saveForm() {
  let v;
  try { v = readForm(); } catch (e) { toast(e.message, true); return; }
  if (v.statut === 'Confirmé') {
    const c = conflicts(v.date, v.heure, v.duree, form.item ? form.item.id : null);
    if (c.length && !confirm('Ce créneau chevauche :\n' + c.map((i) => `• ${i.heure}–${endHM(i)} ${fullName(i)}`).join('\n') + '\n\nEnregistrer quand même ?')) return;
  }
  const done = busy('Enregistrement…');
  let item, warn = '';
  try {
    const payload = Object.assign({}, v);
    if (form.item) payload.id = form.item.id; else payload.clientId = form.cid;
    const r = await api('save', { item: payload });
    item = r.item; warn = item._warning || '';
    upsert(item);
    form.item = normItem(item);
  } catch (e) {
    done();
    if (!handleAuth(e)) toast(errMsg(e), true);
    return;
  }
  // Photos en attente (nouveau shooting) : envoi après l'enregistrement
  try {
    const n = form.pending.length;
    for (let k = 0; k < n; k++) {
      setBusyMsg(`Envoi du contrat ${k + 1}/${n}…`);
      const r = await api('addContract', { id: item.id, data: form.pending[0] }, 60000);
      form.pending.shift(); item = r.item; upsert(item); form.item = normItem(item);
    }
  } catch (e) {
    done();
    toast('Shooting enregistré, mais l\'envoi du contrat a échoué : ' + errMsg(e), true);
    const keep = form.pending.slice();
    closeLayerSilently();
    openForm(item, item.date, { pending: keep });
    return;
  }
  done();
  closeLayer('form');
  if (warn) toast(warn, true); else toast('Enregistré ✓');
}
function closeLayerSilently() { // referme le formulaire sans re-rendre (réouverture immédiate)
  if (layers[layers.length - 1] === 'form') layers.pop();
  const sh = $('#sheet'); sh.hidden = true; sh.innerHTML = ''; form = null;
}

async function deleteItem() {
  if (!form || !form.item) return;
  if (!confirm(`Supprimer définitivement le shooting de ${fullName(form.item)} (et ses contrats) ?\n\nPour garder une trace, préférez le statut « Annulé ».`)) return;
  const done = busy('Suppression…');
  try {
    await api('delete', { id: form.item.id });
    st.items = st.items.filter((x) => x.id !== form.item.id); saveCache();
    done(); closeLayer('form'); toast('Supprimé');
  } catch (e) { done(); if (!handleAuth(e)) toast(errMsg(e), true); }
}

/* ---------- contrats ---------- */
function compress(file, max, quality) {
  max = max || 1800; quality = quality || 0.72;
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file); const img = new Image();
    img.onload = () => {
      try {
        let w = img.naturalWidth, h = img.naturalHeight; const k = Math.min(1, max / Math.max(w, h));
        w = Math.round(w * k); h = Math.round(h * k);
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url); resolve(c.toDataURL('image/jpeg', quality));
      } catch (e) { reject(e); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Image illisible')); };
    img.src = url;
  });
}

async function addPhotos(fileList) {
  const files = Array.from(fileList || []); if (!files.length || !form) return;
  const done = busy('Préparation de la photo…');
  try {
    const imgs = [];
    for (const f of files) imgs.push(await compress(f));
    if (!form.item) { form.pending.push(...imgs); done(); renderContracts(); return; }
    for (let k = 0; k < imgs.length; k++) {
      setBusyMsg(`Envoi du contrat ${k + 1}/${imgs.length}…`);
      const r = await api('addContract', { id: form.item.id, data: imgs[k] }, 60000);
      form.item = normItem(r.item); upsert(r.item);
    }
    done(); renderContracts(); toast('Contrat ajouté ✓');
  } catch (e) { done(); if (!handleAuth(e)) toast(errMsg(e), true); }
}

async function viewContract(fileId) {
  if (!form || !form.item) return;
  const it = form.item; const c = it.contrats.find((x) => x.id === fileId); if (!c) return;
  const lb = $('#lightbox');
  lb.innerHTML = `<div class="top"><button data-a="closeLb">✕</button><b>${esc(c.name)}</b>
    <a href="${esc(driveUrl(c.id))}" target="_blank" rel="noopener"><button type="button">Drive ↗</button></a>
    <button class="del" data-a="delct" data-f="${esc(c.id)}">🗑</button></div>
    <div class="img"><div class="spin"></div></div>`;
  lb.hidden = false; push('lb');
  try {
    let data = ctCache.get(fileId);
    if (!data) { data = (await api('getContract', { id: it.id, fileId }, 60000)).data; ctCache.set(fileId, data); }
    const box = $('#lightbox .img'); if (box) box.innerHTML = `<img alt="Contrat" src="${data}">`;
  } catch (e) {
    const box = $('#lightbox .img'); if (box) box.innerHTML = `<p style="color:#fff;padding:20px;text-align:center">${esc(errMsg(e))}</p>`;
  }
}

async function deleteContract(fileId) {
  if (!form || !form.item) return;
  if (!confirm('Supprimer cette page du contrat ?')) return;
  const done = busy('Suppression…');
  try {
    const r = await api('removeContract', { id: form.item.id, fileId });
    form.item = normItem(r.item); upsert(r.item); ctCache.delete(fileId);
    done(); closeLayer('lb'); renderContracts(); toast('Page supprimée');
  } catch (e) { done(); if (!handleAuth(e)) toast(errMsg(e), true); }
}

/* ---------- export Excel ---------- */
async function exportMonth(y, m) {
  if (typeof XLSX === 'undefined') { toast('Module Excel indisponible.', true); return; }
  const done = busy('Préparation du fichier Excel…');
  try { await refreshQuiet(); } catch (e) { /* on exporte avec les données en mémoire */ }
  done();
  const mk = `${y}-${pad(m + 1)}`;
  const rows = st.items.filter((i) => i.date.startsWith(mk)).sort(cmp);
  if (!rows.length) { toast('Aucun shooting ce mois-ci.', true); return; }
  const head = ['Nom', 'Prénom', 'Date', 'Heure', 'Durée', 'Prix (DT)', 'Contrat', 'Paiement', 'Statut'];
  const aoa = [head].concat(rows.map((i) => [
    i.nom, i.prenom, fmtFR(i.date), i.heure, fmtDur(i.duree),
    i.prix === '' ? '' : Number(i.prix),
    i.contrats.length ? `Oui (${i.contrats.length})` : 'Non',
    i.paiement, i.statut,
  ]));
  const act = rows.filter(active);
  const total = act.reduce((s, i) => s + (Number(i.prix) || 0), 0);
  aoa.push([]);
  aoa.push(['TOTAL (hors annulés)', '', '', '', '', total, '', '', '']);
  aoa.push([`Nombre de shootings (hors annulés) : ${act.length}`]);
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  rows.forEach((i, k) => {
    if (!i.contrats.length) return;
    const addr = XLSX.utils.encode_cell({ r: k + 1, c: 6 });
    if (ws[addr]) ws[addr].l = { Target: driveUrl(i.contrats[0].id), Tooltip: 'Ouvrir le contrat dans Google Drive' };
  });
  ws['!cols'] = [{ wch: 20 }, { wch: 16 }, { wch: 12 }, { wch: 8 }, { wch: 9 }, { wch: 11 }, { wch: 11 }, { wch: 11 }, { wch: 10 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, `${MONTHS[m][0].toUpperCase()}${MONTHS[m].slice(1)} ${y}`);
  XLSX.writeFile(wb, `Shootings_${mk}.xlsx`);
  toast('Fichier Excel téléchargé ✓');
}
async function refreshQuiet() {
  try {
    const r = await api('list', null, 15000);
    st.items = r.items.map(normItem); saveCache();
    st.sync = new Date().toISOString(); lsSet(KEY.sync, st.sync);
  } catch (e) { if (e.message === 'AUTH') throw e; }
}

/* ---------- accès ---------- */
async function unlock() {
  const code = ($('#code') || {}).value || '';
  if (!code.trim()) return;
  st.token = code.trim();
  const done = busy('Connexion…');
  try {
    st.info = await api('ping');
    lsSet(KEY.token, st.token);
    done();
    await refresh();
    render();
  } catch (e) {
    done(); st.token = '';
    $('#view').innerHTML = lockHTML(errMsg(e));
  }
}
function logout(authFailed) {
  st.token = ''; lsDel(KEY.token);
  $('#view').innerHTML = lockHTML(authFailed ? 'Code d\'accès incorrect ou modifié.' : '');
  $('#tabs').hidden = true;
}

/* ---------- événements ---------- */
const actions = {
  tab(el) { st.tab = el.dataset.t; if (st.tab === 'month' && st.day) { closeLayer('day'); return; } render(); },
  prevM() { st.m--; if (st.m < 0) { st.m = 11; st.y--; } render(); },
  nextM() { st.m++; if (st.m > 11) { st.m = 0; st.y++; } render(); },
  today() { const d = new Date(); st.y = d.getFullYear(); st.m = d.getMonth(); render(); },
  day(el) { st.day = el.dataset.d; push('day'); render(); $('#view').scrollTop = 0; },
  back() { closeLayer('day'); },
  new(el) { openForm(null, el.dataset.d); },
  open(el) { const it = st.items.find((x) => x.id === el.dataset.id); if (it) openForm(it); },
  closeForm() { closeLayer('form'); },
  save() { saveForm(); },
  del() { deleteItem(); },
  viewct(el) { viewContract(el.dataset.f); },
  closeLb() { closeLayer('lb'); },
  delct(el) { deleteContract(el.dataset.f); },
  rmpending(el) { form.pending.splice(Number(el.dataset.i), 1); renderContracts(); },
  xl(el) { exportMonth(Number(el.dataset.y), Number(el.dataset.m)); },
  expPrev() { st.expYear--; render(); },
  expNext() { st.expYear++; render(); },
  refresh() { refresh(true); },
  install() { const e = st.installEvt; if (!e) return; e.prompt(); e.userChoice.finally(() => { st.installEvt = null; render(); }); },
  logout() { if (confirm('Changer le code d\'accès sur cet appareil ?')) logout(false); },
  unlock() { unlock(); },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-a]');
  if (el && actions[el.dataset.a]) { e.preventDefault(); actions[el.dataset.a](el); return; }
  const tab = e.target.closest('#tabs button');
  if (tab) actions.tab(tab);
});
document.addEventListener('input', (e) => {
  if (e.target.closest('#sheet') && /^f_(date|heure|duree)$/.test(e.target.id)) updateAvail();
});
document.addEventListener('change', (e) => {
  if (e.target.closest('#sheet') && /^f_(date|heure|duree)$/.test(e.target.id)) updateAvail();
  if (e.target.id === 'f_cam' || e.target.id === 'f_gal') { addPhotos(e.target.files); e.target.value = ''; }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'code') unlock(); });
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); st.installEvt = e; if (st.tab === 'settings') render(); });

/* ---------- démarrage ---------- */
setOffline(!navigator.onLine);
render();
if (st.token) {
  refresh();
  api('ping').then((i) => { st.info = i; if (st.tab === 'settings') render(); }).catch(() => {});
}
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
}
})();
