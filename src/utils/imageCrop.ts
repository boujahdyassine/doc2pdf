export type NormalizedBox = [number, number, number, number]; // [ymin, xmin, ymax, xmax] in 0..1000

export interface CroppedAssetResult {
  dataUrl: string;
  width: number;
  height: number;
}

/**
 * Validates that a string is a safe raster image data URL before embedding in <img> or exporters.
 */
export function isSafeImageDataUrl(value: string | undefined): value is string {
  if (!value || typeof value !== 'string') return false;
  return /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/.test(value);
}

/**
 * Validates and clamps a Gemini 0..1000 normalized bounding box [ymin, xmin, ymax, xmax].
 */
export function normalizeBox(raw: unknown): NormalizedBox | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const nums = raw.map((v) => (typeof v === 'number' ? v : Number(v)));
  if (nums.some((n) => !Number.isFinite(n))) return null;

  const clamp = (n: number) => Math.max(0, Math.min(1000, n));
  const ymin = clamp(Math.min(nums[0], nums[2]));
  const ymax = clamp(Math.max(nums[0], nums[2]));
  const xmin = clamp(Math.min(nums[1], nums[3]));
  const xmax = clamp(Math.max(nums[1], nums[3]));

  // Reject degenerate/tiny boxes (< 1.5% of page width or height)
  if (ymax - ymin < 15 || xmax - xmin < 15) return null;
  return [ymin, xmin, ymax, xmax];
}

function loadHtmlImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode source image for cropping.'));
    img.src = dataUrl;
  });
}

/**
 * Smooth adaptive grayscale paper-whitening filter.
 * Estimates local paper brightness on a coarse grid so phone shadows and paper creases
 * become pure #FFFFFF while logos, thin curves, Greek letters, and arrows stay crisp dark ink.
 */
