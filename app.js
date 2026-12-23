import { loadCard, suggest, keepers, ALL_TILES } from './match.js';

const $ = id => document.getElementById(id), SPACES = 14;
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* private browsing: nothing is remembered */ } } };

/* ---------- Tile pictures, drawn from the tile codes ---------- */
const RED = '#c22a1c', GREEN = '#17794a', BLUE = '#1c4f9c', INK = '#1b2422';
const NAMES = { N: 'North', E: 'East', W: 'West', S: 'South', R: 'Red dragon', G: 'Green dragon', O: 'White dragon (soap)', F: 'Flower', J: 'Joker' }, SUIT = { k: 'Crak', b: 'Bam', d: 'Dot' };
const SHORT = { N: 'North', E: 'East', W: 'West', S: 'South', R: 'Red', G: 'Green', O: 'Soap', F: 'Flower', J: 'Joker' };
const nameOf = c => c.length === 2 ? `${c[0]} ${SUIT[c[1]]}` : NAMES[c];
const AT = { 1: [[1, 1]], 2: [[1, 0], [1, 2]], 3: [[0, 0], [1, 1], [2, 2]], 4: [[0, 0], [2, 0], [0, 2], [2, 2]], 5: [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2]], 6: [[0, 0], [2, 0], [0, 1], [2, 1], [0, 2], [2, 2]], 7: [[0, 0], [1, 0], [2, 0], [1, 1], [0, 2], [1, 2], [2, 2]], 8: [[0, 0], [1, 0], [2, 0], [0, 1], [2, 1], [0, 2], [1, 2], [2, 2]], 9: [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1], [0, 2], [1, 2], [2, 2]] };
const text = (s, x, y, size, fill, more = '') => `<text x="${x}" y="${y}" font-size="${size}" font-weight="800" fill="${fill}" text-anchor="middle" font-family="system-ui,sans-serif" ${more}>${s}</text>`;
function art(c) {
  let g = '';
  if (c.length === 2) {
    const n = Number(c[0]), s = c[1], tint = { k: RED, b: GREEN, d: BLUE }[s];
    g = text(n, 13, 23, 25, tint);
    if (s === 'k') g += text('萬', 32, 68, 38, RED, 'font-family="PingFang TC,Hiragino Sans,Noto Sans CJK TC,serif"');
    else g += AT[n].map(([x, y], i) => { const X = 15 + x * 15, Y = 36 + y * 16, col = i % 3 === 1 ? RED : tint; return s === 'd' ? `<circle cx="${n === 1 ? 32 : X}" cy="${n === 1 ? 50 : Y}" r="${n === 1 ? 17 : 6.3}" fill="none" stroke="${n === 1 ? tint : col}" stroke-width="${n === 1 ? 6 : 3.6}"/>${n === 1 ? `<circle cx="32" cy="50" r="6" fill="${RED}"/>` : ''}` : `<rect x="${(n === 1 ? 30 : X) - (n === 1 ? 5 : 3.5)}" y="${(n === 1 ? 50 : Y) - (n === 1 ? 20 : 6.5)}" width="${n === 1 ? 10 : 7}" height="${n === 1 ? 40 : 13}" rx="3.2" fill="${n === 1 ? tint : col}"/>`; }).join('');
  } else if ('NEWS'.includes(c)) g = text(c, 30, 56, 46, INK);
  else if (c === 'R') g = text('中', 30, 58, 46, RED, 'font-family="PingFang TC,Hiragino Sans,Noto Sans CJK TC,serif"');
  else if (c === 'G') g = text('發', 30, 58, 44, GREEN, 'font-family="PingFang TC,Hiragino Sans,Noto Sans CJK TC,serif"');
  else if (c === 'O') g = `<rect x="13" y="16" width="34" height="48" rx="4" fill="none" stroke="${BLUE}" stroke-width="5"/>`;
  else if (c === 'F') g = [0, 72, 144, 216, 288].map(a => `<ellipse cx="30" cy="21" rx="8.500" ry="12" fill="#e0559a" transform="rotate(${a} 30 34)"/>`).join('') + `<circle cx="30" cy="34" r="6.500" fill="#f4b400"/><path d="M30 54v18M30 66q10-2 12-10M30 70q-10-2-12-10" fill="none" stroke="${GREEN}" stroke-width="4" stroke-linecap="round"/>`;
  else if (c === 'J') g = `<path d="M30 9l6.500 13.500 14.500 2-10.500 10.500 2.500 15L30 43l-13 7 2.500-15L9 24.500l14.500-2z" fill="#7a3fb0"/>` + text('JOKER', 30, 69, 15.5, '#7a3fb0');
  return `<svg viewBox="0 0 60 80" aria-hidden="true">${g}</svg>`;
}

