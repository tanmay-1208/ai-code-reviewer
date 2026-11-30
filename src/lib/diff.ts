// Line-based diff used by the "Suggested fix" view. Pure functions only, so
// they are easy to unit test. Uses a longest-common-subsequence table after
// trimming the shared start and end of both texts.

export type DiffType = "same" | "add" | "del";

export interface DiffRow {
  type: DiffType;
  text: string;
  oldNo: number | null; // line number in the original code
  newNo: number | null; // line number in the fixed code
}

export interface DiffGap {
  type: "gap";
  count: number; // unchanged lines hidden
}

// Above this many table cells we skip the LCS and show a plain replace.
const MAX_CELLS = 4_000_000;

function toLines(text: string): string[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  // A trailing newline should not show up as an extra empty line.
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

export function diffLines(before: string, after: string): DiffRow[] {
  const a = toLines(before);
  const b = toLines(after);

  // Trim common prefix and suffix first: most fixes change a few lines.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  const rows: DiffRow[] = [];
  let oldNo = 1;
  let newNo = 1;
  const push = (type: DiffType, text: string) => {
    rows.push({
      type,
      text,
      oldNo: type === "add" ? null : oldNo,
      newNo: type === "del" ? null : newNo,
    });
    if (type !== "add") oldNo++;
    if (type !== "del") newNo++;
  };

  for (let i = 0; i < start; i++) push("same", a[i]);

  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const n = midA.length;
  const m = midB.length;

  if ((n + 1) * (m + 1) > MAX_CELLS) {
    midA.forEach((l) => push("del", l));
    midB.forEach((l) => push("add", l));
  } else {
    // lcs[i][j] = length of the LCS of midA[i..] and midB[j..]
    const w = m + 1;
    const lcs = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i * w + j] =
          midA[i] === midB[j]
            ? lcs[(i + 1) * w + j + 1] + 1
            : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        push("same", midA[i]);
        i++;
        j++;
      } else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) {
        push("del", midA[i++]);
      } else {
        push("add", midB[j++]);
      }
    }
    while (i < n) push("del", midA[i++]);
    while (j < m) push("add", midB[j++]);
  }

  for (let i = endA; i < a.length; i++) push("same", a[i]);
  return rows;
}

export function diffStats(rows: DiffRow[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const r of rows) {
    if (r.type === "add") added++;
    else if (r.type === "del") removed++;
  }
  return { added, removed };
}

/**
 * Hides long runs of unchanged lines, keeping `context` lines around each
 * change. A hidden run becomes one { type: "gap", count } entry.
 */
export function collapseContext(
  rows: DiffRow[],
  context = 2
): Array<DiffRow | DiffGap> {
  const keep = new Array<boolean>(rows.length).fill(false);
  rows.forEach((r, i) => {
    if (r.type === "same") return;
    for (let k = Math.max(0, i - context); k <= Math.min(rows.length - 1, i + context); k++) {
      keep[k] = true;
    }
  });

  const out: Array<DiffRow | DiffGap> = [];
  let hidden = 0;
  rows.forEach((r, i) => {
    if (keep[i]) {
      if (hidden > 0) {
        out.push({ type: "gap", count: hidden });
        hidden = 0;
      }
      out.push(r);
    } else {
      hidden++;
    }
  });
  if (hidden > 0) out.push({ type: "gap", count: hidden });
  return out;
}
