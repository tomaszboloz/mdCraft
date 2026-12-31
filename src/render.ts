/** Podgląd HTML: czyszczenie, wzory, diagramy, obrazy. Ciężkie biblioteki ładują się dopiero przy użyciu. */
import DOMPurify from "dompurify";
import { api, imageBlob, imageUrl } from "./api";
import { dirName, headingNumbers, isNetworkPath, joinPath, safeDecode } from "./text";
import EXPORT_CSS from "./export.css?raw";
import { citeDom, loadBib } from "./cite";
import { t } from "./i18n";
import { toast } from "./ui";

let katex: Promise<typeof import("katex").default> | undefined;
const loadKatex = () =>
  (katex ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(([k]) => k.default));

export async function renderMath(el: HTMLElement, tex: string, display: boolean, output: "html" | "mathml" = "html") {
  try {
    (await loadKatex()).render(tex, el, { displayMode: display, throwOnError: false, output });
  } catch {
    el.textContent = tex;
  }
}

let seq = 0;
const cache = new Map<string, string>();
export async function renderMermaid(el: HTMLElement, code: string, dark: boolean) {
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
export const mayLoad = (src: string) => remoteImages || !/^https?:/i.test(src);

/** Word i EPUB nie pokazują SVG w każdym programie, więc diagram staje się obrazem PNG. */
async function toPng(box: HTMLElement) {
  const svg = box.querySelector("svg");
  if (!svg) return;
  const [, , w, h] = (svg.getAttribute("viewBox") ?? "0 0 800 600").split(/\s+/).map(Number);
  svg.setAttribute("width", String(w));
  svg.setAttribute("height", String(h));
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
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
  out.src = c.toDataURL("image/png");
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

export async function renderInto(
  host: HTMLElement,
  text: string,
  doc: string | null,
  opts: { dark: boolean; embed?: boolean; images?: boolean; copy?: boolean; alive?: () => boolean },
) {
  const [html, bib] = await Promise.all([api.render(text), loadBib(doc, text)]);
  if (opts.alive && !opts.alive()) return;
  const frag = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    ADD_ATTR: ["data-sourcepos", "data-math-style", "data-wikilink"],
    FORBID_TAGS: ["style", "form", "button", "textarea", "select", "map", "area", "video", "audio", "source"],
    // Style z dokumentu mogłyby zasłonić interfejs fałszywym oknem.
    FORBID_ATTR: ["style", "srcset", "background"],
  }) as DocumentFragment;
  if (numbered) {
    const heads = [...frag.querySelectorAll(":scope > :is(h1, h2, h3, h4, h5, h6)")];
    headingNumbers(heads.map((x) => +x.tagName[1])).forEach((n, i) => {
      const e = document.createElement("span");
      e.className = "hn";
      e.textContent = n;
      if (n) heads[i].prepend(e, " ");
    });
  }
  citeDom(frag, bib);
  const jobs: Promise<unknown>[] = [];
  for (const el of frag.querySelectorAll<HTMLElement>("[data-math-style]"))
    jobs.push(
      renderMath(el, el.textContent ?? "", el.dataset.mathStyle === "display", opts.embed ? "mathml" : "html"),
    );
  for (const code of frag.querySelectorAll<HTMLElement>("pre > code.language-mermaid")) {
    const box = document.createElement("div");
    box.className = "mermaid-box";
    const pos = code.parentElement!.dataset.sourcepos;
    if (pos) box.dataset.sourcepos = pos;
    code.parentElement!.replaceWith(box);
    const drawn = renderMermaid(box, code.textContent ?? "", opts.dark);
    jobs.push(opts.images ? drawn.then(() => toPng(box)) : drawn);
  }
  if (opts.copy) for (const pre of frag.querySelectorAll<HTMLElement>("pre")) if (pre.querySelector("code")) addCopyButton(pre);
  for (const img of frag.querySelectorAll("img")) {
    const src = img.getAttribute("src") ?? "";
    if (isRemote(src) && mayLoad(src)) continue;
    const path = isRemote(src) ? null : localPath(src, doc);
    if (!path) {
      img.removeAttribute("src");
      img.classList.add("missing");
      continue;
    }
    img.removeAttribute("src");
    jobs.push(
      (opts.embed ? imageBlob(path).then(toDataUrl) : imageUrl(path)).then(
        (u) => (img.src = u),
        () => img.classList.add("missing"),
      ),
    );
  }
  if (!opts.embed) host.replaceChildren(frag);
  await Promise.all(jobs);
  if (opts.embed) host.replaceChildren(frag);
}


const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export async function standaloneHtml(
  text: string,
  title: string,
  doc: string | null,
  lang: string,
  opts: { images?: boolean; link?: (href: string, wiki: boolean) => string } = {},
) {
  const host = document.createElement("main");
  await renderInto(host, text, doc, { dark: false, embed: true, images: opts.images });
  if (opts.link)
    for (const a of host.querySelectorAll("a[href]")) a.setAttribute("href", opts.link(a.getAttribute("href")!, a.hasAttribute("data-wikilink")));
  for (const el of host.querySelectorAll("[data-sourcepos]")) el.removeAttribute("data-sourcepos");
  return `<!doctype html>\n<html lang="${lang}">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${esc(title)}</title>\n<style>${EXPORT_CSS}</style>\n</head>\n<body>\n${host.outerHTML}\n</body>\n</html>\n`;
}
