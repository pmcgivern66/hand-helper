// Finds the card hands a rack is nearest to. Plain counting, no AI.
//
// A tile is a short code: 1k-9k craks, 1b-9b bams, 1d-9d dots, N E W S winds, R G O dragons (O is white / soap), F flower, J joker.
//
// A card hand is { id, section, line, points, closed, forms: [ "F:2 an:4 bn+1:4 cn+2:4 ; n=1-7" ] }.
//   Each group is tile:count. Tiles are written as
//     F N E W S R G O     that exact tile
//     a5  b5  c5          number 5 in the first, second or third suit (three letters always mean three different suits)
//     an  an+1  bn-2      a number that moves, in a suit
//     aD                  the dragon that belongs to that suit (craks red, bams green, dots white)
//     x y z               any dragons, different from each other
//     v w                 any winds, different from each other
//   After ';' come the values n may take (n=1-7 or n=1,3,5), and optionally m=... for a second number.
//   n<m keeps two free numbers different.
// Jokers can stand in for any tile in a group of three or more, never in a pair or a single.

const SUITS = ['k', 'b', 'd'], DRAGON = { k: 'R', b: 'G', d: 'O' }, DRAGONS = ['R', 'G', 'O'], WINDS = ['N', 'E', 'W', 'S'];
export const ALL_TILES = [...SUITS.flatMap(s => [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => n + s)), ...WINDS, ...DRAGONS, 'F', 'J'];

const perms = (xs, k) => k === 0 ? [[]] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)], k - 1).map(p => [x, ...p]));
const range = t => t.split(',').flatMap(p => { const [a, b] = p.split('-').map(Number); return b ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : [a]; });

export function parseForm(form) {
  const [body, rules = ''] = form.split(';').map(s => s.trim());
  const groups = body.split(/\s+/).map(g => {
    const [tile, count] = g.split(':'), n = Number(count);
    if (!tile || !Number.isInteger(n) || n < 1 || n > 6) throw new Error('Bad group: ' + g);
    if (/^[FNEWSRGO]$/.test(tile)) return { fixed: tile, n };
    if (/^[xyz]$/.test(tile)) return { dragon: tile, n };
    if (/^[vw]$/.test(tile)) return { wind: tile, n };
    let m;
    if ((m = tile.match(/^([abc])D$/))) return { suit: m[1], dragonOf: true, n };
    if ((m = tile.match(/^([abc])([1-9])$/))) return { suit: m[1], num: Number(m[2]), n };
    if ((m = tile.match(/^([abc])([nm])([+-]\d)?$/))) return { suit: m[1], v: m[2], off: Number(m[3] || 0), n };
    throw new Error('Unknown tile: ' + tile);
  });
  const vals = {}; for (const r of rules.split(/\s+/).filter(Boolean)) { if (r === 'n<m') { vals.apart = true; continue; } const [k, v] = r.split('='); vals[k] = range(v); }
  const total = groups.reduce((s, g) => s + g.n, 0); if (total !== 14) throw new Error(`${total} tiles, not 14: ${form}`);
  for (const g of groups) if (g.v && !vals[g.v]) throw new Error(`No values given for ${g.v}: ${form}`);
  return { groups, vals };
}

// Every exact set of 14 tiles a form allows, as [[tile, count], ...] in card order
export function expand(form) {
  const { groups, vals } = parseForm(form), uniq = k => [...new Set(groups.map(g => g[k]).filter(Boolean))].sort();
  const suits = uniq('suit'), dr = uniq('dragon'), wi = uniq('wind'), out = [], seen = new Set();
  const ns = vals.n || [0], ms = vals.m || [0];
  for (const S of perms(SUITS, suits.length)) for (const D of perms(DRAGONS, dr.length)) for (const W of perms(WINDS, wi.length)) for (const n of ns) for (const m of ms) {
    let ok = !vals.apart || n < m;
    const t = groups.map(g => {
      if (g.fixed) return [g.fixed, g.n];
      if (g.dragon) return [D[dr.indexOf(g.dragon)], g.n];
      if (g.wind) return [W[wi.indexOf(g.wind)], g.n];
      const s = S[suits.indexOf(g.suit)]; if (g.dragonOf) return [DRAGON[s], g.n];
      const v = g.num || (g.v === 'm' ? m : n) + g.off; if (v < 1 || v > 9) ok = false; return [v + s, g.n];
    });
    const key = [...t].map(g => g.join('')).sort().join(' '); if (ok && !seen.has(key)) { seen.add(key); out.push(t); }
  }
  return out;
}

