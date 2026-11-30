const ANONDROP_ORIGIN = 'https://anondrop.net';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB chunks
const KEY_RE = /^[a-z0-9]{8,48}$/i;

export async function registerAnonDropKey(): Promise<string> {
  const res = await fetch(`${ANONDROP_ORIGIN}/register`, {
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`AnonDrop register failed (${res.status})`);
  }
  const html = await res.text();
  const match = /localStorage\.setItem\(\s*['"]userkey['"]\s*,\s*['"]([a-z0-9]+)['"]\s*\)/i.exec(html);
  if (!match?.[1]) {
    throw new Error('Failed to parse AnonDrop user key');
  }
  return match[1];
}

export async function uploadBufferToAnonDrop(params: {
  buffer: Buffer;
  filename: string;
  key?: string;
  onProgress?: (pct: number, stage: string) => void;
}): Promise<{ url: string; id: string; key: string }> {
  const cleanKey = params.key && KEY_RE.test(params.key.trim()) ? params.key.trim() : await registerAnonDropKey();
  params.onProgress?.(45, 'Starting cloud session...');

  // Step 1: Initiate upload session
  const initUrl = `${ANONDROP_ORIGIN}/initiateupload?filename=${encodeURIComponent(params.filename)}&key=${encodeURIComponent(cleanKey)}`;
  const initRes = await fetch(initUrl, {
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(15000),
  });
  if (!initRes.ok) {
    await initRes.body?.cancel().catch(() => {});
    throw new Error(`AnonDrop initiateupload failed (${initRes.status})`);
  }
  const sessionHash = (await initRes.text()).trim();
  if (!sessionHash) {
    throw new Error('AnonDrop did not return a session hash');
  }

  // Step 2: Upload raw binary chunks (application/octet-stream)
  const totalSize = params.buffer.length;
  const totalChunks = Math.max(1, Math.ceil(totalSize / CHUNK_SIZE));

  for (let i = 0; i < totalChunks; i++) {
    const start = i * CHUNK_SIZE;
    const end = Math.min(start + CHUNK_SIZE, totalSize);
    const chunk = params.buffer.subarray(start, end);

    const chunkUrl =
      `${ANONDROP_ORIGIN}/uploadchunk?session_hash=${encodeURIComponent(sessionHash)}` +
      `&chunk_index=${i}&size=${chunk.length}`;

    const res = await fetch(chunkUrl, {
      method: 'POST',
      headers: {
        'User-Agent': UA,
        'Content-Type': 'application/octet-stream',
      },
      body: new Uint8Array(chunk),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new Error(`AnonDrop chunk ${i} failed (${res.status})`);
    }
    await res.body?.cancel().catch(() => {});
    const uploadPct = 50 + Math.round(((i + 1) / totalChunks) * 45);
    params.onProgress?.(uploadPct, `Uploading to cloud (${i + 1}/${totalChunks})...`);
  }

  // Step 3: Finalize upload
  params.onProgress?.(97, 'Finalizing cloud save...');
  const endUrl =
    `${ANONDROP_ORIGIN}/endupload?session_hash=${encodeURIComponent(sessionHash)}` +
    `&size=${totalSize}`;
  const endRes = await fetch(endUrl, {
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(20000),
  });
  if (!endRes.ok) {
    await endRes.body?.cancel().catch(() => {});
    throw new Error(`AnonDrop endupload failed (${endRes.status})`);
  }

  const body = await endRes.text();
  const issuedKey = endRes.headers.get('x-account-key')?.trim() || cleanKey;
  const linkMatch = /https?:\/\/[^\s"'<>]+\/([A-Za-z0-9]+)/.exec(body);
  if (!linkMatch) {
    throw new Error('AnonDrop did not return a share URL');
  }

  return {
    url: linkMatch[0],
    id: linkMatch[1],
    key: issuedKey,
  };
}

export async function resolveAnonDropDirectUrl(shareUrl: string): Promise<string | null> {
  let parsed: URL;
  try {
    parsed = new URL(shareUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'anondrop.net') {
    return null;
  }
  if (parsed.searchParams.get('download') === 'true') {
    return parsed.toString();
  }

  try {
    const res = await fetch(parsed.toString(), {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const html = await res.text();
    const match = /href=["']([^"']+\?download=true)["']/i.exec(html);
    if (!match?.[1]) return null;
    return new URL(match[1], ANONDROP_ORIGIN).toString();
  } catch {
    return null;
  }
}
