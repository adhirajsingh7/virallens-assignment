import { describe, expect, it } from "vitest";
import {
  extractStructuredPageText,
  groupItemsIntoRows,
  type PdfTextItem,
} from "../services/pdfTableExtractor.js";

describe("pdfTableExtractor", () => {
  it("reconstructs a multi-column table from coordinate items into Markdown", () => {
    const items: PdfTextItem[] = [
      // Title prose above table
      { str: "Quarterly Pricing Summary", x: 50, y: 740, width: 140, height: 12 },

      // Header row (y = 700)
      { str: "Plan", x: 50, y: 700, width: 30, height: 10 },
      { str: "Monthly", x: 200, y: 700, width: 45, height: 10 },
      { str: "Users", x: 350, y: 700, width: 35, height: 10 },

      // Row 1 (y = 680)
      { str: "Starter", x: 50, y: 680, width: 40, height: 10 },
      { str: "$19", x: 200, y: 680, width: 22, height: 10 },
      { str: "5", x: 350, y: 680, width: 8, height: 10 },

      // Row 2 (y = 660)
      { str: "Enterprise | Pro", x: 50, y: 660, width: 85, height: 10 },
      { str: "$99", x: 200, y: 660, width: 22, height: 10 },
      { str: "Unlimited", x: 350, y: 660, width: 50, height: 10 },

      // Footer prose below table
      { str: "All prices in USD.", x: 50, y: 610, width: 95, height: 10 },
    ];

    const result = extractStructuredPageText(items);

    expect(result).toContain("Quarterly Pricing Summary");
    expect(result).toContain("| Plan | Monthly | Users |");
    expect(result).toContain("| --- | --- | --- |");
    expect(result).toContain("| Starter | $19 | 5 |");
    expect(result).toContain("| Enterprise \\| Pro | $99 | Unlimited |");
    expect(result).toContain("All prices in USD.");
  });

  it("merges adjacent words in the same cell while separating distinct columns", () => {
    const rows = groupItemsIntoRows([
      { str: "Annual", x: 50, y: 500, width: 34, height: 10 },
      { str: "Revenue", x: 87, y: 500, width: 40, height: 10 },
      { str: "$1,250,000", x: 260, y: 500, width: 60, height: 10 },
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0]!.cells).toHaveLength(2);
    expect(rows[0]!.cells[0]!.text).toBe("Annual Revenue");
    expect(rows[0]!.cells[1]!.text).toBe("$1,250,000");
  });
});
