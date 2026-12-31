/** Widok „na żywo”: znaczniki znikają, gdy kursor jest gdzie indziej. Treść pliku pozostaje nietknięta. */
import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Extension, Facet, type Range, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import type { SyntaxNode, SyntaxNodeRef } from "@lezer/common";
import { imageUrl } from "./api";
import { type Bib, formatCitation } from "./cite";
import { t } from "./i18n";
import { isRemote, localPath, mayLoad, renderMath, renderMermaid } from "./render";
import { frontmatterEnd, headingNumbers, parseTable, splitRow } from "./text";

export const docPath = Facet.define<string | null, string | null>({ combine: (v) => v[0] ?? null });
export const numbering = Facet.define<boolean, boolean>({ combine: (v) => v[0] ?? false });
export const setBib = StateEffect.define<Bib>();
export const bibField = StateField.define<Bib>({
  create: () => new Map(),
  update: (v, tr) => tr.effects.reduce((x, e) => (e.is(setBib) ? e.value : x), v),
});
const isDark = () => document.documentElement.dataset.theme === "dark";
const MAX_BLOCK_DOC = 1_500_000;

const touches = (s: EditorState, from: number, to: number) =>
  s.selection.ranges.some((r) => r.from <= to && r.to >= from);

export const frontmatterTo = (s: EditorState) => {
  const n = frontmatterEnd(s.doc.iterLines());
  return n ? s.doc.line(n).to : -1;
};

class Bullet extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const e = document.createElement("span");
    e.className = "lv-bullet";
    e.textContent = "•";
    return e;
  }
}

class Rule extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const e = document.createElement("span");
    e.className = "lv-rule";
    return e;
  }
}

/** Zwykły tekst w miejscu składni: numer nagłówka albo cytowanie. */
class Label extends WidgetType {
  constructor(
    readonly text: string,
    readonly cls: string,
  ) {
    super();
  }
  eq(o: Label) {
    return o.text === this.text;
  }
  toDOM() {
    const e = document.createElement("span");
    e.className = this.cls;
    e.textContent = this.text;
    return e;
  }
  ignoreEvent() {
    return false;
  }
}

class Checkbox extends WidgetType {
  constructor(readonly on: boolean) {
    super();
  }
  eq(o: Checkbox) {
    return o.on === this.on;
  }
  toDOM(view: EditorView) {
    const e = document.createElement("input");
    e.type = "checkbox";
    e.checked = this.on;
    e.className = "lv-check";
    e.setAttribute("aria-label", t("Zadanie", "Task"));
    e.onmousedown = (ev) => ev.preventDefault();
    e.onclick = (ev) => {
      ev.preventDefault();
      if (view.state.readOnly) return;
      const at = view.posAtDOM(e);
      view.dispatch({ changes: { from: at + 1, to: at + 2, insert: this.on ? " " : "x" }, userEvent: "input" });
    };
    return e;
  }
  ignoreEvent() {
    return true;
  }
}

class Picture extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
    readonly doc: string | null,
  ) {
    super();
  }
  eq(o: Picture) {
    return o.src === this.src && o.alt === this.alt && o.doc === this.doc;
  }
  toDOM(view: EditorView) {
    const img = document.createElement("img");
    img.className = "lv-image";
    img.alt = this.alt;
    img.onload = () => view.requestMeasure();
    img.onerror = () => img.classList.add("missing");
    const path = isRemote(this.src) ? null : localPath(this.src, this.doc);
    if (path)
      imageUrl(path).then(
        (u) => (img.src = u),
        () => img.classList.add("missing"),
      );
    else if (isRemote(this.src) && mayLoad(this.src)) img.src = this.src;
    else img.classList.add("missing");
    return img;
  }
  ignoreEvent() {
    return false;
  }
}

class MathView extends WidgetType {
  constructor(
    readonly tex: string,
    readonly block: boolean,
  ) {
    super();
  }
  eq(o: MathView) {
    return o.tex === this.tex && o.block === this.block;
  }
  toDOM(view: EditorView) {
    const e = document.createElement(this.block ? "div" : "span");
    e.className = this.block ? "lv-math-block" : "lv-math";
    e.textContent = this.tex;
    renderMath(e, this.tex, this.block).then(() => view.requestMeasure());
    return e;
  }
  ignoreEvent() {
    return false;
  }
}