/* ---------- State ---------- */
// rack: 14 places, each null or { c: code, ask: true when the scanner wasn't sure, set: a number shared by the tiles of one called set }
let rack = Array(SPACES).fill(null), show = 0, hands = [], card = null, found = [], editing = 0;
try { const r = JSON.parse(store.get('rack')); if (Array.isArray(r) && r.length === SPACES) rack = r.map(t => t && ALL_TILES.includes(t.c) ? { c: t.c, ask: !!t.ask, ...(t.set ? { set: t.set } : {}) } : null); } catch { /* start empty */ }
const say = t => { $('say').textContent = t; };
const codes = () => rack.map(t => t && t.c);
// Called sets sit at the front of the rack and stay there until Clear. What the player hasn't marked, the app doesn't know about, on purpose.
let choosing = null;   // while marking a called set: the places tapped so far
const loose = () => rack.map(t => t && !t.set ? t.c : null);
const setOf = tiles => { const real = tiles.filter(c => c !== 'J'); return tiles.length > 2 && tiles.length < 7 && real.length && real.every(c => c === real[0]) ? { t: real[0], n: tiles.length, j: tiles.length - real.length } : null; };
const sets = () => [...new Set(rack.map(t => t && t.set).filter(Boolean))].map(id => setOf(rack.filter(t => t && t.set === id).map(t => t.c)));
const front = () => { const id = t => t && t.set || 99, full = rack.filter(Boolean).sort((a, b) => id(a) - id(b)); rack = Array.from({ length: SPACES }, (_, i) => full[i] || null); };

