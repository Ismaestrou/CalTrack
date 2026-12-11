// Camera barcode scanning: native BarcodeDetector when available, ZXing as fallback.

interface DetectedBarcode { rawValue: string; format: string }
interface BarcodeDetectorLike { detect(source: CanvasImageSource): Promise<DetectedBarcode[]> }
interface BarcodeDetectorCtor {
  new (options?: { formats: string[] }): BarcodeDetectorLike;
  getSupportedFormats(): Promise<string[]>;
}

// Minimal typing of the ZXing UMD global (vendor/zxing.min.js).
interface ZXingGlobal {
  MultiFormatReader: new () => { setHints(h: Map<number, unknown>): void; decodeWithState(b: unknown): { getText(): string } };
  HTMLCanvasElementLuminanceSource: new (c: HTMLCanvasElement) => unknown;
  HybridBinarizer: new (s: unknown) => unknown;
  BinaryBitmap: new (b: unknown) => unknown;
  DecodeHintType: { POSSIBLE_FORMATS: number; TRY_HARDER: number };
  BarcodeFormat: { EAN_13: number; EAN_8: number; UPC_A: number; UPC_E: number };
}

declare global {
  interface Window { BarcodeDetector?: BarcodeDetectorCtor; ZXing?: ZXingGlobal }
}

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
const SCAN_INTERVAL_MS = 200;

export type ScannerEngine = 'BarcodeDetector' | 'ZXing';

export function cameraAvailable(): boolean {
  return window.isSecureContext && !!navigator.mediaDevices?.getUserMedia;
}

let zxingLoading: Promise<ZXingGlobal> | null = null;
function loadZXing(): Promise<ZXingGlobal> {
  if (window.ZXing) return Promise.resolve(window.ZXing);
  zxingLoading ??= new Promise<ZXingGlobal>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/vendor/zxing.min.js';
    script.async = true;
    script.onload = () => (window.ZXing ? resolve(window.ZXing) : reject(new Error('ZXing failed to load')));
    script.onerror = () => {
      zxingLoading = null;
      reject(new Error('Could not load the barcode scanning library.'));
    };
    document.head.appendChild(script);
  });
  return zxingLoading;
}

async function nativeDetector(): Promise<BarcodeDetectorLike | null> {
  const Ctor = window.BarcodeDetector;
  if (!Ctor) return null;
  try {
    const supported = await Ctor.getSupportedFormats();
    const formats = FORMATS.filter((f) => supported.includes(f));
    return formats.length ? new Ctor({ formats }) : null;
  } catch {
    return null;
  }
}

export class BarcodeScanner {
  private stream: MediaStream | null = null;
  private timer: number | null = null;
  private stopped = true;
  engine: ScannerEngine | null = null;

  constructor(private video: HTMLVideoElement) {}

  /** Opens the camera and calls onDetect once with the first barcode read twice in a row. */
  async start(onDetect: (code: string) => void): Promise<ScannerEngine> {
    if (!cameraAvailable()) {
      throw new Error('Camera access needs HTTPS (or localhost). Type the barcode instead.');
    }
    this.stopped = false;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
    } catch (err) {
      this.stopped = true;
      const name = (err as DOMException)?.name;
      if (name === 'NotAllowedError') throw new Error('Camera permission was denied. Type the barcode instead.');
      if (name === 'NotFoundError') throw new Error('No camera found on this device. Type the barcode instead.');
      throw new Error('The camera could not be started. Type the barcode instead.');
    }
    if (this.stopped) {
      this.stop();
      throw new Error('Scanning cancelled.');
    }
    this.video.srcObject = this.stream;
    this.video.setAttribute('playsinline', 'true');
    this.video.muted = true;
    await this.video.play();

    const native = await nativeDetector();
    let read: () => Promise<string | null>;
    if (native) {
      this.engine = 'BarcodeDetector';
      read = async () => {
        const found = await native.detect(this.video);
        return found[0]?.rawValue ?? null;
      };
    } else {
      this.engine = 'ZXing';
      const Z = await loadZXing();
      const reader = new Z.MultiFormatReader();
      const hints = new Map<number, unknown>();
      hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.UPC_E]);
      hints.set(Z.DecodeHintType.TRY_HARDER, true);
      reader.setHints(hints);
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      read = async () => {
        const w = this.video.videoWidth;
        const h = this.video.videoHeight;
        if (!ctx || !w || !h) return null;
        canvas.width = w;
        canvas.height = h;
        ctx.drawImage(this.video, 0, 0, w, h);
        try {
          const bitmap = new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(canvas)));
          return reader.decodeWithState(bitmap).getText();
        } catch {
          return null; // nothing found in this frame
        }
      };
    }

    let previous: string | null = null;
    const tick = async () => {
      if (this.stopped) return;
      let code: string | null = null;
      try {
        code = await read();
      } catch {
        code = null;
      }
      if (code && /^\d{8,14}$/.test(code)) {
        if (code === previous) {
          this.stop();
          onDetect(code);
          return;
        }
        previous = code;
      }
      this.timer = window.setTimeout(tick, SCAN_INTERVAL_MS);
    };
    tick();
    return this.engine;
  }

  stop(): void {
    this.stopped = true;
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
  }
}
