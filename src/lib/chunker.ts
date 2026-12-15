import type { SourceLanguage } from '../types';

export const IMAGE_TAG_REGEX = /\[\[IMG_\d{3}\]\]/g;
export const SINGLE_IMAGE_TAG_REGEX = /^\[\[IMG_\d{3}\]\]$/;
export const CHINESE_CHAR_REGEX = /[\u4e00-\u9fff]/g;

export function countChineseChars(text: string): number {
  const matches = text.match(CHINESE_CHAR_REGEX);
  return matches ? matches.length : 0;
}

export function hasChineseChars(text: string): boolean {
  return /[\u4e00-\u9fff]/.test(text);
}

export interface DirtyHanziLineRef {
  chunkIdx: number;
  lineIdx: number;
  text: string;
}

export function countDirtyHanziParagraphs(translatedChunks: string[]): number {
  let total = 0;
  for (const chunk of translatedChunks) {
    const lines = chunk.replace(/\r\n/g, '\n').split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (
        trimmed &&
        !SINGLE_IMAGE_TAG_REGEX.test(trimmed) &&
        hasChineseChars(trimmed)
      ) {
        total += 1;
      }
    }
  }
  return total;
}

/**
 * Splits translated chunks by line (`\n`), collects every line containing at least 1 Chinese character,
 * and groups them into compact batches (~450 chars, max 3 paragraphs per batch) for high-accuracy retranslation.
 */
export function buildDirtyHanziParagraphBatches(
  translatedChunks: string[],
  maxBatchChars = 460,
  maxLinesPerBatch = 3
): DirtyHanziLineRef[][] {
  const dirtyLines: DirtyHanziLineRef[] = [];

  translatedChunks.forEach((chunk, chunkIdx) => {
    const lines = chunk.replace(/\r\n/g, '\n').split('\n');
    lines.forEach((line, lineIdx) => {
      const trimmed = line.trim();
      if (
        trimmed &&
        !SINGLE_IMAGE_TAG_REGEX.test(trimmed) &&
        hasChineseChars(trimmed)
      ) {
        dirtyLines.push({ chunkIdx, lineIdx, text: trimmed });
      }
    });
  });

  const batches: DirtyHanziLineRef[][] = [];
  let currentBatch: DirtyHanziLineRef[] = [];
  let currentLen = 0;

  for (const item of dirtyLines) {
    const itemLen = item.text.length;
    if (
      currentBatch.length > 0 &&
      (currentBatch.length >= maxLinesPerBatch ||
        currentLen + itemLen + 2 > maxBatchChars)
    ) {
      batches.push(currentBatch);
      currentBatch = [item];
      currentLen = itemLen;
    } else {
      currentBatch.push(item);
      currentLen += itemLen + 2;
    }
  }

  if (currentBatch.length > 0) {
    batches.push(currentBatch);
  }

  return batches;
}

export function formatHanziBatchPayload(batch: DirtyHanziLineRef[]): string {
  if (batch.length === 1) {
    return batch[0].text;
  }
  return batch
    .map((item, idx) => `<<<P${idx + 1}>>>\n${item.text}`)
    .join('\n\n');
}

/**
 * Maps an AI batch cleanup response back to exact 1-to-1 strings for each paragraph in the batch.
 * Returns null if the output cannot be safely aligned (caller can fall back to per-paragraph retry).
 */
