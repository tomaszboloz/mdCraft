/** Spis treści: akapit [toc] albo [[toc]] staje się listą linków do nagłówków. */
import { t } from "./i18n";
import { h } from "./ui";

export const TOC = /^\[(?:toc|\[toc\])\]$/i;
export const TOC_LINE = /^[ \t>]*\[(?:toc|\[toc\])\][ \t]*\r?$/im;

export interface TocItem {
  level: number;
  text: string;
  href: string;
}

/** Lista zagnieżdżona według poziomów. Przeskok o kilka poziomów daje jedno wcięcie. */
export function tocList(items: TocItem[], onpick?: (i: number) => void): HTMLElement {
  const nav = h("nav", { class: "toc", "aria-label": t("Spis treści", "Table of contents") });
  if (!items.length) {
    nav.append(h("p", {}, t("Brak nagłówków", "No headings")));
    return nav;
  }
  const stack = [{ level: items[0].level, list: nav.appendChild(h("ul")) }];
  items.forEach((x, i) => {
    while (stack.length > 1 && stack.at(-1)!.level > x.level) stack.pop();
    const top = stack.at(-1)!;
    if (x.level > top.level && top.list.lastElementChild) stack.push({ level: x.level, list: top.list.lastElementChild.appendChild(h("ul")) });
    else top.level = x.level;
    const a = h("a", { href: x.href }, x.text);
    if (onpick)
      a.onclick = (e) => {
        e.preventDefault();
        onpick(i);
      };
    stack.at(-1)!.list.append(h("li", {}, a));
  });
  return nav;
}

/** Podmienia akapity [toc] w gotowym HTML. Osadzona notatka ma spis tylko swoich nagłówków. */
export function tocDom(root: DocumentFragment) {
  for (const p of root.querySelectorAll("p")) {
    const s = p.textContent!.trim();
    const link = p.querySelector("a[data-wikilink]");
    if (!(TOC.test(s) || (link && s.toLowerCase() === "toc" && link.getAttribute("href")?.toLowerCase() === "toc"))) continue;
    if (p.querySelector("code")) continue;
    const own = p.closest(".embed");
    const heads = [...(own ?? root).querySelectorAll("h1, h2, h3, h4, h5, h6")].filter((x) => x.id && x.closest(".embed") === own);
    const nav = tocList(heads.map((x) => ({ level: +x.tagName[1], text: x.textContent!.trim(), href: `#${encodeURIComponent(x.id)}` })));
    if (p.dataset.sourcepos) nav.dataset.sourcepos = p.dataset.sourcepos;
    p.replaceWith(nav);
  }
}
