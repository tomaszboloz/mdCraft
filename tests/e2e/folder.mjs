// Diagramy, wzory, rysunki, szyfrowanie i panele całego folderu.
import assert from "node:assert/strict";

const F = "```";
// Tysiące krawędzi z krótkiego zapisu: Graphviz liczyłby to bardzo długo.
const HUGE = `{${Array.from({ length: 130 }, (_, i) => `n${i}`).join(" ")}}`;
export function folderTests({ test, mod, file, end, shots, engine }) {
  const shot = (p, name) => shots && p.screenshot({ path: `${shots}/${name}-${engine}.png` });
  const cmd = async (p, text) => {
    await p.keyboard.press(`${mod}+Shift+p`);
    await p.keyboard.type(text);
    await p.locator('.pal-item[aria-selected="true"]', { hasText: new RegExp(text, "i") }).waitFor();
    await p.keyboard.press("Enter");
  };
  const ready = (p, n) => p.waitForFunction((n) => [...document.querySelectorAll(".mermaid-box img")].filter((i) => i.complete && i.naturalWidth > 20).length === n, n);
  const DIAGRAMS = `x\n\n${F}plantuml\nAla -> Ola: cześć\n${F}\n\n${F}dot\ndigraph { a -> "żółw" }\n${F}\n\n${F}d2\na -> b: tak\n${F}\n`;
  const secretDialog = (p) => p.locator("dialog .secret");
  return [
    test("PlantUML, Graphviz i D2 pod polityką programu", { seed: { "/w/Plan.md": DIAGRAMS } }, async (p) => {
      p.setDefaultTimeout(30_000);
      await ready(p, 3);
      assert.equal(await p.locator(".render-error").count(), 0);
      await shot(p, "diagramy");
    }),
    test("diagramy w ciemnym motywie i błędy składni", { scheme: "dark", seed: { "/w/Plan.md": `x\n\n${F}dot\ndigraph { a -> b }\n${F}\n\n${F}d2\na -> -> {\n${F}\n\n${F}dot\ndigraph {\n${F}\n` } }, async (p) => {
      p.setDefaultTimeout(30_000);
      await ready(p, 1);
      await p.waitForFunction(() => document.querySelectorAll(".render-error").length === 2);
      assert.match(await p.locator(".render-error").first().innerText(), /Błąd diagramu: index:1:1/);
      await shot(p, "diagramy-ciemne");
    }),
    test("wrogie diagramy: bez sieci, bez skryptów i bez zawieszenia okna", { seed: { "/w/Plan.md": `x\n\n${F}plantuml\n!include https://zly.test/a.puml\nA -> B: <img:https://zly.test/b.png>\n${F}\n\n${F}dot\ndigraph { a [image="https://zly.test/c.png", URL="javascript:alert(1)"] }\n${F}\n\n${F}d2\na: {icon: https://zly.test/d.png; link: "javascript:alert(1)"}\n${F}\n\n${F}dot\ndigraph { ${HUGE} -> ${HUGE} }\n${F}\n\n${F}dot\ndigraph { po -> petli }\n${F}\n` } }, async (p) => {
      p.setDefaultTimeout(45_000);
      const asked = [];
      p.on("request", (r) => asked.push(r.url()));
      await p.locator(".cm-content").click();
      await end(p);
      await p.keyboard.type("okno działa");
      await p.getByText("okno działa").waitFor({ timeout: 3000 });
      await p.getByText("Rysowanie trwało za długo").waitFor();
      // Diagram za zapętlonym dostaje nowy wątek.
      await p.waitForFunction(() => decodeURIComponent([...document.querySelectorAll(".mermaid-box img")].at(-1)?.src ?? "").includes("petli"));
      assert.deepEqual(asked.filter((u) => u.includes("zly.test")), []);
      assert.equal(await p.locator('.mermaid-box a, .mermaid-box svg').count(), 0);
    }),
    test("eksport diagramów do Worda", { seed: { "/w/Plan.md": "a\n" }, win: { __html: `<pre><code class="language-dot">digraph { a -> b }</code></pre><pre><code class="language-plantuml">A -> B: x</code></pre>`, __savePath: "/out/a.docx" } }, async (p) => {
      p.setDefaultTimeout(30_000);
      await cmd(p, "eksportuj do worda");
      await p.waitForFunction(() => window.__exports?.length);
      const html = await p.evaluate(() => window.__exports[0].html);
      assert.equal(html.match(/src="data:image\/png/g)?.length, 2);
    }),
    test("makra, numery równań i odwołania", { seed: { "/w/Plan.md": "---\nmacros:\n  \\RR: \\mathbb{R}\n---\nWzór $\\eqref{eq:b}$ i $x \\in \\RR$.\n\n$$\na = \\RR\n\\label{eq:a}\n$$\n\n$$\n\\begin{align}\nb &= 1 \\label{eq:b}\n\\end{align}\n$$\n" }, win: { __html: '<p>Wzór <span data-math-style="inline">\\eqref{eq:b}</span></p><p><span data-math-style="display">a=\\RR \\label{eq:a}</span></p><p><span data-math-style="display">b \\label{eq:b}</span></p>' } }, async (p) => {
      await end(p);
      await p.waitForFunction(() => [...document.querySelectorAll(".lv-math-block .katex-html")].map((e) => /\((\d)\)/.exec(e.textContent)?.[1]).join() === "1,2");
      assert.equal(await p.locator(".katex-error").count(), 0);
      assert.equal(await p.locator(".lv-math").first().locator(".katex-html").innerText(), "(2)");
      await shot(p, "wzory");
      await p.keyboard.press(`${mod}+Alt+4`);
      const ref = p.locator('.preview a[href="#eq-eq%3Ab"]');
      await ref.waitFor();
      assert.equal(await ref.innerText(), "(2)");
      assert.equal(await p.locator('.preview [id="eq-eq:b"]').count(), 1);
    }),
    test("podpis obrazu i link do akapitu", { seed: { "/w/Plan.md": 'Akapit pierwszy.\n\n![o](a.svg "Podpis obrazu")\n\nkoniec\n' }, win: { __images: { "/w/a.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"/>' } } }, async (p) => {
      await p.locator(".lv-figure", { hasText: "Podpis obrazu" }).waitFor();
      await p.evaluate(() => { navigator.clipboard.writeText = async (s) => { window.__copied = s; }; });
      await p.getByText("Akapit pierwszy.").click();
      await cmd(p, "kopiuj link do akapitu");
      await p.waitForFunction(() => window.__copied);
      const [, id] = /^\[\[Plan#\^([a-f0-9]{6})\]\]$/.exec(await p.evaluate(() => window.__copied));
      await p.keyboard.press(`${mod}+s`);
      await p.waitForSelector(".tab:not(.dirty)");
      assert.ok((await file(p, "/w/Plan.md")).startsWith(`Akapit pierwszy. ^${id}\n\n![`));
      await end(p);
      assert.equal(await p.getByText(`^${id}`).count(), 0);
    }),
    test("metadane: edycja, nowe pole i zmiana w wielu plikach", { seed: { "/w/Plan.md": "---\ntitle: Stary # uwaga\ntags:\n  - a\n  - b\ngotowe: false\n---\nTekst\n", "/w/Drugi.md": "---\nstatus: nowy\n---\n" } }, async (p) => {
      await cmd(p, "panel: metadane");
      await p.getByLabel("title", { exact: true }).fill("Nowy: tytuł");
      await p.getByRole("checkbox", { name: "gotowe" }).check();
      await p.getByLabel("tags", { exact: true }).fill("a\nc, d");
      await p.getByLabel("Nowe pole").fill("aliases");
      await p.getByRole("button", { name: "Dodaj", exact: true }).click();
      await p.getByRole("textbox", { name: "aliases" }).fill("Mapa");
      await p.getByLabel("Nowe pole").focus();
      await shot(p, "metadane");
      await p.keyboard.press(`${mod}+s`);
      await p.waitForSelector(".tab:not(.dirty)");
      assert.equal(await file(p, "/w/Plan.md"), '---\ntitle: "Nowy: tytuł" # uwaga\ntags:\n  - a\n  - c, d\ngotowe: true\naliases: [Mapa]\n---\nTekst\n');
      await p.locator(".side .row", { hasText: "status" }).click();
      await p.getByRole("menuitem", { name: "Zmień nazwę we wszystkich" }).click();
      await p.locator("dialog input").fill("stan");
      await p.keyboard.press("Enter");
      await p.getByRole("button", { name: "Zmień nazwę (1 zmiana)" }).click();
      await p.waitForFunction(() => window.__fs["/w/Drugi.md"].includes("stan: nowy"));
      assert.deepEqual((await p.evaluate(() => window.__applied)).op, { from: "status", to: "stan" });
    }),
    test("zadania z folderu: zaznaczenie, termin i niezapisana karta", { seed: { "/w/Plan.md": "- [ ] jeden\n- [x] stare\n", "/w/Drugi.md": "- [ ] dwa termin:2020-01-02\n" } }, async (p) => {
      await cmd(p, "panel: zadania");
      await p.locator(".task").nth(1).waitFor();
      assert.equal(await p.locator(".task").count(), 2);
      await shot(p, "zadania");
      await p.getByLabel("dwa termin:2020-01-02").click();
      await p.waitForFunction(() => window.__fs["/w/Drugi.md"].startsWith("- [x]"));
      await end(p);
      await p.keyboard.type("- [ ] trzy");
      await p.waitForSelector(".tab.dirty");
      await p.getByRole("button", { name: "Wszystkie" }).click();
      await p.getByLabel("trzy").click();
      await p.locator(".task.done", { hasText: "trzy" }).waitFor();
      assert.ok(!(await file(p, "/w/Plan.md")).includes("trzy"));
      await p.getByRole("button", { name: "Z terminem" }).click();
      await p.getByText("Dopisz termin:").waitFor();
    }),
    test("wzmianki bez linku i aliasy", { seed: { "/w/Plan.md": "x\n", "/w/Drugi.md": "Zob. Plan i koniec\n" }, win: { __aliases: [["Mapa", "/w/Drugi.md"]] } }, async (p) => {
      await cmd(p, "panel: linki zwrotne");
      await p.getByText("Wzmianki bez linku (1)").waitFor();
      await p.getByRole("button", { name: "Zamień na linki…" }).click();
      await p.getByRole("button", { name: "Zamień na linki (1 zmiana)" }).click();
      await p.waitForFunction(() => window.__fs["/w/Drugi.md"].includes("[[Plan]]"));
      await end(p);
      await p.keyboard.type("[[Map");
      await p.locator(".cm-tooltip-autocomplete li", { hasText: "Mapa" }).waitFor();
      await p.waitForTimeout(120);
      await p.keyboard.press("Enter");
      await p.keyboard.press(`${mod}+s`);
      await p.waitForSelector(".tab:not(.dirty)");
      assert.equal(await file(p, "/w/Plan.md"), "x\n[[Drugi|Mapa]]");
    }),
    test("graf, ulubione i nieużywane załączniki", { seed: { "/w/Plan.md": "[[Drugi]] a.png\n", "/w/Drugi.md": "[[Plan]]\n", "/w/Trzeci.md": "[[Plan]]\n" }, win: { __unused: { files: [{ path: "/w/assets/a.png", size: 2e6 }, { path: "/w/assets/b.png", size: 3e6 }], unread: ["/w/x.md.age"] } } }, async (p) => {
      await cmd(p, "graf powiązań");
      await p.getByText("3 notatki, 3 linki").waitFor();
      await p.waitForTimeout(1200);
      await shot(p, "graf");
      await p.getByLabel("Znajdź notatkę").fill("trze");
      await p.keyboard.press("Enter");
      await p.waitForSelector(".tab.on >> text=Trzeci.md");
      await cmd(p, "dodaj do ulubionych");
      await p.locator(".side .fav", { hasText: "Trzeci" }).waitFor();
      await p.waitForFunction(() => JSON.parse(localStorage.shared ?? "{}").favorites?.[0] === "/w/Trzeci.md");
      // Nazwa a.png stoi już tylko w niezapisanym tekście.
      await p.locator(".side .row:not(.fav)", { hasText: "Plan" }).click();
      await end(p);
      await p.keyboard.type("dopisek");
      await cmd(p, "nieużywane załączniki");
      await p.getByText("x.md.age").waitFor();
      assert.equal(await p.locator("dialog .commit-files label").count(), 1);
      await p.getByLabel("assets/b.png").check();
      await shot(p, "zalaczniki");
      await p.getByRole("button", { name: /^Do kosza \(1, 3\.0 MB\)/ }).click();
      await p.getByText("Przeniesione do kosza: 1").waitFor();
    }),
    test("rysunek: wstawienie, poprawka i ochrona przed utratą", { seed: { "/w/Plan.md": "x\n" } }, async (p) => {
      const line = async (a, b) => {
        const r = await p.locator(".board").boundingBox();
        await p.mouse.move(r.x + a[0], r.y + a[1]);
        await p.mouse.down();
        await p.mouse.move(r.x + b[0], r.y + b[1], { steps: 4 });
        await p.mouse.up();
      };
      await end(p);
      await cmd(p, "rysunek: wstaw");
      await p.getByRole("button", { name: "Prostokąt" }).click();
      await line([60, 60], [220, 140]);
      await p.getByRole("button", { name: "Strzałka" }).click();
      await line([230, 100], [360, 100]);
      await p.getByRole("button", { name: "Tekst" }).click();
      const r = await p.locator(".board").boundingBox();
      await p.mouse.click(r.x + 90, r.y + 105);
      await p.keyboard.type("Żółw <b>");
      await p.keyboard.press("Enter");
      assert.equal(await p.locator(".board g > *").count(), 3);
      await shot(p, "rysunek");
      await p.keyboard.press("Escape");
      await p.getByText("Porzucić rysunek?").waitFor();
      await p.getByRole("button", { name: "Anuluj" }).last().click();
      await p.getByRole("button", { name: "Wstaw" }).click();
      await p.waitForFunction(() => Object.keys(window.__images).length);
      const svg = () => p.evaluate(() => Object.values(window.__images)[0]);
      assert.match(await svg(), /^<svg [^>]*data-mdcraft=.*Żółw &lt;b&gt;/s);
      // Kursor stoi za obrazem, więc to samo polecenie otwiera ten rysunek.
      await cmd(p, "rysunek: wstaw");
      await p.locator(".board g > *").nth(2).waitFor({ state: "attached" });
      await p.getByRole("button", { name: "Gumka" }).click();
      const b = await p.locator(".board g > path").boundingBox();
      await p.mouse.click(b.x + 20, b.y + b.height / 2);
      await p.getByRole("button", { name: "Wstaw" }).click();
      await p.waitForFunction(() => !Object.values(window.__images)[0].includes("arrow"));
      assert.equal(Object.keys(await p.evaluate(() => window.__images)).length, 1);
    }),
    test("szyfrowanie: hasło, szkic i zapis bez jawnej treści", { seed: { "/w/Plan.md": "tajne\n" } }, async (p) => {
      await cmd(p, "zaszyfruj notatkę");
      await p.getByLabel("Hasło", { exact: true }).fill("krótkie");
      await p.keyboard.press("Enter");
      await p.getByText("co najmniej 8 znaków").waitFor();
      await p.getByLabel("Hasło", { exact: true }).fill("długie hasło");
      await p.getByLabel("Powtórz hasło").fill("długie hasło");
      await p.keyboard.press("Enter");
      await p.waitForSelector(".tab.on:not(.dirty) >> text=Plan.md.age");
      assert.equal(await file(p, "/w/Plan.md"), undefined);
      await end(p);
      await p.keyboard.type("SZKIC");
      await p.waitForFunction(() => Object.values(window.__drafts).length, null, { timeout: 15_000 });
      const calls = await p.evaluate(() => window.__calls);
      assert.ok(calls.includes("save_secret_draft") && !calls.includes("save_draft"));
      await p.waitForTimeout(700);
      const files = await p.evaluate(() => window.__fs);
      // Ponowne uruchomienie: atrapa zaczyna od podanych plików, więc podajemy obecne.
      await p.addInitScript(`for (const k in window.__fs) delete window.__fs[k]; Object.assign(window.__fs, ${JSON.stringify(files)}); window.__files.length = 0;`);
      await p.reload();
      await secretDialog(p).waitFor();
      assert.equal(await p.getByText("SZKIC").count(), 0);
      await p.getByLabel("Hasło", { exact: true }).fill("złe hasło!");
      await p.keyboard.press("Enter");
      await p.getByText("Złe hasło.").waitFor();
      await shot(p, "haslo");
      await p.getByLabel("Hasło", { exact: true }).fill("długie hasło");
      await p.keyboard.press("Enter");
      await p.getByText("SZKIC").waitFor();
      await p.keyboard.press(`${mod}+s`);
      await p.waitForSelector(".tab:not(.dirty)");
      assert.equal(await file(p, "/w/Plan.md.age"), "AGE|12|tajne\nSZKIC");
      assert.ok(!(await p.evaluate(() => window.__calls)).includes("save_document"));
    }),
    test("szyfrowanie w innym oknie nie odtwarza jawnego pliku", { seed: { "/w/Plan.md": "tajne\n", "/w/Drugi.md": "b\n" } }, async (p) => {
      const other = (from) => p.evaluate((from) => { delete window.__fs[from]; window.__emit("converted", [from, `${from}.age`]); window.__emit("fs-changed"); }, from);
      await other("/w/Plan.md");
      await p.locator(".tab", { hasText: "Plan.md" }).waitFor({ state: "detached" });
      await p.locator(".side .row", { hasText: "Drugi" }).click();
      await end(p);
      await p.keyboard.type("niezapisane");
      await other("/w/Drugi.md");
      await p.getByText("Tutaj został niezapisany tekst").waitFor();
      await p.waitForTimeout(1500);
      assert.deepEqual(Object.keys(await p.evaluate(() => window.__fs)), []);
      assert.equal(await p.getByText("niezapisane", { exact: true }).count(), 1);
    }),
    test("szyfrowanie: rezygnacja z hasła nie gubi karty", { files: ["/w", "/w/Plan.md"], seed: { "/w/Plan.md": "a\n", "/w/S.md.age": "AGE|12|x" } }, async (p) => {
      await p.locator(".side .row", { hasText: "S" }).last().click();
      await secretDialog(p).waitFor();
      await p.keyboard.press("Escape");
      await secretDialog(p).waitFor({ state: "detached" });
      assert.equal(await p.locator(".tab").count(), 1);
      await p.waitForSelector(".tab.on >> text=Plan.md");
    }),
  ];
}
