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
export function fill(exact, rack) {
  const have = {}; for (const t of rack) if (t) have[t] = (have[t] || 0) + 1;
  let jokers = have.J || 0; const got = exact.map(() => 0), jok = exact.map(() => 0);
  const order = exact.map((_, i) => i).sort((i, j) => (exact[i][1] > 2) - (exact[j][1] > 2) || i - j);
  for (const i of order) { const [t, n] = exact[i], k = Math.min(n, have[t] || 0); got[i] = k; have[t] = (have[t] || 0) - k; }
  // Jokers finish the groups closest to done first, so what is shown reads sensibly. The total is the same either way.
  for (const i of order.filter(i => exact[i][1] > 2).sort((i, j) => (exact[i][1] - got[i]) - (exact[j][1] - got[j]))) { const k = Math.min(jokers, exact[i][1] - got[i]); jok[i] = k; jokers -= k; }
  const natural = got.reduce((a, b) => a + b, 0), used = jok.reduce((a, b) => a + b, 0);
  const hard = exact.reduce((s, [, n], i) => s + (n < 3 ? got[i] : 0), 0);            // tiles held that a joker could never replace
  const started = exact.filter((_, i) => got[i] > 0).length;                          // groups with at least one real tile in them
  const stuck = exact.reduce((s, [, n], i) => s + (n < 3 ? n - got[i] : 0), 0);       // tiles still needed that a joker can't replace
  return { score: natural + used, natural, jokers: used, hard, stuck, started, got, jok };
}

// How close a hand really is: the tiles it has, less half a tile for each one it still needs that a joker can't replace, and
// half a tile if it is concealed, since discards can't be called. The halves are a judgment, set so the order agrees with
// Real Mah Jongg on every hand compared so far. Ties go to numbers nearer the middle, which fit into more hands.
const reach = (f, h) => f.score - f.stuck / 2 - (h.closed ? .5 : 0);
const better = (a, b) => b.reach - a.reach || b.score - a.score || a.edge - b.edge;
const edgeOf = (exact, got) => exact.reduce((s, [t], i) => s + (/^\d/.test(t) ? got[i] * Math.abs(Number(t[0]) - 5) : 0), 0);
// The nearest approaches. Two can come from the same line of the card if they keep different tiles, as on Real Mah Jongg.
// Each carries tied: how many approaches on the card are exactly as close.
export function suggest(hands, rack, howMany = 2) {
  const best = new Map();
  hands.forEach((h, order) => {
    for (const exact of h.exact) {
      const f = fill(exact, rack); if (!f.score) continue;
      const s = { hand: h, order, exact, ...f, reach: reach(f, h), edge: edgeOf(exact, f.got) };
      const key = order + '|' + exact.map(([t], i) => f.got[i] ? t + f.got[i] : '').filter(Boolean).sort().join(' '), was = best.get(key);
      if (!was || better(s, was) < 0) best.set(key, s);
    }
  });
  const all = [...best.values()].sort((a, b) => better(a, b) || a.order - b.order);
  return all.slice(0, howMany).map(s => ({ ...s, tied: all.filter(o => o.reach === s.reach).length }));
}

// Which places in the rack a suggestion uses: true = keep
export function keepers(s, rack) {
  const need = {}; s.exact.forEach(([t], i) => { need[t] = (need[t] || 0) + s.got[i]; }); need.J = s.jokers;
  return rack.map(t => { if (!t || !need[t]) return false; need[t]--; return true; });
}
