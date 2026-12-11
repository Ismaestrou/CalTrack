// Internal REST client for the diary (Python) and catalog (Node) services.
import { HttpError } from './errors.js';

export function createServiceClient({ name, baseUrl, internalToken, timeoutMs = 8000, fetchImpl = fetch }) {
  /**
   * Calls the service and returns { status, body }. Network failures become 502 errors.
   */
  async function call(path, { method = 'GET', userId, query, body } = {}) {
    const url = new URL(path, baseUrl);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
      }
    }
    const headers = { Accept: 'application/json' };
    if (internalToken) headers['X-Internal-Token'] = internalToken;
    if (userId) headers['X-User-Id'] = userId;
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    let res;
    try {
      res = await fetchImpl(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new HttpError(502, 'UPSTREAM_UNAVAILABLE', `The ${name} service is not reachable.`);
    }
    if (res.status === 204) return { status: 204, body: null };
    const text = await res.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      throw new HttpError(502, 'UPSTREAM_ERROR', `The ${name} service returned an invalid response.`);
    }
    return { status: res.status, body: parsed };
  }

  return { call, name };
}
