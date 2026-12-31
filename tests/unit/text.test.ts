import { describe, expect, it } from "vitest";
import { formatTable, frontmatterEnd, fuzzy, joinPath, outline, parseTable, slug, splitRow, countWords } from "../../src/text";
import { cellHtml } from "../../src/live";
import { localPath } from "../../src/render";
import { plural, setLang } from "../../src/i18n";

const L = (s: string) => s.split("\n");

describe("ścieżki", () => {
  it("łączy ścieżki obu systemów", () => {
    expect(joinPath("/a/b", "../c.md")).toBe("/a/c.md");
    expect(joinPath("C:\\a\\b", "assets/x.png")).toBe("C:\\a\\b\\assets\\x.png");
    expect(joinPath("/a", "/x.md")).toBe("/x.md");
  });
});

it("odrzuca ścieżki sieciowe z dokumentu", () => {
  for (const s of ["\\\\zly\\udzial\\x.png", "//zly/x.png", "%5C%5Czly/x.png", "/%5Czly/x.png"]) expect(localPath(s, "C:\\d\\a.md")).toBeNull();
  expect(localPath("img/a%20b.png?x", "/d/a.md")).toBe("/d/img/a b.png");
});

describe("konspekt", () => {
  it("pomija kod i metadane", () => {
    const doc = L("---\ntitle: x\n---\n# A **b**\n```sh\n# nie\n```\nTytuł\n===\n#nie\n## C ##\n- x\n---");
    expect(frontmatterEnd(doc)).toBe(3);
    expect(outline(doc, 3)).toEqual([
      { level: 1, text: "A b", line: 4 },
      { level: 1, text: "Tytuł", line: 8 },
      { level: 2, text: "C", line: 11 },
    ]);
    expect(frontmatterEnd(L("---\n\ntekst"))).toBe(0);
  });
  it("tworzy polskie kotwice", () => expect(slug("Zażółć, gęślą!")).toBe("zażółć-gęślą"));
});

describe("tabele", () => {
  it("zachowuje kreski w kodzie i po ukośniku", () => {
    expect(splitRow("| a \\| b | `x|y` | |").map((c) => c.text)).toEqual(["a \\| b", "`x|y`", ""]);
  });
  it("formatuje bez gubienia komórek i jest stabilna", () => {
    const out = formatTable(parseTable("a|b\n:-|-:\nżółw|1|nadmiar\n x")!);
    expect(out).toBe("| a    |   b |         |\n| :--- | --: | ------- |\n| żółw |   1 | nadmiar |\n| x    |     |         |");
    expect(formatTable(parseTable(out)!)).toBe(out);
  });
  it("nie przyjmuje zwykłego tekstu", () => expect(parseTable("a|b\nc|d")).toBeNull());
  it("koduje HTML w komórkach", () => {
    expect(cellHtml("<img src=x onerror=1> **a** `*b*`")).toBe("&#60;img src=x onerror=1&#62; <strong>a</strong> <code>*b*</code>");
  });
});

it("dopasowanie woli początek słowa", () => {
  expect(fuzzy("plan", "notatki/plan.md")).toBeGreaterThan(fuzzy("plan", "xplanowanie.md"));
  expect(fuzzy("ntp", "notatki/plan.md")).toBeGreaterThan(0);
  expect(fuzzy("zzz", "plan.md")).toBe(-1);
});

it("liczy i odmienia słowa", () => {
  expect(countWords(L("Zażółć **gęślą** jaźń, 3.14")).words).toBe(4);
  setLang("pl");
  const s = (n: number) => plural(n, "słowo", "słowa", "słów", ["word", "words"]);
  expect([1, 2, 5, 12, 22, 112].map(s)).toEqual(["1 słowo", "2 słowa", "5 słów", "12 słów", "22 słowa", "112 słów"]);
});
