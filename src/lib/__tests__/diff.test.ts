import { describe, it, expect } from "vitest";
import { diffLines, diffStats, collapseContext } from "../diff";

describe("diffLines", () => {
  it("marks identical text as all unchanged", () => {
    const rows = diffLines("a\nb\nc", "a\nb\nc");
    expect(rows.every((r) => r.type === "same")).toBe(true);
    expect(rows).toHaveLength(3);
  });

  it("detects a replaced line", () => {
    const rows = diffLines("a\nold\nc", "a\nnew\nc");
    expect(rows.map((r) => r.type)).toEqual(["same", "del", "add", "same"]);
    expect(rows[1].text).toBe("old");
    expect(rows[2].text).toBe("new");
  });

  it("detects added and removed lines", () => {
    expect(diffStats(diffLines("a\nb", "a\nb\nc"))).toEqual({ added: 1, removed: 0 });
    expect(diffStats(diffLines("a\nb\nc", "a\nc"))).toEqual({ added: 0, removed: 1 });
  });

  it("numbers old and new lines separately", () => {
    const rows = diffLines("a\nb", "a\nx\nb");
    const added = rows.find((r) => r.type === "add")!;
    expect(added.oldNo).toBeNull();
    expect(added.newNo).toBe(2);
    const last = rows[rows.length - 1];
    expect(last.oldNo).toBe(2);
    expect(last.newNo).toBe(3);
  });

  it("ignores a trailing newline and Windows line endings", () => {
    expect(diffStats(diffLines("a\r\nb\r\n", "a\nb\n"))).toEqual({ added: 0, removed: 0 });
  });

  it("handles empty input on either side", () => {
    expect(diffStats(diffLines("", "x\ny"))).toEqual({ added: 2, removed: 1 });
    expect(diffStats(diffLines("x\ny", ""))).toEqual({ added: 1, removed: 2 });
  });
});

describe("collapseContext", () => {
  it("hides long unchanged runs and keeps context around changes", () => {
    const before = Array.from({ length: 20 }, (_, i) => `line${i}`).join("\n");
    const after = before.replace("line10", "changed");
    const out = collapseContext(diffLines(before, after), 2);
    const gaps = out.filter((r) => r.type === "gap");
    expect(gaps).toHaveLength(2);
    // 20 lines, 1 replaced: 2 before + del + add + 2 after kept => 14 hidden
    const hidden = gaps.reduce((s, g) => s + (g.type === "gap" ? g.count : 0), 0);
    expect(hidden).toBe(20 - 1 - 4);
  });

  it("shows everything when changes are close together", () => {
    const out = collapseContext(diffLines("a\nb\nc", "a\nx\nc"), 2);
    expect(out.some((r) => r.type === "gap")).toBe(false);
  });
});
