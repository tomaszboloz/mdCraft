// Testy treści dokumentu: wklejanie, spis treści, osadzanie, cytowania, eksport i import.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";

/** Serwer z plikami źródłowymi: pozwala wywołać funkcję modułu wprost, bez polecenia w menu. */
let sources;
const sourceUrl = () =>
  (sources ??= createServer({ cacheDir: mkdtempSync(join(tmpdir(), "mdcraft-")), logLevel: "error", server: { port: 0, strictPort: false, hmr: false, fs: { strict: false } } }).then(async (s) => (await s.listen(), s.resolvedUrls.local[0])));

/** Odpowiedzi strony Rust dla tych testów. HTML ma taki kształt, jaki daje comrak. */
function backend(opts) {
  const enc = new TextEncoder(), dec = new TextDecoder();
  const inner = window.__TAURI_INTERNALS__.invoke;
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const inline = (s) =>
    s.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => `<a href="${encodeURI(a)}" data-wikilink="true">${esc(b ?? a)}</a>`)
      .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img src="$2" alt="$1">').replace(/(?<!\!)\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>')
      .replace(/\[\^(\d+)\](?!:)/g, '<sup class="footnote-ref"><a href="#fn-$1" id="fnref-$1">$1</a></sup>').replace(/`([^`]+)`/g, "<code>$1</code>");
  const render = (text) => {
    const used = {};
    let line = 1;
    return text.replace(/^---\n[\s\S]*?\n---\n/, (m) => ((line += m.split("\n").length - 1), "")).split(/\n\n+/).map((b) => {
      const pos = `data-sourcepos="${line}:1-${line}:9"`;
      line += b.split("\n").length + 1;
      const h = /^(#+) (.*)$/.exec(b.trim());
      if (h) {
        const s = h[2].toLowerCase().replace(/[^\p{L}\p{N}\- ]/gu, "").replace(/ /g, "-");
        const id = s in used ? `${s}-${++used[s]}` : ((used[s] = 0), s);
        return `<h${h[1].length} id="${id}" ${pos}>${inline(h[2])}<a href="#${id}" class="anchor"></a></h${h[1].length}>`;
      }
      const f = /^\[\^(\d+)\]: (.*)$/.exec(b.trim());
      if (f) return `<section class="footnotes"><ol><li id="fn-${f[1]}"><p>${f[2]} <a href="#fnref-${f[1]}">↩</a></p></li></ol></section>`;
      const d = /^(.+)\n: (.+)$/.exec(b.trim());
      if (d) return `<dl ${pos}><dt>${d[1]}</dt><dd>${d[2]}</dd></dl>`;
      if (b.startsWith("<")) return b;
      return b.trim() ? `<p ${pos}>${inline(b.trim())}</p>` : "";
    }).join("\n");
  };
  const mine = {
    render_html: (b) => enc.encode(render(dec.decode(b))).buffer,
    embed: ({ doc, target }) => {
      (window.__embeds ??= []).push({ doc, target });
      const [name, hash] = target.split("#");
      const path = Object.keys(window.__fs).find((p) => p.endsWith(`/${name}.md`));
      if (!path) throw "missing";
      const text = window.__fs[path];
      return { path, title: name, text: hash ? text.slice(text.indexOf(`# ${hash}`)) : text };
    },
    read_image: ({ path }) => {
      (window.__read ??= []).push(path);
      if (!path.endsWith("/z/assets/kot.png")) throw "brak";
      return Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0)).buffer;
    },
    format_citations: (a) => {
      (window.__csl ??= []).push(a);
      if (window.__cslError) throw "zły styl";
      const keys = [...new Set(a.groups.flatMap((g) => g.items.map((i) => i.key)))];
      return {
        citations: a.groups.map((g) => `[${g.items.map((i) => keys.indexOf(i.key) + 1).join(", ")}]<img src=x onerror="window.__x=1">`),
        bibliography: keys.map((key, i) => ({ key, html: `[${i + 1}] <i>${key}</i><script>window.__x=1</script>` })),
      };
    },
    import_document: (a) => ((window.__import = a), (window.__fs[`${a.dir}/Nowy.md`] = "# Z Worda\n"), `${a.dir}/Nowy.md`),
  };
  window.__TAURI_INTERNALS__.invoke = async (c, a, o) => {
    if (!mine[c]) return inner(c, a, o);
    window.__calls.push(c);
    return mine[c](a ?? {});
  };
  if (opts.settings) localStorage.shared = JSON.stringify({ settings: opts.settings, recent: [] });
}

