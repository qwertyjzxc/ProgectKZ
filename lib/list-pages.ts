// The API can return fewer rows than requested when PostgREST caps a page.
export async function listPages<T extends { id: string | number }>(path: string, signal?: AbortSignal) {
  const url = new URL(path, window.location.origin);
  const rows = new Map<string | number, T>();
  const size = 250;
  let total: number | undefined;
  url.searchParams.set("limit", String(size));
  for (let offset = 0; ; ) {
    url.searchParams.set("offset", String(offset));
    const response = await fetch(url, { signal });
    const page = await response.json();
    if (!response.ok || !Array.isArray(page)) throw new Error(page?.error || "Не удалось загрузить список");
    const previous = rows.size;
    for (const row of page) rows.set(row.id, row);
    offset += page.length;
    const header = response.headers.get("X-Total-Count");
    if (header != null) total = Number(header);
    if (!page.length || (total === undefined ? page.length < size : offset >= total)) break;
    if (rows.size === previous) throw new Error("Список изменился. Обновите страницу.");
  }
  return [...rows.values()];
}
