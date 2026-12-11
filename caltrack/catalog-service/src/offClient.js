// Open Food Facts adapter: GET /api/v2/product/{barcode}.json with timeouts and limited retries.

const FIELDS = [
  'code',
  'product_name',
  'product_name_en',
  'product_name_es',
  'generic_name',
  'brands',
  'serving_size',
  'serving_quantity',
  'nutriments',
].join(',');

export class ProviderUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ProviderUnavailableError';
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createOffClient({
  baseUrl = 'https://world.openfoodfacts.org',
  userAgent = 'CalTrack/0.1 (student prototype)',
  timeoutMs = 5000,
  retries = 2,
  fetchImpl = fetch,
} = {}) {
  /**
   * Returns the raw Open Food Facts product object, or null when the product does not exist.
   * Throws ProviderUnavailableError after the retry budget is spent.
   */
  async function getProduct(barcode) {
    const url = `${baseUrl.replace(/\/$/, '')}/api/v2/product/${encodeURIComponent(barcode)}.json?fields=${FIELDS}`;
    let lastError;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        const res = await fetchImpl(url, {
          headers: { 'User-Agent': userAgent, Accept: 'application/json' },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (res.status === 404) return null;
        if (res.status >= 500 || res.status === 429) {
          throw new ProviderUnavailableError(`Open Food Facts responded with HTTP ${res.status}`);
        }
        if (!res.ok) {
          throw new ProviderUnavailableError(`Unexpected HTTP ${res.status} from Open Food Facts`);
        }
        const body = await res.json();
        if (body?.status === 1 && body.product) return body.product;
        return null;
      } catch (err) {
        lastError = err;
        if (attempt < retries) await sleep(300 * (attempt + 1));
      }
    }
    throw new ProviderUnavailableError(lastError?.message ?? 'Open Food Facts is unavailable');
  }

  return { getProduct };
}
