/** Podgląd HTML: czyszczenie, wzory, diagramy, obrazy. Ciężkie biblioteki ładują się dopiero przy użyciu. */
import DOMPurify from "dompurify";
import { api, imageBlob, imageUrl } from "./api";
import { diagramKind, DIAGRAM_CODE, drawDiagram } from "./diagrams";
import { mathDoc, type MathDoc, NO_MATH, onlyRef, prepareMath, refText } from "./math";
import { anchor, BLOCK_ID, dirName, headingNumbers, isNetworkPath, joinPath, safeDecode } from "./text";
import EXPORT_CSS from "./export.css?raw";
import "./dokument.css";
import { citationsIn, citeDom, formatAll, loadSources, type Origin } from "./cite";
import { type Embed, hideEmbeds, placeEmbeds, scopeIds } from "./embed";
import { t } from "./i18n";
import { type Aliases, relativeHref, wikiTarget } from "./paths";
import { TOC_LINE, tocDom } from "./toc";
import { toast } from "./ui";

let katex: Promise<typeof import("katex").default> | undefined;
const loadKatex = () =>
  (katex ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(([k]) => k.default));

export async function renderMath(el: HTMLElement, tex: string, display: boolean, output: "html" | "mathml" = "html", doc: MathDoc = NO_MATH) {
  const f = prepareMath(tex, display, doc);
  // Blok z samymi definicjami makr nie ma czego pokazać.
  if (!f.tex.trim() && tex.trim()) return void el.replaceChildren();
  try {
    const k = await loadKatex();
    // KaTeX dopisuje makra do przekazanego obiektu, więc dostaje kopię.
    const options = { displayMode: display, throwOnError: false, output, macros: { ...doc.macros } };
    if (output === "html") return void k.render(f.no ? `${f.tex}\\tag{${f.no}}` : f.tex, el, options);
    k.render(f.tex, el, options);
    // Pandoc czytałby zapis LaTeX z adnotacji, a nie zna makr z tego dokumentu.
    if (Object.keys(doc.macros).length) for (const a of el.querySelectorAll("annotation")) a.remove();
    if (f.no) {
      const no = document.createElement("span");
      no.className = "eqno";
      no.textContent = ` (${f.no})`;
      el.append(no);
    }
  } catch {
    el.textContent = tex;
  }
}

let seq = 0;
const cache = new Map<string, string>();
export async function renderMermaid(el: HTMLElement, code: string, dark: boolean) {
  // Mermaid pobiera obrazy już podczas rysowania.
  if (!remoteImages && ((code.includes("@{") && /img|\\/i.test(code)) || /<\s*ima?ge?\b|url\s*\(|@import|themeCSS/i.test(code))) {
    el.classList.add("render-error");
    el.textContent = t("Diagram z obrazami jest ukryty, bo obrazy z internetu są wyłączone.", "This diagram has images and is hidden because internet images are off.");
    return;
  }
  const key = `${dark}|${code}`;
  let svg = cache.get(key);
  if (!svg) {
    const id = `diagram-${++seq}`;
    try {
      const { default: m } = await import("mermaid");
      m.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: dark ? "dark" : "neutral",
        fontFamily: "system-ui, sans-serif",
      });
      svg = (await m.render(id, code)).svg;
      if (cache.size > 60) cache.clear();
      cache.set(key, svg);
    } catch (e) {
      document.getElementById(id)?.remove();
      document.getElementById(`d${id}`)?.remove();
      el.classList.add("render-error");
      el.textContent = `${t("Błąd diagramu", "Diagram error")}: ${String((e as Error)?.message ?? e).split("\n")[0]}`;
      return;
    }
  }
  el.innerHTML = svg;
}

