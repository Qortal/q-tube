/** A mix of people's Revs: everybody's newest first, then everybody's next one. */
export function mixOfRevs<T extends { name: string; created: number }>(revs: readonly T[], max: number): T[] {
  const by = new Map<string, T[]>();
  for (const r of [...revs].sort((a, b) => b.created - a.created)) {
    const who = r.name.toLowerCase();
    const own = by.get(who);
    if (own) own.push(r);
    else by.set(who, [r]);
  }
  const out: T[] = [];
  for (let turn = 0; out.length < max; turn++) {
    const next = [...by.values()].flatMap((own) => own[turn] ?? []);
    if (!next.length) break;
    out.push(...next);
  }
  return out.slice(0, max);
}
