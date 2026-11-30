import { describe, it, expect } from "vitest";
import { buildFixPrompt, parseFixResponse } from "../fix";

describe("parseFixResponse", () => {
  it("reads fixedCode and changes", () => {
    const r = parseFixResponse(JSON.stringify({ fixedCode: "let a = 1;", changes: ["Used let"] }));
    expect(r).toEqual({ fixedCode: "let a = 1;", changes: ["Used let"] });
  });

  it("accepts output wrapped in a json fence", () => {
    const raw = "```json\n" + JSON.stringify({ fixedCode: "x", changes: [] }) + "\n```";
    expect(parseFixResponse(raw).fixedCode).toBe("x");
  });

  it("removes fences the model put around the code itself", () => {
    const raw = JSON.stringify({ fixedCode: "```js\nlet a = 1;\n```", changes: [] });
    expect(parseFixResponse(raw).fixedCode).toBe("let a = 1;");
  });

  it("drops non-string change entries and tolerates a missing list", () => {
    const raw = JSON.stringify({ fixedCode: "x", changes: ["ok", 5, "", null] });
    expect(parseFixResponse(raw).changes).toEqual(["ok"]);
    expect(parseFixResponse(JSON.stringify({ fixedCode: "x" })).changes).toEqual([]);
  });

  it("throws on invalid JSON or empty code", () => {
    expect(() => parseFixResponse("not json")).toThrow(/parse/i);
    expect(() => parseFixResponse(JSON.stringify({ fixedCode: "  " }))).toThrow(/did not return/i);
    expect(() => parseFixResponse("{}")).toThrow(/did not return/i);
  });
});

describe("buildFixPrompt", () => {
  it("includes the language, issues and original code", () => {
    const p = buildFixPrompt(
      "db.query(q)",
      [{ severity: "critical", line: 3, title: "SQL injection", description: "bad", suggestion: "use ?" }],
      "JavaScript"
    );
    expect(p).toContain("Language: JavaScript");
    expect(p).toContain("1. [critical] line 3 SQL injection");
    expect(p).toContain("db.query(q)");
  });

  it("handles a review with no issues", () => {
    expect(buildFixPrompt("x", [], null)).toContain("No specific issues");
  });
});
