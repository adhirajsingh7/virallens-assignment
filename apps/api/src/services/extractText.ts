import path from "node:path";
import mammoth from "mammoth";
import { extractText as extractPdfText, getDocumentProxy } from "unpdf";
import { BadRequestError } from "../lib/errors.js";
import {
  extractStructuredPageText,
  type PdfTextItem,
} from "./pdfTableExtractor.js";

export type SupportedDocumentKind = "pdf" | "txt" | "docx";

export interface ExtractedSegment {
  text: string;
  pageNumber?: number;
}

const MIME_TO_KIND: Record<string, SupportedDocumentKind> = {
  "application/pdf": "pdf",
  "text/plain": "txt",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "docx",
};

const EXT_TO_KIND: Record<string, SupportedDocumentKind> = {
  ".pdf": "pdf",
  ".txt": "txt",
  ".docx": "docx",
};

export function resolveDocumentKind(
  fileName: string,
  mimeType: string,
): SupportedDocumentKind {
  const ext = path.extname(fileName).toLowerCase();
  const kindFromExt = EXT_TO_KIND[ext];
  const normalizedMime = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  const kindFromMime = MIME_TO_KIND[normalizedMime];

  if (kindFromExt && (!kindFromMime || kindFromExt === kindFromMime)) {
    return kindFromExt;
  }

  if (kindFromMime && !kindFromExt) {
    return kindFromMime;
  }

  if (kindFromExt && kindFromMime && kindFromExt === kindFromMime) {
    return kindFromExt;
  }

  throw new BadRequestError(
    "Unsupported file type. Only PDF (.pdf), plain text (.txt), and Word (.docx) files are supported.",
  );
}

export function sanitizeExtractedText(raw: string): string {
  return raw
    .replaceAll("\u0000", "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function stripHtmlTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

export function convertDocxHtmlToMarkdown(html: string): string {
  const withTables = html.replace(/<table[^>]*>([\s\S]*?)<\/table>/gi, (_m, tableBody: string) => {
    const rowMatches = [...tableBody.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
    if (rowMatches.length === 0) return "";

    const rows = rowMatches.map((rowMatch) => {
      const cellMatches = [
        ...rowMatch[1]!.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi),
      ];
      return cellMatches.map((cell) =>
        stripHtmlTags(cell[1]!).replace(/\|/g, "\\|"),
      );
    }).filter((cells) => cells.length > 0);

    if (rows.length === 0) return "";

    const colCount = Math.max(...rows.map((r) => r.length));
    const padRow = (row: string[]) =>
      Array.from({ length: colCount }, (_, idx) => row[idx] ?? "");

    const header = padRow(rows[0]!);
    const separator = Array.from({ length: colCount }, () => "---");
    const body = rows.slice(1).map(padRow);

    const mdLines = [
      `| ${header.join(" | ")} |`,
      `| ${separator.join(" | ")} |`,
      ...body.map((r) => `| ${r.join(" | ")} |`),
    ];
    return `\n\n${mdLines.join("\n")}\n\n`;
  });

  const withBlocks = withTables
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|blockquote)>/gi, "\n\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, "");

  return sanitizeExtractedText(decodeHtmlEntities(withBlocks));
}

async function extractPdfSegmentsTableAware(
  buffer: Buffer,
): Promise<ExtractedSegment[]> {
  try {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const segments: ExtractedSegment[] = [];

    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();
      const items: PdfTextItem[] = [];

      for (const rawItem of textContent.items) {
        if ("str" in rawItem && typeof rawItem.str === "string") {
          const transform = rawItem.transform as number[] | undefined;
          items.push({
            str: rawItem.str,
            x: transform?.[4] ?? 0,
            y: transform?.[5] ?? 0,
            width: typeof rawItem.width === "number" ? rawItem.width : 0,
            height:
              typeof rawItem.height === "number" && rawItem.height > 0
                ? rawItem.height
                : Math.abs(transform?.[3] ?? 10) || 10,
          });
        }
      }

      const structured = sanitizeExtractedText(extractStructuredPageText(items));
      if (structured.length > 0) {
        segments.push({ text: structured, pageNumber: pageNum });
      }
    }

    if (segments.length > 0) {
      return segments;
    }
  } catch {
    // Fall back to flat text extraction if layout-aware parsing fails.
  }

  const { text: pages } = await extractPdfText(new Uint8Array(buffer), {
    mergePages: false,
  });

  return pages
    .map((pageText, index) => ({
      text: sanitizeExtractedText(pageText),
      pageNumber: index + 1,
    }))
    .filter((segment) => segment.text.length > 0);
}

export async function extractDocumentSegments(
  buffer: Buffer,
  fileName: string,
  mimeType: string,
): Promise<{ kind: SupportedDocumentKind; segments: ExtractedSegment[] }> {
  const kind = resolveDocumentKind(fileName, mimeType);
  let segments: ExtractedSegment[] = [];

  if (kind === "txt") {
    const cleaned = sanitizeExtractedText(buffer.toString("utf8"));
    if (cleaned) {
      segments = [{ text: cleaned }];
    }
  } else if (kind === "docx") {
    const result = await mammoth.convertToHtml({ buffer });
    const cleaned = convertDocxHtmlToMarkdown(result.value);
    if (cleaned) {
      segments = [{ text: cleaned }];
    }
  } else if (kind === "pdf") {
    segments = await extractPdfSegmentsTableAware(buffer);
  }

  if (segments.length === 0) {
    throw new BadRequestError(
      "Could not extract any readable text from the uploaded document.",
    );
  }

  return { kind, segments };
}