class Diagram extends WidgetType {
  constructor(
    readonly code: string,
    readonly dark: boolean,
  ) {
    super();
  }
  eq(o: Diagram) {
    return o.code === this.code && o.dark === this.dark;
  }
  toDOM(view: EditorView) {
    const e = document.createElement("div");
    e.className = "mermaid-box";
    e.textContent = "…";
    renderMermaid(e, this.code, this.dark).then(() => view.requestMeasure());
    return e;
  }
  ignoreEvent() {
    return false;
  }
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
/** Formatowanie w komórce. Tekst jest najpierw kodowany, więc HTML z pliku nie zadziała. */
export const cellHtml = (s: string) => {
  const code: string[] = [];
  return esc(s.replace(/\\\|/g, "|"))
    .replace(/`([^`]+)`/g, (_, c) => `\u0000${code.push(c) - 1}\u0000`)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '<span class="tok-link">$1</span>')
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '<span class="tok-link">$1</span>')
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>")
    .replace(/~~(.+?)~~/g, "<s>$1</s>")
    .replace(/==(.+?)==/g, "<mark>$1</mark>")
    .replace(/&#60;br ?\/?&#62;/g, "<br>")
    .replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${code[+i]}</code>`);
};

class TableView extends WidgetType {
  constructor(readonly src: string) {
    super();
  }
  eq(o: TableView) {
    return o.src === this.src;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("div");
    box.className = "lv-table";
    const data = parseTable(this.src)!;
    const table = box.appendChild(document.createElement("table"));
    let offset = 0;
    this.src.split("\n").forEach((line, i) => {
      if (i !== 1) {
        const tr = table.appendChild(document.createElement("tr"));
        const cells = splitRow(line);
        data.align.forEach((a, c) => {
          const td = tr.appendChild(document.createElement(i ? "td" : "th"));
          td.innerHTML = cellHtml(cells[c]?.text ?? "");
          if (a) td.style.textAlign = a;
          td.dataset.at = String(offset + (cells[c]?.to ?? line.length));
        });
      }
      offset += line.length + 1;
    });
    box.onmousedown = (e) => {
      const at = (e.target as HTMLElement).closest<HTMLElement>("[data-at]")?.dataset.at;
      if (e.button || !at) return;
      e.preventDefault();
      view.dispatch({ selection: { anchor: view.posAtDOM(box) + +at } });
      view.focus();
    };
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

// Bloki wielowierszowe muszą pochodzić ze stanu, nie z wtyczki widoku.

interface Block {
  from: number;
  to: number;
  widget: WidgetType;
}

function collectBlocks(s: EditorState): Block[] {
  if (s.doc.length > MAX_BLOCK_DOC) return [];
  const out: Block[] = [];
  const skip = frontmatterTo(s);
  for (let n: SyntaxNode | null = syntaxTree(s).topNode.firstChild; n; n = n.nextSibling) {
    if (n.from <= skip) continue;
    if (n.name === "Table") {
      const src = s.sliceDoc(n.from, n.to);
      if (s.doc.lineAt(n.from).from === n.from && parseTable(src))
        out.push({ from: n.from, to: n.to, widget: new TableView(src) });
    } else if (n.name === "FencedCode") {
      const info = n.getChild("CodeInfo");
      if (!info || s.sliceDoc(info.from, info.to).trim() !== "mermaid" || n.getChildren("CodeMark").length < 2) continue;
      const code = n.getChildren("CodeText").map((c) => s.sliceDoc(c.from, c.to)).join("");
      if (code.trim()) out.push({ from: n.from, to: n.to, widget: new Diagram(code, isDark()) });
    } else if (n.name === "Paragraph") {
      const m = n.firstChild;
      if (m?.name === "BlockMath" && m.from === n.from && m.to === n.to)
        out.push({ from: n.from, to: n.to, widget: new MathView(s.sliceDoc(n.from + 2, n.to - 2).trim(), true) });
    }
  }
  return out;
}

const blockDeco = (s: EditorState, blocks: Block[]) =>
  Decoration.set(
    blocks
      .filter((b) => !touches(s, b.from, b.to))
      .map((b) => {
        const from = s.doc.lineAt(b.from).from;
        return Decoration.replace({ widget: b.widget, block: true }).range(from, s.doc.lineAt(b.to).to);
      }),
  );

const numbers = StateField.define<DecorationSet>({
  create: numberDeco,
  update: (v, tr) =>
    tr.docChanged || tr.reconfigured || syntaxTree(tr.state) !== syntaxTree(tr.startState) ? numberDeco(tr.state) : v,
  provide: (f) => EditorView.decorations.from(f),
});

function numberDeco(s: EditorState): DecorationSet {
  if (!s.facet(numbering) || s.doc.length > MAX_BLOCK_DOC) return Decoration.none;
  const heads: { from: number; level: number }[] = [];
  const skip = frontmatterTo(s);
  for (let n = syntaxTree(s).topNode.firstChild; n; n = n.nextSibling) {
    const m = /^(?:ATX|Setext)Heading(\d)$/.exec(n.name);
    if (m && n.from > skip) heads.push({ from: n.from, level: +m[1] });
  }
  const nums = headingNumbers(heads.map((x) => x.level));
  return Decoration.set(
    heads.flatMap((x, i) =>
      nums[i] ? [Decoration.widget({ widget: new Label(nums[i], "hn"), side: -1 }).range(x.from)] : [],
    ),
  );
}

const blocks = StateField.define<{ list: Block[]; deco: DecorationSet }>({
  create(s) {
    const list = collectBlocks(s);
    return { list, deco: blockDeco(s, list) };
  },
  update(v, tr) {
    const fresh = tr.docChanged || tr.reconfigured || syntaxTree(tr.state) !== syntaxTree(tr.startState);
    if (!fresh && !tr.selection) return v;
    const list = fresh ? collectBlocks(tr.state) : v.list;
    return { list, deco: blockDeco(tr.state, list) };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
});

const hide = Decoration.replace({});
const bullet = Decoration.replace({ widget: new Bullet() });
const rule = Decoration.replace({ widget: new Rule() });
const lineClass = new Map<string, Decoration>();
const line = (c: string) => {
  let d = lineClass.get(c);
  if (!d) lineClass.set(c, (d = Decoration.line({ class: c })));
  return d;
};
const alertMark = Decoration.mark({ class: "lv-alert-title" });
const linkMark = Decoration.mark({ class: "tok-link" });
const INLINE_MARKS = new Set(["EmphasisMark", "StrikethroughMark", "HighlightMark"]);

function inlineDeco(view: EditorView, live: boolean) {
  const { state } = view;
  const { doc } = state;
  const out: Range<Decoration>[] = [];
  const skip = frontmatterTo(state);
  const sameLine = (a: number, b: number) => doc.lineAt(a).to >= b;
  const cut = (from: number, to: number, d = hide) => {
    if (from < to && sameLine(from, to)) out.push(d.range(from, to));
  };
  const eachLine = (n: SyntaxNodeRef, lo: number, hi: number, cls: string) => {
    for (let p = Math.max(n.from, lo); p <= Math.min(n.to, hi); ) {
      const l = doc.lineAt(p);
      out.push(line(cls).range(l.from));
      p = l.to + 1;
    }
  };
  for (const { from: lo, to: hi } of view.visibleRanges) {
    if (skip >= lo)
      for (let p = lo; p <= Math.min(skip, hi); ) {
        const l = doc.lineAt(p);
        out.push(line("lv-meta").range(l.from));
        p = l.to + 1;
      }
    syntaxTree(state).iterate({
      from: lo,
      to: hi,
      enter(n) {
        const { name, from, to } = n;
        if (name === "Document") return;
        if (from <= skip) return false;
        const heading = /^(?:ATX|Setext)Heading(\d)$/.exec(name);
        if (heading) return void eachLine(n, lo, hi, `lv-h lv-h${heading[1]}`);
        if (name === "FencedCode" || name === "CodeBlock") return void eachLine(n, lo, hi, "lv-code");
        if (!live) return;
        const parent = n.node.parent;
        if (name === "HeaderMark" && parent?.name.startsWith("ATX")) {
          const l = doc.lineAt(from);
          if (touches(state, l.from, l.to)) return;
          if (from === parent.from) cut(from, Math.min(l.to, to + 1));
          else cut(from - 1, to);
        } else if (INLINE_MARKS.has(name) || (name === "CodeMark" && parent?.name === "InlineCode")) {
          if (parent && !touches(state, parent.from, parent.to)) cut(from, to);
        } else if (name === "Escape") {
          if (!touches(state, from, to)) cut(from, from + 1);
        } else if (name === "Link") {
          if (/^\[!\w+\]$/.test(state.sliceDoc(from, to)) && parent?.parent?.name === "Blockquote") {
            out.push(alertMark.range(from, to));
            if (!touches(state, from, to)) {
              cut(from, from + 2);
              cut(to - 1, to);
            }
            return false;
          }
          if (touches(state, from, to)) return;
          const marks = n.node.getChildren("LinkMark");
          if (marks.length < 2 || !(n.node.getChild("URL") || n.node.getChild("LinkLabel"))) return;
          cut(from, from + 1);
          cut(marks[1].from, to);
        } else if (name === "WikiLink") {
          const bar = state.sliceDoc(from, to).indexOf("|");
          const textFrom = bar < 0 ? from + 2 : from + bar + 1;
          out.push(linkMark.range(textFrom, to - 2));
          if (!touches(state, from, to)) {
            cut(from, textFrom);
            cut(to - 2, to);
          }
        } else if (name === "Citation") {
          const bib = state.field(bibField, false);
          if (!bib?.size || touches(state, from, to)) return;
          const text = formatCitation(state.sliceDoc(from, to), bib).map((p) => p.text).join("");
          cut(from, to, Decoration.replace({ widget: new Label(text, "tok-link") }));
        } else if (name === "Image") {
          const url = n.node.getChild("URL");
          if (!url || touches(state, from, to)) return false;
          const alt = /^!\[([^\]]*)/.exec(state.sliceDoc(from, to))?.[1] ?? "";
          const src = state.sliceDoc(url.from, url.to).replace(/^<|>$/g, "");
          cut(from, to, Decoration.replace({ widget: new Picture(src, alt, state.facet(docPath)) }));
          return false;
        } else if (name === "InlineMath" || name === "BlockMath") {
          if (touches(state, from, to)) return;
          const n = name === "InlineMath" ? 1 : 2;
          cut(from, to, Decoration.replace({ widget: new MathView(state.sliceDoc(from + n, to - n), false) }));
        } else if (name === "ListMark") {
          if (parent?.parent?.name !== "BulletList") return;
          const task = parent.getChild("Task");
          if (task) {
            if (!touches(state, from, task.from + 3)) cut(from, task.from);
          } else if (!touches(state, from, to)) cut(from, to, bullet);
        } else if (name === "TaskMarker") {
          const on = /x/i.test(state.sliceDoc(from, to));
          if (on) out.push(line("lv-done").range(doc.lineAt(from).from));
          if (!touches(state, from, to)) cut(from, to, Decoration.replace({ widget: new Checkbox(on) }));
        } else if (name === "Blockquote") {
          const kind = /^>\s*\[!(\w+)\]/.exec(doc.lineAt(from).text)?.[1].toLowerCase();
          eachLine(n, lo, hi, kind ? `lv-quote lv-alert lv-${kind}` : "lv-quote");
        } else if (name === "QuoteMark") {
          const l = doc.lineAt(from);
          if (!touches(state, l.from, l.to)) cut(from, l.text[to - l.from] === " " ? to + 1 : to);
        } else if (name === "HorizontalRule") {
          if (!touches(state, from, to)) cut(from, to, rule);
        }
      },
    });
  }
  return Decoration.set(out, true);
}

const inline = (live: boolean) =>
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = inlineDeco(view, live);
      }
      update(u: ViewUpdate) {
        if (
          u.docChanged ||
          u.viewportChanged ||
          (live && u.selectionSet) ||
          u.transactions.some((tr) => tr.effects.some((e) => e.is(setBib))) ||
          syntaxTree(u.state) !== syntaxTree(u.startState)
        )
          this.decorations = inlineDeco(u.view, live);
      }
    },
    { decorations: (p) => p.decorations },
  );

export const liveView: Extension = [inline(true), blocks, numbers];
export const sourceView: Extension = inline(false);
