import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateBarcode } from '../src/barcode.js';
import { normalizeOffProduct, parseServingGrams, missingFields } from '../src/normalize.js';

test('accepts valid EAN-13 and UPC-A codes', () => {
  assert.deepEqual(validateBarcode('3017624010701'), { ok: true, code: '3017624010701' });
  assert.deepEqual(validateBarcode('0 49000 02890 4'), { ok: true, code: '049000028904' });
});

test('rejects malformed barcodes', () => {
  assert.equal(validateBarcode('abc').ok, false);
  assert.equal(validateBarcode('12345').ok, false);
  assert.equal(validateBarcode('3017624010702').ok, false); // wrong check digit
});

test('normalizes kcal, macros and serving info', () => {
  const p = normalizeOffProduct('3017624010701', {
    product_name: 'Nutella',
    brands: 'Ferrero, Nutella',
    serving_size: '15 g',
    serving_quantity: '15',
    nutriments: { 'energy-kcal_100g': 539, proteins_100g: 6.3, carbohydrates_100g: 57.5, fat_100g: 30.9 },
  });
  assert.equal(p.product_name, 'Nutella');
  assert.equal(p.brand, 'Ferrero');
  assert.equal(p.serving_quantity_g, 15);
  assert.equal(p.kcal_100g, 539);
  assert.equal(p.protein_100g, 6.3);
  assert.deepEqual(missingFields(p), []);
});

test('converts kJ to kcal and derives per-100 g values from per-serving values', () => {
  const p = normalizeOffProduct('12345670', {
    product_name: '',
    generic_name: 'Cereal bar',
    serving_size: '1 bar (40 g)',
    nutriments: { energy_100g: 1674, proteins_serving: 4, carbohydrates_serving: 24 },
  });
  assert.equal(p.product_name, 'Cereal bar');
  assert.equal(p.kcal_100g, 400.1);
  assert.equal(p.protein_100g, 10);
  assert.equal(p.carbs_100g, 60);
  assert.equal(p.fat_100g, null);
  assert.deepEqual(missingFields(p), ['fat_100g']);
});

test('parses serving grams from labels', () => {
  assert.equal(parseServingGrams('30 g'), 30);
  assert.equal(parseServingGrams('1 portion (12,5g)'), 12.5);
  assert.equal(parseServingGrams('1 cup'), null);
});
