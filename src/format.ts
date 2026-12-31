/** Polecenia formatujące. Każde zmienia tylko zaznaczony fragment. */
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { type ChangeSpec, EditorSelection, type EditorState } from "@codemirror/state";
import type { Command, EditorView } from "@codemirror/view";
import { formatTable, parseTable, splitRow, type Table } from "./text";

/** Drzewo składni gotowe co najmniej do `pos`. Na wolnym komputerze edytor parsuje z opóźnieniem. */
const treeAt = (state: EditorState, pos: number) =>
  ensureSyntaxTree(state, Math.min(pos + 1000, state.doc.length), 500) ?? syntaxTree(state);

const NODE: Record<string, string> = {
  "**": "StrongEmphasis",
  "*": "Emphasis",
  "~~": "Strikethrough",
  "==": "Highlight",
  "`": "InlineCode",
};

export const wrap =
  (m: string): Command =>
  (view) => {
    const { state } = view;
    view.dispatch(
      state.changeByRange((r) => {
        for (let n = treeAt(state, r.to).resolveInner(r.from, r.empty ? 0 : 1); n.parent; n = n.parent) {
          if (n.name !== NODE[m] || n.to < r.to) continue;
          const len = n.firstChild!.to - n.from;
          return {
            changes: [
              { from: n.from, to: n.from + len },
              { from: n.to - len, to: n.to },
            ],
            range: EditorSelection.range(
              Math.max(n.from, r.anchor - len),
              Math.max(n.from, Math.min(r.head - len, n.to - 2 * len)),
            ),
          };
        }
        // Spacje na brzegach zaznaczenia psułyby formatowanie.
        const s = state.sliceDoc(r.from, r.to);
        const from = r.from + (s.length - s.trimStart().length);
        const to = Math.max(from, r.to - (s.length - s.trimEnd().length));
        return {
          changes: [
            { from, insert: m },
            { from: to, insert: m },
          ],
          range: EditorSelection.range(from + m.length, to + m.length),
        };
      }),
      { userEvent: "input", scrollIntoView: true },
    );
    return true;
  };

