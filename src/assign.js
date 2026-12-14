export const shuffle = (list) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const blocked = (exclusions) => new Set(exclusions.flatMap(([a, b]) => [`${a}-${b}`, `${b}-${a}`]));

const TRIES = 2000;
const NODE_BUDGET = 200000;

// Exact fallback for 'random' mode: a perfect matching in the allowed giver -> receiver graph
// (randomized Kuhn's algorithm). Returns null only if no valid draw exists.
export function matching(ids, ok) {
  const giverOf = new Map(); // receiver -> giver
  const place = (g, seen) => {
    for (const r of shuffle(ids)) {
      if (seen.has(r) || !ok([g, r])) continue;
      seen.add(r);
      if (!giverOf.has(r) || place(giverOf.get(r), seen)) {
        giverOf.set(r, g);
        return true;
      }
    }
    return false;
  };
  for (const g of shuffle(ids)) if (!place(g, new Set())) return null;
  const receiverOf = new Map([...giverOf].map(([r, g]) => [g, r]));
  return ids.map((g) => [g, receiverOf.get(g)]);
}

// Fallback for 'cycle' mode: randomized depth-first search for a ring through everyone.
// Gives up after NODE_BUDGET steps, which only matters for large groups with very dense exclusions.
export function ring(ids, ok, budget = NODE_BUDGET) {
  const start = ids[0];
  const path = [start];
  const used = new Set(path);
  let nodes = 0;
  const walk = () => {
    if (++nodes > budget) return false;
    if (path.length === ids.length) return ok([path.at(-1), start]);
    for (const next of shuffle(ids)) {
      if (used.has(next) || !ok([path.at(-1), next])) continue;
      used.add(next);
      path.push(next);
      if (walk()) return true;
      path.pop();
      used.delete(next);
    }
    return false;
  };
  return walk() ? path.map((g, i) => [g, path[(i + 1) % path.length]]) : null;
}

// Returns [[giver, receiver], ...] or null if no valid draw exists.
// mode 'random': any derangement (may form several small loops). mode 'cycle': one loop through everyone.
// Quick random shuffles first (uniform and fast when exclusions are loose), then an exact search.
export function draw(ids, exclusions, mode) {
  if (ids.length < 2) return null;
  const bad = blocked(exclusions);
  const ok = ([g, r]) => g !== r && !bad.has(`${g}-${r}`);
  for (let t = 0; t < TRIES; t++) {
    const o = shuffle(ids);
    const pairs = mode === 'cycle' ? o.map((g, i) => [g, o[(i + 1) % o.length]]) : ids.map((g, i) => [g, o[i]]);
    if (pairs.every(ok)) return pairs;
  }
  return mode === 'cycle' ? ring(shuffle(ids), ok) : matching(ids, ok);
}

// rows: staged assignments joined with names (giver_id, giver_name, receiver_id, theme_id, theme).
// Returns human-readable warnings; manual overrides may break rules, the admin decides.
export function problems(rows, exclusions) {
  const bad = blocked(exclusions);
  const name = new Map(rows.map((r) => [r.giver_id, r.giver_name]));
  const received = new Map(rows.map((r) => [r.giver_id, 0]));
  const themes = new Set();
  const out = [];
  for (const r of rows) {
    if (r.giver_id === r.receiver_id) out.push(`${r.giver_name} gives to themselves`);
    else if (bad.has(`${r.giver_id}-${r.receiver_id}`)) out.push(`${r.giver_name} → ${name.get(r.receiver_id)} is an excluded pair`);
    received.set(r.receiver_id, (received.get(r.receiver_id) ?? 0) + 1);
    if (themes.has(r.theme_id)) out.push(`Theme "${r.theme}" is used more than once`);
    themes.add(r.theme_id);
  }
  for (const [id, n] of received) if (n !== 1) out.push(`${name.get(id)} receives ${n} gifts`);
  return out;
}
