/**
 * mediaCache.ts
 * Offline copies of cloud media, kept in the Cache API and handed to the
 * display as blob: URLs.
 *
 * The bytes have to be read back explicitly. Returning the original https URL
 * and trusting a service worker to answer for it works in a browser, but the
 * APK registers no worker (see main.tsx), so an offline TV had every slide on
 * disk and still asked the network for it.
 *
 * The cache itself is the only record of what is stored: a separate index
 * outlived "Clear cache" and claimed copies that were gone.
 */
const CACHE_NAME = 'media-cache-v1';

/** Give up on a download when nothing has arrived for this long. */
const STALL_MS = 30_000;

/** remote URL → blob: URL, so each image is materialised once per run. */
const objectUrls = new Map<string, string>();

let persistRequested = false;

async function readBody(res: Response, onChunk: () => void): Promise<Blob> {
  const type = res.headers.get('content-type') ?? 'image/jpeg';
  if (!res.body) return new Blob([await res.arrayBuffer()], { type });
  const reader = res.body.getReader();
  const chunks: BlobPart[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    onChunk();
    chunks.push(value as unknown as BlobPart);
  }
  return new Blob(chunks, { type });
}

export const MediaCache = {
  /** A blob: URL for the stored copy of [url], or null if there is none. */
  async localUrl(url: string): Promise<string | null> {
    const known = objectUrls.get(url);
    if (known) return known;
    try {
      const cache = await caches.open(CACHE_NAME);
      const blob = await (await cache.match(url))?.blob();
      if (!blob || blob.size === 0) return null;
      // Another caller may have got here first while the blob was being read.
      const existing = objectUrls.get(url);
      if (existing) return existing;
      const local = URL.createObjectURL(blob);
      objectUrls.set(url, local);
      return local;
    } catch {
      return null;
    }
  },

  /** Fetch and store [url]. Resolves to its blob: URL; throws on any failure. */
  async download(url: string): Promise<string> {
    if (!persistRequested) {
      persistRequested = true;
      // Ask not to be evicted when the box runs low on space.
      navigator.storage?.persist?.().catch(() => undefined);
    }

    // Missing from the oldest TV WebViews; there the stalled request is left to
    // die by itself, but nothing waits for it.
    const abort = typeof AbortController === 'undefined' ? null : new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let alive = (): void => undefined;
    const stalled = new Promise<never>((_, reject) => {
      alive = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          reject(new Error('Download stalled'));
          abort?.abort();
        }, STALL_MS);
      };
    });
    alive();
    const fetchBlob = async (): Promise<Blob> => {
      const res = await fetch(url, { mode: 'cors', ...(abort ? { signal: abort.signal } : {}) });
      if (!res.ok) throw new Error(`Download failed: ${res.status}`);
      return readBody(res, alive);
    };
    try {
      const blob = await Promise.race([fetchBlob(), stalled]);
      // A login or error page answering 200 must not be stored as a slide.
      if (blob.size === 0 || blob.type.startsWith('text/')) throw new Error(`Not an image: ${blob.type}`);
      const cache = await caches.open(CACHE_NAME);
      await cache.put(url, new Response(blob, { headers: { 'Content-Type': blob.type } }));
    } finally {
      clearTimeout(timer);
    }
    const local = await MediaCache.localUrl(url);
    if (!local) throw new Error('Stored copy could not be read back');
    return local;
  },

  /** Drops every stored file not in [keep], so deleted slides free their space. */
  async prune(keep: string[]): Promise<void> {
    try {
      const wanted = new Set(keep.map((u) => new URL(u, location.href).href));
      const cache = await caches.open(CACHE_NAME);
      for (const req of await cache.keys()) {
        if (!wanted.has(req.url)) await cache.delete(req);
      }
      for (const [url, local] of [...objectUrls]) {
        if (wanted.has(new URL(url, location.href).href)) continue;
        URL.revokeObjectURL(local);
        objectUrls.delete(url);
      }
    } catch {
      /* best effort -- a leftover file costs only disk space */
    }
  },
};

/** Clears the app's own caches but leaves downloaded media alone. */
export async function clearAppCaches(): Promise<void> {
  if (!('caches' in window)) return;
  const keys = await caches.keys();
  await Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)));
}