const PREFIX = /^(\s*)(#{1,6}\s+|>\s?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)?/;

/** Zamienia początek każdej zaznaczonej linii; ponowne użycie go usuwa. */
export const prefix =
  (kind: "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "p" | "bullet" | "ordered" | "task" | "quote"): Command =>
  (view) => {
    const { doc, selection } = view.state;
    const lines = new Set<number>();
    for (const r of selection.ranges)
      for (let n = doc.lineAt(r.from).number; n <= doc.lineAt(r.to).number; n++) lines.add(n);
    const make = (i: number) =>
      kind[0] === "h"
        ? `${"#".repeat(+kind[1])} `
        : { p: "", bullet: "- ", ordered: `${i + 1}. `, task: "- [ ] ", quote: "> " }[kind as "p"]!;
    const same = (p: string) =>
      ({ bullet: /^[-*+]\s+$/, ordered: /^\d+[.)]\s+$/, task: /^[-*+]\s+\[/, quote: /^>/, p: /^$/ })[kind as "p"]?.test(
        p,
      ) ?? p.trim() === make(0).trim();
    const items = [...lines].map((n) => doc.line(n)).filter((l) => l.text.trim() || lines.size === 1);
    const off = items.every((l) => same(PREFIX.exec(l.text)![2] ?? ""));
    const changes: ChangeSpec[] = items.map((l, i) => {
      const m = PREFIX.exec(l.text)!;
      const from = l.from + m[1].length;
      return { from, to: from + (m[2]?.length ?? 0), insert: off ? "" : make(i) };
    });
    const set = view.state.changes(changes);
    view.dispatch({ changes: set, selection: selection.map(set, 1), userEvent: "input", scrollIntoView: true });
    return true;
  };

export const link: Command = (view) => {
  const r = view.state.selection.main;
  const s = view.state.sliceDoc(r.from, r.to);
  const isUrl = /^https?:\/\/\S+$/.test(s);
  const insert = isUrl ? `[](${s})` : `[${s}](https://)`;
  view.dispatch({
    changes: { from: r.from, to: r.to, insert },
    selection: isUrl
      ? { anchor: r.from + 1 }
      : { anchor: r.from + s.length + 3, head: r.from + insert.length - 1 },
    userEvent: "input",
  });
  return true;
};

/** Wstawia blok oddzielony pustymi liniami. Znak ‸ w szablonie wyznacza kursor. */
export function insertBlock(view: EditorView, template: string) {
  const { doc, selection } = view.state;
  const l = doc.lineAt(selection.main.head);
  const empty = !l.text.trim();
  const before = empty ? (l.number > 1 && doc.line(l.number - 1).text.trim() ? "\n" : "") : "\n\n";
  const after = l.number < doc.lines && doc.line(l.number + 1).text.trim() ? "\n" : "";
  const from = empty ? l.from : l.to;
  const at = template.indexOf("‸");
  const text = before + template.replace("‸", "") + after;
  view.dispatch({
    changes: { from, to: l.to, insert: text },
    selection: { anchor: from + before.length + (at < 0 ? template.length : at) },
    userEvent: "input",
    scrollIntoView: true,
  });
  view.focus();
}

// Tabele

export function tableAt(view: EditorView) {
  const { state } = view;
  const pos = state.selection.main.head;
  const l = state.doc.lineAt(pos);
  const tree = treeAt(state, l.to);
  for (const [p, side] of [[pos, -1], [pos, 1], [l.from, 1]] as const)
    for (let n = tree.resolveInner(p, side); n.parent; n = n.parent) {
      if (n.name !== "Table") continue;
      const first = state.doc.lineAt(n.from);
      const data = parseTable(state.sliceDoc(first.from, n.to));
      if (!data) return null;
      const row = l.number - first.number;
      const cells = splitRow(l.text);
      const c = cells.findIndex((c) => pos - l.from <= c.to + 1);
      return { from: first.from, to: n.to, data, row: row < 2 ? 0 : row - 1, col: c < 0 ? cells.length - 1 : c };
    }
  return null;
}

function writeTable(view: EditorView, at: { from: number; to: number }, data: Table, row: number, col: number) {
  const text = formatTable(data);
  const lines = text.split("\n");
  const n = row === 0 ? 0 : row + 1;
  const start = lines.slice(0, n).reduce((s, l) => s + l.length + 1, 0);
  const cell = splitRow(lines[n])[col];
  view.dispatch({
    changes: { from: at.from, to: at.to, insert: text },
    selection: { anchor: at.from + start + cell.from, head: at.from + start + cell.to },
    userEvent: "input",
    scrollIntoView: true,
  });
}

export type TableOp = "format" | "row" | "col" | "delRow" | "delCol" | "left" | "center" | "right";
export const table =
  (op: TableOp): Command =>
  (view) => {
    const at = tableAt(view);
    if (!at) return false;
    let { data, row, col } = at;
    if (op === "row") data.rows.splice(++row, 0, data.align.map(() => ""));
    else if (op === "col") {
      col++;
      data.align.splice(col, 0, "");
      for (const r of data.rows) r.splice(col, 0, "");
    } else if (op === "delRow") {
      if (row === 0) return false;
      data.rows.splice(row, 1);
      row = Math.min(row, data.rows.length - 1);
    } else if (op === "delCol") {
      if (data.align.length < 2) return false;
      data.align.splice(col, 1);
      for (const r of data.rows) r.splice(col, 1);
      col = Math.min(col, data.align.length - 1);
    } else if (op !== "format") data.align[col] = data.align[col] === op ? "" : op;
    writeTable(view, at, data, row, col);
    return true;
  };

export const tableTab =
  (dir: 1 | -1): Command =>
  (view) => {
    const at = tableAt(view);
    if (!at) return false;
    const w = at.data.align.length;
    const i = at.row * w + at.col + dir;
    if (i < 0) return true;
    if (i >= at.data.rows.length * w) at.data.rows.push(at.data.align.map(() => ""));
    writeTable(view, at, at.data, Math.floor(i / w), i % w);
    return true;
  };
