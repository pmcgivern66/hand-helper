// American mahjong tile scanner: the reader. Finds the tiles in a photo, levels it, finds them again, names each one, and matches
// them against a set the player has shown it. It runs in the browser and talks to no server.
//
//   import * as ort from 'onnxruntime-web';
//   import { createReader, loadModels } from 'american-mahjong-tile-scanner';
//   ort.env.wasm.wasmPaths = '/ort/';                       // where your app serves onnxruntime-web's .wasm files
//   const reader = await createReader({ ort, ...(await loadModels('/models/v1/')) });
//   const { tiles } = await reader.read(photo, memory);       // photo: an <img>, ImageBitmap or canvas
//
// The model version and the reader belong together: a fingerprint from one model means nothing to another. Keep the small tile
// pictures from snapshot(), and relearn() builds a set's memory again after a model update.
export const CODES = '1k,2k,3k,4k,5k,6k,7k,8k,9k,1b,2b,3b,4b,5b,6b,7b,8b,9b,1d,2d,3d,4d,5d,6d,7d,8d,9d,N,E,W,S,R,G,O,F,J'.split(',');

// Fetches a model version's manifest and both models, checking each against the manifest's checksum. With cache set, keeps them in
// the browser's Cache Storage under that name, with the manifest, so a second visit starts at once and works offline (the kept
// manifest is used when the fresh one can't be fetched); other versions kept there are dropped.
export async function loadModels(base, { cache = null, fetch: get = fetch } = {}) {
  base = new URL(base, typeof location !== 'undefined' ? location.href : undefined);
  const box = cache && typeof caches !== 'undefined' ? await caches.open(cache).catch(() => null) : null, mu = new URL('manifest.json', base);
  let man = null;
  try { const r = await get(mu, { cache: 'no-cache' }); if (!r.ok) throw new Error('could not load manifest.json'); man = await r.json(); }
  catch (e) { const hit = box && await box.match(mu).catch(() => null); if (!hit) throw e; man = await hit.json(); }
  if (box) await box.put(mu, new Response(JSON.stringify(man), { headers: { 'Content-Type': 'application/json' } })).catch(() => {});
  const one = async (f) => {
    const u = new URL(f.file, base); u.search = 'v=' + man.version; let b = null;
    if (box) { const hit = await box.match(u).catch(() => null); if (hit) b = await hit.arrayBuffer(); }
    if (!b) { const r = await get(u); if (!r.ok) throw new Error('could not load ' + f.file); b = await r.arrayBuffer(); }
    const sum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('');
    if (sum !== f.sha256) { if (box) await box.delete(u).catch(() => {}); throw new Error(f.file + ' does not match its checksum'); }
    if (box) await box.put(u, new Response(b.slice(0))).catch(() => {}); return b;
  };
  const finder = await one(man.models.finder), namer = await one(man.models.namer);
  if (box) for (const q of await box.keys()) {
    const u = new URL(q.url), v = u.searchParams.get('v'), other = v ? v !== String(man.version) : u.pathname.endsWith('/manifest.json') && u.href !== mu.href;
    if (other) await box.delete(q).catch(() => {});
  }
  return { finder, namer, version: String(man.version) };
}

