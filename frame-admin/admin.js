// Photo frame admin. Saves photos, captions.json and settings.json to the private frame-photos repo
// through the GitHub API, with a fine-grained token kept in this browser's localStorage.
// Format: see pi-frame/README.md. Every change is one commit, made on top of the latest version of the repo
// (if something else changed it meanwhile, the change is re-applied to the new version and retried).
'use strict';
{
const OWNER = 'kackle1998', REPO = 'frame-photos', BRANCH = 'main';
const API = `https://api.github.com/repos/${OWNER}/${REPO}`;
const TOKEN_KEY = 'frame.admin.token';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

let token = localStorage.getItem(TOKEN_KEY) || '';
let photos = [];                                  // entries of captions.json, in play order
let settings = {seconds: 20, showNewNext: true};
let editing = null, flashId = null;
const src = new Map();                            // file -> blob URL of the photo (null while loading)

// ---- GitHub API ----
class GhError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
async function gh(path, {method = 'GET', body, as = 'json'} = {}) {
  const headers = {Authorization: `Bearer ${token}`, Accept: as === 'json' ? 'application/vnd.github+json' : 'application/vnd.github.raw+json'};
  if (body) headers['Content-Type'] = 'application/json';
  const r = await fetch(API + path, {method, headers, cache: 'no-store', body: body ? JSON.stringify(body) : undefined});
  if (!r.ok) { let m = ''; try { m = (await r.json()).message; } catch (e) {} throw new GhError(r.status, m || r.statusText); }
  return as === 'blob' ? r.blob() : as === 'text' ? r.text() : r.json();
}
const head = async () => (await gh(`/git/ref/heads/${BRANCH}`)).object.sha;
async function readJson(path, ref, fallback) {
  try { return JSON.parse(await gh(`/contents/${path}?ref=${ref}`, {as: 'text'})); }
  catch (e) { if (e.status === 404) return fallback; throw e; }
}
async function readState(ref) {
  const [c, s] = await Promise.all([readJson('captions.json', ref, []), readJson('settings.json', ref, {})]);
  return {captions: Array.isArray(c) ? c : [], settings: {seconds: Number(s.seconds) || 20, showNewNext: s.showNewNext !== false}, remove: []};
}
function b64text(s) { const b = new TextEncoder().encode(s); let x = ''; for (let i = 0; i < b.length; i += 0x8000) x += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(x); }
const b64blob = (blob) => new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = fail; r.readAsDataURL(blob); });
const putBlob = async (content) => (await gh('/git/blobs', {method: 'POST', body: {content, encoding: 'base64'}})).sha;

// save(message, op, add): op(state) changes the latest captions/settings (return false: nothing to do);
// add = {path: Blob} files to add. Saves run one at a time.
let chain = Promise.resolve(), pending = 0;
function save(message, op, add = {}) {
  pending++; status();
  const run = async () => {
    const added = {};
    for (const [path, blob] of Object.entries(add)) added[path] = await putBlob(await b64blob(blob));
    for (let attempt = 0; ; attempt++) {
      const parent = await head();
      const [commit, st] = await Promise.all([gh(`/git/commits/${parent}`), readState(parent)]);
      if (op(st) === false) { apply(st); return; }
      const tree = [
        ...Object.entries(added).map(([path, sha]) => ({path, mode: '100644', type: 'blob', sha})),
        ...st.remove.map((path) => ({path, mode: '100644', type: 'blob', sha: null})),
        {path: 'captions.json', mode: '100644', type: 'blob', sha: await putBlob(b64text(JSON.stringify(st.captions, null, 1) + '\n'))},
        {path: 'settings.json', mode: '100644', type: 'blob', sha: await putBlob(b64text(JSON.stringify(st.settings) + '\n'))},
      ];
      const t = await gh('/git/trees', {method: 'POST', body: {base_tree: commit.tree.sha, tree}});
      const c = await gh('/git/commits', {method: 'POST', body: {message, tree: t.sha, parents: [parent]}});
      try { await gh(`/git/refs/heads/${BRANCH}`, {method: 'PATCH', body: {sha: c.sha, force: false}}); apply(st); return; }
      catch (e) { if (e.status === 422 && attempt < 4) continue; throw e; }
    }
  };
  const p = chain.then(run).catch(failed).finally(() => { pending--; status(); });
  chain = p;
  return p;
}
function failed(e) {
  if (e.status === 401) { toast('GitHub no longer accepts the token. Connect again.'); showConnect('The token was rejected. It may have expired.'); return; }
  toast(`Couldn't save: ${e.message || 'no connection'}. Nothing was changed.`);
  refresh().catch(() => {});
}
function status() {
  const c = $('#conn');
  c.className = 'tag ' + (token ? 'ok' : 'bad');
  c.textContent = !token ? 'Not connected' : pending ? 'Saving…' : 'Connected';
}

