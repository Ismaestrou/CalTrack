// Maps Open Food Facts product fields to the internal FoodProduct schema.

const KJ_PER_KCAL = 4.184;

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function round(value, decimals) {
  if (value === null) return null;
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}

function firstNonEmpty(...values) {
  for (const v of values) {
    if (typeof v === 'string' && v.trim() !== '') return v.trim();
  }
  return null;
}

/** Reads a nutrient per 100 g; falls back to scaling the per-serving value when only that is supplied. */
function per100g(nutriments, key, servingGrams) {
  const direct = toNumber(nutriments[`${key}_100g`]);
  if (direct !== null) return direct;
  const perServing = toNumber(nutriments[`${key}_serving`]);
  if (perServing !== null && servingGrams) return (perServing / servingGrams) * 100;
  return null;
}

/** Parses grams from a serving size label such as "30 g" or "1 bar (45g)". */
export function parseServingGrams(servingSize) {
  if (typeof servingSize !== 'string') return null;
  const match = servingSize.match(/(\d+(?:[.,]\d+)?)\s*(g|gr|grams?|ml)\b/i);
  return match ? toNumber(match[1]) : null;
}

/**
 * Normalizes an Open Food Facts product into the internal product record.
 * Energy is always returned in kcal; kJ values are converted.
 */
export function normalizeOffProduct(barcode, off) {
  const nutriments = off?.nutriments ?? {};
  const servingSize = firstNonEmpty(off?.serving_size);
  const servingGrams = toNumber(off?.serving_quantity) ?? parseServingGrams(servingSize);

  let kcal = per100g(nutriments, 'energy-kcal', servingGrams);
  if (kcal === null) {
    const kj = per100g(nutriments, 'energy-kj', servingGrams) ?? per100g(nutriments, 'energy', servingGrams);
    if (kj !== null) kcal = kj / KJ_PER_KCAL;
  }

  const product = {
    barcode,
    product_name:
      firstNonEmpty(off?.product_name, off?.product_name_en, off?.product_name_es, off?.generic_name) ??
      `Product ${barcode}`,
    brand: firstNonEmpty(String(off?.brands ?? '').split(',')[0]),
    serving_size: servingSize,
    serving_quantity_g: round(servingGrams, 1),
    kcal_100g: round(kcal, 1),
    protein_100g: round(per100g(nutriments, 'proteins', servingGrams), 2),
    carbs_100g: round(per100g(nutriments, 'carbohydrates', servingGrams), 2),
    fat_100g: round(per100g(nutriments, 'fat', servingGrams), 2),
    source: 'openfoodfacts',
  };
  return product;
}

/** Lists nutrition fields the provider did not supply, so the client can make missing data explicit. */
export function missingFields(product) {
  return ['kcal_100g', 'protein_100g', 'carbs_100g', 'fat_100g'].filter((k) => product[k] === null);
}
