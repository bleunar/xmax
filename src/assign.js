export const shuffle = (list) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const blocked = (exclusions) => new Set(exclusions.flatMap(([a, b]) => [`${a}-${b}`, `${b}-${a}`]));

// Returns [[giver, receiver], ...] or null if no valid draw was found.
// mode 'random': any derangement (may form several small loops). mode 'cycle': one loop through everyone.
export function draw(ids, exclusions, mode) {
  const bad = blocked(exclusions);
  const ok = ([g, r]) => g !== r && !bad.has(`${g}-${r}`);
  // ponytail: rejection sampling, instant for <~50 people; dense exclusions may need backtracking
  for (let t = 0; t < 10000; t++) {
    const o = shuffle(ids);
    const pairs = mode === 'cycle' ? o.map((g, i) => [g, o[(i + 1) % o.length]]) : ids.map((g, i) => [g, o[i]]);
    if (pairs.every(ok)) return pairs;
  }
  return null;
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