export function parseHanziBatchResponse(
  rawOutput: string,
  expectedCount: number
): string[] | null {
  const cleaned = rawOutput
    .replace(/\r\n/g, '\n')
    .replace(/^```[a-zA-Z]*\n?/g, '')
    .replace(/\n?```$/g, '')
    .trim();

  if (!cleaned) return null;

  if (expectedCount === 1) {
    const stripped = cleaned.replace(/^<<<P1>>>\s*/i, '').trim();
    return stripped ? [stripped] : null;
  }

  // Primary: extract exact <<<P1>>>..<<<Pn>>> blocks
  const markerRegex = /<<<P(\d+)>>>/g;
  const matches: Array<{ num: number; index: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = markerRegex.exec(cleaned)) !== null) {
    matches.push({
      num: Number(m[1]),
      index: m.index,
      end: m.index + m[0].length,
    });
  }

  if (matches.length >= expectedCount) {
    const mapped = new Map<number, string>();
    for (let i = 0; i < matches.length; i++) {
      const start = matches[i].end;
      const end = i + 1 < matches.length ? matches[i + 1].index : cleaned.length;
      const body = cleaned.slice(start, end).trim();
      if (body && !mapped.has(matches[i].num)) {
        mapped.set(matches[i].num, body);
      }
    }
    const ordered: string[] = [];
    let allFound = true;
    for (let k = 1; k <= expectedCount; k++) {
      const val = mapped.get(k);
      if (!val) {
        allFound = false;
        break;
      }
      ordered.push(val);
    }
    if (allFound) return ordered;
  }

  // Fallback: split by blank lines or non-empty lines if exact count matches
  const byBlank = cleaned
    .split(/\n{2,}/)
    .map((p) => p.replace(/^<<<P\d+>>>\s*/i, '').trim())
    .filter(Boolean);
  if (byBlank.length === expectedCount) {
    return byBlank;
  }

  const byLine = cleaned
    .split('\n')
    .map((p) => p.replace(/^<<<P\d+>>>\s*/i, '').trim())
    .filter(Boolean);
  if (byLine.length === expectedCount) {
    return byLine;
  }

  return null;
}

export function getChunkTargetSize(sourceLang: SourceLanguage): number {
  return sourceLang === 'zh' ? 2200 : 6000;
}

function splitLongParagraph(paragraph: string, maxChars: number): string[] {
  if (paragraph.length <= maxChars) return [paragraph];

  // Split by English or Chinese sentence punctuation while keeping punctuation attached
  const sentences = paragraph
    .split(/(?<=[.!?。！？…”」』])\s*/)
    .filter((s) => s.trim().length > 0);

  if (sentences.length <= 1) {
    // Hard split fallback for wall of text without punctuation
    const slices: string[] = [];
    for (let i = 0; i < paragraph.length; i += maxChars) {
      slices.push(paragraph.slice(i, i + maxChars).trim());
    }
    return slices.filter(Boolean);
  }

  const parts: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    if (current && current.length + sentence.length + 1 > maxChars) {
      parts.push(current.trim());
      current = sentence;
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }
  if (current.trim()) {
    parts.push(current.trim());
  }
  return parts;
}

/**
 * Splits extracted document text into contextual chunks (~1600 chars for ZH, ~3800 chars for EN)
 * strictly preserving paragraph boundaries and standalone [[IMG_XXX]] lines.
 */
export function splitIntoChunks(
  rawText: string,
  sourceLang: SourceLanguage
): string[] {
  const maxChars = getChunkTargetSize(sourceLang);
  const rawParagraphs = rawText
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const normalizedBlocks: string[] = [];
  for (const para of rawParagraphs) {
    if (SINGLE_IMAGE_TAG_REGEX.test(para)) {
      normalizedBlocks.push(para);
    } else if (para.length > maxChars) {
      normalizedBlocks.push(...splitLongParagraph(para, maxChars));
    } else {
      normalizedBlocks.push(para);
    }
  }

  const chunks: string[] = [];
  let currentBlocks: string[] = [];
  let currentLen = 0;

  for (const block of normalizedBlocks) {
    const blockLen = SINGLE_IMAGE_TAG_REGEX.test(block) ? 20 : block.length;
    if (currentBlocks.length > 0 && currentLen + blockLen + 2 > maxChars) {
      chunks.push(currentBlocks.join('\n\n'));
      currentBlocks = [block];
      currentLen = blockLen;
    } else {
      currentBlocks.push(block);
      currentLen += blockLen + 2;
    }
  }

  if (currentBlocks.length > 0) {
    chunks.push(currentBlocks.join('\n\n'));
  }

  return chunks;
}

export function extractImageTags(text: string): string[] {
  const matches = text.match(IMAGE_TAG_REGEX);
  return matches ? [...matches] : [];
}

export function isImageOnlyChunk(chunk: string): boolean {
  const withoutTags = chunk.replace(IMAGE_TAG_REGEX, '').trim();
  return withoutTags.length === 0 && extractImageTags(chunk).length > 0;
}