function apply(st) {
  photos = st.captions.filter((p) => p && p.id && p.file);
  settings = st.settings;
  $('#secs').value = String(settings.seconds);
  if (!$('#secs').value) { const o = document.createElement('option'); o.textContent = settings.seconds; $('#secs').append(o); $('#secs').value = String(settings.seconds); }
  $('#jump').checked = settings.showNewNext;
  render();
}
async function refresh() { apply(await readState(await head())); }

// ---- Connecting ----
function showConnect(msg) {
  $('#connect').hidden = false; $('#app').hidden = true;
  $('#conErr').hidden = !msg; $('#conErr').textContent = msg || '';
  status();
}
async function connect(t) {
  token = t; status();
  try {
    await refresh();
  } catch (e) {
    const msg = e.status === 401 ? 'GitHub did not accept that token. Check you copied all of it.'
      : e.status === 404 ? `The token can't see ${OWNER}/${REPO}. Give it access to that repo.`
      : e.status === 409 ? `${OWNER}/${REPO} is empty. Add a README on GitHub first.`
      : `Couldn't reach GitHub (${e.message}).`;
    token = ''; showConnect(msg); return false;
  }
  localStorage.setItem(TOKEN_KEY, token);
  $('#connect').hidden = true; $('#app').hidden = false; status();
  return true;
}
$('#connectBtn').addEventListener('click', async () => {
  const t = $('#token').value.trim(); if (!t) { showConnect('Paste the token first.'); return; }
  $('#connectBtn').disabled = true;
  if (await connect(t)) { $('#token').value = ''; toast('Connected'); }
  $('#connectBtn').disabled = false;
});
$('#disconnect').addEventListener('click', () => { localStorage.removeItem(TOKEN_KEY); token = ''; photos = []; render(); showConnect(); toast('Disconnected. The token was removed from this device.'); });

// ---- Dates ----
const fmt = new Intl.DateTimeFormat('en-US', {weekday:'short', month:'short', day:'numeric', year:'numeric', hour:'numeric', minute:'2-digit'});
function nice(d) { // d is a wall-clock string, shown exactly as stored
  if (!d) return '';
  const [y,m,day,h,mi] = d.split(/[-T:]/).map(Number);
  return fmt.format(new Date(y, m-1, day, h, mi)).replace(/, (\d{1,2}:)/, ' · $1');
}
function israelNow(ms) { // any timestamp -> Israel wall-clock string
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Jerusalem', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'}).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
const round4 = (x) => Math.round(x * 1e4) / 1e4;
const hasPin = (p) => typeof p.lat === 'number' && typeof p.lon === 'number';

function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3200); }

