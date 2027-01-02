/** Osadzanie: ![[Notatka]], ![[Notatka#Nagłówek]] i ![[obraz.png|300]]. */
import { isImage, safeDecode } from "./text";

/** Bez ukośnika wstecznego przed wykrzyknikiem, który wyłącza składnię. */
export const EMBED = /(?<!\\)!\[\[([^[\]\n]+)\]\]/g;

export interface Embed {
  raw: string;
  target: string;
  /** Tekst po kresce; dla obrazu liczba oznacza szerokość. */
  label: string;
  image: boolean;
  width: number;
  height: number;
}
export function parseEmbed(raw: string): Embed {
  const [, target, label = ""] = /^!\[\[(.*?)(?:\\?\|(.*))?\]\]$/.exec(raw)!.map((x) => x?.trim());
  // `![[a.png|Podpis|300]]`: rozmiar może stać po podpisie.
  const [, text = "", last = label] = /^(.*?)\\?\|([^|]*)$/.exec(label) ?? [];
  const size = /^\s*(\d{1,4})(?:x(\d{1,4}))?\s*$/.exec(last);
  const image = isImage(target);
  return { raw, target, label: image && size ? text.trim() : label, image, width: image ? +(size?.[1] ?? 0) : 0, height: image ? +(size?.[2] ?? 0) : 0 };
}

// Parser w Ruście nie zna tej składni i gubi wykrzyknik, więc na czas renderowania zastępujemy ją znakami z obszaru prywatnego.
const TOKEN = /(?:\uE000|%EE%80%80)(\d+)(?:\uE001|%EE%80%81)/g;
export function hideEmbeds(text: string): { text: string; list: string[] } {
  const list: string[] = [];
  if (!text.includes("![[")) return { text, list };
  return { text: text.replace(EMBED, (raw) => `\uE000${list.push(raw) - 1}\uE001`), list };
}

const BLOCKS = new Set(["LI", "TD", "TH", "DIV", "BLOCKQUOTE", "DD", "SECTION", "DETAILS", "ARTICLE", "ASIDE"]);

/**
 * Wstawia obrazy i miejsca na notatki. Zwraca puste elementy, które wypełni treść notatek.
 * W kodzie i we wzorach wraca dokładnie to, co wpisał autor.
 */
export function placeEmbeds(root: DocumentFragment, list: string[], flat: boolean, picture: (e: Embed) => HTMLElement): { box: HTMLElement; embed: Embed }[] {
  if (!list.length) return [];
  const restore = (s: string) => s.replace(TOKEN, (m, i) => list[+i] ?? m);
  for (const e of root.querySelectorAll("*"))
    for (const a of [...e.attributes]) if (/\uE000|%EE%80%80/.test(a.value)) e.setAttribute(a.name, restore(a.value));
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let n = w.nextNode(); n; n = w.nextNode()) if (n.nodeValue!.includes("\uE000")) nodes.push(n as Text);
  const out: { box: HTMLElement; embed: Embed }[] = [];
  for (const n of nodes) {
    const s = n.nodeValue!;
    if (n.parentElement?.closest("code, pre, [data-math-style]")) {
      n.nodeValue = restore(s);
      continue;
    }
    const kids: (Node | string)[] = [];
    const boxes: HTMLElement[] = [];
    let at = 0;
    const parent = n.parentElement;
    const block = !parent || parent.tagName === "P" || BLOCKS.has(parent.tagName);
    for (const m of s.matchAll(TOKEN)) {
      const raw = list[+m[1]];
      if (!raw) continue;
      kids.push(s.slice(at, m.index));
      at = m.index + m[0].length;
      const embed = parseEmbed(raw);
      if (embed.image) kids.push(picture(embed));
      else if (flat || !block) {
        const a = document.createElement("a");
        a.setAttribute("href", encodeURI(embed.target));
        a.dataset.wikilink = "true";
        a.textContent = embed.label || embed.target;
        kids.push(a);
      } else {
        const box = document.createElement("div");
        box.className = "embed";
        const pos = parent?.closest<HTMLElement>("[data-sourcepos]")?.dataset.sourcepos;
        if (pos) box.dataset.sourcepos = pos;
        kids.push(box);
        boxes.push(box);
        out.push({ box, embed });
      }
    }
    n.replaceWith(...kids, s.slice(at));
    for (const box of boxes) lift(box);
  }
  return out;
}

const blank = (e: Element) => !e.textContent!.trim() && !e.querySelector("img, input, .embed");
/** Blok nie może leżeć w akapicie, więc akapit dzieli się na część przed nim i po nim. */
function lift(box: HTMLElement) {
  const p = box.parentElement;
  if (p?.tagName !== "P") return;
  const before = p.cloneNode(false) as HTMLElement;
  while (p.firstChild !== box) before.append(p.firstChild!);
  p.before(before, box);
  if (blank(before)) before.remove();
  if (blank(p)) p.remove();
}

/** Nadaje identyfikatorom przedrostek, aby treść kilku plików nie miała takich samych. Zwraca linki #, które prowadzą poza ten fragment. */
export function scopeIds(root: DocumentFragment, prefix: string): HTMLAnchorElement[] {
  const ids = new Set<string>();
  for (const e of root.querySelectorAll("[id]")) {
    ids.add(e.id);
    e.id = prefix + e.id;
  }
  return [...root.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')].filter((a) => {
    const id = safeDecode(a.getAttribute("href")!.slice(1));
    if (ids.has(id)) a.setAttribute("href", `#${encodeURIComponent(prefix + id)}`);
    return !ids.has(id);
  });
}
