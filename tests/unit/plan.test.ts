import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { expect, it } from "vitest";
import type { Source } from "../../src/api";
import { bibFiles, citeDom, describe as describeSource, formatCitation } from "../../src/cite";
import { annotate } from "../../src/grammar";
import { splitSlides } from "../../src/present";
import { extras } from "../../src/syntax";
import { headingNumbers } from "../../src/text";
import { setLang } from "../../src/i18n";

setLang("pl");
const src = (p: Partial<Source>): Source => ({ key: "k", authors: [], year: "", title: "", container: "", volume: "", number: "", pages: "", publisher: "", url: "", ...p });
const bib = new Map([
  ["kow20", src({ key: "kow20", authors: [["Kowalski", "Jan Maria"], ["Nowak", "Anna"]], year: "2020", title: "O żółwiach", container: "Przegląd", volume: "3", number: "2", pages: "1–9", url: "https://doi.org/x" })],
  ["pwn", src({ key: "pwn", authors: [["A", ""], ["B", ""], ["C", ""]], title: "<img src=x onerror=1>", publisher: "PWN" })],
]);
const flat = (raw: string) => formatCitation(raw, bib).map((p) => p.text).join("");

it("numeruje nagłówki, pomijając tytuł", () => {
  expect(headingNumbers([1, 2, 3, 3, 2, 4])).toEqual(["", "1", "1.1", "1.2", "2", "2.1"]);
  expect(headingNumbers([1, 2, 1])).toEqual(["1", "1.1", "2"]);
  expect(headingNumbers([3, 2])).toEqual(["1", "2"]);
});

it("czyta pole bibliography", () => {
  expect(bibFiles('---\na: 1\nbibliography: "x y.bib"\n---\n')).toEqual(["x y.bib"]);
  expect(bibFiles("---\nbibliography: [a.bib, 'b.bib']\n---\n")).toEqual(["a.bib", "b.bib"]);
  expect(bibFiles("---\nbibliography:\n  - a-b.bib\n  - c.bib\nx: 1\n---\n")).toEqual(["a-b.bib", "c.bib"]);
  expect(bibFiles("bibliography: a.bib")).toEqual([]);
});

it("formatuje cytowania i pozycje", () => {
  expect(flat("[@kow20, s. 3]")).toBe("(Kowalski i Nowak, 2020, s. 3)");
  expect(flat("[zob. -@kow20; @pwn; @brak]")).toBe("(zob. 2020; A i in., b.d.; brak?)");
  expect(describeSource(bib.get("kow20")!).map((x) => x.text).join("")).toBe("Kowalski, J. M., Nowak, A. (2020). O żółwiach. Przegląd, 3(2), 1–9. ");
});

it("wstawia bibliografię bez interpretowania HTML", () => {
  const t = document.createElement("template");
  t.innerHTML = "<p>Tak [@pwn] jest, a@b.pl.</p><code>[@kow20]</code>";
  citeDom(t.content, bib);
  expect(t.content.querySelector("p")!.textContent).toBe("Tak (A i in., b.d.) jest, a@b.pl.");
  expect(t.content.querySelector("code")!.textContent).toBe("[@kow20]");
  expect(t.content.querySelectorAll("img")).toHaveLength(0);
  expect(t.content.querySelectorAll(".sources p")).toHaveLength(1);
});

it("oddziela tekst od składni i zachowuje pozycje", () => {
  const doc = "---\nt: x\n---\n# Tytuł\n\nTo **ważne** `kod` i [link](https://a.pl).\n\n```js\nlet a\n```\n\nKoniec [@kow20].";
  const s = EditorState.create({ doc, extensions: markdown({ base: markdownLanguage, extensions: extras }) });
  const notes = annotate(s);
  expect(notes.map((n) => ("text" in n ? n.text : n.markup)).join("")).toBe(doc);
  const text = notes.map((n) => ("text" in n ? n.text : (n.interpretAs ?? ""))).join("");
  expect(text).not.toMatch(/kod|let a|https|\*|@|t: x/);
  expect(text).toContain("To ważne X i link.");
});

it("dzieli dokument na slajdy", () => {
  const el = (s: string) => [...s].map((c) => document.createElement({ h: "h1", 2: "h2", p: "p", "-": "hr" }[c]!));
  expect(splitSlides(el("hpp2p")).map((s) => s.length)).toEqual([3, 2]);
  expect(splitSlides(el("-hp-2p--p")).map((s) => s.length)).toEqual([2, 2, 1]);
});
