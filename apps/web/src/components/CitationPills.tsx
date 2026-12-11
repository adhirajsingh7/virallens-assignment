"use client";

import { useState } from "react";
import { BookOpen, ChevronDown, ChevronUp } from "lucide-react";
import type { Citation } from "@ask-my-docs/shared";

interface CitationPillsProps {
  citations: Citation[];
}

export function CitationPills({ citations }: CitationPillsProps) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  if (!citations || citations.length === 0) {
    return null;
  }

  const activeCitation = citations.find((c) => c.index === activeIndex);

  return (
    <div className="mt-3 border-t border-zinc-800/80 pt-2.5">
      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-zinc-400 uppercase">
        <BookOpen className="h-3.5 w-3.5" />
        <span>Sources ({citations.length})</span>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {citations.map((citation) => {
          const isOpen = activeIndex === citation.index;
          return (
            <button
              key={`${citation.chunkId}-${citation.index}`}
              type="button"
              onClick={() =>
                setActiveIndex(isOpen ? null : citation.index)
              }
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs transition ${
                isOpen
                  ? "border-indigo-500/50 bg-indigo-500/15 text-indigo-200"
                  : "border-zinc-800 bg-zinc-950/80 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800"
              }`}
            >
              <span className="font-semibold text-indigo-400">
                [{citation.index}]
              </span>
              <span className="max-w-[160px] truncate font-medium">
                {citation.documentTitle}
              </span>
              {citation.pageNumber ? (
                <span className="text-zinc-500">p.{citation.pageNumber}</span>
              ) : null}
              {citation.hasTable ? (
                <span className="rounded bg-zinc-800 px-1 text-[10px] text-zinc-400">
                  table
                </span>
              ) : null}
              {isOpen ? (
                <ChevronUp className="h-3 w-3 text-indigo-400" />
              ) : (
                <ChevronDown className="h-3 w-3 text-zinc-500" />
              )}
            </button>
          );
        })}
      </div>

      {activeCitation && (
        <div className="mt-2 rounded-xl border border-indigo-500/30 bg-zinc-950/90 p-3 text-xs text-zinc-300">
          <div className="mb-1 flex items-center justify-between gap-2 font-medium text-zinc-100">
            <span>
              [{activeCitation.index}] {activeCitation.documentTitle}
              {activeCitation.pageNumber
                ? ` · Page ${activeCitation.pageNumber}`
                : ""}
            </span>
            <span className="rounded-full border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[11px] text-indigo-300">
              {Math.round(activeCitation.similarity * 100)}% match
            </span>
          </div>
          <p className="leading-relaxed whitespace-pre-wrap text-zinc-400">
            {activeCitation.snippet}
          </p>
        </div>
      )}
    </div>
  );
}
