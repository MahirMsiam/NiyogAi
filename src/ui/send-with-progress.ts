/** fetch has no upload progress, so uploads use XMLHttpRequest. Resolves with the status and parsed JSON (or {}). */
export function sendWithProgress(
  method: 'POST' | 'PUT',
  url: string,
  body: FormData,
  opts: { headers?: Record<string, string>; onProgress?: (percent: number) => void } = {},
): Promise<{ ok: boolean; status: number; json: unknown }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    for (const [k, v] of Object.entries(opts.headers ?? {})) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) opts.onProgress?.(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onerror = () => reject(new Error('network'));
    xhr.onload = () => {
      let json: unknown = {};
      try {
        json = JSON.parse(xhr.responseText);
      } catch {
        // non-JSON body: callers only need the status
      }
      resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, json });
    };
    xhr.send(body);
  });
}
