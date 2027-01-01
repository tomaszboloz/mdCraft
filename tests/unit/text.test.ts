import { describe, expect, it } from "vitest";
import { formatTable, frontmatterEnd, fuzzy, headingSpan, joinPath, outline, parseTable, slug, splitRow, countWords } from "../../src/text";
import { cellHtml } from "../../src/live";
import { localPath } from "../../src/render";
import { plural, setLang } from "../../src/i18n";

const L = (s: string) => s.split("\n");

describe("treść nagłówka", () => {
  it("pomija znaki nagłówka", () => {
    const cut = (s: string) => s.slice(...headingSpan(s));
    expect(["# A", "  ##  B *c* ## ", "# C#", "Pod ", "#", "###"].map(cut)).toEqual(["A", "B *c*", "C#", "Pod", "", ""]);
  });
});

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

it("przenosi rozdziały i ich podrozdziały", async () => {
  const { moveSection, outline, siblingTarget } = await import("../../src/text");
  const go = (doc: string, from: number, to: number) => {
    const lines = doc.split("\n");
    const m = moveSection(lines, outline(lines), from, to);
    if (!m) return null;
    const out = [...lines.slice(0, m.first - 1), ...m.text.split("\n"), ...lines.slice(m.last)];
    expect(out[m.line - 1]).toBe(lines[outline(lines)[from].line - 1]);
    return out.join("\n");
  };
  const doc = "wstęp\n# A\na\n## A1\n\n# B\nb";
  expect(go(doc, 2, 0)).toBe("wstęp\n# B\nb\n\n# A\na\n## A1");
  expect(go(doc, 0, 3)).toBe("wstęp\n# B\nb\n\n# A\na\n## A1");
  expect(go(doc, 0, 1)).toBeNull();
  expect(go(doc, 0, 2)).toBeNull();
  const h = [1, 2, 2, 3, 2].map((level) => ({ level }));
  expect([siblingTarget(h, 1, false), siblingTarget(h, 4, true), siblingTarget(h, 1, true), siblingTarget(h, 0, false)]).toEqual([4, 2, -1, -1]);
});

it("kieruje linki na wyeksportowane pliki", async () => {
  const { exportedLink } = await import("../../src/exporter");
  const files = ["/w/a.md", "/w/n/Żółw b.md"];
  const f = (h: string, w = false, from = "/w/a.md") => exportedLink(h, w, from, files, "html");
  expect(f("n/x.md#y")).toBe("n/x.html#y");
  expect(f("https://a.pl/x.md")).toBe("https://a.pl/x.md");
  expect(f("obraz.png")).toBe("obraz.png");
  expect(f("Żółw b", true)).toBe(encodeURI("n/Żółw b.html"));
  expect(f("a", true, "/w/n/Żółw b.md")).toBe("../a.html");
  expect(f("nie ma", true)).toBe("nie ma");
});

it("sortuje drzewo, a foldery zostawia na górze", async () => {
  const { sortEntries } = await import("../../src/text");
  const e = (name: string, modified: number, dir = false) => ({ name, dir, modified, created: 10 - modified });
  const list = [e("b10", 1), e("B2", 3), e("ąb", 3), e("z", 0, true), e("a", 2)];
  const go = (by: "name" | "modified" | "created", desc: boolean) => sortEntries(list, by, desc, (x) => x.name).map((x) => x.name).join(" ");
  expect(go("name", false)).toBe("z a ąb B2 b10");
  expect(go("name", true)).toBe("z b10 B2 ąb a");
  expect(go("modified", true)).toBe("z ąb B2 a b10");
  expect(go("created", true)).toBe("z b10 a ąb B2");
});

it("wypełnia szablon i wskazuje miejsce tytułu", async () => {
  const { fillTemplate } = await import("../../src/text");
  expect(fillTemplate("{{date}}\r\n# {{ title }} i {{title}} {{time}}", "", "2026-01-02", "10:00")).toEqual({ text: "2026-01-02\n#  i  10:00", cursor: 13 });
  expect(fillTemplate("# {{title}}", "$& {{date}}", "D", "T")).toEqual({ text: "# $& {{date}}", cursor: 13 });
  expect(fillTemplate("bez pól", "x", "D", "T").cursor).toBe(0);
});

it("sprawdza nazwę tagu i pokazuje samą różnicę", async () => {
  const { sameEnds, tagName } = await import("../../src/text");
  expect(["#praca/pilne", " żółw ", "12", "a b", "", "a/", "a//b"].map(tagName)).toEqual(["praca/pilne", "żółw", null, null, null, null, null]);
  expect(sameEnds("ala ma kota", "ala ma psa")).toEqual([7, 1]);
  expect(sameEnds("aa", "aaa")).toEqual([2, 0]);
  expect(sameEnds("x😀y", "x😁y")).toEqual([1, 1]);
});

it("pamięta odwiedzone miejsca", async () => {
  const { Trail } = await import("../../src/trail");
  const r = new Trail();
  const at = (id: string, pos = 0) => ({ id, path: `/${id}`, pos });
  r.visit(at("a"));
  r.visit(at("a", 5));
  expect(r.list.length).toBe(1);
  r.visit(at("a", 5), true);
  r.visit(at("b"));
  expect(r.step(-1, () => true)?.pos).toBe(5);
  expect(r.step(-1, () => true)?.pos).toBe(0);
  expect(r.step(-1, () => true)).toBeNull();
  expect(r.step(1, (p) => p.id === "b")?.id).toBe("b");
  r.step(-1, () => true);
  r.visit(at("c"));
  expect(r.step(1, () => true)).toBeNull();
  expect(r.list.map((p) => p.id)).toEqual(["a", "a", "c"]);
});

it("liczy przyrost słów w zmienionych liniach", async () => {
  const { addWords, wordDelta } = await import("../../src/goal");
  const { EditorState } = await import("@codemirror/state");
  const s = EditorState.create({ doc: "raz dwa\ntrzy\ncztery pięć" });
  const d = (changes: { from: number; to?: number; insert?: string }[]) => {
    const tr = s.update({ changes });
    return wordDelta(s.doc, tr.newDoc, tr.changes);
  };
  expect(d([{ from: 3, insert: "y" }])).toBe(0);
  expect(d([{ from: 7, insert: " i pół\nnowa" }])).toBe(3);
  expect(d([{ from: 0, to: 4 }, { from: 5, insert: " x " }])).toBe(1);
  expect(d([{ from: 0, to: s.doc.length }])).toBe(-5);
  expect(d([])).toBe(0);
  expect(addWords({ date: "1", words: 9 }, "2", 3)).toEqual({ date: "2", words: 3 });
  expect(addWords({ date: "2", words: 9 }, "2", -3)).toEqual({ date: "2", words: 6 });
});
