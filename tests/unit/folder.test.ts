import { expect, it } from "vitest";
import { diagramKind, errorLine, svgImage } from "../../src/diagrams";
import { drawingSvg, readDrawing, type Shape, touches } from "../../src/draw";
import { parseEmbed } from "../../src/embed";
import { around, Layout } from "../../src/graph";
import { mathInText, onlyRef, prepareMath, takeMacros } from "../../src/math";
import { addField, dropField, readFields, setField, validKey, yamlText } from "../../src/meta";
import { aliasMap, wikiTarget } from "../../src/paths";
import { blockIds, captions } from "../../src/render";
import { taskLines } from "../../src/text";
import { notMentioned } from "../../src/unused";

const html = (s: string) => {
  const e = document.createElement("template");
  e.innerHTML = s;
  return e.content;
};
const inside = (f: DocumentFragment) => {
  const d = document.createElement("div");
  d.append(f);
  return d.innerHTML;
};

it("rozpoznaje diagramy i zamienia SVG w obraz", () => {
  expect([" PUML ", "dot", "d2", "js", "constructor", ""].map(diagramKind)).toEqual(["plantuml", "graphviz", "d2", undefined, undefined, undefined]);
  const a = svgImage('<?xml version="1.0"?><!-- <svg --><svg width="62pt" height="116.4pt" viewBox="0 0 62 116"><g/></svg>'.replace("<!-- <svg -->", ""));
  expect([a.width, a.height]).toEqual([62, 117]);
  const b = svgImage('<svg viewBox="0 0 159 254"><g/></svg>');
  expect([b.width, b.height]).toEqual([159, 254]);
  expect(decodeURIComponent(b.src)).toContain('viewBox="0 0 159 254" width="159" height="254"><g/>');
  expect(() => svgImage("nic")).toThrow();
  expect(errorLine(new Error('[{"range":"x","errmsg":"index:1:1: zły \\"a\\""}]'))).toBe('index:1:1: zły \\"a\\"');
});

it("zbiera makra z metadanych i wzorów", () => {
  const into = {};
  expect(takeMacros("\\newcommand{\\v}[1]{\\mathbf{#1}}\\DeclareMathOperator*{\\am}{arg\\,min} x \\def\\R{\\mathbb{R}}", into).trim()).toBe("x");
  expect(into).toEqual({ "\\v": "\\mathbf{#1}", "\\am": "\\operatorname*{arg\\,min}", "\\R": "\\mathbb{R}" });
  expect(takeMacros("\\newcommand{\\v}{niedomknięte", {})).toBe("\\newcommand{\\v}{niedomknięte");
  const d = mathInText('---\nmacros:\n  \\RR: \\mathbb{R}\n  NN: "\\\\mathbb{N}"\ntitle: x\n---\n');
  expect(d.macros).toEqual({ "\\RR": "\\mathbb{R}", "\\NN": "\\mathbb{N}" });
});

it("numeruje równania z etykietą i zamienia odwołania", () => {
  const d = mathInText("$$a$$\n\n$$b \\label{x}$$\n\n```\n$$k \\label{kod}$$\n```\n\n$$c \\tag{A} \\label{y}$$\n\n$$\n\\begin{align}d\\label{z}\\end{align}\n$$\n");
  expect([...d.labels]).toEqual([["x", "1"], ["y", "A"], ["z", "2"]]);
  expect(prepareMath("c \\tag{A} \\label{y}", true, d)).toEqual({ tex: "c", no: "A", ids: ["y"] });
  expect(prepareMath("\\begin{align}d\\label{z}\\end{align}", true, d).tex).toBe("\\begin{aligned}d\\end{aligned}");
  expect(prepareMath("\\begin{align}q\\end{align}", true, d).tex).toBe("\\begin{align*}q\\end{align*}");
  expect(prepareMath("z \\eqref{x}, \\ref{brak}", false, d).tex).toBe("z \\text{(1)}, \\text{?}");
  expect(onlyRef(" \\eqref{x} ")).toEqual({ eq: true, id: "x" });
  expect(onlyRef("a \\ref{x}")).toBeNull();
});

const DOC = "---\ntitle: 'It''s' # uwaga\ntags: [a, \"b, c\"]\nlista:\n- x\n- y\ndata: 2026-01-02\nok: true\nmapa:\n  a: 1\npuste:\n---\ntreść: x\n";
const put = (c: { from: number; to: number; insert: string } | null) => (c ? DOC.slice(0, c.from) + c.insert + DOC.slice(c.to) : null);
it("czyta pola metadanych", () => {
  expect(readFields(DOC).map((f) => [f.name, f.kind, f.kind === "list" ? f.items : f.value])).toEqual([
    ["title", "text", "It's"], ["tags", "list", ["a", "b, c"]], ["lista", "list", ["x", "y"]], ["data", "date", "2026-01-02"], ["ok", "bool", "true"], ["mapa", "other", ""], ["puste", "text", ""],
  ]);
  expect(readFields("title: x\n")).toEqual([]);
  expect(readFields("---\na: [[Plan]]\n---\n")[0].kind).toBe("other");
  expect(["a b", "żółw"].every(validKey) && !["a:b", "- a", " a", ""].some(validKey)).toBe(true);
});
it("zmienia jedno pole i zostawia resztę", () => {
  expect(put(setField(DOC, "title", "O'k"))).toBe(DOC.replace("'It''s'", "'O''k'"));
  expect(put(setField(DOC, "tags", ["z", "q]"]))).toBe(DOC.replace('[a, "b, c"]', '[z, "q]"]'));
  expect(put(setField(DOC, "lista", ["x", "y", "a: b"]))).toBe(DOC.replace("- y\n", '- y\n- "a: b"\n'));
  expect(put(setField(DOC, "puste", "v"))).toBe(DOC.replace("puste:", "puste: v"));
  expect(setField(DOC, "mapa", "v")).toBeNull();
  expect(put(dropField(DOC, "lista"))).toBe(DOC.replace("lista:\n- x\n- y\n", ""));
  expect(put(addField(DOC, "nowe"))).toBe(DOC.replace("puste:\n", "puste:\nnowe: \n"));
  expect(addField("# A\n", "tags").insert).toBe("---\ntags: []\n---\n\n");
  expect(["a", "- a", "a: b", "#x", "-5", "http://x.pl"].map((x) => yamlText(x))).toEqual(["a", '"- a"', '"a: b"', '"#x"', "-5", "http://x.pl"]);
});