export const isRemote = (src: string) => /^(https?:|data:|blob:)/i.test(src);
export function localPath(src: string, doc: string | null) {
  const p = safeDecode(src.split(/[?#]/)[0]).trim();
  return doc && !isNetworkPath(p) ? joinPath(dirName(doc), p) : null;
}

let remoteImages = true;
export const allowRemoteImages = (on: boolean) => (remoteImages = on);
let numbered = false;
export const numberPreview = (on: boolean) => (numbered = on);
let cslStyle = "";
/** Styl CSL dla podglądu i eksportu; pusty napis oznacza wbudowany autor–rok. */
export const citeStyle = (id: string) => (cslStyle = id);
export const mayLoad = (src: string) => remoteImages || !/^https?:/i.test(src);

/** Word i EPUB nie pokazują SVG w każdym programie, więc diagram staje się obrazem PNG. */
async function toPng(box: HTMLElement) {
  const svg = box.querySelector("svg");
  const ready = box.querySelector("img");
  if (!svg && !ready) return;
  const [, , w, h] = ready ? [0, 0, ready.width, ready.height] : (svg!.getAttribute("viewBox") ?? "0 0 800 600").split(/\s+/).map(Number);
  svg?.setAttribute("width", String(w));
  svg?.setAttribute("height", String(h));
  const img = new Image();
  img.src = ready?.src ?? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg!))}`;
  await img.decode();
  const k = Math.min(2, 4000 / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.ceil(w * k);
  c.height = Math.ceil(h * k);
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  const out = document.createElement("img");
  try {
    out.src = c.toDataURL("image/png");
  } catch {
    // WebKit nie oddaje pikseli z SVG, które ma w środku HTML. Zostaje obraz SVG.
    out.src = img.src;
  }
  out.width = Math.round(Math.min(w, 600));
  out.alt = t("Diagram", "Diagram");
  box.replaceChildren(out);
}

function addCopyButton(pre: HTMLElement) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "copy-code";
  b.textContent = t("Kopiuj", "Copy");
  b.setAttribute("aria-label", t("Kopiuj kod", "Copy code"));
  const code = pre.querySelector("code")?.textContent ?? "";
  b.onclick = () =>
    navigator.clipboard.writeText(code.replace(/\n$/, "")).then(
      () => toast(t("Skopiowano kod", "Code copied")),
      (e) => toast(String(e), true),
    );
  const box = document.createElement("div");
  box.className = "code-box";
  if (pre.dataset.sourcepos) box.dataset.sourcepos = pre.dataset.sourcepos;
  pre.replaceWith(box);
  box.append(pre, b);
}

const toDataUrl = (b: Blob) =>
  new Promise<string>((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(r.result as string);
    r.onerror = no;
    r.readAsDataURL(b);
  });

export interface RenderOptions {
  dark: boolean;
  /** Wynik samodzielny: obrazy w treści, wzory w MathML. */
  embed?: boolean;
  images?: boolean;
  copy?: boolean;
  /** Otwarty folder, w którym szukamy osadzanych notatek. */
  root?: string | null;
  /** Krótki podgląd: osadzone notatki zostają linkami, bez cytowań i spisu treści. */
  flat?: boolean;
  alive?: () => boolean;
}

const MAX_DEPTH = 3;
interface Work {
  opts: RenderOptions;
  jobs: Promise<unknown>[];
  origins: Origin[];
  toc: boolean;
  /** Numer kolejnego osadzenia i zapas, który chroni przed dokumentem mnożącym treść. */
  seq: number;
  chars: number;
}

const FORBID_TAGS = ["style", "form", "button", "textarea", "select", "map", "area", "video", "audio", "source"];

/** Oczyszczony HTML jednego pliku razem z osadzonymi notatkami. */
async function build(source: string, doc: string | null, w: Work, stack: string[]): Promise<DocumentFragment> {
  const { text, list } = hideEmbeds(source);
  const frag = DOMPurify.sanitize(await api.render(text), {
    RETURN_DOM_FRAGMENT: true,
    ADD_ATTR: ["data-sourcepos", "data-math-style", "data-wikilink"],
    FORBID_TAGS,
    // Style z dokumentu mogłyby zasłonić interfejs fałszywym oknem.
    FORBID_ATTR: ["style", "srcset", "background"],
  }) as DocumentFragment;
  // Te elementy też pobierają pliki z sieci, a nie przechodzą przez `loadImage`.
  for (const e of frag.querySelectorAll("input[src]")) e.removeAttribute("src");
  for (const e of frag.querySelectorAll("svg, svg *"))
    for (const { name, value } of [...e.attributes]) {
      const link = /^(xlink:)?href$/i.test(name) && e.localName !== "a";
      if (link ? !/^\s*(#|data:image\/)/i.test(value) : /url\s*\(\s*["']?(?!["'#])|\\/i.test(value)) e.removeAttribute(name);
    }
  w.origins.push({ doc, text: source });
  w.toc ||= TOC_LINE.test(source);
  // DOMPurify usuwa identyfikatory takie jak „links” czy „title”, a bez nich nie działa link do nagłówka.
  for (const a of frag.querySelectorAll(":is(h1, h2, h3, h4, h5, h6) > a.anchor")) {
    const id = a.getAttribute("href")?.slice(1);
    if (id && !a.parentElement!.id) a.parentElement!.id = safeDecode(id);
  }
  for (const a of frag.querySelectorAll('a[data-wikilink][href^="#"]')) a.setAttribute("href", `#${encodeURIComponent(anchor(safeDecode(a.getAttribute("href")!.slice(1))))}`);
  blockIds(frag);
  const images = [...frag.querySelectorAll("img")];
  const notes = placeEmbeds(frag, list, !!w.opts.flat, (e) => {
    const img = document.createElement("img");
    img.alt = e.label || e.target;
    if (e.label) img.title = e.label;
    if (e.width) img.width = e.width;
    if (e.height) img.height = e.height;
    loadImage(img, embedSources(e.target), doc, w);
    return img;
  });
  captions(frag);
  for (const img of images) loadImage(img, [img.getAttribute("src") ?? ""], doc, w);
  await Promise.all(notes.map((n) => embedNote(n.box, n.embed, doc, w, stack)));
  return frag;
}

