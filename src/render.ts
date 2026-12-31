/** Podgląd HTML: czyszczenie, wzory, diagramy, obrazy. Ciężkie biblioteki ładują się dopiero przy użyciu. */
import DOMPurify from "dompurify";
import { api, imageBlob, imageUrl } from "./api";
import { dirName, isNetworkPath, joinPath, safeDecode } from "./text";
import { t } from "./i18n";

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
export const mayLoad = (src: string) => remoteImages || !/^https?:/i.test(src);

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
  opts: { dark: boolean; embed?: boolean; alive?: () => boolean },
) {
  const html = await api.render(text);
  if (opts.alive && !opts.alive()) return;
  const frag = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    ADD_ATTR: ["data-sourcepos", "data-math-style", "data-wikilink"],
    FORBID_TAGS: ["style", "form", "button", "textarea", "select", "map", "area", "video", "audio", "source"],
    // Style z dokumentu mogłyby zasłonić interfejs fałszywym oknem.
    FORBID_ATTR: ["style", "srcset", "background"],
  }) as DocumentFragment;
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
    jobs.push(renderMermaid(box, code.textContent ?? "", opts.dark));
  }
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

const EXPORT_CSS = `:root{color-scheme:light dark}body{max-width:46rem;margin:3rem auto;padding:0 1.25rem;font:17px/1.65 system-ui,sans-serif}
h1,h2,h3,h4{line-height:1.25;margin:1.8em 0 .6em}img,svg{max-width:100%;height:auto}pre{padding:1rem;overflow:auto;border-radius:8px;background:#8881}
code{font:.9em ui-monospace,Consolas,monospace}table{border-collapse:collapse}th,td{border:1px solid #8886;padding:.4em .8em}
blockquote,.markdown-alert{margin:1em 0;padding:.1em 1em;border-inline-start:3px solid #1b8a74}.markdown-alert-title{font-weight:600}
li:has(>input){list-style:none}@media print{body{margin:0;max-width:none}pre,table,img,svg{break-inside:avoid}h1,h2,h3{break-after:avoid}}`;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export async function standaloneHtml(text: string, title: string, doc: string | null, lang: string) {
  const host = document.createElement("main");
  await renderInto(host, text, doc, { dark: false, embed: true });
  for (const el of host.querySelectorAll("[data-sourcepos]")) el.removeAttribute("data-sourcepos");
  return `<!doctype html>\n<html lang="${lang}">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${esc(title)}</title>\n<style>${EXPORT_CSS}</style>\n</head>\n<body>\n${host.outerHTML}\n</body>\n</html>\n`;
}
