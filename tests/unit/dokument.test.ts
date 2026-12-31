import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { beforeAll, expect, it, vi } from "vitest";
import { citeChunks, citeNodes, type Bib } from "../../src/cite";
import { hideEmbeds, parseEmbed, placeEmbeds, scopeIds } from "../../src/embed";
import { setLang } from "../../src/i18n";
import { relativeHref, relativeTo, wikiTarget } from "../../src/paths";
import { beginning } from "../../src/peek";
import { swapFor, verbatimAt } from "../../src/smart";
import { extras } from "../../src/syntax";
import { tocDom, tocList, TOC_LINE } from "../../src/toc";

beforeAll(() => setLang("pl"));
const frag = (html: string) => document.createRange().createContextualFragment(html);
const html = (f: Node) => {
  const d = document.createElement("div");
  d.append(f.cloneNode(true));
  return d.innerHTML;
};

it("liczy ścieżki względne", () => {
  expect(relativeTo("/w/a/x.md", "/w/b/y.md")).toBe("../b/y.md");
  expect(relativeTo("C:\\W\\a\\x.md", "c:\\w\\b\\y.md")).toBe("../b/y.md");
  expect(relativeTo("C:\\w\\x.md", "D:\\y.md")).toBe("D:\\y.md");
  expect(relativeHref("/w/x.md", "/w/ą b#1.md")).toBe("%C4%85%20b%231.md");
  expect(wikiTarget("b/Plan", ["/w/a/Plan.md", "/w/b/Plan.md"])).toBe("/w/b/Plan.md");
});
it("czyta składnię osadzania", () => {
  expect(parseEmbed("![[a/Ż.png|300x200]]")).toMatchObject({ target: "a/Ż.png", image: true, width: 300, height: 200, label: "" });
  expect(parseEmbed("![[N#A b\\|x]]")).toMatchObject({ target: "N#A b", label: "x", image: false });
  expect(hideEmbeds("a ![[b]] \\![[c]] ![[d]]").list).toEqual(["![[b]]", "![[d]]"]);
});
it("wstawia osadzenia poza kodem i dzieli akapit", () => {
  const { text, list } = hideEmbeds("![[A]]|![[B]]|![[C]]|![[D]]");
  const [a, b, c, d] = text.split("|");
  const f = frag(`<p>x ${a} y</p><pre><code>${b}</code></pre><h1 title="${c}">${c}</h1><p>${d}</p>`);
  const boxes = placeEmbeds(f, list, false, () => document.createElement("img"));
  expect(boxes.map((x) => x.embed.target)).toEqual(["A", "D"]);
  expect(html(f)).toBe(
    '<p>x </p><div class="embed"></div><p> y</p><pre><code>![[B]]</code></pre><h1 title="![[C]]"><a href="C" data-wikilink="true">C</a></h1><div class="embed"></div>',
  );
});
it("rozdziela identyfikatory plików", () => {
  const f = frag('<h1 id="żółw">a</h1><a href="#żółw">b</a><a href="#inny">c</a>');
  expect(scopeIds(f, "f1-").map((a) => a.textContent)).toEqual(["c"]);
  expect(f.querySelector("h1")!.id).toBe("f1-żółw");
  expect(decodeURIComponent(f.querySelector("a")!.getAttribute("href")!)).toBe("#f1-żółw");
});
it("tworzy spis treści", () => {
  expect(["[toc]", "a\n[[TOC]]\nb", "> [toc]"].every((s) => TOC_LINE.test(s))).toBe(true);
  expect(["x [toc]", "[toc](a)", "`[toc]`"].some((s) => TOC_LINE.test(s))).toBe(false);
  const f = frag('<p data-sourcepos="1:1-1:5">[TOC]</p><h1 id="a">A</h1><h3 id="ż-ó">Ż &lt;b&gt;</h3><div class="embed"><p>[toc]</p><h2 id="e1-w">W</h2></div><h2 id="ż-ó-1">Ż</h2>');
  tocDom(f);
  const [nav, own] = f.querySelectorAll("nav");
  expect(nav.dataset.sourcepos).toBe("1:1-1:5");
  expect([...nav.querySelectorAll("a")].map((a) => decodeURIComponent(a.getAttribute("href")!))).toEqual(["#a", "#ż-ó", "#ż-ó-1"]);
  expect(nav.querySelector("b")).toBeNull();
  expect(nav.querySelector("ul")!.children).toHaveLength(1);
  expect(own.textContent).toBe("W");
  expect(tocList([3, 1, 2].map((level) => ({ level, text: `${level}`, href: "#" }))).querySelector("ul")!.children).toHaveLength(2);
});
const bib: Bib = new Map(["a", "b"].map((key) => [key, { key, authors: [], year: "2020", title: key, container: "", volume: "", number: "", pages: "", publisher: "", url: "" }]));
it("dzieli cytowania dla stylu CSL", () => {
  expect(citeChunks("[zob. @a, s. 3; -@b; por. @a; @brak]", bib)).toEqual([
    { before: "zob.", after: "", items: [{ key: "a", locator: "s. 3", suppressAuthor: false }, { key: "b", locator: "", suppressAuthor: true }] },
    { before: "por.", after: " (brak?)", items: [{ key: "a", locator: "", suppressAuthor: false }] },
  ]);
  const d = document.createElement("div");
  d.append(...citeNodes([{ before: "zob.", html: '(<i onclick="x()">A</i><img src=x onerror=1>, 2020)', after: "", keys: ["a"] }]));
  expect(d.innerHTML).toBe('<a href="#src-a">(zob. <i>A</i>, 2020)</a>');
});
it("poprawia typografię", () => {
  const pl = (b: string, k: string) => swapFor(b, k, "pl")?.insert;
  expect([pl("", '"'), pl("Ala ", '"'), pl("(", '"'), pl("słowo", '"'), pl("**", '"'), pl("„**a**", '"')]).toEqual(["„", "„", "„", "”", "„", "”"]);
  expect([swapFor("", '"', "en")?.insert, swapFor("a", '"', "en")?.insert]).toEqual(["“", "”"]);
  expect([pl("a -", "-"), pl("a –", "-"), pl("a..", "."), pl("a...", ".")]).toEqual(["–", "—", "…", undefined]);
  // Linia pozioma, lista, tabela i komentarz HTML zostają bez zmian.
  for (const b of ["-", "--", "> -", "| -", "| --- | -", "a | -", "<!-", "a --"]) expect(pl(b, "-"), b).toBeUndefined();
});
it("rozpoznaje miejsca, których nie wolno poprawiać", () => {
  const at = (doc: string) => {
    const s = EditorState.create({ doc: doc.replace("‸", ""), extensions: markdown({ base: markdownLanguage, extensions: extras }) });
    ensureSyntaxTree(s, s.doc.length, 1000);
    return verbatimAt(s, doc.indexOf("‸"));
  };
  for (const s of ["```\na‸\n```", "`a‸b`", "$a‸b$", "---\nt: a‸\n---\n", "---\nt: ‸", "[a](https://a‸.pl)", "<div>\na‸\n</div>", "![[a‸b]]", "    kod‸"]) expect(at(s), s).toBe(true);
  for (const s of ["a‸", "`a`‸", "# a‸", "- a‸ b"]) expect(at(s), s).toBe(false);
});
it("skraca notatkę do podglądu", () => {
  expect(beginning("---\ntitle: x\n---\n# A\n")).toBe("# A\n");
  expect(beginning(`${"a".repeat(900)}\n\`\`\`\n${"b\n".repeat(900)}`)).toMatch(/\n```\n\n…$/);
});

vi.mock("../../src/api", async (load) => {
  const real = await load<typeof import("../../src/api")>();
  const notes: Record<string, string> = { A: "<p>a</p>|![[B]]", B: "<h1 id=\"links\">B</h1>|![[A]]", D1: "|![[D2]]", D2: "|![[D3]]", D3: "|![[D4]]", D4: "dno" };
  return {
    ...real,
    api: {
      ...real.api,
      render: async (s: string) => s.split("|").map((x) => (x.startsWith("<") ? x : `<p>${x}</p>`)).join(""),
      bibliography: async () => [],
      embed: async (_: unknown, __: string, target: string) => {
        const n = target.split("#")[0];
        if (target === "Zła") return { path: "/w/z/Zła.md", title: "Zła", text: '<img src="x.png" onerror="window.__x=1"><a href="obok.md#x">l</a><a href="#poza">p</a><script>window.__x=1</script><div style="position:fixed" id="toast">o</div>' };
        if (!(n in notes)) throw "missing";
        return { path: `/w/${n}.md`, title: n, text: notes[n] };
      },
    },
  };
});
it("osadza notatki: pętla, głębokość, brak i wroga treść", async () => {
  const { renderInto } = await import("../../src/render");
  const show = async (s: string) => {
    const host = document.createElement("div");
    await renderInto(host, s, "/w/start.md", { dark: false });
    return host;
  };
  expect((await show("![[A]]")).textContent).toMatch(/a.*B.*Notatka osadza samą siebie: A/s);
  const deep = await show("![[D1]]");
  expect(deep.textContent).toMatch(/Zbyt głębokie osadzenie: D4/);
  expect(deep.textContent).not.toMatch(/dno/);
  expect((await show("![[Brak]]")).textContent).toBe("Nie ma takiej notatki: Brak");
  const bad = await show("![[Zła]]");
  expect(bad.querySelector("script, [onerror], [style]")).toBeNull();
  expect((window as any).__x).toBeUndefined();
  expect([...bad.querySelectorAll("a")].map((a) => decodeURIComponent(a.getAttribute("href")!))).toEqual(["z/obok.md#x", "z/Zła.md#poza"]);
  expect(bad.querySelector("[id]")!.id).toMatch(/^e\d+-toast$/);
});
it("scala pliki: linki, przypisy i kotwice", async () => {
  const { mergedHtml } = await import("../../src/render");
  const out = await mergedHtml(
    [
      { path: "/w/1.md", text: '<h1 id="wstęp">W</h1>|<p><a href="b/2.md#cel">x</a><a href="2#Cel" data-wikilink="true">y</a><a href="2#brak" data-wikilink="true">z</a><a href="Obca" data-wikilink="true">obca</a><a href="plik.pdf">pdf</a><a href="#fn-1" id="fnref-1">1</a><i id="fn-1"></i></p>' },
      { path: "/w/b/2.md", text: '<h1 id="cel">C</h1><i id="fn-1"></i><a href="../1.md">w</a>' },
    ],
    "T <x>",
    "/out/a.html",
    "pl",
  );
  const d = new DOMParser().parseFromString(out, "text/html");
  expect([...d.querySelectorAll("a")].map((a) => decodeURIComponent(a.getAttribute("href")!))).toEqual(["#f2-cel", "#f2-cel", "#f2", "../w/plik.pdf", "#f1-fn-1", "#f1"]);
  expect(d.body.textContent).toContain("obca");
  const ids = [...d.querySelectorAll("[id]")].map((x) => x.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(d.title).toBe("T <x>");
});

it("wzorzec cytowań jest szybki także na nieskończonym nawiasie", async () => {
  const { CITATION } = await import("../../src/cite");
  const start = performance.now();
  expect(CITATION.test("[ " + "@a ".repeat(40_000))).toBe(false);
  expect(performance.now() - start).toBeLessThan(500);
  for (const ok of ["[@a]", "[zob. @a, s. 3; @b]", "[-@a]"]) expect(CITATION.test(ok), ok).toBe(true);
  for (const no of ["[@a](x)", "[@a][b]", "[a@b.pl]"]) expect(CITATION.test(no), no).toBe(false);
});