/** Oznaczenie ` ^id` na końcu akapitu staje się jego identyfikatorem, do którego prowadzi `[[Notatka#^id]]`. */
export function blockIds(frag: DocumentFragment) {
  const w = document.createTreeWalker(frag, NodeFilter.SHOW_TEXT);
  const found: Text[] = [];
  for (let n = w.nextNode(); n; n = w.nextNode()) if (n.nodeValue!.includes("^")) found.push(n as Text);
  for (const n of found) {
    const next = n.nextSibling;
    // Koniec akapitu albo punktu, pod którym jest jeszcze zagnieżdżona lista.
    if (next && !(next instanceof Element && /^[UO]L$/.test(next.tagName))) continue;
    const m = BLOCK_ID.exec(n.nodeValue!.trimEnd());
    const block = n.parentElement;
    if (!m || !block?.matches("p, li, td, dd")) continue;
    n.nodeValue = n.nodeValue!.slice(0, m.index);
    let to: Element | null = block.tagName === "P" && block.parentElement?.tagName === "LI" && block === block.parentElement.firstElementChild ? block.parentElement : block;
    if (!block.textContent!.trim() && !block.querySelector("img, input")) {
      to = block.previousElementSibling;
      block.remove();
    }
    if (to && !to.id) to.id = `^${m[2].toLowerCase()}`;
  }
}

/** Obraz z tytułem, sam w akapicie, dostaje podpis: `![opis](plik.png "Podpis")`. */
export function captions(frag: DocumentFragment) {
  for (const img of frag.querySelectorAll<HTMLImageElement>("p > img[title]")) {
    const p = img.parentElement!;
    const alone = [...p.childNodes].every((n) => n === img || (n.nodeType === Node.TEXT_NODE && !n.nodeValue!.trim()));
    if (!alone || !img.title.trim()) continue;
    const fig = document.createElement("figure");
    if (p.dataset.sourcepos) fig.dataset.sourcepos = p.dataset.sourcepos;
    if (p.id) fig.id = p.id;
    const text = document.createElement("figcaption");
    text.textContent = img.title;
    img.removeAttribute("title");
    fig.append(img, text);
    p.replaceWith(fig);
  }
}

/** Obrazy wklejone do mdCraft leżą w `assets/`, a w `![[…]]` podaje się zwykle samą nazwę. */
export const embedSources = (target: string) => {
  const s = encodeURIComponent(target).replaceAll("%2F", "/").replaceAll("%5C", "/");
  return /[\\/]/.test(target) ? [s] : [s, `assets/${s}`];
};

export async function firstImage(paths: string[], load: (p: string) => Promise<string>) {
  let error: unknown = "missing";
  for (const p of paths)
    try {
      return await load(p);
    } catch (e) {
      error = e;
    }
  throw error;
}

function loadImage(img: HTMLImageElement, sources: string[], doc: string | null, w: Work) {
  const [src] = sources;
  if (isRemote(src) && mayLoad(src)) return;
  img.removeAttribute("src");
  const paths = isRemote(src) ? [] : sources.map((s) => localPath(s, doc)).filter((p) => p !== null);
  w.jobs.push(
    firstImage(paths, (p) => (w.opts.embed ? imageBlob(p).then(toDataUrl) : imageUrl(p))).then(
      (u) => (img.src = u),
      () => img.classList.add("missing"),
    ),
  );
}

