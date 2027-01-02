/** PlantUML, Graphviz i D2. Silniki są częścią programu, działają bez internetu i ładują się dopiero przy użyciu. */
import { t } from "./i18n";

const KINDS = { mermaid: "mermaid", plantuml: "plantuml", puml: "plantuml", dot: "graphviz", graphviz: "graphviz", gv: "graphviz", d2: "d2" } as const;
export type Kind = (typeof KINDS)[keyof typeof KINDS];
/** Rodzaj diagramu z opisu bloku kodu albo `undefined` dla zwykłego kodu. */
export const diagramKind = (info: string): Kind | undefined => {
  const k = info.trim().toLowerCase();
  return Object.hasOwn(KINDS, k) ? KINDS[k as keyof typeof KINDS] : undefined;
};
export const DIAGRAM_CODE = Object.keys(KINDS).map((k) => `pre > code.language-${k}`).join(", ");

const MAX_CODE = 50_000;
const TIMEOUT = 15_000;

/** Rysunek jako obraz: w znaczniku <img> SVG nie uruchomi skryptu, nie pobierze nic z sieci i nie zmieni stylów okna. */
export function svgImage(svg: string) {
  const at = svg.search(/<svg[\s>]/);
  const end = svg.indexOf(">", at);
  if (at < 0 || end < 0) throw new Error("SVG");
  let root = svg.slice(at, end);
  const size = (name: string) => parseFloat(new RegExp(`\\s${name}="([\\d.]+)(?:px|pt)?"`).exec(root)?.[1] ?? "");
  const box = /\sviewBox="([^"]+)"/.exec(root)?.[1].trim().split(/[\s,]+/).map(Number) ?? [];
  const width = size("width") || box[2] || 600;
  const height = size("height") || box[3] || 400;
  if (!/\swidth="[\d.]/.test(root)) root = `${root.replace(/\s(width|height)="[^"]*"/g, "")} width="${width}" height="${height}"`;
  return { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(root + svg.slice(end))}`, width: Math.ceil(width), height: Math.ceil(height) };
}

export interface Job {
  kind: "graphviz" | "plantuml";
  code: string;
  dark: boolean;
}
export type Reply = { svg: string } | { error: string };

/** Czeka na `work`, ale nie dłużej niż limit. Po jego upływie `stop` zamyka zajęty wątek. */
async function limited<T>(work: Promise<T>, stop: () => void): Promise<T> {
  let timer = 0;
  const late = new Promise<never>((_, no) => {
    timer = window.setTimeout(() => {
      stop();
      no(new Error(t("Rysowanie trwało za długo", "Drawing took too long")));
    }, TIMEOUT);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

let worker: Worker | undefined;
function inWorker(job: Job) {
  const w = (worker ??= new Worker(new URL("./engine.ts", import.meta.url), { type: "module" }));
  const stop = () => {
    w.terminate();
    if (worker === w) worker = undefined;
  };
  const work = new Promise<string>((ok, no) => {
    w.onmessage = ({ data }: MessageEvent<Reply>) => ("svg" in data ? ok(data.svg) : no(new Error(data.error)));
    w.onerror = (e) => {
      stop();
      no(new Error(e.message || job.kind));
    };
    w.postMessage(job);
  });
  return limited(work, stop);
}

let engine: Promise<import("@d2lang/d2").D2> | undefined;
async function inD2({ code, dark }: { code: string; dark: boolean }) {
  const mine = (engine ??= Promise.all([import("@d2lang/d2"), import("@d2lang/d2/worker?url")]).then(([m, w]) => new m.D2({ workerURL: new URL(w.default, location.href) })));
  const work = mine.then((e) => e.renderSVG(code, { themeID: dark ? 200 : 0, pad: 16, noXMLTag: true }));
  return limited(work, () => {
    // Następny diagram dostanie nowy wątek.
    if (engine === mine) engine = undefined;
    void mine.then((e) => e.dispose());
  });
}

/** Jeden diagram naraz, aby limit czasu liczył się od rozpoczęcia pracy, a nie od czekania w kolejce. */
let line: Promise<unknown> = Promise.resolve();
function draw(kind: Exclude<Kind, "mermaid">, code: string, dark: boolean, alive: () => boolean) {
  const next = line.then(() => (!alive() ? Promise.reject(GONE) : kind === "d2" ? inD2({ code, dark }) : inWorker({ kind, code, dark })));
  line = next.catch(() => {});
  return next;
}

/** D2 zgłasza błędy jako listę w JSON. */
export function errorLine(e: unknown) {
  const s = String((e as Error)?.message ?? e);
  return (/"errmsg":"((?:[^"\\]|\\.)*)"/.exec(s)?.[1] ?? s).split("\n")[0].slice(0, 300);
}

const GONE = new Error("gone");
const cache = new Map<string, ReturnType<typeof svgImage>>();
/** Błędy też się pamięta, ale krótko: limit czasu mógł minąć tylko dlatego, że komputer był zajęty. */
const failed = new Map<string, { why: string; until: number }>();
/** `alive`: czy ktoś jeszcze czeka na ten rysunek. */
export async function drawDiagram(el: HTMLElement, kind: Exclude<Kind, "mermaid">, code: string, dark: boolean, alive = () => true) {
  const key = `${kind}|${dark}|${code}`;
  let pic = cache.get(key);
  if (!pic) {
    try {
      const old = failed.get(key);
      if (old && old.until > Date.now()) throw new Error(old.why);
      if (code.length > MAX_CODE) throw new Error(t("Diagram jest za długi", "The diagram is too long"));
      pic = svgImage(await draw(kind, code, dark, alive));
      if (cache.size > 60) cache.clear();
      cache.set(key, pic);
    } catch (e) {
      if (e === GONE) return;
      if (failed.size > 200) failed.clear();
      if (!((failed.get(key)?.until ?? 0) > Date.now())) failed.set(key, { why: errorLine(e), until: Date.now() + 60_000 });
      el.classList.add("render-error");
      el.textContent = `${t("Błąd diagramu", "Diagram error")}: ${errorLine(e)}`;
      return;
    }
  }
  const img = document.createElement("img");
  Object.assign(img, pic);
  img.alt = `${t("Diagram", "Diagram")} ${kind}`;
  el.replaceChildren(img);
}
