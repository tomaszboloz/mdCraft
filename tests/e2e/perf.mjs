// Pomiar pracy na dużym pliku: node tests/e2e/perf.mjs [chromium|webkit] [MB]
import { readFileSync } from "node:fs";
import * as pw from "playwright";
import { preview } from "vite";

const engine = process.argv[2] ?? "webkit";
const mb = +(process.argv[3] ?? 10);
const server = await preview({ preview: { port: 0 }, logLevel: "error" });
const browser = await pw[engine].launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
const part = "## Rozdział\n\nAkapit z **pogrubieniem**, `kodem` i [linkiem](https://example.com).\n\n- punkt\n- [ ] zadanie\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n";
await page.addInitScript(`window.__seed={"/w/duzy.md":${JSON.stringify(part)}.repeat(${Math.round((mb * 1e6) / part.length)}),"/w/maly.md":"# a"};window.__files=["/w/maly.md"];`);
await page.addInitScript(readFileSync(new URL("./mock.js", import.meta.url), "utf8"));
let t = performance.now();
await page.goto(server.resolvedUrls.local[0]);
await page.waitForSelector("body.ready .cm-content");
const start = performance.now() - t;
const open = await page.evaluate(async () => {
  const t = performance.now();
  window.__emit("open-files", ["/w/duzy.md"]);
  while (!document.querySelector(".cm-content")?.textContent.includes("Akapit")) await new Promise(requestAnimationFrame);
  return performance.now() - t;
});
const type = async () => {
  await page.locator(".cm-content").focus();
  return page.evaluate(async () => {
    const out = [];
    for (let i = 0; i < 80; i++) {
      const t = performance.now();
      document.execCommand("insertText", false, "x");
      document.querySelector(".cm-content").getBoundingClientRect();
      out.push(performance.now() - t);
      await new Promise((r) => setTimeout(r, 30));
    }
    out.sort((a, b) => a - b);
    return { mediana: +out[40].toFixed(1), p95: +out[75].toFixed(1), max: +out[79].toFixed(1) };
  });
};
const top = await type();
await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End");
await page.waitForTimeout(300);
const bottom = await type();
console.log(JSON.stringify({ engine, mb, start_ms: Math.round(start), otwarcie_ms: Math.round(open), pisanie_poczatek_ms: top, pisanie_koniec_ms: bottom }));
await browser.close();
await server.close();
process.exit(0);