async function embedNote(box: HTMLElement, { target }: Embed, doc: string | null, w: Work, stack: string[]) {
  const say = (text: string) => {
    box.classList.add("embed-missing");
    box.textContent = `${text}: ${target}`;
  };
  if (!doc) return say(t("Zapisz dokument, aby osadzić notatkę", "Save the document to embed a note"));
  if (stack.length > MAX_DEPTH) return say(t("Zbyt głębokie osadzenie", "Embedded too deeply"));
  const n = ++w.seq;
  if (n > 200) return say(t("Za dużo osadzonych notatek", "Too many embedded notes"));
  let note: Awaited<ReturnType<typeof api.embed>>;
  try {
    note = await api.embed(w.opts.root ?? null, doc, target);
  } catch (e) {
    return say(e === "missing" ? t("Nie ma takiej notatki", "Note not found") : String(e));
  }
  const key = noteKey(note.path, target.split("#").slice(1).join("#"));
  if (stack.includes(key)) return say(t("Notatka osadza samą siebie", "The note embeds itself"));
  if ((w.chars -= note.text.length) < 0) return say(t("Osadzone notatki są za długie", "Embedded notes are too long"));
  const frag = await build(note.text, note.path, w, [...stack, key]);
  for (const a of frag.querySelectorAll("a[href]:not([data-wikilink])")) {
    const path = relativeLink(a.getAttribute("href")!, note.path);
    if (path) a.setAttribute("href", relativeHref(doc, path.file) + path.hash);
  }
  // Link do rozdziału spoza osadzonej części prowadzi do pliku notatki.
  for (const a of scopeIds(frag, `e${n}-`)) a.setAttribute("href", relativeHref(doc, note.path) + a.getAttribute("href")!);
  box.replaceChildren(frag);
}
const noteKey = (path: string, hash = "") => `${path}#${anchor(hash)}`;

