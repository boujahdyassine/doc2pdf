/**
 * Reads a File into a data URL string.
 */
export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Could not read file "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

/**
 * Strips the "data:...;base64," prefix from a data URL.
 */
export function dataUrlToBase64(dataUrl: string): { base64: string; mimeType: string } {
  const match = dataUrl.match(/^data:([^;]+);base64,([\s\S]+)$/);
  if (!match) {
    return { base64: dataUrl, mimeType: 'image/jpeg' };
  }
  return { mimeType: match[1], base64: match[2] };
}

/**
 * Applies clockwise rotation (0/90/180/270) and optionally downscales huge
 * phone camera photos (maxEdge = 2200px) so math symbols stay razor sharp
 * while upload requests stay fast and reliable.
 */
export async function prepareImageForConversion(
  dataUrl: string,
  rotation: 0 | 90 | 180 | 270,
  maxEdge = 2200
): Promise<{ dataUrl: string; base64: string; mimeType: 'image/jpeg' | 'image/png' }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const swap = rotation === 90 || rotation === 270;
      const srcW = img.naturalWidth || img.width;
      const srcH = img.naturalHeight || img.height;

      const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
      const drawW = Math.max(1, Math.round(srcW * scale));
      const drawH = Math.max(1, Math.round(srcH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = swap ? drawH : drawW;
      canvas.height = swap ? drawW : drawH;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas context unavailable while preparing image.'));
        return;
      }

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.save();
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();

      const outDataUrl = canvas.toDataURL('image/jpeg', 0.9);
      const { base64 } = dataUrlToBase64(outDataUrl);
      resolve({
        dataUrl: outDataUrl,
        base64,
        mimeType: 'image/jpeg',
      });
    };
    img.onerror = () => reject(new Error('Unable to decode image. Please use JPG, PNG, or WebP.'));
    img.src = dataUrl;
  });
}

export function isSupportedImageFile(file: File): boolean {
  const mime = file.type.toLowerCase();
  if (mime === 'image/jpeg' || mime === 'image/png' || mime === 'image/webp') {
    return true;
  }
  const lower = file.name.toLowerCase();
  return lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.png') || lower.endsWith('.webp');
}

export function isSupportedStyleFile(file: File): boolean {
  if (isSupportedImageFile(file)) return true;
  if (file.type.toLowerCase() === 'application/pdf') return true;
  return file.name.toLowerCase().endsWith('.pdf');
}
