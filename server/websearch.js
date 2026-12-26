/**
 * Lightweight web search for historical, mathematical, and philosophical context
 * (Wikipedia REST API + DuckDuckGo Instant Answer API, zero API keys required).
 */

export async function searchWeb(query) {
  const q = String(query || '').trim();
  if (!q) return 'No search query provided.';
  const snippets = [];

  try {
    const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=3&utf8=1&format=json`;
    const res = await fetch(wikiUrl, { signal: AbortSignal.timeout(5000), headers: { 'user-agent': 'BooleStudyApp/1.0' } });
    if (res.ok) {
      const data = await res.json();
      for (const hit of (data.query?.search || [])) {
        const clean = String(hit.snippet || '').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
        snippets.push(`[Wikipedia: ${hit.title}] ${clean}`);
      }
    }
  } catch {
    // Ignore network / timeout errors gracefully
  }

  try {
    const ddgUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(q)}&format=json&no_html=1&skip_disambig=1`;
    const res = await fetch(ddgUrl, { signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      const data = await res.json();
      if (data.AbstractText) {
        snippets.push(`[${data.AbstractSource || 'Reference'}] ${data.AbstractText}`);
      }
    }
  } catch {
    // Ignore network / timeout errors gracefully
  }

  return snippets.length
    ? snippets.join('\n')
    : 'No external web results were returned for this query; rely on the retrieved book passages.';
}
