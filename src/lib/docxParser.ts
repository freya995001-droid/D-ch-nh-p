import JSZip from 'jszip';
import type { ExtractedImage, ParsedDocument } from '../types';
import {
  blobToPngImage,
  detectSourceLanguage,
  formatImageId,
  formatImageTag,
} from './imageUtils';

function resolveZipMediaPath(target: string): string {
  const cleaned = target.replace(/\\/g, '/').trim();
  if (cleaned.startsWith('/')) {
    return cleaned.slice(1);
  }
  if (cleaned.startsWith('word/')) {
    return cleaned;
  }
  // Resolve relative to word/
  const parts = ['word', ...cleaned.split('/')];
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.join('/');
}

function getAttrLocal(el: Element, localName: string): string | null {
  for (let i = 0; i < el.attributes.length; i++) {
    const attr = el.attributes[i];
    if (attr.localName === localName || attr.name.endsWith(`:${localName}`)) {
      return attr.value;
    }
  }
  return null;
}

function findImageRelIds(node: Element): string[] {
  const relIds: string[] = [];
  const walker = (el: Element) => {
    const local = el.localName;
    if (local === 'blip') {
      const embed = getAttrLocal(el, 'embed') || getAttrLocal(el, 'link');
      if (embed) relIds.push(embed);
    } else if (local === 'imagedata') {
      const id = getAttrLocal(el, 'id') || getAttrLocal(el, 'relid');
      if (id) relIds.push(id);
    }
    for (let i = 0; i < el.children.length; i++) {
      walker(el.children[i]);
    }
  };
  walker(node);
  return relIds;
}

