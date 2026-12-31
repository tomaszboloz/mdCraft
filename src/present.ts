/** Prezentacja z dokumentu. Slajdy dzieli linia ---, a bez niej nagłówki H1 i H2. */
import { getCurrentWindow } from "@tauri-apps/api/window";
import { renderInto } from "./render";
import { t } from "./i18n";
import { safeDecode } from "./text";
import { h, toast } from "./ui";

export function splitSlides(kids: Element[]): Element[][] {
  const rules = kids.some((e) => e.tagName === "HR");
  const out: Element[][] = [[]];
  for (const e of kids) {
    if (rules ? e.tagName === "HR" : /^H[12]$/.test(e.tagName) && out.at(-1)!.length) out.push([]);
    if (e.tagName !== "HR") out.at(-1)!.push(e);
  }
  return out.filter((s) => s.length);
}

export async function present(text: string, doc: string | null, dark: boolean, root: string | null = null) {
  const host = h("div");
  await renderInto(host, text, doc, { dark, root });
  const slides = splitSlides([...host.children]);
  if (!slides.length) return toast(t("Dokument jest pusty.", "The document is empty."), true);
  const win = getCurrentWindow();
  const was = await win.isFullscreen().catch(() => false);
  const stage = h("div", { class: "slide preview" });
  const count = h("div", { class: "slide-no", "aria-live": "polite" });
  const d = h("dialog", { class: "present", "aria-label": t("Prezentacja", "Presentation"), tabindex: "-1" }, stage, count);
  let at = 0;
  const fit = () => {
    let size = Math.min(innerWidth / 26, innerHeight / 15);
    do stage.style.fontSize = `${size}px`;
    while ((stage.scrollHeight > stage.clientHeight || stage.scrollWidth > stage.clientWidth) && (size *= 0.92) > 11);
  };
  const go = (n: number) => {
    at = Math.max(0, Math.min(n, slides.length - 1));
    stage.replaceChildren(h("div", { class: "slide-in" }));
    stage.firstElementChild!.append(...slides[at]);
    count.textContent = `${at + 1} / ${slides.length}`;
    fit();
  };
  d.onkeydown = (e) => {
    if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(e.key)) go(at + 1);
    else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(e.key)) go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(slides.length - 1);
    else return;
    e.preventDefault();
  };
  d.onclick = (e) => {
    e.preventDefault();
    const href = (e.target as Element).closest("a")?.getAttribute("href");
    if (href?.startsWith("#")) {
      const id = safeDecode(href.slice(1));
      const n = slides.findIndex((s) => s.some((x) => x.id === id || [...x.querySelectorAll("[id]")].some((y) => y.id === id)));
      if (n >= 0) return go(n);
    }
    go(at + (e.clientX < innerWidth / 4 ? -1 : 1));
  };
  addEventListener("resize", fit);
  d.onclose = () => {
    removeEventListener("resize", fit);
    d.remove();
    void win.setFullscreen(was).catch(() => {});
  };
  document.body.append(d);
  d.showModal();
  go(0);
  if (!was) void win.setFullscreen(true).catch(() => {});
}