// ---- Photos from the private repo (fetched with the token, shown from blob URLs) ----
const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { io.unobserve(e.target); fetchPhoto(e.target.dataset.file); } }), {rootMargin: '400px'});
async function fetchPhoto(file) {
  if (src.has(file)) return;
  src.set(file, null);
  try {
    const url = URL.createObjectURL(await gh(`/contents/${file.split('/').map(encodeURIComponent).join('/')}?ref=${BRANCH}`, {as: 'blob'}));
    src.set(file, url);
    document.querySelectorAll('.thumb').forEach((el) => { if (el.dataset.file === file) el.style.backgroundImage = `url("${url}")`; });
    if (editing && editing.file === file) preview();
  } catch (e) { src.delete(file); }
}
const bgOf = (p) => src.get(p.file) ? `url("${src.get(p.file)}")` : 'none';

// ---- List ----
function render() {
  const shown = photos.filter((p) => !p.hidden).length;
  $('#count').textContent = `${photos.length} photos${photos.length - shown ? ` · ${photos.length - shown} hidden` : ''}`;
  $('#list').innerHTML = photos.map((p, i) => {
    const text = [p.loc, p.desc].filter(Boolean).join(' · ');
    const badges = (p.hidden ? '<span class="badge">Hidden</span>' : '') + (p.noExif ? '<span class="badge warn">Check date</span>' : '')
      + (hasPin(p) ? `<span class="badge" title="${p.lat}, ${p.lon}"><svg aria-hidden="true" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>On map</span>` : '<span class="badge muted">No location</span>');
    return `<li class="row${p.hidden ? ' hidden' : ''}${p.id === flashId ? ' flash' : ''}">
      <button class="thumb" type="button" data-open="${esc(p.id)}" data-file="${esc(p.file)}" style="background-color:#1b1b1d" aria-label="Edit photo ${i + 1}"></button>
      <button class="meta" type="button" data-open="${esc(p.id)}"><b>${esc(nice(p.date))}</b><span>${text ? esc(text) : 'No caption · date only'}</span><span class="badges">${badges}</span></button>
      <div class="moves">
        <button class="icon" type="button" data-up="${esc(p.id)}" aria-label="Move earlier" ${i === 0 ? 'disabled' : ''}><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 15l6-6 6 6"/></svg></button>
        <button class="icon" type="button" data-down="${esc(p.id)}" aria-label="Move later" ${i === photos.length - 1 ? 'disabled' : ''}><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg></button>
      </div></li>`;
  }).join('') || '<li class="hint">No photos yet. Add some above.</li>';
  document.querySelectorAll('.thumb').forEach((el) => {
    const u = src.get(el.dataset.file);
    if (u) el.style.backgroundImage = `url("${u}")`; else io.observe(el);
  });
}

// Moving is instant on the page; the new order is saved a moment after the last tap.
let orderTimer = null;
function move(id, how) {
  const i = photos.findIndex((p) => p.id === id); if (i < 0) return;
  const [p] = photos.splice(i, 1);
  photos.splice(how === 'up' ? Math.max(0, i - 1) : Math.min(photos.length, i + 1), 0, p);
  flashId = id; render();
  clearTimeout(orderTimer);
  orderTimer = setTimeout(() => {
    const order = photos.map((q) => q.id);
    save('Reorder photos', (st) => {
      const rank = new Map(order.map((x, k) => [x, k]));
      st.captions.sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9));
    });
  }, 1500);
}
function insertByDate(list, p) { // before the first photo taken later
  const i = list.findIndex((q) => q.date > p.date);
  list.splice(i < 0 ? list.length : i, 0, p);
}

// ---- Editor ----
const dlg = $('#dlg');
function openEditor(id) {
  editing = photos.find((p) => p.id === id); if (!editing) return;
  $('#fDate').value = editing.date; $('#fLoc').value = editing.loc || ''; $('#fDesc').value = editing.desc || '';
  $('#dateWarn').hidden = !editing.noExif;
  $('#hide').textContent = editing.hidden ? 'Show on frame' : 'Hide';
  pin = hasPin(editing) ? {lat: editing.lat, lon: editing.lon} : null;
  disarm(); preview(); fetchPhoto(editing.file);
  dlg.showModal ? dlg.showModal() : dlg.setAttribute('open', '');
  showPin(true);
}