export async function parseDocxFile(
  file: File,
  onProgress?: (percent: number, detail: string) => void
): Promise<ParsedDocument> {
  onProgress?.(5, 'Đang giải nén file Word (.docx)...');
  const arrayBuffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(arrayBuffer);

  const documentXmlFile = zip.file('word/document.xml');
  if (!documentXmlFile) {
    throw new Error(
      'File .docx không hợp lệ (không tìm thấy word/document.xml).'
    );
  }

  onProgress?.(20, 'Đang đọc cấu trúc văn bản và liên kết ảnh...');
  const documentXmlText = await documentXmlFile.async('text');
  const relsFile = zip.file('word/_rels/document.xml.rels');
  const relsXmlText = relsFile ? await relsFile.async('text') : '';

  const parser = new DOMParser();
  const docXml = parser.parseFromString(documentXmlText, 'application/xml');
  const parseError = docXml.querySelector('parsererror');
  if (parseError) {
    throw new Error('Không thể phân tích cấu trúc XML của file Word.');
  }

  const relMap = new Map<string, string>();
  if (relsXmlText) {
    const relsXml = parser.parseFromString(relsXmlText, 'application/xml');
    const relationships = relsXml.getElementsByTagName('Relationship');
    for (let i = 0; i < relationships.length; i++) {
      const rel = relationships[i];
      const id = rel.getAttribute('Id');
      const target = rel.getAttribute('Target');
      const targetMode = rel.getAttribute('TargetMode');
      if (id && target && targetMode !== 'External') {
        relMap.set(id, resolveZipMediaPath(target));
      }
    }
  }

  // Decode each referenced media path once (preserving order when inserted)
  const decodedCache = new Map<
    string,
    { dataUrl: string; width: number; height: number } | null
  >();

  async function loadImageFromRelId(relId: string) {
    const zipPath = relMap.get(relId);
    if (!zipPath) return null;
    if (decodedCache.has(zipPath)) {
      return decodedCache.get(zipPath) ?? null;
    }
    const mediaFile = zip.file(zipPath);
    if (!mediaFile) {
      decodedCache.set(zipPath, null);
      return null;
    }
    const lower = zipPath.toLowerCase();
    // Skip legacy vector/metafile formats browsers cannot decode cleanly
    if (lower.endsWith('.wmf') || lower.endsWith('.emf')) {
      decodedCache.set(zipPath, null);
      return null;
    }
    const blob = await mediaFile.async('blob');
    const decoded = await blobToPngImage(blob);
    decodedCache.set(zipPath, decoded);
    return decoded;
  }

  const bodyEl =
    docXml.getElementsByTagNameNS('*', 'body')[0] ||
    docXml.getElementsByTagName('w:body')[0];

  if (!bodyEl) {
    throw new Error('Không tìm thấy nội dung chính (w:body) trong file Word.');
  }

  // Collect ordered token stream: text blocks and image relIds in exact reading order
  type RawBlock =
    | { type: 'text'; value: string }
    | { type: 'image'; relId: string };

  const rawBlocks: RawBlock[] = [];

  function extractParagraph(pEl: Element) {
    let textBuf = '';

    const flushText = () => {
      const cleaned = textBuf.replace(/[ \t]+/g, ' ').trim();
      if (cleaned) {
        rawBlocks.push({ type: 'text', value: cleaned });
      }
      textBuf = '';
    };

    const walkInline = (el: Element) => {
      const local = el.localName;

      if (local === 't') {
        textBuf += el.textContent || '';
        return;
      }
      if (local === 'tab') {
        textBuf += ' ';
        return;
      }
      if (local === 'br' || local === 'cr') {
        flushText();
        return;
      }
      if (local === 'drawing' || local === 'pict' || local === 'object') {
        const relIds = findImageRelIds(el);
        if (relIds.length > 0) {
          flushText();
          for (const relId of relIds) {
            rawBlocks.push({ type: 'image', relId });
          }
        }
        return;
      }
      // Skip non-body annotations or deleted tracked changes
      if (
        local === 'del' ||
        local === 'pPr' ||
        local === 'rPr' ||
        local === 'instrText' ||
        local === 'fldChar'
      ) {
        return;
      }

      for (let i = 0; i < el.children.length; i++) {
        walkInline(el.children[i]);
      }
    };

    for (let i = 0; i < pEl.children.length; i++) {
      walkInline(pEl.children[i]);
    }
    flushText();
  }

  function walkBodyContainer(container: Element) {
    for (let i = 0; i < container.children.length; i++) {
      const child = container.children[i];
      const local = child.localName;
      if (local === 'p') {
        extractParagraph(child);
      } else if (
        local === 'tbl' ||
        local === 'tr' ||
        local === 'tc' ||
        local === 'sdt' ||
        local === 'sdtContent' ||
        local === 'customXml'
      ) {
        walkBodyContainer(child);
      }
    }
  }

  onProgress?.(45, 'Đang trích xuất nội dung và ảnh minh họa theo thứ tự đọc...');
  walkBodyContainer(bodyEl);

  const images: Record<string, ExtractedImage> = {};
  const imageOrder: string[] = [];
  const finalBlocks: string[] = [];

  let imgCounter = 0;
  const totalBlocks = rawBlocks.length || 1;

  for (let i = 0; i < rawBlocks.length; i++) {
    const block = rawBlocks[i];
    if (i % 40 === 0) {
      const pct = 45 + Math.round((i / totalBlocks) * 50);
      onProgress?.(pct, `Đang xử lý ảnh minh họa (${imgCounter} ảnh hợp lệ)...`);
    }

    if (block.type === 'text') {
      finalBlocks.push(block.value);
    } else {
      const decoded = await loadImageFromRelId(block.relId);
      if (decoded) {
        imgCounter += 1;
        const id = formatImageId(imgCounter);
        const tag = formatImageTag(imgCounter);
        images[tag] = {
          id,
          tag,
          dataUrl: decoded.dataUrl,
          width: decoded.width,
          height: decoded.height,
        };
        imageOrder.push(tag);
        finalBlocks.push(tag);
      }
    }
  }

  const rawText = finalBlocks.join('\n\n').trim();
  if (!rawText) {
    throw new Error('Không tìm thấy văn bản hoặc hình ảnh nào trong file Word.');
  }

  onProgress?.(100, 'Đã trích xuất xong nội dung file Word.');

  return {
    fileName: file.name,
    fileSize: file.size,
    fileType: 'docx',
    rawText,
    images,
    imageOrder,
    paragraphCount: finalBlocks.filter((b) => !/^\[\[IMG_\d{3}\]\]$/.test(b))
      .length,
    charCount: rawText.replace(/\[\[IMG_\d{3}\]\]/g, '').trim().length,
    detectedLanguage: detectSourceLanguage(rawText),
  };
}
