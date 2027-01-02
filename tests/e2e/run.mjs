// Użycie: node tests/e2e/run.mjs [chromium|webkit] [katalog na zrzuty] [fragment nazwy testu]
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as pw from "playwright";
import { preview } from "vite";
import { documentTests } from "./dokument.mjs";
import { folderTests } from "./folder.mjs";

const engine = process.argv[2] ?? "chromium";
const shots = process.argv[3];
const only = (process.argv[4] ?? "").split("|");
// Ta sama polityka co w programie: silnik diagramów, który jej nie spełnia, nie przejdzie testów.
const { csp } = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8")).app.security;
const policy = Object.entries(csp).map(([k, v]) => `${k} ${v}`).join("; ");
const server = await preview({ preview: { port: 0, headers: { "Content-Security-Policy": policy } }, logLevel: "error" });
const url = server.resolvedUrls.local[0];
const browser = await pw[engine].launch();
const mock = readFileSync(new URL("./mock.js", import.meta.url), "utf8");
const mod = process.platform === "darwin" ? "Meta" : "Control";
const F = "```";
const DOC = `---\ntitle: Test\n---\n# Plan **tygodnia**\n\nTekst *kursywa* i ==ważne== z $x^2$ oraz [[Lista|listą]].\n\n- punkt\n- [ ] zadanie\n\n| Rzecz | Ile |\n| --- | --: |\n| Śruba | 12 |\n\n> [!NOTE]\n> Uwaga\n\n$$\n\\frac{a}{b}\n$$\n\n${F}js\nconst a = 1;\n${F}\n\n${F}mermaid\nflowchart LR\n  A --> B\n${F}\n\nkoniec\n`;
const SEED = { "/w/Plan.md": DOC, "/w/notatki/Lista.md": "# Lista\n\nZobacz [[Plan]].\n", "/w/Drugi.md": "# Drugi\n" };

let failed = 0;
// Kilka stron naraz: wszystkie jednocześnie przeciążają komputer i kończą się fałszywymi błędami.
let free = 5;
const queue = [];
async function test(...a) {
  if (!only.some((x) => a[0].includes(x))) return;
  if (!free) await new Promise((go) => queue.push(go));
  else free--;
  await one(...a);
  const next = queue.shift();
  if (next) next();
  else free++;
}
async function one(name, opts, fn) {
  if (typeof opts === "function") [opts, fn] = [{}, opts];
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, locale: "pl-PL", colorScheme: opts.scheme ?? "light" });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.addInitScript(`window.__seed=${JSON.stringify(opts.seed ?? SEED)};window.__files=${JSON.stringify(opts.files ?? ["/w", "/w/Plan.md"])};window.__update=${JSON.stringify(opts.update ?? null)};Object.assign(window, ${JSON.stringify(opts.win ?? {})});`);
  await page.addInitScript(mock);
  await opts.before?.(page);
  try {
    await page.goto(url);
    await page.waitForSelector("body.ready");
    await fn(page);
    assert.deepEqual(errors, []);
    console.log(`ok   ${engine}: ${name}`);
  } catch (e) {
    failed++;
    console.log(`BŁĄD ${engine}: ${name}\n     ${String(e.message).split("\n").slice(0, 24).join("\n     ")}`);
    if (shots) await page.screenshot({ path: `${shots}/fail-${engine}-${failed}.png` });
  }
  await ctx.close();
}
const file = (p, f) => p.evaluate((f) => window.__fs[f], f);
const end = (p) => p.locator(".cm-content").press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End");

