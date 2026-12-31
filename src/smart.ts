/** Cudzysłowy, myślniki i wielokropek podczas pisania. Backspace zaraz po zamianie przywraca wpisane znaki. */
import { syntaxTree, syntaxTreeAvailable } from "@codemirror/language";
import { type EditorState, type Extension, Prec, StateEffect, StateField } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { frontmatterTo } from "./live";

const BLOCK = new Set(["FencedCode", "CodeBlock", "HTMLBlock", "CommentBlock", "ProcessingInstructionBlock", "LinkReference"]);
const INLINE = new Set(["InlineCode", "InlineMath", "BlockMath", "HTMLTag", "Comment", "ProcessingInstruction", "URL", "Autolink", "LinkTitle", "LinkLabel", "WikiLink", "Embed", "Citation", "Hashtag"]);

/** Kod, wzór, HTML, adres albo metadane: tu tekst zostaje dokładnie taki, jak go wpisano. */
export function verbatimAt(s: EditorState, pos: number, inline = true) {
  const meta = frontmatterTo(s);
  if (pos <= meta) return true;
  // Metadane w trakcie pisania nie mają jeszcze zamknięcia.
  if (meta < 0 && s.doc.line(1).text.trimEnd() === "---" && s.doc.lineAt(pos).number < 30) return true;
  for (let n: SyntaxNode | null = syntaxTree(s).resolveInner(pos, -1); n; n = n.parent)
    if (BLOCK.has(n.name) || (inline && INLINE.has(n.name) && pos > n.from && pos < n.to)) return true;
  return false;
}

/** Niedokończona składnia w linii przed kursorem. Drzewo pokaże ją dopiero po zamknięciu. */
const OPEN = [
  /\]\([^)]*$/, // adres i tytuł linku
  /^\s{0,3}\[[^\]]+\]:/, // definicja linku
  /<[a-z/!?][^>]*$/i, // znacznik HTML
  /<!--(?:(?!-->).)*$/,
  /\[\[[^\]]*$/,
  /\[[^\]]*@[^\]]*$/,
  /\{[^}]*$/,
  /(?:^|[^\\$])\$[^\s$][^$]*$/,
  /(?:[a-z][a-z\d+.-]*:\/\/|www\.)\S*$/i,
];
function proseBefore(before: string) {
  return (before.match(/`/g)?.length ?? 0) % 2 === 0 && !OPEN.some((r) => r.test(before));
}

export interface Swap {
  /** Ile znaków przed kursorem zastąpić. */
  back: number;
  insert: string;
  /** To, co wpisał użytkownik, razem z ostatnim klawiszem. */
  raw: string;
}
/** Zamiana po wpisaniu `key` za tekstem linii `before` albo `null`. */
export function swapFor(before: string, key: string, lang: string): Swap | null {
  if (key === '"') {
    // Znaczniki formatowania nie są treścią: w **"słowo"** pierwszy cudzysłów otwiera, a drugi zamyka.
    const last = before.replace(/[*_~=]+$/, "").at(-1);
    const open = !last || /[\s([{<„“‚‘–—/-]/.test(last);
    return { back: 0, insert: lang === "pl" ? (open ? "„" : "”") : open ? "“" : "”", raw: '"' };
  }
  if (key === "-") {
    // Sama linia, lista, cytat i rozdzielacz tabeli nie mają jeszcze treści.
    if (/^[\s>|:+*–—-]*$/.test(before)) return null;
    if (before.endsWith("–")) return { back: 1, insert: "—", raw: "---" };
    if (/(?:^|[^-])-$/.test(before) && !/<!-$/.test(before) && !/[|:]\s*-$/.test(before)) return { back: 1, insert: "–", raw: "--" };
    return null;
  }
  if (key === "." && /(?:^|[^.])\.\.$/.test(before)) return { back: 2, insert: "…", raw: "..." };
  return null;
}

interface Last {
  from: number;
  to: number;
  raw: string;
}
const setLast = StateEffect.define<Last>();
const last = StateField.define<Last | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setLast)) return e.value;
    return tr.docChanged || tr.selection ? null : v;
  },
});

const KEYS = new Set(['"', "-", "."]);
const type = (lang: string) =>
  EditorView.inputHandler.of((view, from, to, text) => {
    if (!KEYS.has(text) || view.composing || view.state.readOnly) return false;
    const { state } = view;
    const r = state.selection.main;
    if (state.selection.ranges.length > 1 || from !== r.from || to !== r.to) return false;
    const line = state.doc.lineAt(from);
    // W bardzo długiej linii wystarczy końcówka.
    const before = state.sliceDoc(Math.max(line.from, from - 2000), from);
    const s = swapFor(before, text, lang);
    if (!s || !proseBefore(before) || !syntaxTreeAvailable(state, from) || verbatimAt(state, from)) return false;
    if (!r.empty) {
      if (text !== '"') return false;
      const pair = lang === "pl" ? "„”" : "“”";
      view.dispatch({
        changes: [{ from, insert: pair[0] }, { from: to, insert: pair[1] }],
        selection: { anchor: r.anchor + 1, head: r.head + 1 },
        userEvent: "input.type",
        scrollIntoView: true,
      });
      return true;
    }
    const at = from - s.back;
    const end = at + s.insert.length;
    view.dispatch({
      changes: { from: at, to, insert: s.insert },
      selection: { anchor: end },
      effects: setLast.of({ from: at, to: end, raw: s.raw }),
      userEvent: "input.type",
      scrollIntoView: true,
    });
    return true;
  });

export function restoreTyped(view: EditorView) {
  const v = view.state.field(last, false);
  if (!v || !view.state.selection.main.empty || view.state.selection.main.head !== v.to) return false;
  view.dispatch({ changes: { from: v.from, to: v.to, insert: v.raw }, selection: { anchor: v.from + v.raw.length }, userEvent: "input.type" });
  return true;
}

export const smartTyping = (lang: string): Extension => [last, Prec.highest([type(lang), keymap.of([{ key: "Backspace", run: restoreTyped }])])];
