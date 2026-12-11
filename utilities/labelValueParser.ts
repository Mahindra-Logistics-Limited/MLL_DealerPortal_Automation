/**
 * Reads "Label  Value" pairs out of the visible text of a popup/panel without depending on its HTML structure.
 * Labels are matched longest-first so "Vehicle Type" is never mistaken for "Type".
 * Works for both "Label: value" and label/value on separate lines or separated by tabs.
 */
/**
 * Removes the customer bar ("Customer: NAME - 1 Consignment(s)", plus its expand/collapse icon text) that the Preview and
 * LR Details screens show above the consignment block. Left in, it would be read as the end of the "Dedicated" value.
 */
export function stripCustomerBar(text: string): string {
  return text.replace(/^[ \t]*Customer:[^\n]*Consignment\(s\)[^\n]*\n(?:[ \t]*(?:expand_less|expand_more|Consignment \d+)[ \t]*\n?)*/gim, '');
}

export function parseLabelValues(text: string, labels: string[]): Record<string, string | undefined> {
  const flat = text.replace(/\u00a0/g, ' ').replace(/[ \t]*\n[ \t]*/g, '\n');
  const lower = flat.toLowerCase();
  const claimed: boolean[] = new Array(flat.length).fill(false);
  const found: { label: string; start: number; end: number }[] = [];

  for (const label of [...labels].sort((a, b) => b.length - a.length)) {
    const needle = label.toLowerCase();
    let from = 0;
    for (;;) {
      const at = lower.indexOf(needle, from);
      if (at === -1) break;
      const end = at + needle.length;
      const before = at === 0 ? ' ' : lower[at - 1];
      const after = end >= lower.length ? ' ' : lower[end];
      const wordStart = !/[a-z0-9_]/.test(before);
      const wordEnd = !/[a-z0-9_]/.test(after);
      const free = !claimed.slice(at, end).some(Boolean);
      if (wordStart && wordEnd && free) {
        for (let i = at; i < end; i++) claimed[i] = true;
        found.push({ label, start: at, end });
        break; // first free occurrence only
      }
      from = at + 1;
    }
  }

  found.sort((a, b) => a.start - b.start);
  const result: Record<string, string | undefined> = Object.fromEntries(labels.map((l) => [l, undefined]));
  found.forEach((f, i) => {
    const next = found[i + 1]?.start ?? flat.length;
    const raw = flat.slice(f.end, next).replace(/^[\s:\-–]+/, '').replace(/\s+/g, ' ').trim();
    result[f.label] = raw;
  });
  return result;
}
