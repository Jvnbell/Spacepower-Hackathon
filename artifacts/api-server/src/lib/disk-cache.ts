import { mkdir, readFile, writeFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { logger } from "./logger";

const cacheDir = () => process.env.SW_CACHE_DIR ?? join(tmpdir(), "space-weather-cache");

/**
 * Fetch text with a disk-backed cache. Some public providers (CelesTrak) refuse
 * repeat downloads inside their update window, so successful responses are
 * kept on disk and reused across server restarts. When a refresh fails, the
 * last good copy is returned and marked stale.
 */
export async function cachedText(key: string, url: string, maxAgeMs: number, timeoutMs = 30000): Promise<{
  text: string | null; fetchedAt: string | null; stale: boolean; error: string | null;
}> {
  const DIR = cacheDir();
  const file = join(DIR, `${key}.txt`);
  let cached: { text: string; fetchedAt: string } | null = null;
  try {
    const info = await stat(file);
    cached = { text: await readFile(file, "utf8"), fetchedAt: info.mtime.toISOString() };
  } catch { /* no cached copy */ }
  if (cached && Date.now() - Date.parse(cached.fetchedAt) < maxAgeMs) {
    return { ...cached, stale: false, error: null };
  }
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    if (!text.trim()) throw new Error("Empty response");
    await mkdir(DIR, { recursive: true });
    await writeFile(file, text);
    return { text, fetchedAt: new Date().toISOString(), stale: false, error: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Fetch failed";
    logger.warn({ key, error: message }, "Cached source refresh failed");
    return cached ? { ...cached, stale: true, error: message } : { text: null, fetchedAt: null, stale: true, error: message };
  }
}
