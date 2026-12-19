/** POSTs JSON to our own API with a fresh idempotency key; returns the status, or 0 if the network failed. */
export async function postJson(url: string, body: unknown, key: string): Promise<number> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': key },
      body: JSON.stringify(body),
    });
    return res.status;
  } catch {
    return 0;
  }
}
