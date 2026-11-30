"use client";

import { useMemo } from "react";
import { annotateLines, flaggedLineCount, type AnnotIssue } from "@/lib/annotate";

const rowTint: Record<string, string> = {
  critical: "bg-red-500/10 border-l-red-500",
  warning: "bg-amber-500/10 border-l-amber-500",
  suggestion: "bg-sky-500/10 border-l-sky-500",
};
const noteStyle: Record<string, string> = {
  critical: "border-red-500/40 text-red-200",
  warning: "border-amber-500/40 text-amber-200",
  suggestion: "border-sky-500/40 text-sky-200",
};

function Note({ issue }: { issue: AnnotIssue }) {
  return (
    <div className={`border-l-2 pl-2 py-0.5 ${noteStyle[issue.severity] || noteStyle.suggestion}`}>
      <span className="uppercase tracking-wide font-semibold text-[10px] mr-2">{issue.severity}</span>
      <span className="font-medium">{issue.title}</span>
      <span className="text-slate-400"> {"—"} {issue.suggestion}</span>
    </div>
  );
}

export default function CodeViewer({ code, issues }: { code: string; issues: AnnotIssue[] }) {
  const data = useMemo(() => annotateLines(code, issues), [code, issues]);
  const flagged = flaggedLineCount(data);

  return (
    <div className="mt-5 pt-4 border-t border-slate-800">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-200">Code with issues</h3>
        <span className="text-xs text-slate-500">
          {flagged} line{flagged === 1 ? "" : "s"} flagged
        </span>
      </div>

      <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950 overflow-x-auto max-h-[28rem] overflow-y-auto">
        <table className="w-full text-xs font-mono border-collapse">
          <tbody>
            {data.lines.map((line) => (
              <FragmentRows key={line.no} line={line} />
            ))}
          </tbody>
        </table>
      </div>

      {data.unplaced.length > 0 && (
        <div className="mt-3 space-y-1 text-xs">
          <p className="text-slate-500">Not tied to a single line:</p>
          {data.unplaced.map((issue, i) => (
            <Note key={i} issue={issue} />
          ))}
        </div>
      )}
      <p className="mt-2 text-xs text-slate-500">
        Line numbers are the ones the AI reported for the code as it was sent, so they can be off by a line or two.
      </p>
    </div>
  );
}

function FragmentRows({ line }: { line: ReturnType<typeof annotateLines>["lines"][number] }) {
  const tint = line.severity ? rowTint[line.severity] || rowTint.suggestion : "border-l-transparent";
  return (
    <>
      <tr className={`border-l-2 ${tint}`}>
        <td className="w-10 px-2 text-right text-slate-600 select-none align-top">{line.no}</td>
        <td className="pr-3 whitespace-pre text-slate-200">{line.text || " "}</td>
      </tr>
      {line.issues.length > 0 && (
        <tr className={`border-l-2 ${tint}`}>
          <td />
          <td className="pr-3 pb-1.5 pt-0.5 font-sans space-y-1">
            {line.issues.map((issue, i) => (
              <Note key={i} issue={issue} />
            ))}
          </td>
        </tr>
      )}
    </>
  );
}
