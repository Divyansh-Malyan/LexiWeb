export function normalizeLookupTerm(value: string): string | null {
  const normalized = value.normalize('NFKC')
    .replace(/[‘’]/g, "'")
    .replace(/^[\s"“”'()[\]{}.,;:!?]+|[\s"“”'()[\]{}.,;:!?]+$/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized || normalized.length > 80) return null;
  if (!/^[\p{L}\p{M}]+(?:[' -][\p{L}\p{M}]+){0,3}$/u.test(normalized)) return null;
  return normalized.toLocaleLowerCase('en-US');
}

export function dictionaryShardKey(value: string): string {
  const normalized = value.toLocaleLowerCase('en-US').replace(/[^a-z0-9]/g, '').slice(0, 2);
  return (normalized || '__').padEnd(2, '_');
}

export function conservativeLemmas(value: string): string[] {
  if (value.includes(' ') || value.includes('-') || value.includes("'")) return [];
  const candidates = new Set<string>();
  const add = (candidate: string) => { if (candidate.length >= 3 && candidate !== value) candidates.add(candidate); };
  if (value.endsWith('ies') && value.length > 4) add(`${value.slice(0, -3)}y`);
  if (value.endsWith('ves') && value.length > 4) {
    add(`${value.slice(0, -3)}f`);
    add(`${value.slice(0, -3)}fe`);
  }
  if (value.endsWith('ing') && value.length > 5) {
    const root = value.slice(0, -3);
    add(root);
    add(`${root}e`);
    if (/([b-df-hj-np-tv-z])\1$/u.test(root)) add(root.slice(0, -1));
  }
  if (value.endsWith('ed') && value.length > 4) {
    const root = value.slice(0, -2);
    add(root);
    add(`${root}e`);
    if (/([b-df-hj-np-tv-z])\1$/u.test(root)) add(root.slice(0, -1));
  }
  if (value.endsWith('es') && value.length > 4) {
    add(value.slice(0, -2));
    add(value.slice(0, -1));
  } else if (value.endsWith('s') && !value.endsWith('ss') && value.length > 3) add(value.slice(0, -1));
  return [...candidates];
}
