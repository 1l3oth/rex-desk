const LIBRARY = 'https://ollama.com/search?c=tools', REGISTRY = 'https://registry.ollama.ai/v2/library';

// Ollama has no API for its library, so the page is read: name, sizes and downloads of each model that can use tools.
export function parseLibrary(html) {
  return String(html).split('href="/library/').slice(1).flatMap(part => {
    const card = part.split('</a>')[0], name = /^[\w.-]+/.exec(card)?.[0], downloads = Number(/title="([\d,]+) downloads"/.exec(card)?.[1]?.replaceAll(',', '')) || 0;
    if (!name || !downloads) return [];
    const sizes = [...card.matchAll(/>\s*(e?\d+(?:\.\d+)?[bm])\s*</g)].map(match => match[1]);
    return (sizes.length ? sizes : ['latest']).map(tag => ({ id: `${name}:${tag}`, name, tag, downloads }));
  });
}
async function bytesOf(item, fetcher) {
  try {
    const response = await fetcher(`${REGISTRY}/${item.name}/manifests/${item.tag}`, { headers: { Accept: 'application/vnd.docker.distribution.manifest.v2+json' }, signal: AbortSignal.timeout(10000) });
    return response.ok ? ((await response.json()).layers || []).reduce((sum, layer) => sum + (layer.size || 0), 0) : 0;
  } catch { return 0; }
}
// The models people download most that fit in this computer's memory with room left for other apps.
export async function libraryModels({ memory, fetcher = fetch, share = 0.6 }) {
  const response = await fetcher(LIBRARY, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Ollama's library answered ${response.status}.`);
  const items = await Promise.all(parseLibrary(await response.text()).map(async item => ({ id: item.id, downloads: item.downloads, size: await bytesOf(item, fetcher) })));
  return items.filter(item => item.size && item.size <= memory * share).sort((left, right) => right.downloads - left.downloads || right.size - left.size);
}