// ---- Map pin in the editor (MapLibre, a copy kept in vendor/, loaded when the editor first opens) ----
// The pin is a draft until Save, like the other fields.
const MAPLIBRE = 'vendor/maplibre-gl';
const ISRAEL = [[34.2, 29.4], [35.9, 33.4]]; // [lon, lat] south-west, north-east
let pin = null, map = null, marker = null, mapLoading = null;
function loadMapLibre() {
  if (mapLoading) return mapLoading;
  mapLoading = new Promise((ok, fail) => {
    const css = Object.assign(document.createElement('link'), {rel: 'stylesheet', href: MAPLIBRE + '.css', integrity: 'sha384-MinO0mNliZ3vwppuPOUnGa+iq619pfMhLVUXfC4LHwSCvF9H+6P/KO4Q7qBOYV5V'});
    const js = Object.assign(document.createElement('script'), {src: MAPLIBRE + '.js', integrity: 'sha384-SYKAG6cglRMN0RVvhNeBY0r3FYKNOJtznwA0v7B5Vp9tr31xAHsZC0DqkQ/pZDmj'});
    js.onload = () => ok(window.maplibregl); js.onerror = fail;
    document.head.append(css, js);
  }).then((ml) => {
    map = new ml.Map({container: 'map', style: 'https://tiles.openfreemap.org/styles/liberty', bounds: ISRAEL, fitBoundsOptions: {padding: 16}, attributionControl: {compact: true}, dragRotate: false, pitchWithRotate: false});
    map.touchZoomRotate.disableRotation();
    map.addControl(new ml.NavigationControl({showCompass: false}), 'top-right');
    marker = new ml.Marker({draggable: true, color: '#2d5a5e'});
    marker.on('dragend', () => { const l = marker.getLngLat(); setPin(l.lat, l.lng); });
    map.on('click', (e) => setPin(e.lngLat.lat, e.lngLat.lng));
    $('#mapMsg').remove();
    return map;
  }).catch(() => { mapLoading = null; $('#mapMsg').textContent = 'The map could not load. Check the connection and open the photo again.'; });
  return mapLoading;
}
function setPin(lat, lon) {
  lon = ((lon + 540) % 360) - 180; // wrap if the map was panned around the world
  pin = {lat: round4(lat), lon: round4(lon)}; showPin(false);
}
function showPin(fly) { // update the pin text and marker; fly: also move the view (when the editor opens)
  $('#pinText').textContent = pin ? `${pin.lat.toFixed(4)}, ${pin.lon.toFixed(4)}` : 'No location · the frame map shows all of Israel';
  $('#pinClear').hidden = !pin;
  loadMapLibre().then(() => {
    if (!map || !editing) return;
    map.resize();
    if (pin) { marker.setLngLat([pin.lon, pin.lat]).addTo(map); if (fly) map.jumpTo({center: [pin.lon, pin.lat], zoom: 13}); }
    else { marker.remove(); if (fly) map.fitBounds(ISRAEL, {padding: 16, animate: false}); }
  });
}
$('#pinClear').addEventListener('click', () => { pin = null; showPin(false); });
function preview() {
  const f = $('#frame'), loc = $('#fLoc').value.trim(), desc = $('#fDesc').value.trim(), d = $('#fDate').value || editing.date;
  const u = src.get(editing.file);
  f.style.backgroundImage = bgOf(editing);
  const icon = '<svg aria-hidden="true" width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';
  f.innerHTML = `${u ? `<div class="blur"></div><img src="${esc(u)}" alt="">` : ''}<div class="scrim"></div>${editing.hidden ? '<span class="hid">Hidden from frame</span>' : ''}
    <div class="cap">${desc ? `<p class="d">${esc(desc)}</p>` : ''}<div class="m">${loc ? `<span style="display:flex;align-items:center;gap:.6em">${icon}${esc(loc)}</span><i></i>` : ''}<span>${esc(nice(d))}</span></div></div>`;
  const img = f.querySelector('img');
  if (img) { const fit = () => img.classList.toggle('fill', img.naturalWidth >= img.naturalHeight); img.complete ? fit() : img.addEventListener('load', fit); }
  f.setAttribute('aria-label', `Preview: ${[desc, loc, nice(d)].filter(Boolean).join(', ')}`);
}
function closeEditor() { dlg.close ? dlg.close() : dlg.removeAttribute('open'); editing = null; render(); }
function disarm() { const b = $('#del'); b.classList.remove('armed'); b.textContent = 'Delete'; }

