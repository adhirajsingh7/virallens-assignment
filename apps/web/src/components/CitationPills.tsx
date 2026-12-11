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
    <div className="mt-3 border-t border-slate-100 pt-2.5">
      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-slate-500 uppercase">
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
                  ? "border-indigo-300 bg-indigo-50 text-indigo-800"
                  : "border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-slate-100"
              }`}
            >
              <span className="font-semibold text-indigo-600">
                [{citation.index}]
              </span>
              <span className="max-w-[160px] truncate font-medium">
                {citation.documentTitle}
              </span>
              {citation.pageNumber ? (
                <span className="text-slate-400">p.{citation.pageNumber}</span>
              ) : null}
              {isOpen ? (
                <ChevronUp className="h-3 w-3 text-indigo-500" />
              ) : (
                <ChevronDown className="h-3 w-3 text-slate-400" />
              )}
            </button>
          );
        })}
      </div>

      {activeCitation && (
        <div className="mt-2 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3 text-xs text-slate-700">
          <div className="mb-1 flex items-center justify-between gap-2 font-medium text-slate-900">
            <span>
              [{activeCitation.index}] {activeCitation.documentTitle}
              {activeCitation.pageNumber
                ? ` · Page ${activeCitation.pageNumber}`
                : ""}
            </span>
            <span className="rounded-full bg-white px-2 py-0.5 text-[11px] text-slate-500">
              {Math.round(activeCitation.similarity * 100)}% match
            </span>
          </div>
          <p className="leading-relaxed whitespace-pre-wrap text-slate-600">
            {activeCitation.snippet}
          </p>
        </div>
      )}
    </div>
  );
}