export function loadCard(card) {
  return card.hands.map(h => ({ ...h, name: `${h.section} #${h.line}`, exact: h.forms.flatMap(expand) }));
}

// How a rack fills one exact hand. Real tiles go to pairs and singles first, because jokers can't.
// sets: what the player has called, as { t: tile, n: size, j: jokers in it }. A called set is locked, so it has to be one whole
// group of the hand, the same size. If it isn't, the hand can't be made any more and this returns null.
export function fill(exact, rack, sets = []) {
  const called = exact.map(() => null);
  for (const s of sets) { const i = exact.findIndex(([t, n], i) => !called[i] && t === s.t && n === s.n); if (i < 0) return null; called[i] = s; }
  const have = {}; for (const t of rack) if (t) have[t] = (have[t] || 0) + 1;
  let jokers = have.J || 0; const got = exact.map(() => 0), jok = exact.map(() => 0);
  const order = exact.map((_, i) => i).filter(i => !called[i]).sort((i, j) => (exact[i][1] > 2) - (exact[j][1] > 2) || i - j);
  for (const i of order) { const [t, n] = exact[i], k = Math.min(n, have[t] || 0); got[i] = k; have[t] = (have[t] || 0) - k; }
  // Jokers finish the groups closest to done first, so what is shown reads sensibly. The total is the same either way.
  for (const i of order.filter(i => exact[i][1] > 2).sort((i, j) => (exact[i][1] - got[i]) - (exact[j][1] - got[j]))) { const k = Math.min(jokers, exact[i][1] - got[i]); jok[i] = k; jokers -= k; }
  called.forEach((s, i) => { if (s) { got[i] = s.n - s.j; jok[i] = s.j; } });
  const natural = got.reduce((a, b) => a + b, 0), used = jok.reduce((a, b) => a + b, 0);
  const hard = exact.reduce((s, [, n], i) => s + (n < 3 ? got[i] : 0), 0);            // tiles held that a joker could never replace
  const started = exact.filter((_, i) => got[i] > 0).length;                          // groups with at least one real tile in them
  const stuck = exact.reduce((s, [, n], i) => s + (n < 3 ? n - got[i] : 0), 0);       // tiles still needed that a joker can't replace
  const ready = exact.filter(([, n], i) => n > 2 && got[i] >= n - 1).length;            // big groups one discard away on real tiles alone
  const done = exact.filter(([, n], i) => n > 2 && got[i] + jok[i] === n).length;        // big groups finished, jokers included
  const pairs = exact.filter(([, n], i) => (n === 2 || n === 3) && got[i] >= 2).length;   // real pairs in use: a finished pair, or two of a set of three
  // There are only four of each tile, so a group of five or six can't be finished without jokers. This is how many are still missing.
  const want = exact.reduce((s, [t, n], i) => s + (!called[i] && t !== 'F' ? Math.max(0, n - 4) : 0), 0), have2 = jok.reduce((s, k, i) => s + (called[i] ? 0 : k), 0);
  const short = Math.max(0, want - have2);
  return { score: natural + used, natural, jokers: used, hard, stuck, short, started, done, ready, pairs, got, jok, called };
}

