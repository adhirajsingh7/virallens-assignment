export interface PdfTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfCell {
  text: string;
  xStart: number;
  xEnd: number;
}

export interface PdfRow {
  y: number;
  height: number;
  cells: PdfCell[];
}

function median(values: number[], fallback: number): number {
  if (values.length === 0) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1]! + sorted[mid]!) / 2
    : sorted[mid]!;
}

function escapeMarkdownCell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
}

export function groupItemsIntoRows(items: PdfTextItem[]): PdfRow[] {
  const valid = items.filter((item) => item.str.trim().length > 0);
  if (valid.length === 0) {
    return [];
  }

  const medianHeight = median(
    valid.map((i) => i.height).filter((h) => h > 0),
    10,
  );
  const yTolerance = Math.max(2.5, medianHeight * 0.45);

  const sorted = [...valid].sort((a, b) => {
    if (Math.abs(b.y - a.y) > yTolerance) {
      return b.y - a.y;
    }
    return a.x - b.x;
  });

  const rawRows: { y: number; height: number; items: PdfTextItem[] }[] = [];

  for (const item of sorted) {
    const lastRow = rawRows[rawRows.length - 1];
    if (lastRow && Math.abs(item.y - lastRow.y) <= yTolerance) {
      lastRow.items.push(item);
    } else {
      rawRows.push({
        y: item.y,
        height: item.height > 0 ? item.height : medianHeight,
        items: [item],
      });
    }
  }

  return rawRows.map((row) => {
    const rowItems = [...row.items].sort((a, b) => a.x - b.x);
    const cells: PdfCell[] = [];
    const spaceThreshold = Math.max(6, row.height * 0.85);

    for (const item of rowItems) {
      const text = item.str.trim();
      const itemEnd = item.x + Math.max(item.width, text.length * row.height * 0.45);
      const prevCell = cells[cells.length - 1];

      if (prevCell && item.x - prevCell.xEnd <= spaceThreshold) {
        prevCell.text = `${prevCell.text} ${text}`.replace(/\s+/g, " ").trim();
        prevCell.xEnd = Math.max(prevCell.xEnd, itemEnd);
      } else {
        cells.push({
          text,
          xStart: item.x,
          xEnd: itemEnd,
        });
      }
    }

    return {
      y: row.y,
      height: row.height,
      cells,
    };
  });
}

function clusterColumnAnchors(rows: PdfRow[], colTolerance: number): number[] {
  const xStarts: number[] = [];
  for (const row of rows) {
    for (const cell of row.cells) {
      xStarts.push(cell.xStart);
    }
  }
  xStarts.sort((a, b) => a - b);

  const anchors: number[] = [];
  for (const x of xStarts) {
    const existingIdx = anchors.findIndex((a) => Math.abs(a - x) <= colTolerance);
    if (existingIdx === -1) {
      anchors.push(x);
    }
  }
  return anchors.sort((a, b) => a - b);
}

function findClosestColumn(xStart: number, anchors: number[]): number {
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < anchors.length; i++) {
    const dist = Math.abs(xStart - anchors[i]!);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function formatRowsAsMarkdownTable(rows: PdfRow[], colTolerance: number): string {
  const anchors = clusterColumnAnchors(rows, colTolerance);
  if (anchors.length < 2) {
    return rows
      .map((r) => r.cells.map((c) => c.text).join(" "))
      .join("\n");
  }

  const grid: string[][] = rows.map((row) => {
    const cols = new Array<string>(anchors.length).fill("");
    for (const cell of row.cells) {
      const colIdx = findClosestColumn(cell.xStart, anchors);
      const escaped = escapeMarkdownCell(cell.text);
      cols[colIdx] = cols[colIdx] ? `${cols[colIdx]} ${escaped}` : escaped;
    }
    return cols;
  });

  // Drop columns that are completely empty across all rows.
  const nonEmptyColIndices = anchors
    .map((_, idx) => idx)
    .filter((idx) => grid.some((row) => row[idx]!.length > 0));

  if (nonEmptyColIndices.length < 2) {
    return rows
      .map((r) => r.cells.map((c) => c.text).join(" "))
      .join("\n");
  }

  const normalizedGrid = grid.map((row) =>
    nonEmptyColIndices.map((idx) => row[idx] ?? ""),
  );

  const header = normalizedGrid[0]!;
  const separator = nonEmptyColIndices.map(() => "---");
  const body = normalizedGrid.slice(1);

  const lines = [
    `| ${header.join(" | ")} |`,
    `| ${separator.join(" | ")} |`,
    ...body.map((row) => `| ${row.join(" | ")} |`),
  ];

  return lines.join("\n");
}

function isTableCandidateRow(row: PdfRow): boolean {
  return row.cells.length >= 2;
}

export function extractStructuredPageText(items: PdfTextItem[]): string {
  const rows = groupItemsIntoRows(items);
  if (rows.length === 0) {
    return "";
  }

  const medianHeight = median(
    rows.map((r) => r.height).filter((h) => h > 0),
    10,
  );
  const colTolerance = Math.max(14, medianHeight * 1.4);
  const paragraphGap = medianHeight * 1.65;

  const blocks: string[] = [];
  let i = 0;

  while (i < rows.length) {
    if (isTableCandidateRow(rows[i]!)) {
      let j = i + 1;
      while (j < rows.length) {
        const current = rows[j]!;
        const prev = rows[j - 1]!;
        const vGap = prev.y - current.y;
        if (vGap > medianHeight * 3.0) {
          break;
        }
        if (isTableCandidateRow(current)) {
          j += 1;
          continue;
        }
        // Allow a single-cell wrapped continuation row if followed by another table row.
        if (
          j + 1 < rows.length &&
          isTableCandidateRow(rows[j + 1]!) &&
          rows[j + 1]!.y - current.y <= medianHeight * 2.2
        ) {
          j += 1;
          continue;
        }
        break;
      }

      const tableRows = rows.slice(i, j);
      const multiColCount = tableRows.filter(isTableCandidateRow).length;

      if (multiColCount >= 2) {
        const tableMd = formatRowsAsMarkdownTable(tableRows, colTolerance);
        blocks.push(tableMd);
        i = j;
        continue;
      }
    }

    // Prose block: collect consecutive non-table rows.
    const proseLines: string[] = [];
    while (i < rows.length) {
      const current = rows[i]!;
      const next = rows[i + 1];

      // Stop before a 2+ row table block.
      if (
        isTableCandidateRow(current) &&
        next &&
        isTableCandidateRow(next) &&
        current.y - next.y <= medianHeight * 3.0
      ) {
        break;
      }

      const lineText = current.cells.map((c) => c.text).join(" ");
      if (proseLines.length > 0) {
        const prevRow = rows[i - 1]!;
        const vGap = prevRow.y - current.y;
        proseLines.push(vGap > paragraphGap ? `\n${lineText}` : lineText);
      } else {
        proseLines.push(lineText);
      }

      i += 1;
    }

    if (proseLines.length > 0) {
      blocks.push(proseLines.join("\n"));
    }
  }

  return blocks.join("\n\n").trim();
}
