"use client";

import { useMemo, useState } from "react";
import { collapseContext, diffLines, diffStats } from "@/lib/diff";
import { reviewToMarkdown, markdownFilename, type ExportReview } from "@/lib/markdown";

interface ActionReview extends ExportReview {
  id: string;
}

interface FixData {
  original: string;
  fixedCode: string;
  changes: string[];
}

const btn =
  "text-sm border rounded-lg px-3 py-1.5 transition disabled:opacity-50 disabled:cursor-not-allowed";

export default function ReviewActions({ review }: { review: ActionReview }) {
  const [fix, setFix] = useState<FixData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showFull, setShowFull] = useState(false);

  async function requestFix() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/review/${review.id}/fix`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not generate a fix");
      setFix(data as FixData);
      setShowFull(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate a fix");
    } finally {
      setLoading(false);
    }
  }

  function downloadMarkdown() {
    const blob = new Blob([reviewToMarkdown(review)], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = markdownFilename(review);
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function copyFixed() {
    if (!fix) return;
    try {
      await navigator.clipboard.writeText(fix.fixedCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("Could not copy. Select the code and copy it manually.");
    }
  }

  const rows = useMemo(() => (fix ? diffLines(fix.original, fix.fixedCode) : []), [fix]);
  const stats = useMemo(() => diffStats(rows), [rows]);
  const visible = useMemo(
    () => (showFull ? rows : collapseContext(rows, 2)),
    [rows, showFull]
  );

  return (
    <div className="mt-5 pt-4 border-t border-slate-800">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={requestFix}
          disabled={loading}
          className={`${btn} border-indigo-500/50 bg-indigo-500/10 text-indigo-200 hover:bg-indigo-500/20`}
        >
          {loading ? "Generating fix…" : fix ? "Regenerate fix" : "Suggest fixed code"}
        </button>
        <button
          type="button"
          onClick={downloadMarkdown}
          className={`${btn} border-slate-700 text-slate-300 hover:bg-slate-800`}
        >
          Download report (.md)
        </button>
      </div>

      {error && (
        <p className="mt-3 text-sm text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
          {error}
        </p>
      )}

      {fix && (
        <div className="mt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-200">Suggested fix</h3>
            <div className="flex items-center gap-3 text-xs">
              <span className="text-emerald-300">+{stats.added}</span>
              <span className="text-red-300">−{stats.removed}</span>
              <button
                type="button"
                onClick={() => setShowFull((v) => !v)}
                className="text-slate-400 hover:text-slate-200 underline underline-offset-2"
              >
                {showFull ? "Show changes only" : "Show full file"}
              </button>
              <button
                type="button"
                onClick={copyFixed}
                className="text-slate-400 hover:text-slate-200 underline underline-offset-2"
              >
                {copied ? "Copied" : "Copy fixed code"}
              </button>
            </div>
          </div>

          {fix.changes.length > 0 && (
            <ul className="mt-2 list-disc list-inside text-sm text-slate-300 space-y-0.5">
              {fix.changes.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          )}

          <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950 overflow-x-auto max-h-[28rem] overflow-y-auto">
            {stats.added === 0 && stats.removed === 0 ? (
              <p className="p-3 text-sm text-slate-400">
                The AI made no changes to the code.
              </p>
            ) : (
              <table className="w-full text-xs font-mono border-collapse">
                <tbody>
                  {visible.map((row, i) =>
                    row.type === "gap" ? (
                      <tr key={i} className="bg-slate-900/60">
                        <td colSpan={4} className="px-3 py-1 text-slate-500 text-center">
                          … {row.count} unchanged line{row.count === 1 ? "" : "s"} …
                        </td>
                      </tr>
                    ) : (
                      <tr
                        key={i}
                        className={
                          row.type === "add"
                            ? "bg-emerald-500/10"
                            : row.type === "del"
                            ? "bg-red-500/10"
                            : ""
                        }
                      >
                        <td className="w-10 px-2 text-right text-slate-600 select-none">
                          {row.oldNo ?? ""}
                        </td>
                        <td className="w-10 px-2 text-right text-slate-600 select-none">
                          {row.newNo ?? ""}
                        </td>
                        <td
                          className={`w-5 text-center select-none ${
                            row.type === "add"
                              ? "text-emerald-300"
                              : row.type === "del"
                              ? "text-red-300"
                              : "text-slate-700"
                          }`}
                        >
                          {row.type === "add" ? "+" : row.type === "del" ? "−" : ""}
                        </td>
                        <td className="pr-3 whitespace-pre text-slate-200">{row.text || " "}</td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>
            )}
          </div>
          <p className="mt-2 text-xs text-slate-500">
            AI-generated suggestion. Read it and test it before using it.
          </p>
        </div>
      )}
    </div>
  );
}
