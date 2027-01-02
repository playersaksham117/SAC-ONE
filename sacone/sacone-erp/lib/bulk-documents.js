/**
 * Several printable documents (each a full HTML page from documentHtml) as one print job:
 * their styles once, then each document's body, every one starting on a new page.
 */
export function combineHtml(pages) {
  if (!pages.length) return '';
  if (pages.length === 1) return pages[0];
  const styles = [];
  const bodies = [];
  for (const html of pages) {
    for (const m of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) {
      if (!styles.includes(m[1])) styles.push(m[1]);
    }
    const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html);
    bodies.push(body ? body[1] : html);
  }
  const title = /<title>([\s\S]*?)<\/title>/i.exec(pages[0])?.[1] || 'Documents';
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title} + ${pages.length - 1} more</title>
<style>${styles.join('\n')}
.bulk-doc{break-after:page;page-break-after:always}
.bulk-doc:last-child{break-after:auto;page-break-after:auto}
</style></head><body>${bodies.map((b) => `<div class="bulk-doc">${b}</div>`).join('')}</body></html>`;
}

/** Run fn over items one at a time (bills are re-posted in order); returns { done, failed: [{item, error}] }. */
export async function runEach(items, fn, onProgress) {
  const failed = [];
  let done = 0;
  for (let i = 0; i < items.length; i += 1) {
    try {
      await fn(items[i]);
      done += 1;
    } catch (e) {
      failed.push({ item: items[i], error: e.message || String(e) });
    }
    onProgress?.(i + 1, items.length);
  }
  return { done, failed };
}
