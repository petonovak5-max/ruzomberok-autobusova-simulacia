import { readFileSync } from 'node:fs';
let cached;
export function loadData() {
  if (cached) return cached;
  const src = readFileSync(new URL('../data/ruzomberok-data.js', import.meta.url), 'utf8');
  const json = src.slice(src.indexOf('=') + 1, src.lastIndexOf(';'));
  cached = JSON.parse(json);
  return cached;
}
