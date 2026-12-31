/** Gramatyka i styl z lokalnego LanguageTool. Tekst nie opuszcza komputera. */
import { ensureSyntaxTree } from "@codemirror/language";
import { type Diagnostic, setDiagnostics } from "@codemirror/lint";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { api } from "./api";
import { getLang } from "./i18n";
import { frontmatterTo } from "./live";

type Note = { text: string } | { markup: string; interpretAs?: string };
export const MAX_GRAMMAR = 300_000;
const WHOLE = /^(FencedCode|CodeBlock|HTMLBlock|CommentBlock|InlineCode|InlineMath|BlockMath|Autolink|URL|HTMLTag|Comment|LinkTitle|LinkLabel|CodeInfo|LinkReference|Image|WikiLink|Hashtag|Citation|TaskMarker|HorizontalRule|TableDelimiter)$|Mark$/;
const WORD = /^(InlineCode|InlineMath|WikiLink|Hashtag|Autolink|URL)$/;
const BLOCK = /^(FencedCode|CodeBlock|HTMLBlock|BlockMath|HorizontalRule)$/;

/** Dzieli dokument na tekst i znaczniki, żeby LanguageTool nie sprawdzał składni Markdown. */
export function annotate(state: EditorState): Note[] {
  const out: Note[] = [];
  let at = 0;
  const skip = (from: number, to: number, as?: string) => {
    if (from < at || to <= from) return;
    if (from > at) out.push({ text: state.sliceDoc(at, from) });
    out.push({ markup: state.sliceDoc(from, to), ...(as ? { interpretAs: as } : {}) });
    at = to;
  };
  const meta = frontmatterTo(state);
  if (meta > 0) skip(0, meta, "\n\n");
  ensureSyntaxTree(state, state.doc.length, 3000)?.iterate({
    enter(n) {
      if (n.from < at && n.to <= at) return false;
      if (!WHOLE.test(n.name)) return;
      // Adres w linku znika razem z nawiasami, samodzielny liczy się jako słowo.
      const word = WORD.test(n.name) && n.node.parent?.name !== "Link";
      skip(n.from, n.to, BLOCK.test(n.name) ? "\n\n" : word ? "X" : undefined);
      return false;
    },
  });
  if (at < state.doc.length) out.push({ text: state.sliceDoc(at) });
  return out;
}

export async function checkGrammar(view: EditorView, port: number) {
  const { state } = view;
  const lang = state.doc.length > 200 ? "auto" : { pl: "pl-PL", en: "en-US" }[getLang()];
  const found = await api.checkGrammar(port, lang, JSON.stringify({ annotation: annotate(state) }));
  if (view.state.doc !== state.doc) return null;
  const list = found.map(
    (p): Diagnostic => ({
      from: p.offset,
      to: Math.min(p.offset + p.length, state.doc.length),
      severity: "warning",
      message: p.message,
      actions: p.replacements.map((r) => ({
        name: r.value || "∅",
        apply: (v, from, to) => v.dispatch({ changes: { from, to, insert: r.value }, userEvent: "input" }),
      })),
    }),
  );
  view.dispatch(setDiagnostics(state, list));
  return list.length;
}

export const clearGrammar = (view: EditorView) => view.dispatch(setDiagnostics(view.state, []));
