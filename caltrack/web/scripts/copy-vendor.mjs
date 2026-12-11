// Copies the ZXing UMD build next to the client so it can be loaded on demand
// as the barcode scanning fallback when the browser has no BarcodeDetector.
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(dirname(require.resolve('@zxing/library/package.json')), 'umd', 'index.min.js');

mkdirSync(join(root, 'vendor'), { recursive: true });
copyFileSync(source, join(root, 'vendor', 'zxing.min.js'));
console.log('Copied ZXing fallback to web/vendor/zxing.min.js');