// ort: the onnxruntime-web module (a peer dependency: your app installs and configures it). finder, namer: the models' bytes.
export async function createReader({ ort, finder: finderBytes, namer: namerBytes, version = null }) {
  const CODES_ = CODES;
  let finder, namer;
  const SIDE = 640, W = 96, H = 128, FP = 1024, FIND = 0.1, X = 36;
  const CUT = 0.6, CUT_FAR = 0.9, FAR = 0.75;         // how sure a name must be; and when the whole rack looks like a set it doesn't know
  const ALIKE = 0.7, AGREE = 0.6, MARGIN = 0.05;      // how like a remembered tile a tile must be
  const JIT = [[0, 0, 0, 0], [.05, .04, .05, .04], [-.05, -.04, -.05, -.04], [-.05, -.05, .05, .05], [.04, .05, -.04, -.05]];
  const limit = c => ({ F: 8, J: 10 }[c] || 4);
  const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0; };
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
  const pen = c => { const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; return g; };

  // A photo as a canvas: at least 1600 on its long side (the finder's boxes get finer), at most 3000 (a phone's canvas has limits)
  function canvasOf(img) {
    const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height, m = Math.max(w, h), k = m < 1600 ? 1600 / m : m > 3000 ? 3000 / m : 1;
    const c = mk(w * k, h * k); pen(c).drawImage(img, 0, 0, c.width, c.height); return c;
  }
  // Shrinking by more than half in one go drops detail, so it goes down by halves first
  function draw(g, src, sx, sy, sw, sh, dx, dy, dw, dh) {
    while (sw / dw > 2.2 && sh / dh > 2.2) { const c = mk(sw / 2, sh / 2); pen(c).drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height); src = c; sx = sy = 0; sw = c.width; sh = c.height; }
    g.drawImage(src, sx, sy, sw, sh, dx, dy, dw, dh);
  }
  const planes = (px, d, o, n) => { for (let i = 0, j = 0; i < n; i++, j += 4) { d[o + i] = px[j]; d[o + n + i] = px[j + 1]; d[o + 2 * n + i] = px[j + 2]; } };

  const over = (a, b) => { const i = Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)) * Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1)); return i / ((a.x2 - a.x1) * (a.y2 - a.y1) + (b.x2 - b.x1) * (b.y2 - b.y1) - i + 1e-9); };
  // most: the largest scale to show it at. The room left around is filled with the picture's own colors, smeared, which the finder likes better than gray
  async function look(im, x, y, w, h, min, most = 1e9) {
    const k = Math.min(SIDE / w, SIDE / h, most), nw = Math.round(w * k), nh = Math.round(h * k), dx = (SIDE - nw) >> 1, dy = (SIDE - nh) >> 1, c = mk(SIDE, SIDE), g = pen(c);
    g.fillStyle = 'rgb(114,114,114)'; g.fillRect(0, 0, SIDE, SIDE); if (most < 1e9) { const s = mk(12, 12); draw(pen(s), im, x, y, w, h, 0, 0, 12, 12); g.drawImage(s, 0, 0, SIDE, SIDE); } draw(g, im, x, y, w, h, dx, dy, nw, nh);
    const d = new Float32Array(3 * SIDE * SIDE); planes(g.getImageData(0, 0, SIDE, SIDE).data, d, 0, SIDE * SIDE);
    const o = (await finder.run({ x: new ort.Tensor('float32', d, [1, 3, SIDE, SIDE]) })).o.data, n = o.length / 5; let all = [];
    for (let i = 0; i < n; i++) { const s = o[4 * n + i]; if (s < min) continue; const cx = o[i], cy = o[n + i], bw = o[2 * n + i], bh = o[3 * n + i]; all.push({ x1: (cx - bw / 2 - dx) / k + x, y1: (cy - bh / 2 - dy) / k + y, x2: (cx + bw / 2 - dx) / k + x, y2: (cy + bh / 2 - dy) / k + y, s }); }
    all.sort((a, b) => b.s - a.s); const keep = []; for (const b of all) if (!keep.some(q => over(b, q) > .5)) keep.push(b);
    return keep;
  }
  // Once over the whole photo, then again close up on where the tiles are
  async function find(im, min = FIND) {
    const a = await look(im, 0, 0, im.width, im.height, FIND); if (a.length < 3) return a;
    const p = .8 * median(a.map(b => b.x2 - b.x1)), x1 = Math.trunc(Math.max(0, Math.min(...a.map(b => b.x1)) - p)), y1 = Math.trunc(Math.max(0, Math.min(...a.map(b => b.y1)) - p)), x2 = Math.trunc(Math.min(im.width, Math.max(...a.map(b => b.x2)) + p)), y2 = Math.trunc(Math.min(im.height, Math.max(...a.map(b => b.y2)) + p));
    return look(im, x1, y1, x2 - x1, y2 - y1, min);
  }

  function cut(g, im, b, j, ox, oy, w = W, h = H) {
    const bw = b.x2 - b.x1, bh = b.y2 - b.y1, x0 = b.x1 + (j[0] - .02) * bw, y0 = b.y1 + (j[1] - .02) * bh, x1 = b.x2 + (j[2] + .02) * bw, y1 = b.y2 + (j[3] + .02) * bh;
    const cx0 = Math.max(0, x0), cy0 = Math.max(0, y0), cx1 = Math.min(im.width, x1), cy1 = Math.min(im.height, y1), kx = w / (x1 - x0), ky = h / (y1 - y0); if (cx1 - cx0 < 2 || cy1 - cy0 < 2) return;
    if (cx0 !== x0 || cy0 !== y0 || cx1 !== x1 || cy1 !== y1) draw(g, im, cx0, cy0, cx1 - cx0, cy1 - cy0, ox, oy, w, h);   // off the edge of the photo: something like the edge, not black
    draw(g, im, cx0, cy0, cx1 - cx0, cy1 - cy0, ox + (cx0 - x0) * kx, oy + (cy0 - y0) * ky, (cx1 - cx0) * kx, (cy1 - cy0) * ky);
  }
  // Each tile from five slightly different cuts: the average of the five guesses, and the five fingerprints
  async function name(im, bs) {
    const out = [];
    for (let at = 0; at < bs.length; at += 8) {
      const part = bs.slice(at, at + 8), n = part.length * 5, c = mk(W, H * n), g = pen(c), d = new Float32Array(n * 3 * W * H);
      part.forEach((b, i) => JIT.forEach((j, q) => { g.save(); g.beginPath(); g.rect(0, (i * 5 + q) * H, W, H); g.clip(); cut(g, im, b, j, 0, (i * 5 + q) * H); g.restore(); }));
      const px = g.getImageData(0, 0, W, H * n).data; for (let i = 0; i < n; i++) planes(px.subarray(i * W * H * 4, (i + 1) * W * H * 4), d, i * 3 * W * H, W * H);
      const r = await namer.run({ x: new ort.Tensor('float32', d, [n, 3, H, W]) }), P = r.p.data, E = r.e.data;
      part.forEach((b, i) => { const p = new Float32Array(37); for (let q = 0; q < 5; q++) for (let k = 0; k < 37; k++) p[k] += P[(i * 5 + q) * 37 + k] / 5; out.push({ b, p, e: E.slice(i * 5 * FP, (i + 1) * 5 * FP) }); });
    }
    return out;
  }
  const top = (p, n) => { let b = 0; for (let i = 1; i < n; i++) if (p[i] > p[b]) b = i; return b; };

  // One row of like-sized tiles in line, along whatever way the rack runs, plus tiles up on the rail just behind it
  const REACH = 4;   // how far along the rail the next tile can be, in tile widths
  function rows(B) {
    const G = B.map(b => [(b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2, b.x2 - b.x1, b.y2 - b.y1]), all = G.map((_, i) => i); let best = [], line = null;
    for (let i = 0; i < G.length; i++) for (let q = i + 1; q < G.length; q++) {
      const a = G[i], c = G[q], dx = c[0] - a[0], dy = c[1] - a[1], L = Math.hypot(dx, dy); if (L < .6 * Math.min(a[2], c[2])) continue;
      const f = dx >= 0 ? 1 : -1, ux = f * dx / L, uy = f * dy / L, h = (a[3] + c[3]) / 2, k = all.filter(j => Math.abs((G[j][1] - a[1]) * ux - (G[j][0] - a[0]) * uy) < .3 * h * Math.max(ux, .45) && G[j][3] / h > .6 && G[j][3] / h < 1.6);
      if (k.length > best.length) { best = k; line = [a[0], a[1], ux, uy]; }
    }
    if (best.length < 3) return [[], all.sort((i, j) => G[i][0] - G[j][0])];
    const [x, y, ux, uy] = line, h = median(best.map(j => G[j][3])), w = median(best.map(j => G[j][2])), al = j => (G[j][0] - x) * ux + (G[j][1] - y) * uy, off = j => ((G[j][1] - y) * ux - (G[j][0] - x) * uy) / h / Math.max(ux, .45);
    const lo = Math.min(...best.map(al)), hi = Math.max(...best.map(al)), rest = all.filter(j => !best.includes(j)), by = (i, j) => al(i) - al(j), wide = j => G[j][2] / w > .6 && G[j][2] / w < 1.5;
    // Tiles on the rail can run well past the ends of the row in front: start with those close by, then follow the rail from tile to tile
    const follow = ok => { const C = rest.filter(ok), got = C.filter(j => al(j) > lo - 1.6 * w && al(j) < hi + 1.6 * w); for (let n = -1; n < got.length;) { n = got.length; for (const j of C) if (!got.includes(j) && got.some(q => Math.abs(al(j) - al(q)) < REACH * w && Math.abs(off(j) - off(q)) < .35)) got.push(j); } return got; };
    // Lying flat on the rail and seen from a chair, a tile is far shorter than one facing you, but just as wide
    let up = follow(j => off(j) > -1.75 && off(j) < -.3 && G[j][3] / h > .28 && G[j][3] / h < 1.35 && wide(j));
    if (!up.length) { const dn = follow(j => { const k = h / G[j][3]; return off(j) * k > .3 && off(j) * k < 1.75 && k > .28 && k < 1.35 && wide(j); }), n = best.length + dn.length; if (dn.length >= 6 || (dn.length >= 2 && n > 11 && n < 15)) { up = best; best = dn; } }   // most of the rack can be up on the rail
    return [up.sort(by), best.sort(by)];
  }
  function slope(B) {
    const c = B.map(b => [(b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2]), m = []; for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) if (Math.abs(c[j][0] - c[i][0]) > 5) m.push((c[j][1] - c[i][1]) / (c[j][0] - c[i][0]));
    return median(m);
  }
  function turn(im, m) {
    const a = Math.atan(m), c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)); let w = im.height * s + im.width * c, h = im.height * c + im.width * s; const k = Math.min(1, Math.sqrt(12e6 / (w * h)));
    const o = mk(w * k, h * k), g = pen(o); g.fillStyle = 'rgb(114,114,114)'; g.fillRect(0, 0, o.width, o.height); g.translate(o.width / 2, o.height / 2); g.scale(k, k); g.rotate(-a); g.drawImage(im, -im.width / 2, -im.height / 2); return o;
  }
  async function once(im) {
    const t = (await name(im, await find(im))).filter(t => top(t.p, 37) !== X); if (!t.length) return [];
    const [u, r] = rows(t.map(q => q.b)), T = [...u, ...r].map(i => t[i]); T.deep = lines(t.map(q => q.b)).filter(l => l.length > 3).length; return T;   // deep: how many rows of tiles are in the picture, not just the two a rack has
  }

  // How like each remembered kind of tile this one is. memory: { f: Float32Array(n*1024), y: [class of each] }
  function recall(e, M) {
    const n = M.y.length, s = new Float32Array(36).fill(-1);
    for (let k = 0; k < n; k++) { let v = 0; const o = k * FP; for (let q = 0; q < 5; q++) { const a = q * FP; for (let d = 0; d < FP; d++) v += e[a + d] * M.f[o + d]; } v /= 5; if (v > s[M.y[k]]) s[M.y[k]] = v; }
    const a = top(s, 36); let two = -1; for (let c = 0; c < 36; c++) if (c !== a && s[c] > two) two = s[c]; return [a, s[a], two];
  }
  function decide(T, M) {
    const sure = T.length ? T.reduce((s, t) => s + Math.max(...t.p.subarray(0, 36)), 0) / T.length : 0, bar = sure >= FAR ? CUT : CUT_FAR, met = new Set(M ? M.y : []); let seen = 0, fair = 0, same = 0;
    const o = T.map(t => {
      let g = top(t.p, 36), s = t.p[g], code = s >= bar ? CODES[g] : null, rank = s, known = false;
      if (M && M.y.length) {
        const [w, s1, s2] = recall(t.e, M); if (s1 >= ALIKE) seen++;
        if (s >= CUT && met.has(g)) { fair++; if (s1 >= ALIKE) same++; }   // a tile this set should know: does it look the same?
        if ((s1 >= ALIKE && s1 - s2 >= MARGIN) || (s1 >= AGREE && w === g)) { code = CODES[w]; rank = 1 + s1; g = w; known = true; }
        else if (met.size >= 34 || !(s1 < ALIKE && s >= Math.max(bar, .8))) code = null;   // it knows the whole set, and this looks like none of it: a blank, not a guess
      }
      return { ...t, code, guess: CODES[g], rank, known };
    });
    for (const c of new Set(o.map(t => t.code).filter(Boolean))) o.filter(t => t.code === c).sort((a, b) => b.rank - a.rank).slice(limit(c)).forEach(t => { t.code = null; });
    const alike = T.length ? seen / T.length : 0, newSet = sure < FAR;
    // Another set, and not just tiles of this one it hasn't met yet
    const other = met.size > 0 && alike < .3 && (newSet || met.size >= 30 || (fair >= 3 && same / fair < .34));
    return { tiles: o, sure, newSet, alike, other };
  }
  // A rack: its tiles in order, a null code where it isn't sure
  // A picture stretched to use the whole range from dark to light, for a rack in the dark or in haze
  function level(im) {
    const t = mk(160, Math.max(8, 160 * im.height / im.width)), g = pen(t); draw(g, im, 0, 0, im.width, im.height, 0, 0, t.width, t.height); const d = g.getImageData(0, 0, t.width, t.height).data, H = new Uint32Array(256), n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) H[(d[i] * 77 + d[i + 1] * 151 + d[i + 2] * 28) >> 8]++; const at = f => { let s = 0, v = 0; while (v < 255 && (s += H[v]) < f * n) v++; return v; }, lo = at(.01), hi = Math.max(lo + 12, at(.96)), o = mk(im.width, im.height), a = pen(o), M = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) M[v] = 8 + 227 * Math.pow(Math.max(0, (v - lo) / (hi - lo)), .85); a.drawImage(im, 0, 0); const D = a.getImageData(0, 0, o.width, o.height), px = D.data; for (let i = 0; i < px.length; i += 4) { px[i] = M[px[i]]; px[i + 1] = M[px[i + 1]]; px[i + 2] = M[px[i + 2]]; } a.putImageData(D, 0, 0); return o;
  }
  // A second, closer look along the rack when tiles seem to be missing: once as it is and once brightened. Keeps everything any look was sure of
  async function closer(im, T) {
    const B = T.map(t => t.b), w = median(B.map(b => b.x2 - b.x1)), h = median(B.map(b => b.y2 - b.y1)), x1 = Math.trunc(Math.max(0, Math.min(...B.map(b => b.x1)) - 5 * w)), y1 = Math.trunc(Math.max(0, Math.min(...B.map(b => b.y1)) - 1.6 * h)), x2 = Math.trunc(Math.min(im.width, Math.max(...B.map(b => b.x2)) + 5 * w)), y2 = Math.trunc(Math.min(im.height, Math.max(...B.map(b => b.y2)) + 1.6 * h));
    const c = mk(x2 - x1, y2 - y1); pen(c).drawImage(im, -x1, -y1); let all = [...T]; const best = t => Math.max(...t.p.subarray(0, 36));
    const TALL = 1.8, tall = mk(c.width, c.height * TALL); pen(tall).drawImage(c, 0, 0, tall.width, tall.height);   // stretched, so tiles lying flat look the shape the finder knows
    for (const [v, f, see] of [[c, .3, c], [level(c), .3, null], [tall, .28, c]]) { const Q = (await look(v, 0, 0, v.width, v.height, FIND)).map(b => (v === tall ? { ...b, y1: b.y1 / TALL, y2: b.y2 / TALL } : b)).filter(b => (b.y2 - b.y1) / h > f && (b.y2 - b.y1) / h < 1.6); if (!Q.length) continue; for (const t of await name(see || v, Q)) if (top(t.p, 37) !== X) all.push({ ...t, b: { ...t.b, x1: t.b.x1 + x1, x2: t.b.x2 + x1, y1: t.b.y1 + y1, y2: t.b.y2 + y1 } }); }
    all.sort((a, b) => best(b) - best(a)); const keep = []; for (const t of all) if (!keep.some(q => over(t.b, q.b) > .25)) keep.push(t); const [u, r] = rows(keep.map(t => t.b)); return [...u, ...r].map(i => keep[i]);
  }
  async function read(img, memory, again = true) {
    const t0 = performance.now(); let im = canvasOf(img), T = await once(im);
    if (T.length > 3) { const m = slope(T.map(t => t.b)); if (Math.abs(m) >= .035) { const im2 = turn(im, m), T2 = await once(im2); T2.deep = Math.max(T2.deep || 0, T.deep || 0); if (T2.length >= T.length - 1) { im = im2; T = T2; } else T.deep = T2.deep; } }
    const worth = t => t.reduce((s, q) => s + (q.code ? 1 : .4), 0), short = (t, q) => t.length < 13 || worth(q) < t.length - 2; let R = decide(T, memory), second = false;
    if (again && !(T.deep > 2) && short(T, R.tiles)) {
      if (T.length < 6) { const T3 = await once(level(im)); if (T3.length > T.length) T = T3; } if (T.length > 2) T = await closer(im, T);
      const R3 = decide(T, memory); if (worth(R3.tiles) > worth(R.tiles)) { R = R3; second = true; }
    }
    return { ...R, im, second, deep: T.deep || 0, ms: performance.now() - t0 };
  }

  // A whole set laid out in rows, one of each tile: craks, bams, dots, then N E W S and the dragons, then flowers and jokers.
  // Rows of the right length are named by where each tile sits, so the player has next to nothing to fix.
  const PLAN = [CODES.slice(0, 9), CODES.slice(9, 18), CODES.slice(18, 27), ['N', 'E', 'W', 'S', 'R', 'G', 'O']];
  function lines(B) {
    const h = median(B.map(b => b.y2 - b.y1)), out = []; for (const i of B.map((_, i) => i).sort((a, b) => B[a].y1 + B[a].y2 - B[b].y1 - B[b].y2)) {
      const y = (B[i].y1 + B[i].y2) / 2, r = out.find(r => Math.abs(r.y - y) < .5 * h); if (r) { r.i.push(i); r.y = r.i.reduce((s, j) => s + (B[j].y1 + B[j].y2) / 2, 0) / r.i.length; } else out.push({ y, i: [i] }); }
    return out.sort((a, b) => a.y - b.y).map(r => r.i.sort((a, b) => B[a].x1 - B[b].x1));
  }
  // The rows' own slope: from each tile to its nearest neighbor sideways
  function rowSlope(B) {
    const c = B.map(b => [(b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2, b.x2 - b.x1]), m = []; for (const a of c) { let q = null, d = 1e9; for (const b of c) { const dx = b[0] - a[0], dy = b[1] - a[1]; if (dx > .5 * a[2] && Math.abs(dy) < .45 * dx && Math.hypot(dx, dy) < d) { d = Math.hypot(dx, dy); q = dy / dx; } } if (q !== null) m.push(q); } return median(m);
  }
  // Every tile of a set laid out. A row the first look misses must not be cut off by the close-up, so the close-up reaches two rows past what
  // was seen and goes again if it finds more out there. Then a tighter one reads the tiles as large as it can. A tile any look saw is kept.
  // Found with the first real layout we tried, cropped close: at 53 pixels across the finder all but gave up on flat tiles; from 16 to 36 it found every one
  const BIG = 30;
  async function findSet(im, edge) {   // edge: how wide the added border is; the first look leaves it out, so small tiles stay as large as they can
    const iw = im.width - 2 * edge, ih = im.height - 2 * edge, full = Math.min(SIDE / iw, SIDE / ih), sum = B => B.reduce((t, b) => t + b.s, 0);
    let a = await look(im, edge, edge, iw, ih, FIND); const far = await look(im, edge, edge, iw, ih, FIND, full * .5); if (sum(far) > sum(a)) a = far; if (a.length < 3) return a;   // tiles that fill the picture are found better from further off
    const w = median(a.map(b => b.x2 - b.x1)), h = median(a.map(b => b.y2 - b.y1)), like = b => (b.y2 - b.y1) / h > .6 && (b.y2 - b.y1) / h < 1.6 && (b.x2 - b.x1) / w > .6 && (b.x2 - b.x1) / w < 1.6, most = BIG / w;
    const reach = B => [Math.min(...B.map(b => b.x1)), Math.min(...B.map(b => b.y1)), Math.max(...B.map(b => b.x2)), Math.max(...B.map(b => b.y2))]; let all = a.filter(like), got = all, seen = []; if (!all.length) return a;
    for (let go = 0; go < 3; go++) {
      const [x1, y1, x2, y2] = reach(all), X1 = Math.trunc(Math.max(0, x1 - 1.6 * w)), Y1 = Math.trunc(Math.max(0, y1 - 2.4 * h)), X2 = Math.trunc(Math.min(im.width, x2 + 1.6 * w)), Y2 = Math.trunc(Math.min(im.height, y2 + 2.4 * h));
      got = (await look(im, X1, Y1, X2 - X1, Y2 - Y1, .15, most)).filter(like); const t = got.length ? reach([...all, ...got]) : [x1, y1, x2, y2]; seen = [...got, ...seen.filter(b => !got.some(q => over(b, q) > .3))]; all = [...got, ...all.filter(b => b.s >= .3 && !got.some(q => over(b, q) > .3))];
      if (t[0] > x1 - .5 * w && t[2] < x2 + .5 * w && t[1] > y1 - .5 * h && t[3] < y2 + .5 * h) break;
    }
    const [x1, y1, x2, y2] = reach(all), p = .8 * w, X1 = Math.trunc(Math.max(0, x1 - p)), Y1 = Math.trunc(Math.max(0, y1 - p)), near = (await look(im, X1, Y1, Math.trunc(Math.min(im.width, x2 + p)) - X1, Math.trunc(Math.min(im.height, y2 + p)) - Y1, .15, most)).filter(like);
    const keep = [...near]; for (const b of [...seen, ...all.filter(b => b.s >= .3)]) if (!keep.some(q => over(b, q) > .3)) keep.push(b); return keep;
  }
  // A picture cropped right up to the tiles: the finder is weak at an edge, so the picture gets a soft border of its own colors
  const edgeOf = im => Math.round(.09 * Math.max(im.width, im.height));
  function border(im) {
    const p = edgeOf(im), o = mk(im.width + 2 * p, im.height + 2 * p), g = pen(o), s = mk(12, 12); draw(pen(s), im, 0, 0, im.width, im.height, 0, 0, 12, 12);
    g.drawImage(s, 0, 0, 12, 12, 0, 0, o.width, o.height); g.drawImage(im, p, p); return o;
  }
  // Which of the rows found are the four that have a plan. By how many tiles are in each and what they look like, so a stray mark above
  // the tiles can't push every row's names down by one
  const KIN = [[0, 9], [9, 18], [18, 27], [27, 34]], kin = (r, T, k) => r.reduce((s, i) => { let v = 0; for (let c = KIN[k][0]; c < KIN[k][1]; c++) v += T[i].p[c]; return s + v; }, 0) / r.length;
  function place(R, T) {
    const n = R.length; if (n < 4) return R.map((_, i) => i); let best = null, top = -1e9; const fit = (i, k) => { const d = Math.abs(R[i].length - PLAN[k].length); return (d === 0 ? 1 : d === 1 ? .4 : d === 2 ? .1 : -.5) + kin(R[i], T, k); };
    for (let a = 0; a < n - 3; a++) for (let b = a + 1; b < n - 2; b++) for (let c = b + 1; c < n - 1; c++) for (let d = c + 1; d < n; d++) { let v = fit(a, 0) + fit(b, 1) + fit(c, 2) + fit(d, 3); for (let i = 0; i < d; i++) if (![a, b, c].includes(i) && R[i].length > 2) v -= .6; if (v > top) { top = v; best = [a, b, c, d]; } }
    return best;
  }
  async function readSet(img) {
    const t0 = performance.now(); const raw = canvasOf(img), edge = edgeOf(raw); let im = border(raw), B = await findSet(im, edge);
    if (B.length > 5) { const m = rowSlope(B); if (Math.abs(m) >= .02) { im = turn(im, m); B = await findSet(im, edge); } }
    const T = (await name(im, B)).filter(t => t.p[X] < .5), all = T.length ? lines(T.map(t => t.b)) : [], at = place(all, T), last = at.length === 4 ? at[3] : all.length, R = all.filter((r, i) => at.includes(i) || i > last || r.length > 2), counts = [0, 0, 0, 0], tiles = [], odd = [];
    R.forEach(r => { const k = at.indexOf(all.indexOf(r)), plan = k >= 0 ? PLAN[k] : null, low = all.indexOf(r) > last, mine = plan ? kin(r, T, k) : 0, else_ = plan ? Math.max(...KIN.map((_, q) => (q === k ? 0 : kin(r, T, q)))) : 0, fits = plan && r.length === plan.length && !(else_ > .6 && mine < .2);   // a row that plainly reads as another suit isn't named by place
      if (plan) { counts[k] = r.length; if (!fits) odd.push(k); }
      r.forEach((i, j) => { const t = T[i], g = top(t.p, 36); const code = fits ? plan[j] : low ? (t.p[34] + t.p[35] < .25 ? null : t.p[34] >= t.p[35] ? 'F' : 'J') : t.p[g] >= .8 ? CODES[g] : null; tiles.push({ ...t, code, guess: code || CODES[g] }); }); });
    return { tiles, im, counts, rows: R.map(r => r.length), odd, missing: Math.max(0, 4 - R.length), extras: all.slice(last + 1).reduce((s, r) => s + r.length, 0), ms: performance.now() - t0 };
  }

  // What a checked tile adds to the memory of a set: its five fingerprints. Keeps the newest few of each kind.
  const ROOM = c => (c >= 34 ? 120 : 60);
  function learn(M, tiles) {
    let f = M ? Array.from({ length: M.y.length }, (_, k) => M.f.subarray(k * FP, (k + 1) * FP)) : [], y = M ? [...M.y] : [];
    for (const t of tiles) { const c = CODES.indexOf(t.code); if (c < 0 || !t.e) continue; for (let q = 0; q < 5; q++) { f.push(t.e.subarray(q * FP, (q + 1) * FP)); y.push(c); } }
    const n = {}, keep = []; for (let k = y.length - 1; k >= 0; k--) { n[y[k]] = (n[y[k]] || 0) + 1; if (n[y[k]] <= ROOM(y[k])) keep.unshift(k); }
    const F = new Float32Array(keep.length * FP); keep.forEach((k, i) => F.set(f[k], i * FP)); return { f: F, y: keep.map(k => y[k]) };
  }
  const picture = (im, b, w = 120, h = 160) => { const c = mk(w, h); cut(pen(c), im, b, JIT[0], 0, 0, w, h); return c; };
  // The picture of a tile that can be sent in: a little more edge than the reader uses, and never more pixels than the photo had
  const EDGE = [-.06, -.06, .06, .06], cutout = (im, b) => { const h = Math.round(Math.max(48, Math.min(256, (b.y2 - b.y1) * 1.16))), w = Math.round(h * .75), c = mk(w, h); cut(pen(c), im, b, EDGE, 0, 0, w, h); return c; };
  const open = b => ort.InferenceSession.create(b instanceof ArrayBuffer ? new Uint8Array(b) : b, { executionProviders: ['wasm'] });
  finder = await open(finderBytes); namer = await open(namerBytes);

  // What a player keeps of a set besides fingerprints: a small picture of each learned tile, with room around it for the reader's
  // five cuts. Pictures outlive a model; fingerprints don't. Keep up to perKind of each code (newest first wins).
  const PAD = 0.08, PW = 120, PH = 160;
  function snapshot(im, tiles) {
    return tiles.filter(t => t.code && t.b).map(t => { const b = t.b, c = mk(PW, PH); cut(pen(c), im, b, [-PAD + .02, -PAD + .02, PAD - .02, PAD - .02], 0, 0, PW, PH); return { code: t.code, picture: c }; });
  }
  function trim(pictures, perKind = 4) {
    const n = {}, out = []; for (let i = pictures.length - 1; i >= 0; i--) { const c = pictures[i].code; n[c] = (n[c] || 0) + 1; if (n[c] <= (c === 'F' || c === 'J' ? perKind * 2 : perKind)) out.unshift(pictures[i]); } return out;
  }
  // A set's memory, built from kept pictures with the models loaded now
  async function relearn(pictures) {
    const tiles = [];
    for (const p of pictures) {
      const im = p.picture, w = im.width, h = im.height, k = 1 + 2 * PAD, b = { x1: w * PAD / k, y1: h * PAD / k, x2: w * (1 + PAD) / k, y2: h * (1 + PAD) / k };
      const [t] = await name(im, [b]); tiles.push({ ...t, code: p.code });
    }
    return learn(null, tiles);
  }
  return { CODES: CODES_, version, read, readSet, learn, decide, picture, cutout, snapshot, trim, relearn };
}
