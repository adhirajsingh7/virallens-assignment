import type { ExtractedSegment } from "./extractText.js";

export interface ChunkOptions {
  chunkSize?: number;
  chunkOverlap?: number;
}

export interface DocumentChunkInput {
  chunkIndex: number;
  content: string;
  metadata: {
    pageNumber?: number;
    charCount: number;
  };
}

const DEFAULT_CHUNK_SIZE = 1000;
const DEFAULT_CHUNK_OVERLAP = 150;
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

export function chunkDocumentSegments(
  segments: ExtractedSegment[],
  options: ChunkOptions = {},
): DocumentChunkInput[] {
  const results: DocumentChunkInput[] = [];
  let chunkIndex = 0;

  for (const segment of segments) {
    const pieces = splitTextIntoChunks(segment.text, options);
    for (const content of pieces) {
      results.push({
        chunkIndex,
        content,
        metadata: {
          ...(segment.pageNumber !== undefined
            ? { pageNumber: segment.pageNumber }
            : {}),
          charCount: content.length,
        },
      });
      chunkIndex += 1;
    }
  }

  return results;
}