/* ---------- Drawing ---------- */
const mini = (c, cls) => `<span class="tile ${cls}" role="img" aria-label="${nameOf(c)}${cls === 'miss' ? ', needed' : ''}">${art(c)}</span>`;
function draw() {
  const C = codes(), n = C.filter(Boolean).length;
  found = card && n ? suggest(hands, loose(), 2, sets()) : []; if (show > found.length) show = 0;
  const kept = show ? keepers(found[show - 1], loose()) : [], lit = rack.map((t, i) => !choosing && show && t && (t.set || kept[i]));
  const edge = i => rack[i] && rack[i].set ? ` set${i && rack[i - 1] && rack[i - 1].set === rack[i].set && i % 7 ? '' : ' s1'}${rack[i + 1] && rack[i + 1].set === rack[i].set && i % 7 < 6 ? '' : ' s2'}` : '';
  $('rack').innerHTML = rack.map((t, i) => t ? `<li class="${edge(i)}"><button class="tile${lit[i] ? ' lit' : ''}${t.ask ? ' ask' : ''}${choosing && choosing.has(i) ? ' pick1' : ''}" data-i="${i}"${choosing ? ` aria-pressed="${choosing.has(i)}"${t.set ? ' disabled' : ''}` : ''} aria-label="${nameOf(t.c)}${t.set ? ', called' : ''}${t.ask ? ', not sure, tap to check' : ''}${lit[i] ? ', keep' : ''}">${art(t.c)}</button></li>` : `<li><button class="tile none" data-i="${i}" aria-label="Add a tile"${choosing ? ' disabled' : ''}>+</button></li>`).join('');
  $('acts').hidden = !!choosing; $('acts2').hidden = !choosing; $('called').hidden = !!choosing || loose().filter(Boolean).length < 3; $('done').disabled = !(choosing && setOf([...choosing].map(i => rack[i].c)));
  $('out').hidden = !found.length || !!choosing; $('clear').disabled = !n;
  $('bulb').className = show ? 'on' : '';
  $('bulbt').textContent = !show ? 'Suggest a hand' : show < found.length ? `Suggestion ${show}. Tap for another.` : `Suggestion ${show}. Tap to turn off.`; $('bulb').setAttribute('aria-pressed', !!show);
  $('hands').innerHTML = found.filter((_, k) => k === show - 1).map(s => {
    const away = 14 - s.score, bar = Array.from({ length: 14 }, (_, i) => `<i${i < s.score ? ' class="y"' : ''}></i>`).join('');
    const groups = s.exact.map(([t, c], g) => `<span class="grp">${Array.from({ length: c }, (_, i) => i < s.got[g] ? mini(t, 'lit') : i < s.got[g] + s.jok[g] ? mini('J', 'lit') : mini(t, 'miss')).join('')}</span>`).join('');
    return `<div class="hand"><span class="top"><b></b><span class="far">${away ? `${s.score} of 14` : 'Mah jongg!'}</span></span><span class="bar" aria-hidden="true">${bar}</span><span class="groups">${groups}</span><p>${s.hand.points} points. ${s.hand.closed ? 'Concealed: you can only call the last tile.' : 'You can call discards for groups of three or more.'} ${away ? s.stuck ? `Jokers can't stand in for ${s.stuck} of the ${away} tiles you still need.` : 'Jokers can stand in for any tile you still need.' : ''}</p></div>`;
  }).join('');
  if (show) document.querySelector('.hand b').textContent = found[show - 1].hand.name;
  const more = show ? found[0].tied - found.filter(s => s.reach === found[0].reach).length : 0;
  $('foot').textContent = (more > 0 ? `${more} more ${more === 1 ? 'approach is' : 'approaches are'} just as close as the first one. ` : '') + (card && card.practice ? 'This is the practice card: one real hand and three made-up ones.' : '');
  store.set('rack', JSON.stringify(rack));
}
function check() {   // the message under the rack
  if (choosing) return say(choosing.size > 2 && $('done').disabled ? 'A called set is three or more of the same tile. Jokers count.' : 'Tap the tiles you called, jokers included. Then tap Done.');
  const C = codes().filter(Boolean), ask = rack.filter(t => t && t.ask).length, n = {}; C.forEach(c => { n[c] = (n[c] || 0) + 1; });
  const over = Object.keys(n).find(c => n[c] > (c === 'F' || c === 'J' ? 8 : 4) + (c === 'J' ? 2 : 0));
  say(!C.length ? 'Take a photo of your tiles, or tap a space to add one.' : over ? `There are ${n[over]} of the ${nameOf(over)}, which is too many. Tap one to fix it.` : ask ? `Check the ${ask === 1 ? 'tile' : `${ask} tiles`} marked with a question mark.` : C.length < 13 ? `${C.length} tile${C.length === 1 ? '' : 's'} so far. Tap a space to add more.` : card && !found.length ? 'No hand on the card can use what you called. Tap a called tile if it was marked by mistake.' : 'Tap any tile to change it.');
}
const update = () => { draw(); check(); };

