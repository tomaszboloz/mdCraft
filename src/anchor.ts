/** Oznaczenie ` ^id` bloku pod kursorem, do którego prowadzi `[[Notatka#^id]]`. */
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { EditorView } from "@codemirror/view";
import { frontmatterTo } from "./live";
import { BLOCK_ID, outline } from "./text";

/** Zwraca część linku po krzyżyku. W razie potrzeby dopisuje oznaczenie. Null, gdy kursor nie stoi w treści. */
export function anchorHere(view: EditorView): string | null {
  const { state } = view;
  const { doc } = state;
  const here = doc.lineAt(state.selection.main.head);
  if (!here.text.trim() || here.from <= frontmatterTo(state)) return null;
  const tree = ensureSyntaxTree(state, here.to, 1000) ?? syntaxTree(state);
  let n = tree.resolveInner(here.from + here.text.search(/\S/), 1);
  for (; n.parent?.parent; n = n.parent) if (/^(Paragraph|Task|Table|FencedCode|CodeBlock|HTMLBlock|\w+Heading\d)$/.test(n.name)) break;
  if (/Heading\d$/.test(n.name)) return outline(doc.sliceString(n.from, n.to).split("\n"))[0]?.text.replace(/[[\]|#]/g, "").trim() || null;
  const last = doc.lineAt(n.to);
  const old = BLOCK_ID.exec(last.text);
  if (old) return `^${old[2]}`;
  const id = crypto.randomUUID().slice(0, 6);
  const only = n.firstChild && n.firstChild.from === n.from && n.firstChild.to === n.to;
  if (/^(Paragraph|Task)$/.test(n.name) && !only) {
    if (!state.readOnly) view.dispatch({ changes: { from: last.from + last.text.trimEnd().length, insert: ` ^${id}` }, userEvent: "input" });
  } else {
    // Tabela, kod, wzór i obraz nie zniosą dopisku w ostatniej linii, więc oznaczenie staje pod nimi.
    for (let i = last.number + 1; i <= Math.min(doc.lines, last.number + 3); i++) {
      const text = doc.line(i).text;
      const m = BLOCK_ID.exec(text);
      if (m && !text.slice(0, m.index).trim()) return `^${m[2]}`;
      if (text.trim()) break;
    }
    if (!state.readOnly) view.dispatch({ changes: { from: last.to, insert: `\n\n^${id}` }, userEvent: "input" });
  }
  return state.readOnly ? null : `^${id}`;
}
