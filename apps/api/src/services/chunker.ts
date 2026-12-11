import type { ExtractedSegment } from "./extractText.js";

export interface ChunkOptions {
  chunkSize?: number;
  chunkOverlap?: number;
  maxTableChunkSize?: number;
}

export interface DocumentChunkInput {
  chunkIndex: number;
  content: string;
  metadata: {
    pageNumber?: number;
    charCount: number;
    hasTable?: boolean;
  };
}

const DEFAULT_CHUNK_SIZE = 1000;
const DEFAULT_CHUNK_OVERLAP = 150;
const DEFAULT_MAX_TABLE_CHUNK_SIZE = 1800;
const SEPARATORS = ["\n\n", "\n", ". ", " ", ""];

function findSplitEnd(text: string, maxLength: number): number {
  if (text.length <= maxLength) {
    return text.length;
  }

  const minAcceptable = Math.floor(maxLength * 0.5);

  for (const separator of SEPARATORS) {
    if (separator === "") {
      return maxLength;
    }

    const idx = text.lastIndexOf(separator, maxLength);
    if (idx >= minAcceptable) {
      return idx + separator.length;
    }
  }

  return maxLength;
}

export function splitTextIntoChunks(
  text: string,
  options: ChunkOptions = {},
): string[] {
  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const chunkOverlap = Math.min(
    options.chunkOverlap ?? DEFAULT_CHUNK_OVERLAP,
    Math.floor(chunkSize / 2),
  );

  const normalized = text.trim();
  if (!normalized) {
    return [];
  }

  const chunks: string[] = [];
  let cursor = 0;

  while (cursor < normalized.length) {
    const remaining = normalized.slice(cursor);
    const splitOffset = findSplitEnd(remaining, chunkSize);
    const piece = remaining.slice(0, splitOffset).trim();

    if (piece.length > 0) {
      chunks.push(piece);
    }

    if (cursor + splitOffset >= normalized.length) {
      break;
    }

    const step = Math.max(1, splitOffset - chunkOverlap);
    cursor += step;
  }

  return chunks;
}

const TABLE_SEPARATOR_RE = /^\|\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/;

interface TextBlock {
  type: "prose" | "table";
  text: string;
}

function isTableLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith("|") && trimmed.includes("|", 1);
}

export function splitIntoProseAndTableBlocks(text: string): TextBlock[] {
  const lines = text.split("\n");
  const blocks: TextBlock[] = [];
  let proseBuffer: string[] = [];
  let i = 0;

  const flushProse = () => {
    const joined = proseBuffer.join("\n").trim();
    if (joined) {
      blocks.push({ type: "prose", text: joined });
    }
    proseBuffer = [];
  };

  while (i < lines.length) {
    const current = lines[i]!;
    const next = lines[i + 1];

    if (
      isTableLine(current) &&
      next !== undefined &&
      TABLE_SEPARATOR_RE.test(next.trim())
    ) {
      flushProse();
      const tableLines = [current.trim(), next.trim()];
      i += 2;
      while (i < lines.length && isTableLine(lines[i]!)) {
        tableLines.push(lines[i]!.trim());
        i += 1;
      }
      blocks.push({ type: "table", text: tableLines.join("\n") });
      continue;
    }

    proseBuffer.push(current);
    i += 1;
  }

  flushProse();
  return blocks;
}

export function splitMarkdownTable(
  tableText: string,
  maxTableChunkSize: number,
): string[] {
  const lines = tableText
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length <= 2 || tableText.length <= maxTableChunkSize) {
    return lines.length > 0 ? [lines.join("\n")] : [];
  }

  const headerBlock = `${lines[0]}\n${lines[1]}`;
  const bodyRows = lines.slice(2);
  const chunks: string[] = [];
  let currentRows: string[] = [];
  let currentLength = headerBlock.length;

  for (const row of bodyRows) {
    const rowAddition = row.length + 1;
    if (
      currentRows.length > 0 &&
      currentLength + rowAddition > maxTableChunkSize
    ) {
      chunks.push(`${headerBlock}\n${currentRows.join("\n")}`);
      currentRows = [row];
      currentLength = headerBlock.length + rowAddition;
    } else {
      currentRows.push(row);
      currentLength += rowAddition;
    }
  }

  if (currentRows.length > 0) {
    chunks.push(`${headerBlock}\n${currentRows.join("\n")}`);
  }

  return chunks;
}

export function chunkDocumentSegments(
  segments: ExtractedSegment[],
  options: ChunkOptions = {},
): DocumentChunkInput[] {
  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const maxTableChunkSize = Math.max(
    chunkSize,
    options.maxTableChunkSize ?? DEFAULT_MAX_TABLE_CHUNK_SIZE,
  );
  const results: DocumentChunkInput[] = [];
  let chunkIndex = 0;

  for (const segment of segments) {
    const blocks = splitIntoProseAndTableBlocks(segment.text);
    for (const block of blocks) {
      const pieces =
        block.type === "table"
          ? splitMarkdownTable(block.text, maxTableChunkSize)
          : splitTextIntoChunks(block.text, options);

      for (const content of pieces) {
        results.push({
          chunkIndex,
          content,
          metadata: {
            ...(segment.pageNumber !== undefined
              ? { pageNumber: segment.pageNumber }
              : {}),
            ...(block.type === "table" ? { hasTable: true } : {}),
            charCount: content.length,
          },
        });
        chunkIndex += 1;
      }
    }
  }

  return results;
}