/* ---------- Changing a tile ---------- */
const pickTile = (c, big) => `<${big ? 'div' : 'button class="tile" data-c="' + c + '" aria-label="' + nameOf(c) + '"'}>${big ? `<button class="tile" data-c="${c}" aria-label="${nameOf(c)}">${art(c)}</button><span>${SHORT[c]}</span>` : art(c)}</${big ? 'div' : 'button'}>`;
$('picks').innerHTML = ['b', 'k', 'd'].map(s => `<div class="pick">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => pickTile(n + s)).join('')}</div>`).join('') + `<div class="pick big">${['N', 'E', 'W', 'S', 'F', 'R', 'G', 'O', 'J'].map(c => pickTile(c, true)).join('')}</div><p class="tip">On the Willow set, the purple lion is Red, the green lion is Green, the blue frame is Soap and the peacock is 1 Bam.</p>`;
function edit(i) {
  if (choosing) { if (rack[i] && !rack[i].set) { choosing.has(i) ? choosing.delete(i) : choosing.add(i); update(); $('rack').querySelector(`[data-i="${i}"]`).focus({ preventScroll: true }); } return; }
  editing = i; const t = rack[i]; $('edt').textContent = t ? (t.ask ? 'Check this tile' : 'Change this tile') : 'Add a tile';
  $('yes').hidden = !(t && t.ask); if (t) $('yes').textContent = `Yes, it's ${nameOf(t.c)}`; $('drop').hidden = !t || !!t.set; $('uncall').hidden = $('uncallp').hidden = !(t && t.set); $('picks').hidden = !!(t && t.set); if (t && t.set) $('edt').textContent = 'You called this set';
  document.querySelectorAll('#picks .tile').forEach(b => b.classList.toggle('now', !!t && b.dataset.c === t.c)); $('ed').showModal();
}
const put = t => { rack[editing] = t; $('ed').close(); update(); };
$('rack').addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (b) edit(Number(b.dataset.i)); });
$('picks').addEventListener('click', e => { const b = e.target.closest('[data-c]'); if (b) put({ c: b.dataset.c, ask: false }); });
$('yes').addEventListener('click', () => put({ ...rack[editing], ask: false })); $('drop').addEventListener('click', () => put(null)); $('x').addEventListener('click', () => $('ed').close());
$('ed').addEventListener('click', e => { if (e.target === $('ed')) $('ed').close(); });
$('called').addEventListener('click', () => { choosing = new Set(); settle(); update(); });
$('cancel').addEventListener('click', () => { choosing = null; update(); });
$('done').addEventListener('click', () => { const id = Math.max(0, ...rack.map(t => t && t.set || 0)) + 1; choosing.forEach(i => { rack[i] = { c: rack[i].c, ask: false, set: id }; }); choosing = null; show = 0; front(); update(); });
$('uncall').addEventListener('click', () => { const id = rack[editing].set; rack = rack.map(t => t && t.set === id ? { c: t.c, ask: false } : t); show = 0; front(); $('ed').close(); update(); });
let undo = null;
$('clear').addEventListener('click', () => { if (undo) { rack = undo; undo = null; $('clear').textContent = 'Clear'; return update(); } undo = rack; rack = Array(SPACES).fill(null); update(); $('clear').disabled = false; $('clear').textContent = 'Undo'; });
const settle = () => { undo = null; $('clear').textContent = 'Clear'; };
$('picks').addEventListener('click', settle);
$('bulb').addEventListener('click', () => { show = show >= found.length ? 0 : show + 1; draw(); });

/* ---------- The card ---------- */
// card.enc is locked. The key is the part after #k= in the family link, and this phone remembers it. Without a card.enc, a private copy can use an unlocked card.json, and failing that the practice card loads.
const from64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
async function openCard() {
  const r = await fetch('./card.enc').catch(() => null);
  if (!r || !r.ok) { const p = await fetch('./card.json').catch(() => null); return p && p.ok ? p.json() : (await fetch('./practice.json')).json(); }
  const k = (location.hash.match(/k=([\w-]+)/) || [])[1] || store.get('key'); if (!k) throw new Error('no key');
  const b = new Uint8Array(await r.arrayBuffer()), key = await crypto.subtle.importKey('raw', from64(k), 'AES-GCM', false, ['decrypt']);
  const t = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, key, b.slice(12)); store.set('key', k); return JSON.parse(new TextDecoder().decode(t));
}

