import { describe, it, expect } from "vitest";
import { annotateLines, flaggedLineCount, type AnnotIssue } from "../annotate";

const issue = (severity: string, line: number | null, title = "t"): AnnotIssue => ({
  severity, line, title, description: "d", suggestion: "s",
});

describe("annotateLines", () => {
  const code = "a\nb\nc\n";

  it("splits the code into numbered lines and ignores a trailing newline", () => {
    const r = annotateLines(code, []);
    expect(r.lines.map((l) => l.no)).toEqual([1, 2, 3]);
    expect(r.lines[1].text).toBe("b");
  });

  it("attaches issues to their line", () => {
    const r = annotateLines(code, [issue("critical", 2, "SQLi")]);
    expect(r.lines[1].issues[0].title).toBe("SQLi");
    expect(r.lines[1].severity).toBe("critical");
    expect(flaggedLineCount(r)).toBe(1);
  });

  it("uses the most serious severity and sorts issues on one line", () => {
    const r = annotateLines(code, [issue("suggestion", 1, "s"), issue("critical", 1, "c"), issue("warning", 1, "w")]);
    expect(r.lines[0].severity).toBe("critical");
    expect(r.lines[0].issues.map((i) => i.title)).toEqual(["c", "w", "s"]);
  });

  it("puts issues with a missing or out-of-range line into unplaced", () => {
    const r = annotateLines(code, [issue("warning", null), issue("warning", 0), issue("warning", 99), issue("warning", 1.5)]);
    expect(r.unplaced).toHaveLength(4);
    expect(flaggedLineCount(r)).toBe(0);
  });

  it("handles Windows line endings and an unknown severity", () => {
    const r = annotateLines("a\r\nb", [issue("odd", 2)]);
    expect(r.lines).toHaveLength(2);
    expect(r.lines[1].severity).toBe("odd");
  });
});
