// Matches review issues to the lines of the reviewed code so the code viewer
// can highlight them. Pure functions, unit tested.

export interface AnnotIssue {
  severity: string;
  line: number | null;
  title: string;
  description: string;
  suggestion: string;
}

export interface AnnotLine {
  no: number; // 1-based line number
  text: string;
  issues: AnnotIssue[];
  severity: string | null; // most serious severity on this line, if any
}

export interface Annotated {
  lines: AnnotLine[];
  unplaced: AnnotIssue[]; // issues with no usable line number
}

const RANK: Record<string, number> = { critical: 0, warning: 1, suggestion: 2 };
const rank = (s: string) => RANK[s] ?? 3;

export function annotateLines(code: string, issues: AnnotIssue[]): Annotated {
  const texts = code.replace(/\r\n/g, "\n").split("\n");
  if (texts.length > 1 && texts[texts.length - 1] === "") texts.pop();

  const lines: AnnotLine[] = texts.map((text, i) => ({
    no: i + 1,
    text,
    issues: [],
    severity: null,
  }));
  const unplaced: AnnotIssue[] = [];

  for (const issue of issues) {
    const n = issue.line;
    if (typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= lines.length) {
      const target = lines[n - 1];
      target.issues.push(issue);
      if (target.severity === null || rank(issue.severity) < rank(target.severity)) {
        target.severity = issue.severity;
      }
    } else {
      unplaced.push(issue);
    }
  }
  // Most serious first within a line.
  lines.forEach((l) => l.issues.sort((a, b) => rank(a.severity) - rank(b.severity)));
  return { lines, unplaced };
}

export function flaggedLineCount(a: Annotated): number {
  return a.lines.filter((l) => l.issues.length > 0).length;
}
