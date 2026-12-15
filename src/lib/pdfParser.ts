import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { ExtractedImage, ParsedDocument } from '../types';
import {
  detectSourceLanguage,
  formatImageId,
  formatImageTag,
  pdfImageObjToPng,
  type PdfRawImageObject,
} from './imageUtils';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type Matrix6 = [number, number, number, number, number, number];

function multiplyMatrix(m1: Matrix6, m2: Matrix6): Matrix6 {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrix(m: Matrix6, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

interface PdfTextSpan {
  str: string;
  x: number;
  y: number; // top-down coordinate
  width: number;
  fontSize: number;
}

interface VisualLine {
  y: number;
  xMin: number;
  xMax: number;
  fontSize: number;
  text: string;
}

interface PageContentBlock {
  type: 'text' | 'image';
  yTop: number;
  order: number;
  text?: string;
  image?: {
    dataUrl: string;
    width: number;
    height: number;
  };
}

function isCjkChar(ch: string): boolean {
  return /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]/.test(
    ch
  );
}

function joinLineSpans(spans: PdfTextSpan[]): string {
  if (spans.length === 0) return '';
  const sorted = [...spans].sort((a, b) => a.x - b.x);
  let out = '';
  let prevEnd = sorted[0].x;

  for (let i = 0; i < sorted.length; i++) {
    const span = sorted[i];
    const str = span.str;
    if (!str) continue;

    if (i > 0 && out.length > 0) {
      const gap = span.x - prevEnd;
      const lastChar = out[out.length - 1];
      const firstChar = str[0];
      const bothCjk = isCjkChar(lastChar) && isCjkChar(firstChar);

      if (
        !bothCjk &&
        lastChar !== ' ' &&
        firstChar !== ' ' &&
        gap > Math.max(1.5, span.fontSize * 0.22)
      ) {
        out += ' ';
      }
    }

    out += str;
    prevEnd = Math.max(prevEnd, span.x + Math.max(span.width, 0));
  }

  return out.replace(/[ \t]+/g, ' ').trim();
}

function buildTextBlocksForPage(
  items: unknown[],
  pageHeight: number
): PageContentBlock[] {
  const spans: PdfTextSpan[] = [];

  for (const rawItem of items) {
    const item = rawItem as {
      str?: string;
      transform?: number[];
      width?: number;
      height?: number;
    };
    if (!item || typeof item.str !== 'string') continue;
    const text = item.str;
    if (!text.trim()) continue;
    const tr = item.transform;
    if (!tr || tr.length < 6) continue;

    const fontSize = Math.max(
      6,
      Math.hypot(tr[0], tr[1]) || Math.hypot(tr[2], tr[3]) || item.height || 12
    );
    const x = tr[4];
    const y = pageHeight - tr[5];

    spans.push({
      str: text,
      x,
      y,
      width: item.width || 0,
      fontSize,
    });
  }

  if (spans.length === 0) return [];

  // Sort top-to-bottom then left-to-right
  spans.sort((a, b) => {
    if (Math.abs(a.y - b.y) > 2) return a.y - b.y;
    return a.x - b.x;
  });

  // Cluster spans into horizontal visual lines
  const lineGroups: PdfTextSpan[][] = [];
  for (const span of spans) {
    const lastGroup = lineGroups[lineGroups.length - 1];
    if (!lastGroup) {
      lineGroups.push([span]);
      continue;
    }
    const avgY =
      lastGroup.reduce((sum, s) => sum + s.y, 0) / lastGroup.length;
    const avgFont =
      lastGroup.reduce((sum, s) => sum + s.fontSize, 0) / lastGroup.length;
    const tolerance = Math.max(4, avgFont * 0.48);

    if (Math.abs(span.y - avgY) <= tolerance) {
      lastGroup.push(span);
    } else {
      lineGroups.push([span]);
    }
  }

  const lines: VisualLine[] = lineGroups
    .map((group) => {
      const y = group.reduce((sum, s) => sum + s.y, 0) / group.length;
      const fontSize =
        group.reduce((sum, s) => sum + s.fontSize, 0) / group.length;
      const xMin = Math.min(...group.map((s) => s.x));
      const xMax = Math.max(...group.map((s) => s.x + s.width));
      return {
        y,
        xMin,
        xMax,
        fontSize,
        text: joinLineSpans(group),
      };
    })
    .filter((l) => l.text.length > 0);

  if (lines.length === 0) return [];

  // Estimate baseline left margin & typical line spacing on this page
  const sortedX = [...lines].map((l) => l.xMin).sort((a, b) => a - b);
  const baseLeftMargin = sortedX[Math.floor(sortedX.length * 0.15)] ?? 0;

  const gaps: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const g = lines[i].y - lines[i - 1].y;
    if (g > 2 && g < 60) gaps.push(g);
  }
  gaps.sort((a, b) => a - b);
  const typicalLineStep =
    gaps.length > 0 ? gaps[Math.floor(gaps.length * 0.45)] : lines[0].fontSize * 1.4;

  // Group visual lines into paragraphs while preserving yTop
  const blocks: PageContentBlock[] = [];
  let currentText = lines[0].text;
  let currentYTop = lines[0].y;
  let prevLine = lines[0];
  let orderCounter = 0;

  const flushParagraph = () => {
    const cleaned = currentText.trim();
    if (cleaned) {
      blocks.push({
        type: 'text',
        yTop: currentYTop,
        order: orderCounter++,
        text: cleaned,
      });
    }
  };

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const dy = line.y - prevLine.y;

    const largeVerticalGap = dy > Math.max(typicalLineStep * 1.48, prevLine.fontSize * 1.9);
    const fontChangedSignificantly =
      Math.abs(line.fontSize - prevLine.fontSize) > 2.2;
    const isIndentedNewParagraph =
      line.xMin - baseLeftMargin > Math.max(12, line.fontSize * 0.9) &&
      /[.!?…"”’。！？】」』]$/.test(prevLine.text);
    const prevLooksLikeShortHeading =
      prevLine.text.length < 48 &&
      !/[,;，；、]$/.test(prevLine.text) &&
      dy > typicalLineStep * 1.15;

    if (
      largeVerticalGap ||
      fontChangedSignificantly ||
      isIndentedNewParagraph ||
      prevLooksLikeShortHeading
    ) {
      flushParagraph();
      currentText = line.text;
      currentYTop = line.y;
    } else {
      // Join wrapped line seamlessly
      const prevEndsHyphen =
        /[A-Za-z]-$/.test(currentText) && /^[a-z]/.test(line.text);
      const lastChar = currentText[currentText.length - 1] || '';
      const firstChar = line.text[0] || '';
      if (prevEndsHyphen) {
        currentText = currentText.slice(0, -1) + line.text;
      } else if (isCjkChar(lastChar) && isCjkChar(firstChar)) {
        currentText += line.text;
      } else {
        currentText += ' ' + line.text;
      }
    }

    prevLine = line;
  }

  flushParagraph();
  return blocks;
}

