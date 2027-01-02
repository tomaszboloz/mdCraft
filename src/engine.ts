/** Wątek dla Graphviz i PlantUML. Diagram z nieskończoną pętlą zatrzymuje tylko ten wątek, a nie okno. */
import type { Job, Reply } from "./diagrams";
import { installDom } from "./fakedom";

async function graphviz(code: string, dark: boolean) {
  const viz = await (await import("@viz-js/viz")).instance();
  const ink = dark ? "#dfe7e5" : "#17211f";
  const text = { color: ink, fontcolor: ink, fontname: "sans-serif" };
  const r = viz.render(code, { format: "svg", graphAttributes: { bgcolor: "transparent", ...text }, nodeAttributes: text, edgeAttributes: text });
  if (r.status !== "success") throw new Error(r.errors[0]?.message ?? "Graphviz");
  return r.output;
}

async function plantuml(code: string, dark: boolean) {
  const [core, viz] = await Promise.all([import("@plantuml/core"), import("@viz-js/viz")]);
  installDom();
  // Zewnętrzne biblioteki byłyby pobierane z sieci, więc każda prośba o nie kończy się odmową.
  const no = (name: string, _: unknown, fail: (why: string) => void) => fail(`${name}: brak dostępu / not available`);
  Object.assign(globalThis, { PLANTUML_VIZ: viz, PLANTUML_STDLIB_LOADER: no });
  if (/^\s*!theme\b/m.test(code)) await import("@plantuml/core/themes.js");
  const src = /^\s*@start/m.test(code) ? code : `@startuml\n${code}\n@enduml`;
  return new Promise<string>((ok, no) => core.renderToString(src.trim().split("\n"), ok, (e) => no(new Error(String(e))), { dark }));
}

// Po kolei, bo PlantUML trzyma stan w jednym miejscu.
let line: Promise<unknown> = Promise.resolve();
addEventListener("message", ({ data, origin }: MessageEvent<Job>) => {
  // Wiadomość od okna, które uruchomiło ten wątek, nie ma adresu nadawcy.
  if (origin !== "" && origin !== location.origin) return;
  line = line.then(async () => {
    let r: Reply;
    try {
      r = { svg: await { graphviz, plantuml }[data.kind](data.code, data.dark) };
    } catch (e) {
      r = { error: String((e as Error)?.message ?? e) };
    }
    (postMessage as (m: Reply) => void)(r);
  });
});
