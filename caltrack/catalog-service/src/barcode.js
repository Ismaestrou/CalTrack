// Barcode validation for EAN/UPC codes (EAN-8, UPC-A, EAN-13, GTIN-14).

const ALLOWED_LENGTHS = new Set([8, 12, 13, 14]);

/** GS1 mod-10 check digit validation for GTIN codes. */
export function hasValidCheckDigit(code) {
  const digits = code.split('').map(Number);
  const check = digits.pop();
  let sum = 0;
  // Weights alternate 3,1,3,1... starting from the digit next to the check digit.
  for (let i = digits.length - 1, w = 3; i >= 0; i -= 1, w = w === 3 ? 1 : 3) {
    sum += digits[i] * w;
  }
  return (10 - (sum % 10)) % 10 === check;
}

/**
 * Normalizes and validates a barcode.
 * Returns { ok: true, code } or { ok: false, reason }.
 * 8-digit codes may be EAN-8 or UPC-E (UPC-E uses a different check digit scheme),
 * so their check digit is not enforced.
 */
export function validateBarcode(raw) {
  const code = String(raw ?? '').trim().replace(/[\s-]/g, '');
  if (!/^\d+$/.test(code)) {
    return { ok: false, reason: 'Barcode must contain digits only.' };
  }
  if (!ALLOWED_LENGTHS.has(code.length)) {
    return { ok: false, reason: 'Barcode must have 8, 12, 13 or 14 digits (EAN/UPC).' };
  }
  if (code.length !== 8 && !hasValidCheckDigit(code)) {
    return { ok: false, reason: 'Barcode check digit is not valid.' };
  }
  return { ok: true, code };
}