await Promise.all([
  test("otwarcie nie zmienia pliku ani nie tworzy szkicu", async (p) => {
    await p.waitForSelector(".lv-table td");
    await p.waitForTimeout(900);
    assert.equal(await file(p, "/w/Plan.md"), DOC);
    assert.equal(await p.locator(".tab.dirty").count(), 0);
    assert.ok(!(await p.evaluate(() => window.__calls)).some((c) => /save_document|save_draft/.test(c)));
  }),
  test("widok na żywo", async (p) => {
    await end(p);
    await p.waitForSelector(".katex");
    await p.waitForSelector(".mermaid-box svg");
    assert.equal(await p.locator(".lv-h1").innerText(), "Plan tygodnia");
    assert.equal(await p.locator(".lv-math-block .katex-display").count(), 1);
    assert.equal(await p.locator(".lv-alert").count(), 2);
    if (shots) await p.screenshot({ path: `${shots}/live-${engine}.png` });
  }),
  test("ciemny motyw", { scheme: "dark" }, async (p) => {
    await end(p);
    await p.waitForSelector(".mermaid-box svg");
    if (shots) await p.screenshot({ path: `${shots}/dark-${engine}.png` });
  }),
  test("zadanie, zapis i cofanie", async (p) => {
    await end(p);
    await p.locator(".lv-check").click();
    await p.waitForSelector(".tab.dirty");
    await p.keyboard.press(`${mod}+s`);
    await p.waitForSelector(".tab:not(.dirty)");
    assert.equal(await file(p, "/w/Plan.md"), DOC.replace("[ ]", "[x]"));
    await p.keyboard.press(`${mod}+z`);
    await p.waitForSelector(".tab.dirty");
  }),
  test("tabela: klik w komórkę i Tab", async (p) => {
    await p.locator(".lv-table td", { hasText: "Śruba" }).click();
    await p.keyboard.type("!");
    await p.keyboard.press("Tab");
    await p.keyboard.type("7");
    await p.keyboard.press(`${mod}+s`);
    await p.waitForSelector(".tab:not(.dirty)");
    assert.match(await file(p, "/w/Plan.md"), /\| Śruba! \| +7 \|/);
  }),
  test("szkic wraca po ponownym uruchomieniu", async (p) => {
    await end(p);
    await p.keyboard.type("SZKIC");
    await p.waitForFunction(() => Object.values(window.__drafts).some((d) => d.includes("SZKIC")));
    await p.waitForTimeout(700);
    await p.reload();
    await p.waitForSelector(".tab.dirty");
    await p.waitForSelector("body.ready");
    await p.getByText("SZKIC").first().waitFor();
    assert.ok(!(await file(p, "/w/Plan.md")).includes("SZKIC"));
    await p.keyboard.press(`${mod}+s`);
    await p.waitForSelector(".tab:not(.dirty)");
    assert.ok((await file(p, "/w/Plan.md")).includes("SZKIC"));
  }),
  test("zmiana z zewnątrz: odświeżenie i konflikt", async (p) => {
    await p.evaluate(() => { window.__fs["/w/Plan.md"] = "# Nowe\n"; window.__emit("fs-changed"); });
    await p.getByText("Nowe").first().waitFor();
    assert.equal(await p.locator(".tab.dirty").count(), 0);
    await end(p);
    await p.keyboard.type("moje");
    await p.evaluate(() => { window.__fs["/w/Plan.md"] = "# Obce\n"; window.__emit("fs-changed"); });
    await p.keyboard.press(`${mod}+s`);
    await p.getByText("Plik zmienił się na dysku").waitFor();
    assert.equal(await file(p, "/w/Plan.md"), "# Obce\n");
    await p.getByRole("button", { name: "Zachowaj moją" }).click();
    await p.waitForSelector(".tab:not(.dirty)");
    assert.equal(await file(p, "/w/Plan.md"), "# Nowe\nmoje");
  }),
  test("paleta, szukanie i wikilinki", async (p) => {
    await p.keyboard.press(`${mod}+p`);
    await p.keyboard.type("lis");
    await p.locator(".pal-item", { hasText: "Lista.md" }).waitFor();
    await p.keyboard.press("Enter");
    await p.waitForSelector(".tab.on >> text=Lista.md");
    await end(p);
    await p.keyboard.type("[[Dru");
    await p.locator(".cm-tooltip-autocomplete li", { hasText: "Drugi" }).waitFor();
    await p.waitForTimeout(120);
    await p.keyboard.press("Enter");
    await p.getByText("[[Drugi]]").waitFor();
    await p.getByText("[[Drugi]]").click({ modifiers: [mod], position: { x: 24, y: 10 } });
    await p.waitForSelector(".tab.on >> text=Drugi.md");
    await p.keyboard.press(`${mod}+Shift+F`);
    await p.keyboard.type("Śruba");
    await p.locator(".hit").click();
    await p.waitForSelector(".tab.on >> text=Plan.md");
  }),
  test("menu po ukośniku i pasek zaznaczenia", async (p) => {
    await p.keyboard.press(`${mod}+n`);
    await p.keyboard.type("/tab");
    await p.locator(".cm-tooltip-autocomplete li", { hasText: "/tabela" }).waitFor();
    await p.waitForTimeout(120);
    await p.keyboard.press("Enter");
    await p.getByText("Kolumna 1").waitFor();
    await p.keyboard.press(`${mod}+a`);
    await p.locator(".bubble").waitFor();
  }),
  test("konspekt, podział i czytanie", async (p) => {
    await p.getByRole("button", { name: "Konspekt" }).click();
    await p.locator(".side .row", { hasText: "Plan tygodnia" }).waitFor();
    await p.getByRole("button", { name: "Podział" }).click();
    await p.locator(".preview h1").waitFor();
    await p.getByRole("button", { name: "Czytanie" }).click();
    assert.equal(await p.locator(".editor-host").isVisible(), false);
  }),
  test("podgląd usuwa skrypty z dokumentu", async (p) => {
    await p.evaluate(() => (window.__html = '<p>ok</p><img src="https://x.invalid/a" onerror="window.__x=1"><script>window.__x=1<\/script><a href="javascript:window.__x=1">l</a><iframe src="https://x.invalid"></iframe>'));
    await p.route("https://x.invalid/**", (r) => r.fulfill({ status: 200, contentType: "image/png", body: "x" }));
    await p.getByRole("button", { name: "Czytanie" }).click();
    await p.locator(".preview p").waitFor();
    assert.equal(await p.locator(".preview").evaluate((e) => /script|onerror|iframe/.test(e.innerHTML)), false);
    assert.equal(await p.evaluate(() => window.__x), undefined);
  }),
  test("wrogi dokument nie przejmuje okna", async (p) => {
    await p.evaluate(() => (window.__html = '<h1 id="toast">Toast</h1><div id="ctx" style="position:fixed;inset:0;z-index:99">fałszywe okno</div><map name="m"><area href="https://x.invalid/" shape="default"></map><img src="%5C%5Cx.invalid/a.png"><form action="https://x.invalid"><button>ok</button></form><svg><a href="https://x.invalid/"><text y="20">t</text></a></svg><meta http-equiv="refresh" content="0;url=https://x.invalid/">'));
    await p.getByRole("button", { name: "Czytanie" }).click();
    await p.locator(".preview h1").waitFor();
    assert.equal(await p.locator(".preview").evaluate((e) => e.querySelectorAll("[style], area, form, meta, button").length), 0);
    assert.ok(!(await p.evaluate(() => window.__calls)).includes("read_image"));
    await p.keyboard.press(`${mod}+s`);
    await p.locator("body > #toast.show").waitFor();
    assert.equal(await p.locator(".preview h1").innerText(), "Toast");
    assert.ok(p.url().startsWith("http://localhost"));
  }),
  test("aktualizacja zachowuje szkic przed instalacją", async (p) => {
    await end(p);
    await p.keyboard.type("PRZED");
    await p.evaluate(() => { window.__update = { rid: 1, currentVersion: "1.0.0", version: "1.1.0", body: "", rawJson: {} }; window.__emit("menu", "update"); });
    await p.getByRole("button", { name: "Zaktualizuj i uruchom ponownie" }).click();
    await p.waitForFunction(() => window.__calls.includes("plugin:process|restart"));
    const calls = await p.evaluate(() => window.__calls);
    const at = (c) => calls.lastIndexOf(c);
    assert.ok(at("save_draft") > 0 && at("plugin:updater|download") < at("save_session") && at("save_session") < at("plugin:updater|install"));
  }),
  test("wersja w stopce i przycisk aktualizacji bez pytania", { update: { rid: 1, currentVersion: "1.0.0", version: "1.1.0", body: "", rawJson: {} } }, async (p) => {
    assert.equal(await p.locator("footer .version").innerText(), "v1.0.0");
    await p.getByRole("button", { name: "Zaktualizuj do 1.1.0" }).waitFor();
    if (shots) await p.screenshot({ path: `${shots}/stopka-${engine}.png` });
  }),
  test("zmiana nazwy poprawia linki, także w niezapisanym pliku", async (p) => {
    await p.evaluate(() => { window.__fs["/w/Trzeci.md"] = "[[Drugi]]\n"; window.__emit("fs-changed"); });
    await p.locator(".row", { hasText: "Trzeci" }).click();
    await p.waitForSelector(".tab.on >> text=Trzeci.md");
    await end(p);
    await p.keyboard.type("moje");
    await p.evaluate(() => (window.__fs["/w/Plan.md"] = "[[Drugi]]"));
    await p.locator(".row", { hasText: "Drugi" }).click({ button: "right" });
    await p.getByRole("menuitem", { name: "Zmień nazwę" }).click();
    await p.keyboard.type("Inny");
    await p.keyboard.press("Enter");
    await p.getByRole("button", { name: "Zmień i popraw linki" }).click();
    await p.getByText("[[Inny]]").or(p.locator(".cm-content", { hasText: "Inny" })).first().waitFor();
    assert.equal(await file(p, "/w/Plan.md"), "[[Inny]]");
    assert.equal(await file(p, "/w/Trzeci.md"), "[[Drugi]]\n");
    await p.keyboard.press(`${mod}+s`);
    await p.waitForFunction(() => window.__fs["/w/Trzeci.md"] === "[[Inny]]\nmoje");
  }),
  test("cytowania, numery nagłówków i git", {
    seed: { "/w/Plan.md": "# Tytuł\n\n## Wstęp\n\nTak [@kow20].\n\n### Dalej\n\nkoniec\n" },
    win: { __git: { branch: "main", files: { "/w/Plan.md": "modified" } }, __bib: [{ key: "kow20", authors: [["Kowalski", "Jan"]], year: "2020", title: "Żółwie", container: "", volume: "", number: "", pages: "", publisher: "", url: "" }] },
  }, async (p) => {
    await p.locator(".git-modified", { hasText: "M" }).waitFor();
    await p.locator(".side-title small", { hasText: "main" }).waitFor();
    await end(p);
    await p.getByText("(Kowalski, 2020)").waitFor();
    await p.keyboard.press(`${mod}+Shift+P`);
    await p.keyboard.type("numeruj");
    await p.keyboard.press("Enter");
    await p.locator(".cm-content .hn", { hasText: "1.1" }).waitFor();
    await p.keyboard.type("Zob. [@żół");
    await p.locator(".cm-tooltip-autocomplete li", { hasText: "kow20" }).waitFor();
    await p.waitForTimeout(120);
    await p.keyboard.press("Enter");
    await p.keyboard.press(`${mod}+s`);
    await p.waitForFunction(() => window.__fs["/w/Plan.md"].endsWith("Zob. [@kow20]"));
    if (shots) await p.screenshot({ path: `${shots}/cytaty-${engine}.png` });
  }),
  test("gramatyka z poprawką i komunikat bez serwera", { seed: { "/w/Plan.md": "To **jest** Wziąść.\n" } }, async (p) => {
    await p.keyboard.press(`${mod}+Alt+g`);
    await p.locator("#toast", { hasText: "Uruchom LanguageTool" }).waitFor();
    await p.evaluate(() => (window.__lt = true));
    await p.keyboard.press(`${mod}+Alt+g`);
    await p.locator(".cm-lintRange-warning", { hasText: "Wziąść" }).hover();
    await p.getByRole("button", { name: "Wziąć" }).click();
    await p.keyboard.press(`${mod}+s`);
    await p.waitForFunction(() => window.__fs["/w/Plan.md"] === "To **jest** Wziąć.\n");
  }),
  test("wtyczka z palety i cofnięcie", { seed: { "/w/Plan.md": "ala\n" } }, async (p) => {
    await p.keyboard.press(`${mod}+Shift+P`);
    await p.keyboard.type("wielkie");
    await p.keyboard.press("Enter");
    await p.getByText("ALA", { exact: true }).waitFor();
    await p.keyboard.press(`${mod}+z`);
    await p.waitForSelector(".tab:not(.dirty)");
  }),
  test("AI: wykrycie usługi, odpowiedź, wstawienie i przerwanie", { seed: { "/w/Plan.md": "tekst z blendem\n" } }, async (p) => {
    await p.keyboard.press(`${mod}+j`);
    const d = p.locator("dialog.ai");
    // ChatGPT nie jest zainstalowany, więc okno samo przechodzi na Claude.
    await d.locator("option", { hasText: "claude 1" }).waitFor({ state: "attached" });
    assert.match(await d.locator(".ai-note").innerText(), /Cały dokument trafi do Anthropic/);
    await d.getByLabel("Model").selectOption("claude-2");
    if (shots) await p.screenshot({ path: `${shots}/ai-${engine}.png` });
    await d.getByRole("button", { name: "Wyślij" }).click();
    await d.getByLabel("Odpowiedź").waitFor();
    assert.deepEqual((await p.evaluate(() => window.__asked)).filter((_, i) => i !== 2), ["claude", "claude-2", "tekst z blendem\n"]);
    assert.equal(await p.locator(".tab.dirty").count(), 0);
    await d.getByRole("button", { name: "Zastąp dokument" }).click();
    await p.locator(".cm-content", { hasText: "poprawione" }).waitFor();
    await p.keyboard.press(`${mod}+z`);
    await p.locator(".cm-content", { hasText: "tekst z blendem" }).waitFor();
    await p.evaluate(() => (window.__slow = true));
    await p.keyboard.press(`${mod}+j`);
    assert.equal(await d.getByLabel("Model").inputValue(), "claude-2");
    await d.getByRole("button", { name: "Wyślij" }).click();
    await d.getByRole("button", { name: "Przerwij" }).click();
    await d.getByText("Anulowano").waitFor();
    await d.getByLabel("Usługa").selectOption("chatgpt");
    await d.getByText("codex login").waitFor();
  }),
  test("tagi: panel, wyniki i podpowiedzi", { seed: { "/w/Plan.md": "Zob. #praca/pilne i kod\n", "/w/Drugi.md": "#praca\n" } }, async (p) => {
    await p.locator(".tok-tag", { hasText: "#praca/pilne" }).click({ modifiers: [process.platform === "darwin" ? "Meta" : "Control"] });
    await p.locator(".side-title", { hasText: "#praca/pilne" }).waitFor();
    await p.getByRole("button", { name: "← Wszystkie tagi" }).click();
    await p.locator(".row", { hasText: "#praca" }).first().click();
    await p.locator(".hit").click();
    await p.waitForSelector(".tab.on >> text=Drugi.md");
    await end(p);
    await p.keyboard.type("x #pra");
    await p.locator(".cm-tooltip-autocomplete li", { hasText: "praca/pilne" }).waitFor();
  }),
  test("konspekt: przeciąganie i klawiatura", { seed: { "/w/Plan.md": "# T\n\n## A\n\na\n\n## B\n\nb\n" } }, async (p) => {
    await p.keyboard.press(`${mod}+Shift+l`);
    const row = (s) => p.locator(".outline-row", { hasText: s });
    const a = await row("A").boundingBox(), b = await row("B").boundingBox();
    await p.mouse.move(b.x + 40, b.y + 10);
    await p.mouse.down();
    await p.mouse.move(b.x + 40, a.y + 12, { steps: 4 });
    await p.mouse.move(b.x + 40, a.y + 3, { steps: 2 });
    await p.locator(".drop-before").waitFor();
    await p.mouse.up();
    await p.locator(".outline-row:nth-child(2)", { hasText: "B" }).waitFor();
    await p.keyboard.press(`${mod}+s`);
    await p.waitForFunction(() => window.__fs["/w/Plan.md"] === "# T\n\n## B\n\nb\n\n## A\n\na\n");
    await row("B").focus();
    await p.keyboard.press("Alt+ArrowDown");
    await p.locator(".outline-row:nth-child(3):focus", { hasText: "B" }).waitFor();
    // Opóźnione odświeżenie panelu nie zabiera fokusu.
    await p.waitForTimeout(900);
    assert.equal(await p.locator(".outline-row:nth-child(3):focus", { hasText: "B" }).count(), 1);
  }),
  test("kopiowanie kodu z podglądu", { win: { __html: "<pre><code class=\"language-js\">let a = 1;\n</code></pre>" } }, async (p) => {
    await p.evaluate(() => { navigator.clipboard.writeText = async (s) => { window.__copied = s; }; });
    await p.keyboard.press(`${mod}+Alt+4`);
    await p.locator(".code-box").hover();
    await p.getByRole("button", { name: "Kopiuj kod" }).click();
    await p.waitForFunction(() => window.__copied === "let a = 1;");
  }),
  test("szablon z tytułem i datą", { seed: { "/w/Plan.md": "a\n", "/data/templates/Notatka.md": "# {{title}}\n\n{{date}}\n" } }, async (p) => {
    await p.keyboard.press(`${mod}+Alt+n`);
    await p.locator(".pal-item", { hasText: "Notatka" }).click();
    await p.locator("dialog input").fill("Co dalej?");
    await p.keyboard.press("Enter");
    await p.locator(".lv-h1", { hasText: "Co dalej?" }).waitFor();
    assert.match(await p.locator(".cm-content").innerText(), /\d{4}-\d\d-\d\d/);
  }),
  test("historia wersji: porównanie i przywrócenie", { seed: { "/w/Plan.md": "nowy tekst\n" }, win: { __history: { "/w/Plan.md": ["stary tekst\n", "nowy tekst\n"] } } }, async (p) => {
    await p.keyboard.press(`${mod}+Alt+h`);
    const d = p.locator("dialog.history");
    await d.locator(".cm-merge-a", { hasText: "nowy tekst" }).waitFor();
    assert.ok(await d.getByRole("button", { name: "Przywróć" }).isDisabled());
    await d.locator(".version-list button").nth(1).click();
    await d.locator(".cm-merge-a", { hasText: "stary tekst" }).waitFor();
    if (shots) await p.screenshot({ path: `${shots}/historia-${engine}.png` });
    await d.getByRole("button", { name: "Przywróć" }).click();
    await p.locator(".cm-content", { hasText: "stary tekst" }).waitFor();
    assert.equal(await file(p, "/w/Plan.md"), "nowy tekst\n");
  }),
  test("zapis w git", { win: { __git: { branch: "main", files: { "/w/Plan.md": "modified", "/w/Drugi.md": "new" } } } }, async (p) => {
    await p.getByRole("button", { name: "Git: zapisz zmiany…" }).click();
    await p.locator(".commit-files label", { hasText: "Drugi" }).locator("input").uncheck();
    await p.getByLabel("Opis zmian").fill("Poprawki");
    await p.locator("dialog").getByRole("button", { name: "Zapisz w git" }).click();
    await p.locator("#toast", { hasText: "abc1234" }).waitFor();
    assert.deepEqual(await p.evaluate(() => window.__commit), { files: ["/w/Plan.md"], message: "Poprawki" });
  }),
  test("eksport do Worda z diagramem PNG i eksport folderu", { win: { __html: `<h1>T</h1><p><a href="Drugi.md#x">d</a> <a href="Lista" data-wikilink="true">l</a></p><pre><code class="language-mermaid">flowchart LR\n  A[Żółw] --> B</code></pre>`, __savePath: "/out/a.docx", __openPath: "/out" } }, async (p) => {
    const cmd = async (s) => { await p.keyboard.press(`${mod}+Shift+P`); await p.keyboard.type(s); await p.keyboard.press("Enter"); };
    await cmd("eksportuj do worda");
    await p.waitForFunction(() => window.__exports?.length === 1);
    const [w] = await p.evaluate(() => window.__exports);
    assert.equal(w.format, "docx");
    assert.match(w.html, /<img[^>]+src="data:image\/png;base64,[\w+/=]{2000,}/);
    assert.ok(!w.html.includes("<svg"));
    await cmd("eksportuj cały folder");
    await p.getByRole("button", { name: "Wybierz miejsce…" }).click();
    await p.waitForFunction(() => window.__exports?.length === 4);
    const all = await p.evaluate(() => window.__exports.slice(1));
    const plan = all.find((x) => x.path.endsWith("/Plan.html"));
    assert.match(plan.path, /^\/out\/w-html-[\d-]+\/Plan\.html$/);
    assert.match(plan.html, /href="Drugi\.html#x".*href="notatki\/Lista\.html"/);
  }),
  test("okna: przeniesienie karty, zamknięcie i wspólne ustawienia", { files: ["/w", "/w/Plan.md", "/w/Drugi.md"], win: { __windows: 2 } }, async (p) => {
    await p.locator(".tab-name", { hasText: "Drugi.md" }).click({ button: "right" });
    await p.getByRole("menuitem", { name: "Przenieś do nowego okna" }).click();
    await p.waitForFunction(() => window.__opened?.[0]?.[0] === "/w/Drugi.md" && document.querySelectorAll(".tab").length === 1);
    await p.waitForFunction(() => localStorage.shared);
    await p.evaluate(() => window.__emit("shared", { settings: { ...JSON.parse(localStorage.shared).settings, lang: "en" }, recent: [] }));
    await p.getByRole("button", { name: "Reading" }).waitFor();
    await end(p);
    await p.keyboard.type("x");
    await p.evaluate(() => window.__emit("tauri://close-requested"));
    await p.getByRole("button", { name: "Don’t save" }).click();
    await p.waitForFunction(() => window.__closed && !window.__quit);
  }),
  test("własny motyw", async (p) => {
    await p.keyboard.press(`${mod}+,`);
    await p.locator(".field", { hasText: "Własny motyw" }).locator("select").selectOption("Papier.css");
    await p.waitForFunction(() => getComputedStyle(document.body).backgroundColor === "rgb(251, 246, 234)");
  }),
  test("prezentacja", { win: { __html: "<h1>Pierwszy</h1><p>a</p><hr><h2>Drugi</h2><p>b</p>" } }, async (p) => {
    await p.keyboard.press(`${mod}+Shift+Enter`);
    await p.locator(".slide h1", { hasText: "Pierwszy" }).waitFor();
    await p.keyboard.press("ArrowRight");
    await p.locator(".slide h2", { hasText: "Drugi" }).waitFor();
    assert.equal(await p.locator(".slide-no").innerText(), "2 / 2");
    if (shots) await p.screenshot({ path: `${shots}/slajd-${engine}.png` });
    await p.keyboard.press("Escape");
    await p.waitForSelector(".present", { state: "detached" });
  }),
  test("ustawienia, język i zmiana skrótu", async (p) => {
    await p.keyboard.press(`${mod}+,`);
    await p.locator(".settings select").first().selectOption("en");
    await p.getByRole("button", { name: "Done" }).waitFor();
    await p.locator(".field", { hasText: "Quote" }).locator("button").click();
    await p.keyboard.press(`${mod}+j`);
    await p.getByRole("button", { name: "Done" }).click();
    await p.locator(".cm-content").click();
    await p.keyboard.press(`${mod}+n`);
    await p.keyboard.type("x");
    await p.keyboard.press(`${mod}+j`);
    await p.waitForSelector(".lv-quote");
  }),
  test("tryb Vim", async (p) => {
    await p.keyboard.press(`${mod}+,`);
    await p.locator(".field", { hasText: "Klawisze Vim" }).locator("span").click();
    await p.getByRole("button", { name: "Gotowe" }).click();
    await p.locator(".tab-name", { hasText: "Plan.md" }).click();
    await p.locator(".cm-content").focus();
    await p.keyboard.type("Gdd");
    await p.waitForSelector(".tab.dirty");
  }),
  test("ekran startowy i zamykanie z niezapisanym tekstem", { files: [] }, async (p) => {
    await p.locator(".big", { hasText: "Nowy dokument" }).waitFor();
    if (shots) await p.screenshot({ path: `${shots}/start-${engine}.png` });
    await p.keyboard.press(`${mod}+n`);
    await p.keyboard.type("abc");
    await p.keyboard.press(`${mod}+w`);
    await p.getByRole("button", { name: "Nie zapisuj" }).click();
    await p.locator(".welcome h1").waitFor();
  }),
  test("drzewo: sortowanie, tytuły i ukryte pliki", { seed: { "/w/Plan.md": "# Zebra\n", "/w/a2.md": "# Arka\n", "/w/a10.md": "x\n", "/w/n/x.md": "x", "/w/.ukryty.md": "x" }, win: { __times: { "/w/Plan.md": [3, 1], "/w/a2.md": [1, 3], "/w/a10.md": [2, 2] } } }, async (p) => {
    const rows = (l) => p.waitForFunction((l) => JSON.stringify([...document.querySelectorAll(".side .row span")].map((e) => e.textContent)) === l, JSON.stringify(l));
    const pick = async (name) => { await p.getByRole("button", { name: "Sortowanie i widok" }).click(); await p.getByRole("menuitemcheckbox", { name }).click(); };
    await rows(["n", "a2", "a10", "Plan"]);
    await pick("Według daty zmiany");
    await rows(["n", "Plan", "a10", "a2"]);
    await pick("Rosnąco");
    await rows(["n", "a2", "a10", "Plan"]);
    await pick("Według daty utworzenia");
    await rows(["n", "a2", "a10", "Plan"]);
    await pick("Według nazwy");
    await pick("Tytuły zamiast nazw plików");
    await rows(["n", "a10", "Arka", "Zebra"]);
    assert.equal(await p.locator(".side .row", { hasText: "Arka" }).getAttribute("title"), "a2.md");
    await pick("Pokaż ukryte");
    await p.locator(".side .row", { hasText: ".ukryty" }).waitFor();
    await p.waitForFunction(() => { const s = JSON.parse(localStorage.shared ?? "{}").settings; return s?.titles && s.hidden && s.sort === "name"; });
    if (shots) { await p.getByRole("button", { name: "Sortowanie i widok" }).click(); await p.screenshot({ path: `${shots}/drzewo-${engine}.png` }); }
  }),
  test("zamiana w folderze: podgląd, wybór plików i niezapisana karta", { seed: { "/w/Plan.md": "stary plan\n", "/w/Drugi.md": "stary i stary\n", "/w/Trzeci.md": "stary\n", "/w/Blokada.md": "stary\n" }, files: ["/w", "/w/Drugi.md", "/w/Plan.md"], win: { __locked: ["/w/Blokada.md"] } }, async (p) => {
    const d = p.locator("dialog.changes");
    const preview = async () => { await p.getByRole("button", { name: "Podgląd…" }).click(); };
    await end(p);
    await p.keyboard.type("moje");
    await p.keyboard.press(`${mod}+Shift+F`);
    await p.keyboard.type("stary");
    await p.getByRole("button", { name: "Zamień w folderze" }).click();
    await p.getByLabel("Zamień na").fill("nowy");
    await preview();
    await p.getByRole("button", { name: "Pomiń te pliki" }).click();
    await d.getByText("Pominięte, bo niezapisane: Plan.md").waitFor();
    assert.equal(await d.locator(".change-file").count(), 3);
    await d.getByRole("button", { name: "Anuluj" }).click();
    assert.equal(await file(p, "/w/Drugi.md"), "stary i stary\n");
    await preview();
    await p.getByRole("button", { name: "Zapisz i kontynuuj" }).click();
    await d.locator(".change-file").nth(3).waitFor();
    await d.getByLabel("Trzeci.md").uncheck();
    await d.locator(".chg-ins", { hasText: "nowy i nowy" }).waitFor();
    if (shots) await p.screenshot({ path: `${shots}/zamiana-${engine}.png` });
    await d.getByRole("button", { name: "Zamień (4 zmiany)" }).click();
    await p.locator("#toast.error", { hasText: "Nie udało się zmienić: Blokada.md" }).waitFor();
    assert.equal(await file(p, "/w/Drugi.md"), "nowy i nowy\n");
    assert.equal(await file(p, "/w/Trzeci.md"), "stary\n");
    assert.equal(await file(p, "/w/Plan.md"), "nowy plan\nmoje");
    assert.equal((await p.evaluate(() => window.__applied)).history, true);
    await p.locator(".cm-content", { hasText: "nowy plan" }).waitFor();
    assert.equal(await p.locator(".tab.dirty").count(), 0);
    await p.locator(".tab-name", { hasText: "Drugi.md" }).click();
    await p.locator(".cm-content", { hasText: "nowy i nowy" }).waitFor();
  }),
  test("tagi: zmiana nazwy i usunięcie", { seed: { "/w/Plan.md": "Zob. #praca/pilne\n", "/w/Drugi.md": "#praca\n" } }, async (p) => {
    const menu = async (name) => { await p.locator(".side .row", { hasText: "#praca" }).first().click({ button: "right" }); await p.getByRole("menuitem", { name }).click(); };
    await p.getByRole("button", { name: "Tagi" }).click();
    await menu("Zmień nazwę…");
    await p.locator("dialog input").fill("12");
    await p.keyboard.press("Enter");
    await p.locator("#toast.error", { hasText: "choć jedną literę" }).waitFor();
    await menu("Zmień nazwę…");
    await p.locator("dialog input").fill("#dom");
    await p.keyboard.press("Enter");
    await p.getByRole("button", { name: "Zmień nazwę (2 zmiany)" }).click();
    await p.locator(".cm-content", { hasText: "#dom/pilne" }).waitFor();
    assert.equal(await file(p, "/w/Drugi.md"), "#dom\n");
    await p.evaluate(() => (window.__fs["/w/Drugi.md"] = "a #praca\n"));
    await menu("Usuń tag…");
    await p.getByRole("button", { name: "Usuń tag (1 zmiana)" }).click();
    await p.waitForFunction(() => window.__fs["/w/Drugi.md"] === "a \n" && window.__applied.to === null);
  }),
  test("konspekt: zmiana nagłówka poprawia linki", { seed: { "/w/Plan.md": "# T\n\n## Cel\n\n[[#Cel]]\n\n## Inne\n", "/w/Drugi.md": "[[Plan#Cel]]\n" } }, async (p) => {
    await p.keyboard.press(`${mod}+Shift+l`);
    const row = (s) => p.locator(".outline-row", { hasText: s });
    const rename = async (from, to) => {
      await row(from).click({ button: "right" });
      await p.getByRole("menuitem", { name: "Zmień nagłówek…" }).click();
      assert.equal(await p.locator("dialog input").inputValue(), from);
      await p.locator("dialog input").fill(to);
      await p.keyboard.press("Enter");
    };
    // Zajęta nazwa i rezygnacja niczego nie zmieniają.
    await rename("Cel", "Inne");
    await p.locator("#toast.error", { hasText: "już istnieje" }).waitFor();
    await rename("Cel", "Plan 2.0");
    await p.locator("dialog ins", { hasText: "Plan 2.0" }).first().waitFor();
    await p.getByRole("button", { name: "Anuluj" }).click();
    assert.equal(await p.locator(".tab.dirty").count(), 0);
    await rename("Cel", "Plan 2.0");
    await p.getByRole("button", { name: "Zmień nagłówek i linki (1 zmiana)" }).click();
    await p.waitForFunction(() => window.__fs["/w/Drugi.md"] === "[[Plan#Plan 2.0]]\n");
    assert.equal(await file(p, "/w/Plan.md"), "# T\n\n## Plan 2.0\n\n[[#Plan 2.0]]\n\n## Inne\n");
    // Bez linków w innych plikach wystarczy edytor: jedno cofnięcie przywraca całość.
    await row("Inne").focus();
    await p.keyboard.press("F2");
    await p.locator("dialog input").fill("Reszta");
    await p.keyboard.press("Enter");
    await row("Reszta").waitFor();
    await p.locator(".tab.dirty").waitFor();
    await p.locator(".cm-content").focus();
    await p.keyboard.press(`${mod}+z`);
    await row("Inne").waitFor();
  }),
  test("dwa panele: edycja, zapis, konflikt, nazwa i powrót układu", async (p) => {
    const pane = (i) => p.locator(".pane").nth(i);
    const text = (i) => pane(i).locator(".cm-content");
    await p.locator(".side .row", { hasText: "Drugi" }).click({ button: "right" });
    await p.getByRole("menuitem", { name: "Otwórz obok" }).click();
    await p.locator(".pane.active .pane-head", { hasText: "Drugi.md" }).waitFor();
    assert.equal(await p.locator(".pane").count(), 2);
    // Oba dokumenty mają osobny tekst, szkic i widok.
    await text(1).press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End");
    await p.keyboard.type("prawy");
    await text(0).click({ position: { x: 100, y: 45 } });
    await p.locator(".pane.active .pane-head", { hasText: "Plan.md" }).waitFor();
    await text(0).press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End");
    await p.keyboard.type("lewy");
    await p.waitForFunction(() => { const d = Object.values(window.__drafts); return d.some((x) => x.endsWith("lewy")) && d.some((x) => x === "# Drugi\nprawy"); });
    await p.keyboard.press(`${mod}+s`);
    await p.waitForFunction(() => window.__fs["/w/Plan.md"].endsWith("lewy"));
    assert.equal(await file(p, "/w/Drugi.md"), "# Drugi\n");
    // Karta z drugiego panelu nie otwiera się drugi raz, tylko przejmuje fokus.
    await p.locator(".tab-name", { hasText: "Drugi.md" }).click();
    await p.locator(".pane.active .pane-head", { hasText: "Drugi.md" }).waitFor();
    assert.equal(await p.locator(".cm-content", { hasText: "prawy" }).count(), 1);
    await p.locator(".status-left", { hasText: "2 słowa" }).waitFor();
    await p.keyboard.press(`${mod}+Shift+l`);
    await p.locator(".outline-row", { hasText: "Drugi" }).waitFor();
    await text(0).click({ position: { x: 100, y: 45 } });
    await p.locator(".outline-row", { hasText: "Plan tygodnia" }).waitFor();
    // Konflikt dotyczy tylko prawego panelu, a zmiana z zewnątrz odświeża lewy, choć nie jest aktywny.
    await p.keyboard.press("F6");
    await p.evaluate(() => { window.__fs["/w/Drugi.md"] = "# Obce\n"; window.__fs["/w/Plan.md"] = "# Lewy z dysku\n"; window.__emit("fs-changed"); });
    await text(0).getByText("Lewy z dysku").waitFor();
    await p.keyboard.press(`${mod}+s`);
    await p.getByRole("button", { name: "Zachowaj moją" }).click();
    await p.waitForFunction(() => window.__fs["/w/Drugi.md"] === "# Drugi\nprawy");
    // Zmiana nazwy pliku z nieaktywnego panelu.
    await p.keyboard.press(`${mod}+Shift+e`);
    await p.locator(".side .row", { hasText: "Plan" }).click({ button: "right" });
    await p.getByRole("menuitem", { name: "Zmień nazwę" }).click();
    await p.keyboard.type("Nowa");
    await p.keyboard.press("Enter");
    await p.getByRole("button", { name: "Tylko zmień nazwę" }).click();
    await p.locator(".pane-head", { hasText: "Nowa.md" }).waitFor();
    await p.getByRole("button", { name: "Źródło" }).click();
    assert.deepEqual(await p.locator(".pane").evaluateAll((l) => l.map((e) => e.dataset.mode)), ["live", "source"]);
    if (shots) await p.screenshot({ path: `${shots}/panele-${engine}.png` });
    await p.waitForFunction(() => JSON.parse(localStorage.session ?? "{}").panes?.[1]?.mode === "source");
    await p.evaluate(() => (localStorage.fs = JSON.stringify(window.__fs)));
    await p.addInitScript("if (localStorage.fs) { Object.assign(window.__fs, JSON.parse(localStorage.fs)); window.__files.length = 0; }");
    await p.reload();
    await p.waitForSelector("body.ready");
    await p.locator(".pane.active .pane-head", { hasText: "Drugi.md" }).waitFor();
    assert.deepEqual(await p.locator(".pane").evaluateAll((l) => l.map((e) => `${e.dataset.mode} ${e.getAttribute("aria-label")}`)), ["live Nowa.md", "source Drugi.md"]);
    // Zamknięcie karty zamyka panel, gdy nie ma czego w nim pokazać.
    await p.keyboard.press(`${mod}+w`);
    await p.waitForFunction(() => document.querySelectorAll(".pane").length === 1);
    await p.locator(".tab.on", { hasText: "Nowa.md" }).waitFor();
    assert.equal(await p.locator(".cm-content").evaluate((e) => e === document.activeElement), true);
  }),
  test("tekst wpisany w czasie odświeżania z dysku nie ginie", { seed: { "/w/Plan.md": "stara" } }, async (p) => {
    await p.locator(".cm-content").click();
    await p.evaluate(() => {
      const i = window.__TAURI_INTERNALS__, old = i.invoke;
      window.__opened = 0;
      i.invoke = async (c, a, o) => {
        const r = await old(c, a, o);
        if (c === "open_document") await new Promise((ok) => setTimeout(ok, 400)).then(() => window.__opened++);
        return r;
      };
      window.__fs["/w/Plan.md"] = "nowa z dysku";
      window.__emit("fs-changed", null);
    });
    await p.waitForTimeout(100);
    await p.keyboard.type("PISZĘ ");
    await p.waitForFunction(() => window.__opened > 0);
    await p.waitForTimeout(100);
    assert.ok((await p.locator(".cm-content").innerText()).includes("PISZĘ "));
    assert.equal(await p.evaluate(() => window.__fs["/w/Plan.md"]), "nowa z dysku");
    await p.keyboard.press(`${mod}+s`);
    await p.getByRole("button", { name: "Zachowaj moją" }).click();
    await p.waitForFunction(() => window.__fs["/w/Plan.md"].includes("PISZĘ "));
  }),
  test("wklejka czekająca na bibliotekę nie trafia do innej karty", { seed: { "/w/Plan.md": "a" } }, async (p) => {
    await p.keyboard.press(`${mod}+n`);
    await p.keyboard.type("PIERWSZA ");
    await p.route(/turndown/, async (r) => { await new Promise((ok) => setTimeout(ok, 500)); await r.continue(); });
    await p.evaluate(() => {
      const d = new DataTransfer();
      d.setData("text/html", "<b>WKLEJKA</b> tekst");
      d.setData("text/plain", "WKLEJKA tekst");
      document.querySelector(".cm-content").dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true }));
    });
    await p.keyboard.press(`${mod}+n`);
    await p.waitForTimeout(900);
    assert.ok(!(await p.locator(".cm-content").innerText()).includes("WKLEJKA"));
  }),
  test("wyłączone obrazy z internetu nie wysyłają żadnych zapytań", { seed: { "/w/Plan.md": 'x\n\n```mermaid\nflowchart LR\n  A@{ img: "https://zly.test/m.png", w: 60, h: 60 }\n```\n' }, before: async (p) => {
    // Przed pierwszym otwarciem: z włączonymi obrazami strona słusznie pytałaby o nie serwer.
    p.asked = [];
    await p.route(/zly\.test/, (r) => {
      p.asked.push(r.request().url());
      return r.abort();
    });
    await p.addInitScript(() => {
      localStorage.shared = JSON.stringify({ settings: { remoteImages: false }, recent: [] });
      window.__html = '<input type="image" src="https://zly.test/a.png"><svg width="9" height="9"><image href="https://zly.test/b.png" width="9" height="9"/><rect width="9" height="9" filter="url(https://zly.test/c.svg#x)"/></svg><img src="https://zly.test/d.png"><p>KONIEC</p>';
    });
  } }, async (p) => {
    await p.getByText("Diagram z obrazami jest ukryty").waitFor();
    await p.keyboard.press(`${mod}+Alt+4`);
    await p.getByText("KONIEC").waitFor();
    await p.waitForTimeout(400);
    assert.deepEqual(p.asked, []);
  }),
  test("podział okna skrótem i zamknięcie panelu", { seed: { "/w/Plan.md": "jeden\n" } }, async (p) => {
    await p.keyboard.press(`${mod}+Shift+b`);
    await p.locator(".pane.active .pane-head", { hasText: "Bez tytułu" }).waitFor();
    // Pusty dokument ustępuje plikowi z drzewa.
    await p.evaluate(() => { window.__fs["/w/B.md"] = "dwa\n"; window.__emit("fs-changed"); });
    await p.locator(".side .row", { hasText: "B" }).click();
    await p.locator(".pane.active .pane-head", { hasText: "B.md" }).waitFor();
    assert.equal(await p.locator(".tab").count(), 2);
    await p.locator(".pane.active").getByRole("button", { name: "Zamknij panel" }).click();
    await p.waitForFunction(() => document.querySelectorAll(".pane").length === 1);
    assert.equal(await p.locator(".tab").count(), 2);
    await p.locator(".tab.on", { hasText: "Plan.md" }).waitFor();
    await p.keyboard.press(`${mod}+Shift+b`);
    await p.locator(".pane.active .pane-head", { hasText: "B.md" }).waitFor();
    await p.keyboard.press(`${mod}+Shift+b`);
    await p.waitForFunction(() => document.querySelectorAll(".pane").length === 1);
    await p.locator(".tab.on", { hasText: "B.md" }).waitFor();
  }),
  test("sesja z wersji 1.2 otwiera się bez zmian", { files: [] }, async (p) => {
    const tab = (id, name) => ({ id, name, path: `/w/${name}`, format: { encoding: "utf8", eol: "lf" }, stamp: null, readonly: false, drafted: false, cursor: 2 });
    await p.evaluate((s) => (localStorage.session = s), JSON.stringify({ root: "/w", mode: "source", panel: "files", sidebar: true, expanded: [], active: "b", tabs: [tab("a", "Plan.md"), tab("b", "Drugi.md")] }));
    await p.reload();
    await p.waitForSelector("body.ready");
    await p.locator(".tab.on", { hasText: "Drugi.md" }).waitFor();
    assert.deepEqual(await p.locator(".pane").evaluateAll((l) => l.map((e) => e.dataset.mode)), ["source"]);
  }),
  test("wstecz, dalej i ponowne otwarcie karty", async (p) => {
    const alt = await p.evaluate(() => (/Linux/.test(navigator.platform) ? "Alt" : null)) ?? `${mod}+Alt`;
    const on = (s) => p.locator(".tab.on", { hasText: s }).waitFor();
    await end(p);
    // Pasek stanu odświeża się z opóźnieniem.
    await p.waitForFunction(() => document.querySelector(".status-left span")?.textContent.startsWith("w. 1,") === false);
    const line = await p.locator(".status-left span").first().innerText();
    await p.locator(".side .row", { hasText: "Drugi" }).click();
    await on("Drugi.md");
    await p.keyboard.press(`${alt}+ArrowLeft`);
    await on("Plan.md");
    await p.locator(".status-left", { hasText: line }).waitFor();
    await p.keyboard.press(`${alt}+ArrowRight`);
    await on("Drugi.md");
    await p.keyboard.press(`${mod}+w`);
    await on("Plan.md");
    await p.keyboard.press(`${mod}+Shift+t`);
    await on("Drugi.md");
    await p.keyboard.press(`${mod}+Shift+t`);
    await p.locator("#toast", { hasText: "Nie ma zamkniętych kart" }).waitFor();
  }),
  test("notatka na dziś, szablon domyślny i cel słów", { seed: { "/w/Plan.md": "a\n", "/data/templates/Dzien.md": "# {{title}}\n\n{{date}}\n" } }, async (p) => {
    const cmd = async (s) => { await p.keyboard.press(`${mod}+Shift+P`); await p.keyboard.type(s); await p.keyboard.press("Enter"); };
    const field = (s) => p.locator(".field", { hasText: s });
    await p.keyboard.press(`${mod}+,`);
    await field("Szablon nowego dokumentu").locator("select").selectOption("Dzien.md");
    await field("Folder notatek dziennych").locator("input").fill("dziennik/");
    await field("Cel słów na dziś").locator("input").fill("3");
    await field("Styl cytowań").locator("select").selectOption("ieee");
    await field("Inteligentne cudzysłowy").locator("input").check();
    await field("Inteligentne cudzysłowy").scrollIntoViewIfNeeded();
    if (shots) await p.screenshot({ path: `${shots}/ustawienia-${engine}.png` });
    await p.getByRole("button", { name: "Gotowe" }).click();
    await p.waitForSelector("dialog", { state: "detached" });
    await cmd("notatka na");
    const day = await p.evaluate(() => new Date().toLocaleDateString("sv"));
    const path = `/w/dziennik/${day}.md`;
    await p.locator(".tab.on", { hasText: `${day}.md` }).waitFor();
    assert.equal(await file(p, path), `# ${day}\n\n${day}\n`);
    await p.locator(".goal", { hasText: "dziś 0 / 3" }).waitFor();
    await end(p);
    await p.keyboard.type("jeden dwa trzy");
    await p.locator(".goal.done", { hasText: "dziś 3 / 3" }).waitFor();
    await p.keyboard.press(`${mod}+s`);
    await p.waitForFunction((f) => window.__fs[f].endsWith("trzy"), path);
    await p.keyboard.press(`${mod}+w`);
    await p.locator(".tab.on", { hasText: "Plan.md" }).waitFor();
    // Drugi raz ten sam plik, bez nadpisania.
    await cmd("notatka na");
    await p.locator(".cm-content", { hasText: "jeden dwa trzy" }).waitFor();
    // Zmiana z dysku nie jest postępem.
    await p.evaluate((f) => { window.__fs[f] = "a b c d e f g h\n"; window.__emit("fs-changed"); }, path);
    await p.locator(".cm-content", { hasText: "a b c d e f g h" }).waitFor();
    await p.locator(".goal", { hasText: "dziś 3 / 3" }).waitFor();
    await p.keyboard.press(`${mod}+n`);
    await p.locator(".cm-content", { hasText: day }).waitFor();
    assert.equal(await p.locator(".tab.dirty").count(), 0);
    await p.keyboard.type("Tytuł");
    await p.locator(".lv-h1", { hasText: "Tytuł" }).waitFor();
    await cmd("wstaw spis");
    await p.locator(".tab.dirty").waitFor();
    await p.waitForFunction(() => localStorage.shared);
    const s = await p.evaluate(() => JSON.parse(localStorage.shared).settings);
    assert.deepEqual([s.csl, s.smart, s.daily, s.goal], ["ieee", true, "dziennik", 3]);
  }),
  test("ciemny motyw i wąskie okno z dwoma panelami", { scheme: "dark" }, async (p) => {
    await p.keyboard.press(`${mod}+Shift+b`);
    await p.locator(".side .row", { hasText: "Drugi" }).click();
    await p.locator(".pane.active .pane-head", { hasText: "Drugi.md" }).waitFor();
    if (shots) await p.screenshot({ path: `${shots}/panele-ciemny-${engine}.png` });
    // Drukuje się tylko aktywny dokument.
    await p.emulateMedia({ media: "print" });
    assert.deepEqual(await p.locator(".pane").evaluateAll((l) => l.map((e) => getComputedStyle(e).display)), ["none", "block"]);
    await p.emulateMedia({ media: "screen" });
    await p.setViewportSize({ width: 640, height: 700 });
    const [a, b] = await p.locator(".pane").evaluateAll((l) => l.map((e) => e.getBoundingClientRect().toJSON()));
    assert.ok(b.top >= a.bottom - 1 && a.width > 400);
    await p.keyboard.press(`${mod}+Shift+F`);
    await p.keyboard.type("Drugi");
    await p.getByRole("button", { name: "Zamień w folderze" }).click();
    await p.getByLabel("Zamień na").fill("Inny");
    if (shots) await p.screenshot({ path: `${shots}/waskie-${engine}.png` });
    await p.getByRole("button", { name: "Podgląd…" }).click();
    await p.locator("dialog.changes .chg-ins").first().waitFor();
    if (shots) await p.screenshot({ path: `${shots}/waskie-zamiana-${engine}.png` });
  }),
  ...documentTests({ test, mod, file, end, shots, engine }),
  ...folderTests({ test, mod, file, end, shots, engine }),
]);
await browser.close();
await server.close();
console.log(failed ? `${engine}: ${failed} nieudanych` : `${engine}: wszystko przeszło`);
process.exit(failed ? 1 : 0);
