export const MIN_ILLUSTRATION_PX = 60;

export function formatImageId(index: number): string {
  return `IMG_${String(index).padStart(3, '0')}`;
}

export function formatImageTag(index: number): string {
  return `[[${formatImageId(index)}]]`;
}

export interface DecodedPngImage {
  dataUrl: string;
  width: number;
  height: number;
}

/**
 * Decodes any browser-supported image Blob, filters out tiny icons (< 60px),
 * and converts to PNG preserving original pixel dimensions.
 */
export async function blobToPngImage(
  blob: Blob
): Promise<DecodedPngImage | null> {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không thể giải mã ảnh.'));
      el.src = objectUrl;
    });

    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;

    if (width < MIN_ILLUSTRATION_PX || height < MIN_ILLUSTRATION_PX) {
      return null;
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(img, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/png');
    return { dataUrl, width, height };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export interface PdfRawImageObject {
  width?: number;
  height?: number;
  bitmap?: ImageBitmap;
  data?: Uint8ClampedArray | Uint8Array;
  kind?: number; // 1 = GRAYSCALE_1BPP, 2 = RGB_24BPP, 3 = RGBA_32BPP
}

/**
 * Converts a PDF.js decoded image object (ImageBitmap or raw pixel buffer)
 * into a PNG data URL with original dimensions. Skips icons < 60px.
 */
export function pdfImageObjToPng(
  imgObj: PdfRawImageObject | null | undefined
): DecodedPngImage | null {
  if (!imgObj) return null;

  const width = imgObj.width || imgObj.bitmap?.width || 0;
  const height = imgObj.height || imgObj.bitmap?.height || 0;

  if (width < MIN_ILLUSTRATION_PX || height < MIN_ILLUSTRATION_PX) {
    return null;
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  try {
    if (imgObj.bitmap) {
      ctx.drawImage(imgObj.bitmap, 0, 0, width, height);
      return {
        dataUrl: canvas.toDataURL('image/png'),
        width,
        height,
      };
    }

    if (imgObj.data && imgObj.data.length > 0) {
      const imageData = ctx.createImageData(width, height);
      const dst = imageData.data;
      const src = imgObj.data;
      const pixelCount = width * height;

      if (imgObj.kind === 3 || src.length === pixelCount * 4) {
        // RGBA 32bpp
        dst.set(src.subarray(0, pixelCount * 4));
      } else if (imgObj.kind === 2 || src.length === pixelCount * 3) {
        // RGB 24bpp
        let s = 0;
        let d = 0;
        for (let i = 0; i < pixelCount; i++) {
          dst[d++] = src[s++];
          dst[d++] = src[s++];
          dst[d++] = src[s++];
          dst[d++] = 255;
        }
      } else if (imgObj.kind === 1) {
        // GRAYSCALE 1bpp (bit-packed rows)
        const bytesPerRow = Math.ceil(width / 8);
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const byte = src[y * bytesPerRow + (x >> 3)];
            const bit = (byte >> (7 - (x & 7))) & 1;
            const val = bit ? 255 : 0;
            const idx = (y * width + x) * 4;
            dst[idx] = val;
            dst[idx + 1] = val;
            dst[idx + 2] = val;
            dst[idx + 3] = 255;
          }
        }
      } else if (src.length === pixelCount) {
        // 8-bit grayscale
        for (let i = 0; i < pixelCount; i++) {
          const val = src[i];
          const d = i * 4;
          dst[d] = val;
          dst[d + 1] = val;
          dst[d + 2] = val;
          dst[d + 3] = 255;
        }
      } else {
        return null;
      }

      ctx.putImageData(imageData, 0, 0);
      return {
        dataUrl: canvas.toDataURL('image/png'),
        width,
        height,
      };
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Converts a base64 PNG data URL to Uint8Array for embedding in .docx.
 */
export function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const binaryString = atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

/**
 * Simple heuristic to auto-detect whether a document is predominantly Chinese or English.
 */
export function detectSourceLanguage(text: string): 'zh' | 'en' {
  const sample = text.replace(/\[\[IMG_\d{3}\]\]/g, '').slice(0, 6000);
  const cjkMatches = sample.match(/[\u4e00-\u9fff]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const latinMatches = sample.match(/[A-Za-z]/g);
  const latinCount = latinMatches ? latinMatches.length : 0;
  return cjkCount > latinCount * 0.25 ? 'zh' : 'en';
}