it("podpisuje tylko obraz, który stoi sam", () => {
  const f = html('<p data-sourcepos="1:1-1:9"><img title="Podpis &lt;b&gt;" alt="o"></p><p>a <img title="x"></p>');
  captions(f);
  expect(inside(f)).toBe('<figure data-sourcepos="1:1-1:9"><img alt="o"><figcaption>Podpis &lt;b&gt;</figcaption></figure><p>a <img title="x"></p>');
  expect(parseEmbed("![[a.png|Podpis|300x20]]")).toMatchObject({ label: "Podpis", width: 300, height: 20 });
  expect(parseEmbed("![[a.png|300]]")).toMatchObject({ label: "", width: 300 });
});

it("nadaje identyfikatory akapitom", () => {
  const f = html("<p>a ^Ab1</p><ul><li>b ^li<ul><li>c</li></ul></li></ul><table></table><p>^tab</p><p>x^2 i 2 ^k nie</p><p><code>d ^kod</code></p>");
  blockIds(f);
  expect(inside(f)).toBe('<p id="^ab1">a</p><ul><li id="^li">b<ul><li>c</li></ul></li></ul><table id="^tab"></table><p>x^2 i 2 ^k nie</p><p><code>d ^kod</code></p>');
});

it("rysunek wraca z pliku, a obcy plik nie przemyci kodu", () => {
  const list: Shape[] = [{ kind: "text", at: [10, 20], color: "#17211f", width: 2, text: 'a "<script>" & b' }, { kind: "arrow", at: [0, 0, 50, 50], color: "#a92c2c", width: 4 }];
  const svg = drawingSvg(list);
  expect(svg).not.toContain("<script>");
  expect(readDrawing(svg)).toEqual(list);
  expect(readDrawing("<svg xmlns='http://www.w3.org/2000/svg'/>")).toBeNull();
  const bad = [{ kind: "pen", at: [1, "x"], color: "#000000", width: 1 }, { kind: "line", at: [1, 2, 3, 4], color: "url(x)", width: 1 }, null, { kind: "script", at: [1, 2], color: "#000000", width: 1 }];
  expect(readDrawing(`<svg xmlns="http://www.w3.org/2000/svg" data-mdcraft='${JSON.stringify(bad)}'/>`)).toEqual([]);
  expect(touches(list[1], 25, 27)).toBe(true);
  expect(touches(list[1], 40, 10)).toBe(false);
});

it("graf: sąsiedztwo i skończony układ", () => {
  const g = { files: ["a", "b", "c", "d", "e"], links: [[0, 1], [1, 2], [2, 3]] as [number, number][] };
  expect(around(g, 0)).toEqual({ files: ["a", "b", "c"], links: [[0, 1], [1, 2]] });
  const l = new Layout(g.links, 5);
  for (let i = 0; i < 300; i++) l.step();
  expect(l.points.every((p) => Number.isFinite(p.x) && Math.abs(p.x) < 2000)).toBe(true);
});

it("aliasy, zadania i nazwy załączników", () => {
  const a = aliasMap([["Mapa", "/w/a.md"], ["mapa", "/w/b.md"]]);
  expect(wikiTarget("MAPA", ["/w/c.md"], a)).toBe("/w/a.md");
  expect(wikiTarget("c", ["/w/c.md"], a)).toBe("/w/c.md");
  expect(taskLines("- [ ] a 📅 2026-02-03\n```\n- [ ] kod\n```\n> 1. [X] b".split("\n"))).toEqual([{ line: 1, text: "a 📅 2026-02-03", done: false, due: "2026-02-03" }, { line: 5, text: "b", done: true, due: null }]);
  expect(notMentioned([{ path: "/w/z\u0307 a.png" }, { path: "/w/b.png" }], ["![](%C5%BC%20a.png) 100%"])).toEqual([{ path: "/w/b.png" }]);
});

it("obcy plik nie zawiesza okna i nie myli pól ani załączników", () => {
  const start = performance.now();
  mathInText(`\\label\n${"`".repeat(200_000)}`);
  readFields(`---\na${" ".repeat(49_000)}x\n---\n`);
  expect(performance.now() - start).toBeLessThan(1000);
  const d = '---\ntags: [a]\n"my key":\n  - x\n---\n';
  const c = dropField(d, "tags")!;
  expect(d.slice(0, c.from) + c.insert + d.slice(c.to)).toBe('---\n"my key":\n  - x\n---\n');
  expect(notMentioned([{ path: "/w/img(1).png" }, { path: "/w/a b.png" }], ["%FF ![](img\\(1\\).png) a%20b.png"])).toEqual([]);
});