// How close a hand really is: one for each tile it has, less one for each tile it still needs that a joker can't replace. That is
// how Real Mah Jongg appears to score them: its picks fit it on all 17 hands compared on December 22, 2026, and lighter or heavier
// penalties don't. A concealed hand loses another half, since discards can't be called; that half is our own judgment.
// It also passes over Quints that tie on tiles, so each joker a quint must have and doesn't also costs one.
// Hands that are equally close go by finished big groups, then real pairs in use (a finished pair, or two of a set of three), then big groups one
// discard away without a joker, then tiles held. After that the site seems to have no fixed order, so this leans to the suit there is more of, then to numbers nearer the middle.
const reach = (f, h) => f.score - f.stuck - f.short - (h.closed ? .5 : 0);
const better = (a, b) => b.reach - a.reach || b.done - a.done || b.pairs - a.pairs || b.ready - a.ready || b.score - a.score || b.lean - a.lean || a.edge - b.edge;
const edgeOf = (exact, got) => exact.reduce((s, [t], i) => s + (/^\d/.test(t) ? got[i] * Math.abs(Number(t[0]) - 5) : 0), 0);
const leanOf = (exact, got, suits) => exact.reduce((s, [t], i) => s + (/^\d/.test(t) ? got[i] * suits[t[1]] : 0), 0);
// The nearest approaches. Two can come from the same line of the card if they keep different tiles, as on Real Mah Jongg.
// Each carries tied: how many approaches on the card are exactly as close.
export function suggest(hands, rack, howMany = 2, sets = []) {
  const best = new Map(), suits = { k: 0, b: 0, d: 0 }; rack.forEach(t => { if (t && /^\d/.test(t)) suits[t[1]]++; });
  hands.forEach((h, order) => {
    if (sets.length && h.closed) return;   // calling a tile rules out every concealed hand
    for (const exact of h.exact) {
      const f = fill(exact, rack, sets); if (!f || !f.score) continue;
      const s = { hand: h, order, exact, ...f, reach: reach(f, h), edge: edgeOf(exact, f.got), lean: leanOf(exact, f.got, suits) };
      const key = order + '|' + exact.map(([t], i) => f.got[i] ? t + f.got[i] : '').filter(Boolean).sort().join(' '), was = best.get(key);
      if (!was || better(s, was) < 0) best.set(key, s);
    }
  });
  const all = [...best.values()].sort((a, b) => better(a, b) || a.order - b.order);
  return all.slice(0, howMany).map(s => ({ ...s, tied: all.filter(o => o.reach === s.reach).length }));
}

// Which places in the rack a suggestion uses: true = keep. The rack here is only the tiles that haven't been called.
export function keepers(s, rack) {
  const need = {}; s.exact.forEach(([t], i) => { if (!s.called[i]) need[t] = (need[t] || 0) + s.got[i]; }); need.J = s.jokers - s.called.reduce((n, c) => n + (c ? c.j : 0), 0);
  return rack.map(t => { if (!t || !need[t]) return false; need[t]--; return true; });
}

// What happens to called sets when a new photo comes in. down: the called tiles as { c, set }. seen: the tiles in the photo as { c, ask }.
// They stay for the whole game, and if the photo shows them too, they aren't counted twice. A joker in a set may have been swapped for
// the real tile since the last photo, by anyone, so a real tile always counts as that joker, and the set is updated to what the photo shows.
// With sets called, a player can't hold a full rack besides, so a full rack that doesn't show them is the start of a new game and
// they go, without any fuss. One tile may have been misread, so more than one has to be missing.
export function carry(down, seen, spaces = 14) {
  if (!down.length || seen.length <= spaces - down.length) return { down, loose: seen };
  const loose = [...seen], now = []; let missing = 0;
  const take = c => { const i = loose.findIndex(t => t.c === c); if (i < 0) return false; loose.splice(i, 1); return true; };
  for (const id of [...new Set(down.map(t => t.set))]) {
    const set = down.filter(t => t.set === id), tile = (set.find(t => t.c !== 'J') || set[0]).c, got = [];
    for (let k = 0; k < set.length; k++) if (take(tile)) got.push(tile);   // real tiles first: with a real one to hand, a joker gets swapped out
    while (got.length < set.length && take('J')) got.push('J');
    missing += set.length - got.length;
    now.push(...(got.length === set.length ? got.map(c => ({ c, ask: false, set: id })) : set));
  }
  if (missing > 1 && seen.length > spaces - 2) return { down: [], loose: seen };
  return { down: now, loose };
}