// Edit one photo locally (so the page updates at once) and in the repo.
function change(id, message, fn) {
  const local = photos.find((p) => p.id === id); if (local) fn(local);
  flashId = id; render();
  save(message, (st) => { const p = st.captions.find((q) => q.id === id); if (!p) return false; fn(p); })
    .then(() => toast('Saved · on the frame within a minute'));
}
$('#form').addEventListener('submit', (e) => {
  e.preventDefault(); if (!editing) return;
  const d = $('#fDate').value, loc = $('#fLoc').value.trim(), desc = $('#fDesc').value.trim(), at = pin;
  const id = editing.id;
  closeEditor();
  change(id, 'Edit caption', (p) => {
    if (d && d !== p.date) { p.date = d; p.noExif = false; }
    p.loc = loc; p.desc = desc; p.lat = at ? at.lat : null; p.lon = at ? at.lon : null;
  });
});
['#fDate', '#fLoc', '#fDesc'].forEach((s) => $(s).addEventListener('input', preview));
$('#close').addEventListener('click', closeEditor);
$('#hide').addEventListener('click', () => {
  const id = editing.id, to = !editing.hidden;
  closeEditor();
  change(id, to ? 'Hide photo' : 'Show photo', (p) => { p.hidden = to; });
});
$('#del').addEventListener('click', () => {
  const b = $('#del');
  if (!b.classList.contains('armed')) { b.classList.add('armed'); b.textContent = 'Tap again to delete'; setTimeout(disarm, 4000); return; }
  const id = editing.id;
  photos = photos.filter((p) => p.id !== id); closeEditor();
  save('Delete photo', (st) => {
    const p = st.captions.find((q) => q.id === id); if (!p) return false;
    st.captions = st.captions.filter((q) => q.id !== id); st.remove.push(p.file);
  }).then(() => toast('Photo deleted · it can be restored from GitHub history'));
});

$('#list').addEventListener('click', (e) => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.open) openEditor(t.dataset.open);
  else if (t.dataset.up) move(t.dataset.up, 'up');
  else if (t.dataset.down) move(t.dataset.down, 'down');
});
$('#sortBtn').addEventListener('click', () => {
  photos.sort((a, b) => a.date.localeCompare(b.date)); flashId = null; render();
  save('Sort photos by date', (st) => { st.captions.sort((a, b) => a.date.localeCompare(b.date)); }).then(() => toast('Sorted oldest to newest'));
});
$('#secs').addEventListener('change', (e) => {
  const n = Number(e.target.value);
  save('Change seconds per photo', (st) => { st.settings.seconds = n; }).then(() => toast(`Each photo shows for ${n} seconds`));
});
$('#jump').addEventListener('change', (e) => {
  const on = e.target.checked;
  save('Change new-photo setting', (st) => { st.settings.showNewNext = on; }).then(() => toast(on ? 'New photos will show next' : 'New photos wait for their turn'));
});

