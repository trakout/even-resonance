// Match up to four predicted speaker slots to reference identities by maximum
// total overlap. Dynamic programming has O(reference speakers × 2^4 × 4) cost.
export function matchedFrames(pairs) {
  let best = new Map([[0, 0]]);
  for (const counts of pairs.values()) {
    const next = new Map(best);
    for (const [mask, score] of best) {
      for (const [speaker, count] of counts) {
        const bit = 1 << (speaker - 1);
        if (mask & bit) continue;
        const key = mask | bit;
        next.set(key, Math.max(next.get(key) || 0, score + count));
      }
    }
    best = next;
  }
  return Math.max(...best.values());
}
export function countPairs(pairs, reference, predicted) {
  for (const speaker of reference) {
    if (!pairs.has(speaker)) pairs.set(speaker, new Map());
    const row = pairs.get(speaker);
    for (const slot of predicted) row.set(slot, (row.get(slot) || 0) + 1);
  }
}
