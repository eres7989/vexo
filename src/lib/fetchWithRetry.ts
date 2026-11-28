/**
 * Fetches JSON with automatic exponential-backoff retries on network errors or 5xx/429 responses.
 */
export async function fetchJsonWithRetry<T = unknown>(
  url: string,
  options?: RequestInit & { retries?: number; baseDelayMs?: number }
): Promise<T | null> {
  const retries = options?.retries ?? 2;
  const baseDelayMs = options?.baseDelayMs ?? 800;

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (options?.signal?.aborted) return null;
    try {
      const res = await fetch(url, options);
      if (res.ok) {
        return (await res.json()) as T;
      }
      if (res.status < 500 && res.status !== 429) {
        return null;
      }
    } catch {
      if (options?.signal?.aborted) return null;
    }

    if (attempt < retries) {
      await new Promise((r) => window.setTimeout(r, baseDelayMs * (attempt + 1)));
    }
  }
  return null;
}