function getPageObjectAsync(
  store: {
    has?: (name: string) => boolean;
    get: (name: string, cb?: (data: unknown) => void) => unknown;
  },
  name: string,
  timeoutMs = 1500
): Promise<PdfRawImageObject | null> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);

    try {
      store.get(name, (data: unknown) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve((data as PdfRawImageObject) || null);
        }
      });
    } catch {
      try {
        const direct = store.get(name);
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve((direct as PdfRawImageObject) || null);
        }
      } catch {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(null);
        }
      }
    }
  });
}

export async function parsePdfFile(
  file: File,
  onProgress?: (percent: number, detail: string) => void
): Promise<ParsedDocument> {
  onProgress?.(4, 'Đang mở file PDF...');
  const arrayBuffer = await file.arrayBuffer();

  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(arrayBuffer),
    useSystemFonts: true,
  });

  const pdfDoc = await loadingTask.promise;
  const numPages = pdfDoc.numPages;

  const images: Record<string, ExtractedImage> = {};
  const imageOrder: string[] = [];
  const allBlocks: string[] = [];
  let imgCounter = 0;

  const OPS = pdfjsLib.OPS;
  const renderCanvas = document.createElement('canvas');
  const renderCtx = renderCanvas.getContext('2d');

  for (let pageNum = 1; pageNum <= numPages; pageNum++) {
    const pct = 5 + Math.round(((pageNum - 1) / Math.max(numPages, 1)) * 92);
    onProgress?.(
      pct,
      `Đang đọc trang ${pageNum}/${numPages} (${imgCounter} ảnh minh họa)...`
    );

    const page = await pdfDoc.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1.0 });

    // Render onto small offscreen canvas first so pdf.js decodes all page.objs images
    if (renderCtx) {
      const decodeViewport = page.getViewport({ scale: 0.5 });
      renderCanvas.width = Math.max(1, Math.floor(decodeViewport.width));
      renderCanvas.height = Math.max(1, Math.floor(decodeViewport.height));
      try {
        await page.render({
          canvasContext: renderCtx,
          viewport: decodeViewport,
          canvas: renderCanvas,
        }).promise;
      } catch {
        // Continue even if offscreen render has a non-fatal canvas issue
      }
    }

    // 1. Extract text blocks by Y-coordinates
    const textContent = await page.getTextContent();
    const pageBlocks: PageContentBlock[] = buildTextBlocksForPage(
      textContent.items,
      viewport.height
    );

    // 2. Extract illustrations with exact Y-coordinates from operator list
    const opList = await page.getOperatorList();
    let ctm: Matrix6 = [1, 0, 0, 1, 0, 0];
    const ctmStack: Matrix6[] = [];
    const seenImageCoords = new Set<string>();
    let imgOrderCounter = 10000;

    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i];

      if (fn === OPS.save) {
        ctmStack.push([...ctm] as Matrix6);
      } else if (fn === OPS.restore) {
        const prev = ctmStack.pop();
        if (prev) ctm = prev;
      } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
        ctm = multiplyMatrix(ctm, [
          Number(args[0]),
          Number(args[1]),
          Number(args[2]),
          Number(args[3]),
          Number(args[4]),
          Number(args[5]),
        ]);
      } else if (
        fn === OPS.paintImageXObject ||
        fn === OPS.paintInlineImageXObject ||
        fn === OPS.paintImageXObjectRepeat
      ) {
        // Compute rendered bounding box of unit square [0..1] x [0..1]
        const corners = [
          applyMatrix(ctm, 0, 0),
          applyMatrix(ctm, 1, 0),
          applyMatrix(ctm, 0, 1),
          applyMatrix(ctm, 1, 1),
        ];
        const xs = corners.map((c) => c[0]);
        const ys = corners.map((c) => c[1]);
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);

        const renderedW = maxX - minX;
        const renderedH = maxY - minY;
        // Skip tiny decorative marks/borders in PDF points
        if (renderedW < 36 || renderedH < 36) continue;

        const yTop = Math.max(0, viewport.height - maxY);
        const coordKey = `${Math.round(minX / 8)}_${Math.round(yTop / 8)}_${Math.round(renderedW / 8)}_${Math.round(renderedH / 8)}`;
        if (seenImageCoords.has(coordKey)) continue;

        let rawImg: PdfRawImageObject | null = null;
        if (fn === OPS.paintInlineImageXObject) {
          rawImg = (args?.[0] as PdfRawImageObject) || null;
        } else {
          const imgName = typeof args?.[0] === 'string' ? args[0] : '';
          if (imgName) {
            const store = imgName.startsWith('g_') ? page.commonObjs : page.objs;
            rawImg = await getPageObjectAsync(
              store as unknown as {
                get: (name: string, cb?: (data: unknown) => void) => unknown;
              },
              imgName
            );
          }
        }

        const png = pdfImageObjToPng(rawImg);
        if (png) {
          seenImageCoords.add(coordKey);
          pageBlocks.push({
            type: 'image',
            yTop,
            order: imgOrderCounter++,
            image: png,
          });
        }
      }
    }

    // 3. Sort page blocks strictly in top-to-bottom reading order
    pageBlocks.sort((a, b) => {
      if (Math.abs(a.yTop - b.yTop) > 4) return a.yTop - b.yTop;
      return a.order - b.order;
    });

    for (const block of pageBlocks) {
      if (block.type === 'text' && block.text) {
        allBlocks.push(block.text);
      } else if (block.type === 'image' && block.image) {
        imgCounter += 1;
        const id = formatImageId(imgCounter);
        const tag = formatImageTag(imgCounter);
        images[tag] = {
          id,
          tag,
          dataUrl: block.image.dataUrl,
          width: block.image.width,
          height: block.image.height,
          pageNumber: pageNum,
        };
        imageOrder.push(tag);
        allBlocks.push(tag);
      }
    }

    page.cleanup();
  }

  await loadingTask.destroy();

  const rawText = allBlocks.join('\n\n').trim();
  if (!rawText) {
    throw new Error(
      'Không trích xuất được văn bản hoặc hình ảnh từ file PDF này (file có thể là ảnh scan hoặc bị khóa).'
    );
  }

  onProgress?.(100, 'Đã trích xuất xong nội dung file PDF.');

  return {
    fileName: file.name,
    fileSize: file.size,
    fileType: 'pdf',
    rawText,
    images,
    imageOrder,
    pageCount: numPages,
    paragraphCount: allBlocks.filter((b) => !/^\[\[IMG_\d{3}\]\]$/.test(b))
      .length,
    charCount: rawText.replace(/\[\[IMG_\d{3}\]\]/g, '').trim().length,
    detectedLanguage: detectSourceLanguage(rawText),
  };
}
