// Keep legacy ranges readable while new cards store comma-separated options.
export function roomOptions(value: string) {
  const values = new Set<string>();
  for (const match of value.matchAll(/(\d+)(?:\s*[-–—]\s*(\d+))?/g)) {
    const first = Number(match[1]);
    const last = Number(match[2] || first);
    for (let n = 1; n <= 4; n++) if (first <= n && n <= last) values.add(String(n));
    if (last >= 5) values.add("5+");
  }
  return [...values].sort();
}