const src = (key, name) => ({ key, authors: [[name, "Jan"]], year: "2020", title: `T-${key}`, container: "", volume: "", number: "", pages: "", publisher: "", url: "" });

export const documentTests = ({ test, mod, file, end, shots, engine }) => {
  const doc = (name, seed, opts, fn) =>
    test(name, { seed, win: opts.win, files: opts.files }, async (p) => {
      await p.route("https://x.invalid/**", (r) => (p.asked = (p.asked ?? 0) + 1, r.fulfill({ status: 200, contentType: "image/png", body: "x" })));
      await p.addInitScript(backend, { settings: opts.settings });
      await p.reload();
      await p.waitForSelector("body.ready");
      await fn(p);
    });
  const shot = (p, n) => shots && p.screenshot({ path: `${shots}/${n}-${engine}.png` });
  const text = (p) => p.locator(".cm-content").evaluate((e) => e.cmTile?.view?.state.doc.toString() ?? e.cmView?.view?.state.doc.toString() ?? [...e.querySelectorAll(".cm-line")].map((l) => l.textContent).join("\n"));
  const paste = (p, data) =>
    p.locator(".cm-content").evaluate((e, data) => {
      const d = new DataTransfer();
      for (const [k, v] of Object.entries(data)) d.setData(k, v);
      const ev = new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true });
      // WebKit tworzy zdarzenie bez danych, więc dokładamy je ręcznie.
      if (!ev.clipboardData?.types.length) Object.defineProperty(ev, "clipboardData", { value: { types: Object.keys(data), files: [], getData: (k) => data[k] ?? "" } });
      e.dispatchEvent(ev);
    }, data);
  const saved = async (p, want) => {
    await p.keyboard.press(`${mod}+s`);
    await p.waitForFunction((w) => window.__fs["/w/Plan.md"] === w, want).catch(async () => assert.equal(await file(p, "/w/Plan.md"), want));
  };
  const reading = (p) => p.getByRole("button", { name: "Czytanie" }).click();
  const HOSTILE = '<h2>Tytuł</h2><p>Ala <b>ma</b> <a href="javascript:window.__x=1">kota</a><img src="https://x.invalid/a.png" width="1" onerror="window.__x=1"><script>window.__x=1</script></p><table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>';

  return [
    doc("wklejanie HTML jako Markdown w jednym kroku", { "/w/Plan.md": "start\n" }, {}, async (p) => {
      await end(p);
      await paste(p, { "text/html": HOSTILE, "text/plain": "zwykły" });
      await p.locator(".cm-line", { hasText: "| 1   | 2   |" }).waitFor();
      await shot(p, "wklejanie");
      await saved(p, "start\n## Tytuł\n\nAla **ma** kota\n\n| A   | B   |\n| --- | --- |\n| 1   | 2   |");
      await p.keyboard.press(`${mod}+z`);
      await saved(p, "start\n");
      assert.equal(await p.evaluate(() => window.__x), undefined);
      assert.equal(p.asked, undefined);
    }),
    doc("wklejanie: kod z edytora, blok kodu i czysty tekst", { "/w/Plan.md": "```js\nx\n```\n\nkoniec\n" }, {}, async (p) => {
      await end(p);
      await paste(p, { "text/html": '<div style="font-family: Menlo, monospace;white-space: pre;"><div><span style="font-weight:bold">const</span> a</div></div>', "text/plain": "const a" });
      await p.locator(".cm-line", { hasText: "const a" }).waitFor();
      await p.locator(".cm-line", { hasText: /^x$/ }).click();
      await paste(p, { "text/html": "<b>y</b>", "text/plain": "y" });
      await p.locator(".cm-line", { hasText: /^(xy|yx)$/ }).waitFor();
      await end(p);
      await p.locator(".cm-content").evaluate((e) => e.dispatchEvent(new KeyboardEvent("keydown", { key: "V", code: "KeyV", keyCode: 86, shiftKey: true, metaKey: /Mac/.test(navigator.platform), ctrlKey: !/Mac/.test(navigator.platform), bubbles: true, cancelable: true })));
      await paste(p, { "text/html": "<b>gruby</b>", "text/plain": "chudy" });
      await p.locator(".cm-line", { hasText: "chudy" }).waitFor();
      assert.ok(!(await text(p)).includes("gruby"));
    }),
    doc("spis treści: na żywo, w podglądzie, prezentacji i eksporcie", { "/w/Plan.md": `[toc]\n\n# Links\n\n## Żółć i ą\n\n${"tekst\n\n".repeat(60)}## Żółć i ą\n\nkoniec\n` }, { win: { __savePath: "/out/a.html" } }, async (p) => {
      await p.locator(".cm-content").focus();
      await p.keyboard.press("ArrowDown");
      await p.keyboard.press("ArrowDown");
      const live = p.locator(".lv-toc a");
      await live.nth(2).waitFor();
      await shot(p, "spis-na-zywo");
      await live.nth(2).click();
      await p.locator(".cm-line", { hasText: "koniec" }).waitFor();
      assert.equal(await file(p, "/w/Plan.md"), await text(p));
      await reading(p);
      const nav = p.locator(".preview nav.toc a");
      assert.deepEqual(await nav.allTextContents(), ["Links", "Żółć i ą", "Żółć i ą"]);
      await shot(p, "spis-podglad");
      await nav.nth(2).click();
      await p.waitForFunction(() => document.querySelector(".pane-body > .preview").scrollTop > 500);
      await p.keyboard.press(`${mod}+Shift+P`);
      await p.keyboard.type("eksportuj do html");
      await p.keyboard.press("Enter");
      await p.waitForFunction(() => window.__exports?.length === 1);
      const broken = await p.evaluate(() => {
        const d = new DOMParser().parseFromString(window.__exports[0].html, "text/html");
        const a = [...d.querySelectorAll(".toc a")].map((x) => decodeURIComponent(x.getAttribute("href").slice(1)));
        return [a, a.filter((id) => d.getElementById(id)?.tagName[0] !== "H")];
      });
      assert.deepEqual(broken, [["links", "żółć-i-ą", "żółć-i-ą-1"], []]);
      await p.keyboard.press(`${mod}+Shift+Enter`);
      await p.locator(".slide .toc a").nth(1).click();
      await p.locator(".slide h2", { hasText: "Żółć" }).waitFor();
      await p.keyboard.press("Escape");
    }),
    doc("osadzanie notatek i obrazów", {
      "/w/Plan.md": "# Plan\n\n![[Notatka]]\n\n![[Brak]]\n\n![[Pętla]]\n\nkoniec\n",
      "/w/z/Notatka.md": '## Z notatki\n\nTreść ![[kot.png|120]] i [obok](sasiad.md)\n\n<img src="https://x.invalid/a" onerror="window.__x=1"><a href="javascript:window.__x=1">zły</a><div id="toast" style="position:fixed;inset:0">okno</div>\n',
      "/w/Pętla.md": "Kółko\n\n![[Pętla]]\n",
    }, {}, async (p) => {
      const check = async (box) => {
        await box.locator("h2", { hasText: "Z notatki" }).waitFor();
        await box.getByText("Nie ma takiej notatki: Brak").waitFor();
        await box.getByText("Notatka osadza samą siebie: Pętla").first().waitFor();
        await p.waitForFunction(() => [...document.querySelectorAll("img[width='120']")].some((i) => i.naturalWidth === 1));
        assert.equal(await box.locator("script, [onerror], .embed [style]").count(), 0);
        assert.equal(await box.locator("a", { hasText: "obok" }).first().getAttribute("href"), "z/sasiad.md");
      };
      await end(p);
      await check(p.locator(".cm-content"));
      await shot(p, "osadzanie-na-zywo");
      // Zmiana notatki na dysku pojawia się bez ruszania dokumentu.
      await p.evaluate(() => { window.__fs["/w/z/Notatka.md"] = window.__fs["/w/z/Notatka.md"].replace("Treść", "Nowa treść"); window.__emit("fs-changed"); });
      await p.locator(".lv-embed", { hasText: "Nowa treść" }).waitFor();
      await reading(p);
      await check(p.locator(".pane-body > .preview"));
      await shot(p, "osadzanie-podglad");
      assert.equal(await p.evaluate(() => window.__x), undefined);
      assert.equal(await p.locator(".tab.dirty").count(), 0);
      assert.ok(p.url().startsWith("http://localhost"));
    }),
    doc("link w osadzonej notatce otwiera plik, a nie stronę", { "/w/Plan.md": "![[N]]\n\nkoniec\n", "/w/z/N.md": "[obok](sasiad.md)\n", "/w/z/sasiad.md": "# Sąsiad\n" }, {}, async (p) => {
      await end(p);
      await p.locator(".lv-embed a", { hasText: "obok" }).click();
      await p.waitForSelector(".tab.on >> text=sasiad.md");
    }),
    doc("styl CSL numeruje w całym dokumencie, a błąd wraca do autor–rok", { "/w/Plan.md": "A [@b], B [zob. @a, s. 3], C [@b; @a].\n\nkoniec\n" }, { settings: { lang: "pl", csl: "ieee" }, win: { __bib: [src("a", "Adamski"), src("b", "Borowy")] } }, async (p) => {
      await end(p);
      const line = p.locator(".cm-line", { hasText: "A " }).first();
      await p.locator(".lv-cite").nth(2).waitFor();
      assert.equal(await line.innerText(), "A [1], B [zob. 2], C [1, 2].");
      await shot(p, "csl-na-zywo");
      await reading(p);
      await p.locator(".preview .source").nth(1).waitFor();
      assert.equal(await p.locator(".preview p").first().textContent(), "A [1], B [zob. 2], C [1, 2].");
      assert.deepEqual(await p.locator(".preview .source").allTextContents(), ["[1] b", "[2] a"]);
      assert.equal(await p.locator(".preview :is(img, script)").count(), 0);
      await shot(p, "csl-podglad");
      const [call] = await p.evaluate(() => window.__csl);
      assert.deepEqual([call.style, call.lang, call.groups[1].items], ["ieee", "pl", [{ key: "a", locator: "s. 3", suppressAuthor: false }]]);
      await p.evaluate(() => { window.__cslError = true; window.__emit("fs-changed"); });
      await p.locator("#toast", { hasText: "zły styl" }).waitFor();
      await p.locator(".preview p", { hasText: "(Borowy, 2020)" }).first().waitFor();
    }),
    doc("typografia podczas pisania i Backspace", { "/w/Plan.md": "" }, { settings: { lang: "pl", smart: true } }, async (p) => {
      await p.locator(".cm-content").click();
      await p.keyboard.type('"Ala" -- kot... i `a--b "c"`');
      await saved(p, '„Ala” – kot… i `a--b "c"`');
      await p.keyboard.type(' x--');
      await p.keyboard.press("Backspace");
      await p.keyboard.type("y");
      await saved(p, '„Ala” – kot… i `a--b "c"` x--y');
      await p.keyboard.press("Enter");
      await p.keyboard.press("Enter");
      await p.keyboard.type("---");
      await saved(p, '„Ala” – kot… i `a--b "c"` x--y\n\n---');
    }),
    doc("podgląd wikilinka po najechaniu", { "/w/Plan.md": "Zob. [[Notatka]] tu\n\nkoniec\n", "/w/Notatka.md": '---\nt: 1\n---\n# Początek\n\nOpis<b>x</b>\n\n<img src=x onerror="window.__x=1"><script>window.__x=1</script>\n' }, {}, async (p) => {
      await end(p);
      await p.keyboard.type("abc");
      assert.equal(await p.evaluate(() => window.__embeds?.length ?? 0), 0);
      await p.locator(".tok-link", { hasText: "Notatka" }).last().hover();
      await p.locator(".peek h1", { hasText: "Początek" }).waitFor();
      assert.equal(await p.locator(".peek :is(script, [onerror])").count(), 0);
      await shot(p, "podglad-linku");
      assert.equal(await p.evaluate(() => window.__x), undefined);
    }),
    doc("listy definicji", { "/w/Plan.md": "Termin\n: Opis terminu\n\nzwykły: tekst\n\nkoniec\n" }, {}, async (p) => {
      await end(p);
      await p.locator(".lv-def .tok-dim", { hasText: ":" }).waitFor();
      assert.equal(await p.locator(".lv-def").count(), 1);
      await p.getByRole("button", { name: "Podział" }).click();
      await p.locator(".preview dd", { hasText: "Opis terminu" }).waitFor();
      await shot(p, "definicje");
    }),
    doc("przewijanie poza koniec dokumentu", { "/w/Plan.md": `${"wiersz\n\n".repeat(80)}ostatni\n` }, {}, async (p) => {
      await end(p);
      await p.locator(".cm-scroller").evaluate((e) => (e.scrollTop = e.scrollHeight));
      await p.waitForTimeout(200);
      const gap = await p.evaluate(() => [...document.querySelectorAll(".cm-line")].at(-1).getBoundingClientRect().top - document.querySelector(".cm-scroller").getBoundingClientRect().top);
      assert.ok(gap >= 0 && gap < 120, `ostatnia linia ${gap} px od góry`);
      await p.getByRole("button", { name: "Podział" }).click();
      await p.locator(".preview p", { hasText: "ostatni" }).waitFor();
      await p.locator(".cm-scroller").evaluate((e) => (e.scrollTop = e.scrollHeight));
      await p.waitForFunction(() => {
        const a = document.querySelector(".pane-body > .preview"), b = [...a.querySelectorAll("p")].at(-1).getBoundingClientRect();
        return b.top >= 0 && b.bottom <= innerHeight;
      });
      await p.emulateMedia({ media: "print" });
      assert.equal(await p.locator(".editor-host").isVisible(), false);
    }),
    doc("import dokumentu i brak Pandoca", { "/w/Plan.md": "a\n" }, { win: { __openPath: "/dom/Umowa.docx" } }, async (p) => {
      await p.goto(await sourceUrl());
      await p.waitForSelector("body.ready", { timeout: 60_000 });
      const run = (dir) => p.evaluate((dir) => import("/src/importer.ts").then((m) => m.importFile(dir)), dir);
      assert.equal(await run("/w"), "/w/Nowy.md");
      assert.deepEqual(await p.evaluate(() => window.__import), { from: "/dom/Umowa.docx", dir: "/w" });
      await p.evaluate(() => (window.__pandoc = false));
      const none = run("/w");
      await p.locator("dialog", { hasText: "Potrzebny jest Pandoc" }).getByRole("button", { name: "Anuluj" }).click();
      assert.equal(await none, null);
    }),
    doc("scalanie plików: kolejność z klawiatury, linki i obrazy", {
      "/w/A.md": "---\ntajne: tak\n---\n# A\n\n[do B](z/B.md#żółw) i [[C]]\n\nPrzypis[^1]\n\n[^1]: pierwszy\n",
      "/w/C.md": "# C\n\nPominięty\n",
      "/w/z/B.md": "# Żółw\n\n![k](assets/kot.png) Przypis[^1]\n\n[^1]: drugi\n",
    }, { files: ["/w"], win: { __savePath: "/out/calosc.html" } }, async (p) => {
      await p.goto(await sourceUrl());
      await p.waitForSelector("body.ready", { timeout: 60_000 });
      await p.evaluate(() => void import("/src/exporter.ts").then((m) => m.exportMerged("/w", ["/w/A.md", "/w/C.md", "/w/z/B.md"])));
      const d = p.locator("dialog.merge");
      await d.getByLabel("C.md", { exact: true }).uncheck();
      await d.getByRole("button", { name: "Przenieś wyżej: z/B.md" }).focus();
      await p.keyboard.press("Enter");
      await p.keyboard.press("Enter");
      // Na pierwszym miejscu przycisk „wyżej” gaśnie, więc fokus przechodzi na „niżej”.
      await d.locator("li:first-child button:focus", { hasText: "↓" }).waitFor();
      await d.getByLabel("Tytuł").fill("Całość");
      await shot(p, "scalanie");
      await d.getByRole("button", { name: "Wybierz miejsce…" }).click();
      await p.waitForFunction(() => window.__exports?.length === 1);
      const out = await p.evaluate(() => {
        const [x] = window.__exports;
        const d = new DOMParser().parseFromString(x.html, "text/html");
        const ids = [...d.querySelectorAll("[id]")].map((e) => e.id);
        return {
          title: x.title, heads: [...d.querySelectorAll("h1")].map((e) => e.textContent), text: d.body.textContent, unique: new Set(ids).size === ids.length,
          link: decodeURIComponent([...d.querySelectorAll("a")].find((a) => a.textContent === "do B").getAttribute("href")),
          broken: [...d.querySelectorAll('a[href^="#"]')].filter((a) => !d.getElementById(decodeURIComponent(a.getAttribute("href").slice(1)))).length,
          image: d.querySelector("img").src.slice(0, 15), read: window.__read,
        };
      });
      assert.deepEqual([out.title, out.heads, out.link, out.unique, out.broken, out.image, out.read], ["Całość", ["Żółw", "A"], "#f1-żółw", true, 0, "data:image/png;", ["/w/z/assets/kot.png"]]);
      assert.ok(!/tajne|Pominięty/.test(out.text) && /pierwszy/.test(out.text) && /drugi/.test(out.text));
    }),
  ];
};