// ---- Upload: read EXIF date and GPS, then shrink to 1600px (re-encoding drops GPS and all other metadata) ----
// Returns {date, lat, lon}; any of them null when the photo does not have it.
async function readExif(file) {
  const out = {date: null, lat: null, lon: null};
  try {
    const v = new DataView(await file.slice(0, 256 * 1024).arrayBuffer());
    if (v.getUint16(0) !== 0xFFD8) return out;
    let o = 2;
    while (o < v.byteLength - 4) {
      const m = v.getUint16(o), len = v.getUint16(o + 2);
      if (m === 0xFFE1 && v.getUint32(o + 4) === 0x45786966) {
        const t = o + 10, le = v.getUint16(t) === 0x4949;
        const u16 = (p) => v.getUint16(p, le), u32 = (p) => v.getUint32(p, le);
        // at: absolute position of the entry's 4-byte value field (short values are stored there inline)
        const readIfd = (ifd) => { const r = {}; const n = u16(t + ifd); for (let i = 0; i < n; i++) { const e = t + ifd + 2 + i * 12; r[u16(e)] = {count: u32(e + 4), off: u32(e + 8), at: e + 8}; } return r; };
        const str = (en) => { let s = ''; for (let i = 0; i < 19; i++) s += String.fromCharCode(v.getUint8(t + en.off + i)); return s; };
        const ifd0 = readIfd(u32(t + 4));
        try {
          const sub = ifd0[0x8769] ? readIfd(ifd0[0x8769].off) : {};
          const raw = sub[0x9003] ? str(sub[0x9003]) : ifd0[0x0132] ? str(ifd0[0x0132]) : null; // "YYYY:MM:DD HH:MM:SS"
          const mm = raw && raw.match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d)/);
          if (mm) out.date = `${mm[1]}-${mm[2]}-${mm[3]}T${mm[4]}:${mm[5]}`;
        } catch (e) {}
        try {
          const gps = ifd0[0x8825] ? readIfd(ifd0[0x8825].off) : null;
          // Degrees, minutes, seconds as three RATIONALs (unsigned numerator/denominator pairs)
          const dms = (en) => { if (!en || en.count < 3) return NaN; let deg = 0; for (let i = 0; i < 3; i++) { const n = u32(t + en.off + i * 8), d = u32(t + en.off + i * 8 + 4); if (!d) return NaN; deg += n / d / 60 ** i; } return deg; };
          const ref = (en) => en ? String.fromCharCode(v.getUint8(en.at)).toUpperCase() : ''; // 'N'/'S' or 'E'/'W', stored inline
          if (gps) {
            let lat = dms(gps[0x0002]), lon = dms(gps[0x0004]);
            if (ref(gps[0x0001]) === 'S') lat = -lat;
            if (ref(gps[0x0003]) === 'W') lon = -lon;
            // Some cameras write 0,0 when they have no fix
            if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat || lon)) {
              out.lat = round4(lat); out.lon = round4(lon);
            }
          }
        } catch (e) {}
        return out;
      }
      if ((m & 0xFF00) !== 0xFF00) break;
      o += 2 + len;
    }
  } catch (e) {}
  return out;
}
async function shrink(file) {
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
}
const kb = (n) => n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.round(n / 1e3) + ' KB';
function newId(date) { // e.g. 20261219-1712-a1b2: sortable, unique, never reused
  let id;
  do id = `${date.replace(/-/g, '').replace('T', '-').replace(':', '')}-${crypto.getRandomValues(new Uint16Array(1))[0].toString(16).padStart(4, '0')}`;
  while (photos.some((p) => p.id === id));
  return id;
}