/** Pełna ścieżka pliku z linku względnego albo `null` dla adresów, kotwic i ścieżek sieciowych. */
function relativeLink(href: string, from: string) {
  if (!href || /^([a-z][a-z\d+.-]*:|[#?\\/])/i.test(href)) return null;
  const [, file, hash] = /^([^?#]*)(.*)$/s.exec(href)!;
  const path = safeDecode(file);
  return isNetworkPath(path) ? null : { file: joinPath(dirName(from), path), hash };
}

const HEADS = ":is(h1, h2, h3, h4, h5, h6)";
async function compose(host: HTMLElement, opts: RenderOptions, make: (w: Work) => Promise<DocumentFragment>) {
  const w: Work = { opts, jobs: [], origins: [], toc: false, seq: 0, chars: 3_000_000 };
  const frag = await make(w);
  if (opts.alive && !opts.alive()) return;
  if (numbered) {
    const heads = [...frag.querySelectorAll(`:scope > ${HEADS}, :scope > section.part > ${HEADS}`)];
    headingNumbers(heads.map((x) => +x.tagName[1])).forEach((n, i) => {
      const e = document.createElement("span");
      e.className = "hn";
      e.textContent = n;
      if (n) heads[i].prepend(e, " ");
    });
  }
  if (!opts.flat) {
    const src = await loadSources(w.origins);
    if (src.bib.size) citeDom(frag, src.bib, await formatAll(cslStyle ? citationsIn(frag) : [], src, cslStyle));
    if (opts.alive && !opts.alive()) return;
    if (w.toc) tocDom(frag);
  }
  const { jobs } = w;
  const formulas = [...frag.querySelectorAll<HTMLElement>("[data-math-style]")].map((el) => ({ el, tex: el.textContent ?? "", block: el.dataset.mathStyle === "display" }));
  const math = formulas.length ? mathDoc(w.origins.map((o) => o.text), formulas.filter((x) => x.block).map((x) => x.tex)) : NO_MATH;
  const placed = new Set<string>();
  for (const { el, tex, block } of formulas) {
    const ref = block ? null : onlyRef(tex);
    if (ref) {
      const a = document.createElement("a");
      a.href = `#${encodeURIComponent(`eq-${ref.id}`)}`;
      a.textContent = refText(math, ref.eq, ref.id);
      el.replaceWith(math.labels.has(ref.id) ? a : a.textContent);
      continue;
    }
    for (const id of block ? prepareMath(tex, true, math).ids : []) {
      if (placed.has(id)) continue;
      placed.add(id);
      const mark = document.createElement("a");
      mark.id = `eq-${id}`;
      el.before(mark);
    }
    jobs.push(renderMath(el, tex, block, opts.embed ? "mathml" : "html", math));
  }
  for (const code of frag.querySelectorAll<HTMLElement>(DIAGRAM_CODE)) {
    const kind = diagramKind(/language-(\S+)/.exec(code.className)![1])!;
    const box = document.createElement("div");
    box.className = "mermaid-box";
    const pos = code.parentElement!.dataset.sourcepos;
    if (pos) box.dataset.sourcepos = pos;
    code.parentElement!.replaceWith(box);
    const src = code.textContent ?? "";
    const drawn = kind === "mermaid" ? renderMermaid(box, src, opts.dark) : drawDiagram(box, kind, src, opts.dark, opts.alive);
    jobs.push(opts.images ? drawn.then(() => toPng(box)) : drawn);
  }
  if (opts.copy) for (const pre of frag.querySelectorAll<HTMLElement>("pre")) if (pre.querySelector("code")) addCopyButton(pre);
  if (!opts.embed) host.replaceChildren(frag);
  await Promise.all(jobs);
  if (opts.embed) host.replaceChildren(frag);
}

export const renderInto = (host: HTMLElement, text: string, doc: string | null, opts: RenderOptions) =>
  compose(host, opts, (w) => build(text, doc, w, [noteKey(doc ?? "")]));

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

const page = (host: HTMLElement, title: string, lang: string) => {
  for (const el of host.querySelectorAll("[data-sourcepos]")) el.removeAttribute("data-sourcepos");
  return `<!doctype html>\n<html lang="${lang}">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${esc(title)}</title>\n<style>${EXPORT_CSS}</style>\n</head>\n<body>\n${host.outerHTML}\n</body>\n</html>\n`;
};

export async function standaloneHtml(
  text: string,
  title: string,
  doc: string | null,
  lang: string,
  opts: { images?: boolean; root?: string | null; link?: (href: string, wiki: boolean) => string } = {},
) {
  const host = document.createElement("main");
  await renderInto(host, text, doc, { dark: false, embed: true, images: opts.images, root: opts.root });
  if (opts.link)
    for (const a of host.querySelectorAll("a[href]")) a.setAttribute("href", opts.link(a.getAttribute("href")!, a.hasAttribute("data-wikilink")));
  return page(host, title, lang);
}

/** Kilka plików jako jeden dokument. Linki między nimi stają się kotwicami, a pozostałe liczą się od pliku `out`. */
export async function mergedHtml(
  files: { path: string; text: string }[],
  title: string,
  out: string,
  lang: string,
  opts: { images?: boolean; root?: string | null; aliases?: Aliases } = {},
) {
  const host = document.createElement("main");
  await compose(host, { dark: false, embed: true, ...opts }, async (w) => {
    const all = document.createDocumentFragment();
    const paths = files.map((f) => f.path);
    const ids = new Set<string>();
    // Po kolei, aby numery osadzeń i pierwszeństwo bibliografii nie zależały od szybkości dysku.
    const parts: DocumentFragment[] = [];
    for (const [i, f] of files.entries()) {
      const frag = await build(f.text, f.path, w, [noteKey(f.path)]);
      scopeIds(frag, `f${i + 1}-`);
      for (const e of frag.querySelectorAll("[id]")) ids.add(e.id);
      parts.push(frag);
    }
    parts.forEach((frag, i) => {
      for (const a of frag.querySelectorAll("a[href]")) {
        const href = a.getAttribute("href")!;
        const wiki = a.hasAttribute("data-wikilink");
        if (wiki && href.toLowerCase() === "toc") continue;
        const link = relativeLink(href, paths[i]);
        if (!link) continue;
        const to = wiki ? wikiTarget(href.split("#")[0], paths, opts.aliases) : paths.find((p) => p === link.file);
        if (to) {
          const part = `f${paths.indexOf(to) + 1}`;
          const id = `${part}-${anchor(safeDecode(link.hash.slice(1)))}`;
          a.setAttribute("href", `#${encodeURIComponent(link.hash && ids.has(id) ? id : part)}`);
          a.removeAttribute("data-wikilink");
        } else if (wiki) a.replaceWith(...a.childNodes);
        else a.setAttribute("href", relativeHref(out, link.file) + link.hash);
      }
      const part = document.createElement("section");
      part.className = "part";
      part.id = `f${i + 1}`;
      part.append(frag);
      all.append(part);
    });
    return all;
  });
  return page(host, title, lang);
}
