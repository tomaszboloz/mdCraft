import { expect, it } from "vitest";
import { htmlToMarkdown, worthConverting } from "../../src/paste";

const body = (html: string) => new DOMParser().parseFromString(html, "text/html").body;
const md = (html: string) => htmlToMarkdown(body(html));

it("rozpoznaje prawdziwe formatowanie", () => {
  for (const x of ["<p>a <b>b</b></p>", "<h2>a</h2>", "<ul><li>a</li></ul>", '<a href="https://a.pl">a</a>', '<p><span style="font-weight:700">a</span></p>', "<table><tr><td>a</td><td>b</td></tr></table>"]) expect(worthConverting(body(x)), x).toBe(true);
  for (const x of [
    "<p>zwykły tekst</p>",
    '<span style="color:red">a</span>',
    '<meta charset="utf-8"><div style="color:#ccc;font-family:Menlo, Monaco, monospace;font-weight:normal;white-space:pre;"><div><span style="font-weight:bold">const</span> a</div></div>',
    '<html><body><pre style="font-family:\'JetBrains Mono\',monospace"><span style="font-weight:bold">let</span> a</pre></body></html>',
    '<b style="font-weight:normal" id="docs-internal-guid-1"><span style="font-weight:400">a</span></b>',
  ])
    expect(worthConverting(body(x)), x).toBe(false);
});
it("zamienia zwykłą stronę", async () => {
  expect(await md('<h2>Tytuł</h2><p>A <b>b</b> <i>c</i> <del>d</del> <mark>e</mark> <a href="https://a.pl/x_(y)">link</a></p><hr><blockquote><p>cytat</p></blockquote>')).toBe(
    "## Tytuł\n\nA **b** *c* ~~d~~ ==e== [link](https://a.pl/x_%28y%29)\n\n---\n\n> cytat",
  );
  expect(await md("<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul><ol start=3><li>x</li><li>y</li></ol>")).toBe("- a\n  - b\n- c\n\n3. x\n4. y");
  expect(await md('<ul><li><input type="checkbox" checked> a</li><li><input type="checkbox"> b</li></ul>')).toBe("- [x] a\n- [ ] b");
  expect(await md('<p>Zob. <a href="https://a.pl">https://a.pl</a></p>')).toBe("Zob. https://a.pl");
});
it("zamienia tabele i kod", async () => {
  expect(await md('<table><thead><tr><th>A</th><th align="right">B</th></tr></thead><tbody><tr><td>x|y</td><td><p>1</p><p>2</p></td></tr></tbody></table>')).toBe(
    "| A    |      B |\n| ---- | -----: |\n| x\\|y | 1<br>2 |",
  );
  expect(await md('<pre><code class="language-ts">a &lt; b\n  c\n</code></pre>')).toBe("```ts\na < b\n  c\n```");
  expect(await md('<div class="highlight highlight-source-js"><pre>let a;<br>let b;</pre></div>')).toBe("```js\nlet a;\nlet b;\n```");
  expect(await md("<pre>```\nx\n```</pre>")).toBe("````\n```\nx\n```\n````");
});
it("zamienia Google Docs", async () => {
  expect(
    await md('<b style="font-weight:normal;" id="docs-internal-guid-1"><h1><span style="font-weight:700">T</span></h1><p><span style="font-weight:700">a</span><span> i </span><span style="font-style:italic">b</span></p><ul><li dir="ltr"><p><span>1</span></p></li><ul><li><p><span>2</span></p></li></ul></ul></b>'),
  ).toBe("# T\n\n**a** i *b*\n\n- 1\n  - 2");
});
it("zamienia listy z Worda", async () => {
  const p = (l: number, m: string, s: string) => `<p class=MsoListParagraph style='margin-left:36pt;mso-list:l0 level${l} lfo1'><![if !supportLists]><span><span style='mso-list:Ignore'>${m}<span>&nbsp;&nbsp;</span></span></span><![endif]>${s}<o:p></o:p></p>`;
  expect(await md(`<p class=MsoNormal><b>Plan</b><o:p></o:p></p>${p(1, "·", "a")}${p(2, "o", "b")}${p(1, "·", "c")}<p>x</p>${p(1, "1.", "d")}`)).toBe("**Plan**\n\n- a\n  - b\n- c\n\nx\n\n1. d");
});
it("wrogi HTML nie zostawia znaczników ani niebezpiecznych adresów", async () => {
  const out = await md(
    '<p onclick="x()">a<script>window.__x=1</script><img src=x onerror="window.__x=1" alt="b]"><a href="javascript:alert(1)">c</a> <a href="https://a.pl/)%0a<img src=x>\n">d</a> &lt;img src=x onerror=1&gt; <span style="display:none">ukryte</span><iframe src="https://x.invalid"></iframe><sub onclick="x()">2</sub><img src="https://t.invalid/p.gif" width=1 height=1></p><style>p{}</style><table bgcolor="red" onclick="x()"><tr><td onclick="x()">1</td><td>2</td></tr></table>',
  );
  expect(out).not.toMatch(/javascript|onclick|ukryte|iframe|t\.invalid|p\{\}|(?<!\\)<(?!sub>|\/sub>)/);
  expect(out).toContain("\\<img");
  expect(out).toContain("<sub>2</sub>");
  expect((window as any).__x).toBeUndefined();
});

it("nie zawiesza się na tysiącach spacji", async () => {
  const gap = "\u00a0".repeat(80_000);
  const start = performance.now();
  await md(`<p>a${gap}b <del>c${gap}d</del> <a href="https://a.pl">e${gap}f</a></p><table><tr><td>g${gap}h</td><td>i</td></tr></table>`);
  expect(performance.now() - start).toBeLessThan(2000);
  expect(await md("<p><b>a</b><del> b </del>c <a href='https://a.pl'>d<br>e</a></p>")).toMatch(/~~b~~ c \[d\s+e\]\(https:\/\/a\.pl\)/);
});