/**
 * Extracts the last 2 narrative paragraphs (excluding image tags) from a translated chunk
 * to serve as reference context for consistent pronouns and tone in the next chunk.
 */
export function extractPreviousContext(translatedChunk: string): string {
  const paragraphs = translatedChunk
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && !SINGLE_IMAGE_TAG_REGEX.test(p));

  if (paragraphs.length === 0) return '';
  return paragraphs.slice(-2).join('\n\n');
}

/**
 * Normalizes AI translation output so every [[IMG_XXX]] tag sits cleanly on its own line
 * and automatically restores any tag accidentally dropped by the AI at its proportional position.
 */
export function ensureImageTagsPreserved(
  sourceChunk: string,
  translatedChunk: string
): { text: string; recoveredCount: number } {
  const sourceBlocks = sourceChunk
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);

  // Record expected tags and their relative vertical position in source chunk
  const expectedTags: Array<{ tag: string; ratio: number }> = [];
  const totalSource = Math.max(sourceBlocks.length - 1, 1);

  sourceBlocks.forEach((block, idx) => {
    const tagsInBlock = extractImageTags(block);
    for (const tag of tagsInBlock) {
      expectedTags.push({ tag, ratio: idx / totalSource });
    }
  });

  // First, separate any inline [[IMG_XXX]] tags onto standalone lines in the translated output
  const isolated = translatedChunk
    .replace(/\r\n/g, '\n')
    .replace(/(\[\[IMG_\d{3}\]\])/g, '\n\n$1\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const expectedTagSet = new Set(expectedTags.map((e) => e.tag));
  const seenTagSet = new Set<string>();

  const translatedBlocks: string[] = [];
  for (const rawLine of isolated.split(/\n{2,}/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (SINGLE_IMAGE_TAG_REGEX.test(trimmed)) {
      // Keep only valid expected tags once (prevents hallucinated or duplicated tags)
      if (expectedTagSet.has(trimmed) && !seenTagSet.has(trimmed)) {
        seenTagSet.add(trimmed);
        translatedBlocks.push(trimmed);
      }
    } else {
      translatedBlocks.push(trimmed);
    }
  }

  let recoveredCount = 0;

  // Re-insert any missing image tag at its proportional position in the translated chunk
  for (const expected of expectedTags) {
    if (!seenTagSet.has(expected.tag)) {
      const targetIndex = Math.min(
        translatedBlocks.length,
        Math.max(0, Math.round(expected.ratio * translatedBlocks.length))
      );
      translatedBlocks.splice(targetIndex, 0, expected.tag);
      seenTagSet.add(expected.tag);
      recoveredCount += 1;
    }
  }

  return {
    text: translatedBlocks.join('\n\n'),
    recoveredCount,
  };
}

/**
 * Determines whether a short standalone paragraph should be formatted as a centered bold title/heading.
 */
export function isHeadingParagraph(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || SINGLE_IMAGE_TAG_REGEX.test(trimmed)) return false;
  if (trimmed.length > 76) return false;

  // Explicit chapter / section headings in Vietnamese, English, or Chinese
  const chapterPattern =
    /^(chương|hồi|phần|tập|quyển|tiết|mở đầu|lời mở đầu|lời tựa|lời kết|kết thúc|ngoại truyện|vĩ thanh|phụ lục|chapter|part|volume|book|prologue|epilogue|interlude|afterword|第\s*[0-9一二三四五六七八九十百千万]+\s*[章节回卷部]|序章|尾声|楔子|番外)\b/i;
  if (chapterPattern.test(trimmed)) return true;

  // Short decorative dividers like "***" or "---"
  if (/^[*•—–-]{3,12}$/.test(trimmed)) return true;

  // Dialogue lines are never headings
  if (/^["'“‘\-—–「『【(]/.test(trimmed)) return false;

  // Very short standalone titles without trailing sentence punctuation (other than ?/! occasionally)
  if (
    trimmed.length <= 42 &&
    !/[.,;،，。；:]$/.test(trimmed) &&
    !/[.!?。！？]\s+\S/.test(trimmed)
  ) {
    return true;
  }

  return false;
}
