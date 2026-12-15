import {
  AlignmentType,
  Document,
  ImageRun,
  Packer,
  Paragraph,
  TextRun,
} from 'docx';
import type { ExtractedImage } from '../types';
import { isHeadingParagraph, SINGLE_IMAGE_TAG_REGEX } from './chunker';
import { dataUrlToUint8Array } from './imageUtils';

// Safe printable bounds for A4 portrait with 2.54cm (1 inch) margins
// Printable area ≈ 15.9cm x 24.6cm (~600px x 930px at 96dpi)
const MAX_IMAGE_WIDTH_PX = 520;
const MAX_IMAGE_HEIGHT_PX = 680;

function computeFitDimensions(
  origWidth: number,
  origHeight: number
): { width: number; height: number } {
  const safeW = Math.max(1, origWidth);
  const safeH = Math.max(1, origHeight);

  const scaleW = MAX_IMAGE_WIDTH_PX / safeW;
  const scaleH = MAX_IMAGE_HEIGHT_PX / safeH;
  // Never upscale tiny images aggressively; always scale down if larger than page bounds
  const scale = Math.min(1, scaleW, scaleH);

  return {
    width: Math.round(safeW * scale),
    height: Math.round(safeH * scale),
  };
}

export async function exportTranslationToDocx(
  fullText: string,
  images: Record<string, ExtractedImage>,
  originalFileName: string
): Promise<void> {
  const blocks = fullText
    .replace(/\r\n/g, '\n')
    .replace(/(\[\[IMG_\d{3}\]\])/g, '\n\n$1\n\n')
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  const children: Paragraph[] = [];

  for (const block of blocks) {
    if (SINGLE_IMAGE_TAG_REGEX.test(block)) {
      const img = images[block];
      if (!img) continue;

      const { width, height } = computeFitDimensions(img.width, img.height);
      const imageBytes = dataUrlToUint8Array(img.dataUrl);

      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: {
            before: 240,
            after: 240,
          },
          children: [
            new ImageRun({
              type: 'png',
              data: imageBytes,
              transformation: {
                width,
                height,
              },
            }),
          ],
        })
      );
      continue;
    }

    if (isHeadingParagraph(block)) {
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          keepNext: true,
          spacing: {
            before: 340,
            after: 220,
            line: 320,
          },
          children: [
            new TextRun({
              text: block,
              font: 'Times New Roman',
              size: 30, // 15pt
              bold: true,
              color: '111111',
            }),
          ],
        })
      );
      continue;
    }

    // Standard novel prose paragraph: Times New Roman 13pt, justified, 1cm first-line indent
    children.push(
      new Paragraph({
        alignment: AlignmentType.JUSTIFIED,
        indent: {
          firstLine: 567, // ~1.0 cm
        },
        spacing: {
          after: 120,
          line: 324, // 1.35x line spacing
        },
        children: [
          new TextRun({
            text: block,
            font: 'Times New Roman',
            size: 26, // 13pt
            color: '1A1A1A',
          }),
        ],
      })
    );
  }

  const doc = new Document({
    styles: {
      default: {
        document: {
          run: {
            font: 'Times New Roman',
            size: 26,
          },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: {
              width: 11906, // A4 width in twips (210mm)
              height: 16838, // A4 height in twips (297mm)
            },
            margin: {
              top: 1440, // 1 inch
              bottom: 1440,
              left: 1440,
              right: 1440,
            },
          },
        },
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const baseName = originalFileName.replace(/\.(docx|pdf)$/i, '') || 'truyen';
  const outName = `${baseName}_ban_dich.docx`;

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = outName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