function enhanceScanCanvas(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  if (w < 4 || h < 4) return;

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  const pixelCount = w * h;

  // Convert to grayscale luminance array
  const lum = new Uint8ClampedArray(pixelCount);
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    lum[p] = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
  }

  // Coarse grid local background estimation (handles uneven lighting & fold shadows)
  const gridCols = Math.max(2, Math.min(8, Math.round(w / 70)));
  const gridRows = Math.max(2, Math.min(8, Math.round(h / 70)));
  const tileW = w / gridCols;
  const tileH = h / gridRows;

  // Global fallback white point (85th percentile)
  const globalHist = new Uint32Array(256);
  for (let p = 0; p < pixelCount; p += 1) globalHist[lum[p]] += 1;
  let globalWhite = 215;
  {
    const target = Math.floor(pixelCount * 0.85);
    let acc = 0;
    for (let v = 0; v < 256; v += 1) {
      acc += globalHist[v];
      if (acc >= target) {
        globalWhite = v;
        break;
      }
    }
  }
  globalWhite = Math.max(125, Math.min(252, globalWhite));

  const bgGrid = new Float32Array(gridCols * gridRows);
  const hist = new Uint32Array(256);

  for (let gy = 0; gy < gridRows; gy += 1) {
    const y0 = Math.floor(gy * tileH);
    const y1 = Math.min(h, Math.ceil((gy + 1) * tileH));
    for (let gx = 0; gx < gridCols; gx += 1) {
      const x0 = Math.floor(gx * tileW);
      const x1 = Math.min(w, Math.ceil((gx + 1) * tileW));
      hist.fill(0);
      let count = 0;
      for (let y = y0; y < y1; y += 1) {
        const rowOff = y * w;
        for (let x = x0; x < x1; x += 1) {
          hist[lum[rowOff + x]] += 1;
          count += 1;
        }
      }
      // Take the 82nd percentile in each tile as paper background
      let tileWhite = globalWhite;
      if (count > 0) {
        const target = Math.floor(count * 0.82);
        let acc = 0;
        for (let v = 0; v < 256; v += 1) {
          acc += hist[v];
          if (acc >= target) {
            tileWhite = v;
            break;
          }
        }
      }
      // Guard against a tile completely filled by a solid dark logo seal
      if (tileWhite < globalWhite * 0.72) {
        tileWhite = globalWhite;
      }
      bgGrid[gy * gridCols + gx] = Math.max(110, Math.min(255, tileWhite));
    }
  }

  // Bilinearly sample local paper white level and stretch smoothly into [0..255]
  for (let y = 0; y < h; y += 1) {
    const fy = Math.max(0, Math.min(gridRows - 1, (y + 0.5) / tileH - 0.5));
    const gy0 = Math.floor(fy);
    const gy1 = Math.min(gridRows - 1, gy0 + 1);
    const ty = fy - gy0;

    for (let x = 0; x < w; x += 1) {
      const fx = Math.max(0, Math.min(gridCols - 1, (x + 0.5) / tileW - 0.5));
      const gx0 = Math.floor(fx);
      const gx1 = Math.min(gridCols - 1, gx0 + 1);
      const tx = fx - gx0;

      const top = bgGrid[gy0 * gridCols + gx0] * (1 - tx) + bgGrid[gy0 * gridCols + gx1] * tx;
      const bot = bgGrid[gy1 * gridCols + gx0] * (1 - tx) + bgGrid[gy1 * gridCols + gx1] * tx;
      const localWhite = top * (1 - ty) + bot * ty;

      const p = y * w + x;
      let ratio = lum[p] / localWhite;

      // Smooth paper whitening: bright paper -> pure white, mid-gray ink stays dark and anti-aliased
      let out: number;
      if (ratio >= 0.87) {
        out = 255;
      } else if (ratio <= 0.38) {
        // Dark ink stays crisp charcoal-black (#111111 range)
        out = Math.round(14 + (ratio / 0.38) * 34);
      } else {
        // Smooth transition for thin curves, anti-aliased arcs, and small subscripts
        const t = (ratio - 0.38) / (0.87 - 0.38);
        const eased = Math.pow(t, 1.35);
        out = Math.round(48 + eased * (255 - 48));
      }

      const idx = p * 4;
      data[idx] = out;
      data[idx + 1] = out;
      data[idx + 2] = out;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

/**
 * Crops a normalized [ymin, xmin, ymax, xmax] (0..1000) region from a rotated page photo
 * and applies smooth adaptive paper-whitening so the crop looks cleanly printed on A4.
 */
export async function cropAndEnhanceRegion(
  rotatedDataUrl: string,
  rawBox: NormalizedBox,
  options?: { padPct?: number; maxEdge?: number; enhance?: boolean }
): Promise<CroppedAssetResult | null> {
  const box = normalizeBox(rawBox);
  if (!box) return null;

  const padPct = Math.max(0, options?.padPct ?? 0.002);
  const maxEdge = options?.maxEdge ?? 1200;
  const shouldEnhance = options?.enhance ?? true;

  let img: HTMLImageElement;
  try {
    img = await loadHtmlImage(rotatedDataUrl);
  } catch {
    return null;
  }

  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (srcW < 20 || srcH < 20) return null;

  const [ymin, xmin, ymax, xmax] = box;
  const padX = padPct > 0 ? Math.round(((xmax - xmin) / 1000) * srcW * padPct) : 0;
  const padY = padPct > 0 ? Math.round(((ymax - ymin) / 1000) * srcH * padPct) : 0;

  const sx = Math.max(0, Math.floor((xmin / 1000) * srcW) - padX);
  const sy = Math.max(0, Math.floor((ymin / 1000) * srcH) - padY);
  const ex = Math.min(srcW, Math.ceil((xmax / 1000) * srcW) + padX);
  const ey = Math.min(srcH, Math.ceil((ymax / 1000) * srcH) + padY);

  const cropW = ex - sx;
  const cropH = ey - sy;
  if (cropW < 12 || cropH < 12) return null;

  const scale = Math.min(1, maxEdge / Math.max(cropW, cropH));
  const outW = Math.max(12, Math.round(cropW * scale));
  const outH = Math.max(12, Math.round(cropH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, cropW, cropH, 0, 0, outW, outH);

  if (shouldEnhance) {
    enhanceScanCanvas(canvas);
  }

  return {
    dataUrl: canvas.toDataURL('image/png'),
    width: outW,
    height: outH,
  };
}

/**
 * Reads natural pixel dimensions of a PNG/JPEG data URL in the browser.
 */
export async function getImageDimensions(
  dataUrl: string
): Promise<{ width: number; height: number } | null> {
  if (!isSafeImageDataUrl(dataUrl)) return null;
  if (typeof Image === 'undefined') return null;
  try {
    const img = await loadHtmlImage(dataUrl);
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (width <= 0 || height <= 0) return null;
    return { width, height };
  } catch {
    return null;
  }
}

/**
 * Decodes a safe raster image data URL into raw bytes (works in both browser and Node).
 */
export function dataUrlToUint8Array(dataUrl: string): Uint8Array | null {
  if (!isSafeImageDataUrl(dataUrl)) return null;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const base64 = dataUrl.slice(commaIdx + 1).replace(/\s+/g, '');
  try {
    if (typeof atob === 'function') {
      const bin = atob(base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        bytes[i] = bin.charCodeAt(i);
      }
      return bytes;
    }
    // Node fallback for tests/smoke scripts
    const buf = Buffer.from(base64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  } catch {
    return null;
  }
}

/**
 * Reads PNG width & height directly from the PNG IHDR header bytes (works in Node & browser).
 */
export function readPngDimensionsFromBytes(
  bytes: Uint8Array
): { width: number; height: number } | null {
  if (bytes.length < 24) return null;
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47
  ) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}
