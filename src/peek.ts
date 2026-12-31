/** Początek notatki po najechaniu na wikilink. */
import { syntaxTree } from "@codemirror/language";
import { hoverTooltip } from "@codemirror/view";
import { api } from "./api";
import { docPath, guardLinks, isDark, notesRoot, openLink } from "./live";
import { renderInto } from "./render";
import { isImage } from "./text";
import { h } from "./ui";

const MAX = 1200;
/** Pierwsze akapity, bez metadanych i bez urwanego w połowie wiersza. */
export function beginning(text: string) {
  const s = text.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, "").trimStart();
  if (s.length <= MAX) return s;
  const cut = s.lastIndexOf("\n", MAX);
  const part = s.slice(0, cut > MAX / 3 ? cut : MAX);
  // Urwany blok kodu objąłby wielokropek.
  return `${part}${(part.match(/^ {0,3}```/gm)?.length ?? 0) % 2 ? "\n```" : ""}\n\n…`;
}

export const peek = hoverTooltip(
  async (view, pos, side) => {
    const { state } = view;
    const n = syntaxTree(state).resolveInner(pos, side);
    const doc = state.facet(docPath);
    if (n.name !== "WikiLink" || !doc) return null;
    const target = state.sliceDoc(n.from + 2, n.to - 2).split("|")[0].trim();
    if (!target || target.startsWith("#") || isImage(target)) return null;
    const note = await api.embed(state.facet(notesRoot)(), doc, target).catch(() => null);
    if (!note?.text.trim()) return null;
    const box = h("div");
    await renderInto(box, beginning(note.text), note.path, { dark: isDark(), flat: true }).catch(() => box.replaceChildren());
    if (!box.childNodes.length) return null;
    return {
      pos: n.from,
      end: n.to,
      above: true,
      create: () => {
        const dom = h("div", { class: "peek preview" }, h("p", { class: "peek-title" }, note.title), box);
        // Linki względne liczyłyby się tu od niewłaściwego pliku, więc klik otwiera całą notatkę.
        guardLinks(dom, () => state.facet(openLink)(target, true));
        return { dom };
      },
    };
  },
  { hoverTime: 500, hideOnChange: true },
);