/* ---------- The scanner ---------- */
const BIG = [['ort.wasm', 14848852, '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d'], ['finder.onnx', 3077041, '321f6f84f8ae510be5b06da2ecc314edc72942e6dfe7a05da15acf118c0db18f'], ['namer.onnx', 1661531, 'c860e8d6554eaf8b5142135eb18d006d87480cc45fc2d30308ad58b381ca599c'], ['willow.set', 1117258, '64da2b706aedc64196f57ff3a8ec407632d2d7925f298e12f479464e827647e4']], TOTAL = BIG.reduce((s, f) => s + f[1], 0), KEEP = 'hand-helper-scanner-2';
const hex = async b => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('');
let got = 0, reader = null, set = null;
async function big([file, size, sum]) {   // from this phone if it has it, else from the web, and kept for next time
  let box = null; try { box = await caches.open(KEEP); } catch { /* not allowed here */ }
  const hit = box && await box.match('./' + file).catch(() => null); let b;
  if (hit) { b = await hit.arrayBuffer(); got += size; }
  else {
    const pull = async zip => {
      let r = await fetch('./' + file + (zip ? '.gz' : '')); if (!r.ok) throw new Error(`${file} (${r.status})`);
      if (zip) r = new Response(r.body.pipeThrough(new DecompressionStream('gzip')));
      const parts = [], rd = r.body.getReader(); let n = 0; for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; got += value.length; $('load').value = got / TOTAL; }
      if (zip && n !== size) { got -= n; throw new Error(file + ' did not unzip'); }
      return new Blob(parts).arrayBuffer();
    };
    // The biggest file has a zipped copy, a quarter of the size. If a phone can't unzip it, get the plain one.
    b = file.endsWith('.wasm') && 'DecompressionStream' in self ? await pull(true).catch(() => pull(false)) : await pull(false);
  }
  if (b.byteLength !== size || (sum && await hex(b) !== sum)) { if (box) await box.delete('./' + file).catch(() => {}); throw new Error(file + ' is damaged'); }
  if (box && !hit) await box.put('./' + file, new Response(b.slice(0))).catch(() => {});
  $('load').value = got / TOTAL; return b;
}
// What the scanner remembers of the Willow set: a count, a scale, then a tile number and 1024 small whole numbers for each memory
function openSet(b) {
  const d = new DataView(b), n = d.getUint32(0, true), k = d.getFloat32(4, true), y = [...new Uint8Array(b, 8, n)], q = new Int8Array(b, 8 + n);
  return { y, f: Float32Array.from(q, v => v * k) };
}
// The remembered tile an unsure one looks most like
function nearest(t, codes) {
  let best = -1, code = t.guess; const FP = 1024;
  set.y.forEach((y, i) => { let v = 0; for (let c = 0; c < 5; c++) for (let d = 0; d < FP; d++) v += t.e[c * FP + d] * set.f[i * FP + d]; if (v > best) { best = v; code = codes[y]; } });
  return code;
}
async function start() {
  got = 0; const [ort, { createReader }, [wasm, finder, namer, tiles]] = await Promise.all([import('./ort.mjs'), import('./reader.js'), Promise.all(BIG.map(big))]);
  ort.env.wasm.numThreads = 1; ort.env.wasm.wasmBinary = wasm; set = openSet(tiles); return createReader({ ort, finder, namer, version: '1' });
}
const ready = () => reader ||= start().catch(e => { reader = null; throw e; });
async function scan(file) {
  $('shoot').classList.add('busy');
  try {
    $('load').hidden = false; say('Getting the scanner ready. This is slow only the first time.'); const r = await ready(); $('load').hidden = true;
    say('Reading your tiles…'); await new Promise(f => setTimeout(f, 60));
    const img = await createImageBitmap(file), seen = await r.read(img, set); img.close();
    // Someone else's tiles, or a screenshot: read those without the Willow set in mind if that names more of them
    const plain = r.decide(seen.tiles, null).tiles, named = T => T.filter(t => t.code).length, ours = named(seen.tiles) >= named(plain);
    const tiles = ours ? seen.tiles.map(t => t.code ? t : { ...t, guess: nearest(t, r.CODES) }) : plain;
    if (!tiles.length) return say("I couldn't find any tiles. Get closer, fill the photo with the rack and try again.");
    // Called sets stay. If the photo shows them as well, those tiles aren't counted twice.
    const down = rack.filter(t => t && t.set), room = SPACES - down.length, seenNow = tiles.map(t => ({ c: t.code || t.guess, ask: !t.code }));
    if (seenNow.length > room) { const rest = [...seenNow]; if (down.every(d => { const i = rest.findIndex(t => t.c === d.c); if (i < 0) return false; rest.splice(i, 1); return true; })) seenNow.splice(0, seenNow.length, ...rest); }
    settle(); rack = [...down, ...Array.from({ length: room }, (_, i) => seenNow[i] || null)]; show = 0; update();
    if (seenNow.length > room) say(`I found ${tiles.length} tiles and kept the first ${room}. Photograph only your own rack.`);
    else if (seenNow.length < room - 1) say(`I found ${tiles.length} tile${tiles.length === 1 ? '' : 's'}. Tap a space to add any I missed.`);
  } catch (e) { console.error(e); $('load').hidden = true; say(`The scanner didn't work (${e.message}). You can still tap spaces to add your tiles.`); }
  finally { $('shoot').classList.remove('busy'); }
}
$('photo').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) scan(f); });

/* ---------- Go ---------- */
update();
openCard().then(c => { hands = loadCard(c); card = c; $('card').textContent = c.name; update(); }, e => { $('card').textContent = 'No card'; say(e.message === 'no key' ? 'Open the full link you were sent, so the app can unlock the card.' : "The card couldn't be unlocked. Open the full link you were sent again."); });
ready().then(() => $('photo').setAttribute('aria-label', 'Scan my tiles, scanner ready')).catch(e => console.warn('Scanner not ready yet:', e.message));   // fetch it early, so the first scan is quick