async function addFiles(files) {
  const prog = $('#progress'), note = $('#noGps');
  let ok = 0, noPin = 0;
  note.hidden = true;
  for (const file of files) {
    const li = document.createElement('li'); const name = document.createElement('span'); const st = document.createElement('span');
    name.textContent = file.name; st.textContent = 'Shrinking…'; li.append(name, st); prog.prepend(li);
    try {
      const {date, lat, lon} = await readExif(file);
      const blob = await shrink(file);
      const d = date || israelNow(file.lastModified || Date.now());
      const id = newId(d), path = `photos/${id}.jpg`;
      const p = {id, file: path, date: d, loc: '', desc: '', hidden: false, noExif: !date, lat, lon};
      src.set(path, URL.createObjectURL(blob));
      st.textContent = 'Uploading…';
      await save(`Add photo ${id}`, (s) => { insertByDate(s.captions, {...p}); }, {[path]: blob});
      if (!photos.some((q) => q.id === id)) throw new Error('not saved');
      flashId = id; render(); ok++;
      st.className = 'ok'; st.textContent = `${kb(file.size)} → ${kb(blob.size)}${lat != null ? ' · pinned on map' : ''}${date ? '' : ' · check date'}`;
      if (lat == null) { // the phone removed the location, or the camera never saved one
        noPin++;
        const w = document.createElement('span'); w.className = 'warn'; w.textContent = 'No location';
        const b = document.createElement('button'); b.type = 'button'; b.className = 'btn ghost sm'; b.textContent = 'Add pin';
        b.addEventListener('click', () => openEditor(id));
        const row = document.createElement('div'); row.className = 'nopin'; row.append(w, b); li.append(row);
      }
    } catch (e) {
      st.textContent = 'Could not upload this photo'; st.style.color = 'var(--red)';
    }
  }
  if (noPin) {
    note.querySelector('b').textContent = noPin === 1 ? 'This photo has no location' : `${noPin} photos have no location`;
    note.hidden = false;
  }
  if (ok) toast(noPin ? (ok === 1 ? 'Photo added · no location, tap Add pin' : `${ok} photos added · ${noPin} without a location`)
    : ok === 1 ? 'Photo added · tap it to add a caption' : `${ok} photos added`);
}
$('#file').addEventListener('change', (e) => { const f = [...e.target.files]; e.target.value = ''; if (f.length) addFiles(f); });
const drop = $('#drop');
['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('over')));
drop.addEventListener('drop', (e) => { e.preventDefault(); const f = [...e.dataTransfer.files].filter((x) => x.type.startsWith('image/')); if (f.length) addFiles(f); });

// ---- Background dots, like the portfolio's particles (drawn here, no outside script) ----
const cv = $('#dots'), cx = cv.getContext('2d');
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
let W, H, dots = [];
function size() { const r = devicePixelRatio || 1; W = innerWidth; H = innerHeight; cv.width = W * r; cv.height = H * r; cx.setTransform(r, 0, 0, r, 0, 0); }
function seed() { const n = Math.round(33 * (W * H) / (800 * 800)); dots = Array.from({length: Math.min(n, 60)}, () => ({x: Math.random() * W, y: Math.random() * H, r: 1 + Math.random() * 7, a: .08 + Math.random() * .27, vx: (Math.random() - .5) * 1.2, vy: (Math.random() - .5) * 1.2})); }
function tick() {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches && document.documentElement.dataset.theme !== 'light' || document.documentElement.dataset.theme === 'dark';
  const rgb = dark ? '124,192,185' : '45,90,94';
  cx.clearRect(0, 0, W, H);
  for (const d of dots) {
    if (!still) { d.x += d.vx; d.y += d.vy; if (d.x < d.r || d.x > W - d.r) d.vx *= -1; if (d.y < d.r || d.y > H - d.r) d.vy *= -1; }
    cx.beginPath(); cx.arc(d.x, d.y, d.r, 0, 6.283); cx.fillStyle = `rgba(${rgb},${d.a})`; cx.fill();
  }
  if (!still) requestAnimationFrame(tick);
}
const ro = new ResizeObserver(() => { size(); if (!dots.length) seed(); if (still) tick(); });
ro.observe(document.body);
size(); seed(); tick();

// ---- Start ----
render();
if (token) connect(token); else showConnect();
}
