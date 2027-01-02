/** Widok „na żywo”: znaczniki znikają, gdy kursor jest gdzie indziej. Treść pliku pozostaje nietknięta. */
import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Extension, Facet, type Range, StateEffect, StateField, type Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import type { SyntaxNode, SyntaxNodeRef } from "@lezer/common";
import { imageUrl } from "./api";
import { type Bib, bibFiles, citeNodes, formatAll, formatCitation, type Piece } from "./cite";
import { diagramKind, drawDiagram, type Kind } from "./diagrams";
import { parseEmbed } from "./embed";
import { t } from "./i18n";
import { type MathDoc, mathInText, NO_MATH, prepareMath } from "./math";
import { embedSources, firstImage, isRemote, localPath, mayLoad, renderInto, renderMath, renderMermaid } from "./render";
import { BLOCK_ID, frontmatterEnd, headingNumbers, outline, parseTable, splitRow } from "./text";
import { TOC, type TocItem, tocList } from "./toc";

export const docPath = Facet.define<string | null, string | null>({ combine: (v) => v[0] ?? null });
export const numbering = Facet.define<boolean, boolean>({ combine: (v) => v[0] ?? false });
export const setBib = StateEffect.define<Bib>();
export const bibField = StateField.define<Bib>({
  create: () => new Map(),
  update: (v, tr) => tr.effects.reduce((x, e) => (e.is(setBib) ? e.value : x), v),
});
/** Identyfikator stylu CSL; pusty napis to wbudowany autor–rok. */
export const cslStyle = Facet.define<string, string>({ combine: (v) => v[0] ?? "" });
export const notesRoot = Facet.define<() => string | null, () => string | null>({ combine: (v) => v[0] ?? (() => null) });
type OpenLink = (target: string, wiki: boolean) => void;
export const openLink = Facet.define<OpenLink, OpenLink>({ combine: (v) => v[0] ?? (() => {}) });
export const isDark = () => document.documentElement.dataset.theme === "dark";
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

let pictures = 0;
/** Zmusza obrazy do ponownego wczytania z dysku przy najbliższym rysowaniu. */
export const redrawPictures = () => pictures++;
class Picture extends WidgetType {
  readonly gen = pictures;
  constructor(
    readonly src: string,
    readonly alt: string,
    readonly doc: string | null,
    readonly width = 0,
    readonly height = 0,
    readonly more: string[] = [],
    readonly caption = "",
  ) {
    super();
  }
  eq(o: Picture) {
    return o.src === this.src && o.alt === this.alt && o.doc === this.doc && o.width === this.width && o.height === this.height && o.caption === this.caption && o.gen === this.gen;
  }
  toDOM(view: EditorView) {
    const img = document.createElement("img");
    img.className = "lv-image";
    img.alt = this.alt;
    if (this.width) img.width = this.width;
    if (this.height) img.height = this.height;
    img.onload = () => view.requestMeasure();
    img.onerror = () => img.classList.add("missing");
    const paths = isRemote(this.src) ? [] : [this.src, ...this.more].map((s) => localPath(s, this.doc)).filter((p) => p !== null);
    if (paths.length)
      firstImage(paths, imageUrl).then(
        (u) => (img.src = u),
        () => img.classList.add("missing"),
      );
    else if (isRemote(this.src) && mayLoad(this.src)) img.src = this.src;
    else img.classList.add("missing");
    if (this.caption) {
      const box = document.createElement("span");
      box.className = "lv-figure";
      const text = document.createElement("span");
      text.textContent = this.caption;
      box.append(img, text);
      return box;
    }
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
    readonly math: MathDoc,
  ) {
    super();
  }
  eq(o: MathView) {
    return o.tex === this.tex && o.block === this.block && o.math.sig === this.math.sig;
  }
  toDOM(view: EditorView) {
    const e = document.createElement(this.block ? "div" : "span");
    e.className = this.block ? "lv-math-block" : "lv-math";
    e.textContent = this.tex;
    renderMath(e, this.tex, this.block, "html", this.math).then(() => view.requestMeasure());
    return e;
  }
  ignoreEvent() {
    return false;
  }
}

/** Diagramy usunięte z widoku. Te, które czekają w kolejce, nie są już rysowane. */
const gone = new WeakSet<HTMLElement>();
class Diagram extends WidgetType {
  constructor(
    readonly kind: Kind,
    readonly code: string,
    readonly dark: boolean,
  ) {
    super();
  }
  eq(o: Diagram) {
    return o.kind === this.kind && o.code === this.code && o.dark === this.dark;
  }
  toDOM(view: EditorView) {
    const e = document.createElement("div");
    e.className = "mermaid-box";
    e.textContent = "…";
    (this.kind === "mermaid" ? renderMermaid(e, this.code, this.dark) : drawDiagram(e, this.kind, this.code, this.dark, () => !gone.has(e))).then(() => view.requestMeasure());
    return e;
  }
  destroy(e: HTMLElement) {
    gone.add(e);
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

/** Linki w treści wstawionej do edytora nie mogą zmienić adresu okna, więc otwiera je program. */
export function guardLinks(box: HTMLElement, open: OpenLink) {
  box.onauxclick = (e) => e.preventDefault();
  box.onclick = (e) => {
    const a = (e.target as Element).closest("a");
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute("href") ?? "";
    if (!href.startsWith("#")) return void (href && open(href, a.hasAttribute("data-wikilink")));
    [...box.querySelectorAll("[id]")].find((x) => href === `#${x.id}` || href === `#${encodeURIComponent(x.id)}`)?.scrollIntoView({ block: "nearest" });
  };
}
const inLink = (e: Event) => !!(e.target as Element | null)?.closest?.("a, summary");

const heights = new Map<string, number>();
/** Osadzona notatka. `gen` rośnie po zmianie plików na dysku i wymusza ponowny odczyt. */
class NoteView extends WidgetType {
  constructor(
    readonly src: string,
    readonly doc: string | null,
    readonly dark: boolean,
    readonly gen: number,
  ) {
    super();
  }
  get key() {
    return `${this.doc}|${this.src}`;
  }
  eq(o: NoteView) {
    return o.key === this.key && o.dark === this.dark && o.gen === this.gen;
  }
  get estimatedHeight() {
    return heights.get(this.key) ?? -1;
  }
  toDOM(view: EditorView) {
    const e = document.createElement("div");
    e.className = "lv-embed preview";
    e.style.minHeight = `${heights.get(this.key) ?? 24}px`;
    guardLinks(e, view.state.facet(openLink));
    e.addEventListener("load", () => view.requestMeasure(), true);
    this.fill(e, view);
    return e;
  }
  updateDOM(e: HTMLElement, view: EditorView) {
    if (!e.classList.contains("lv-embed")) return false;
    this.fill(e, view);
    return true;
  }
  fill(e: HTMLElement, view: EditorView) {
    e.dataset.key = `${this.key}|${this.dark}|${this.gen}`;
    const mine = e.dataset.key;
    renderInto(e, this.src, this.doc, { dark: this.dark, root: view.state.facet(notesRoot)(), alive: () => e.dataset.key === mine })
      .catch((x) => (e.textContent = String(x)))
      .then(() => {
        if (e.dataset.key !== mine) return;
        e.style.minHeight = "";
        if (e.isConnected) {
          if (heights.size > 500) heights.clear();
          heights.set(this.key, e.offsetHeight);
        }
        view.requestMeasure();
      });
  }
  ignoreEvent(e: Event) {
    return inLink(e);
  }
}

class TocView extends WidgetType {
  constructor(readonly items: TocItem[]) {
    super();
  }
  eq(o: TocView) {
    return o.items.length === this.items.length && o.items.every((x, i) => x.level === this.items[i].level && x.text === this.items[i].text);
  }
  toDOM(view: EditorView) {
    const nav = tocList(this.items, (i) => {
      // Pozycje liczymy przy kliknięciu, bo tekst mógł się przesunąć.
      const at = headingNodes(view.state)[i]?.from;
      if (at === undefined) return;
      view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "start", yMargin: 24 }) });
      view.focus();
    });
    nav.classList.add("lv-toc");
    return nav;
  }
  ignoreEvent(e: Event) {
    return inLink(e);
  }
}

function headingNodes(s: EditorState) {
  const out: { from: number; to: number; level: number }[] = [];
  const skip = frontmatterTo(s);
  for (let n = syntaxTree(s).topNode.firstChild; n; n = n.nextSibling) {
    const m = /^(?:ATX|Setext)Heading(\d)$/.exec(n.name);
    if (m && n.from > skip) out.push({ from: n.from, to: n.to, level: +m[1] });
  }
  return out;
}
const tocItems = (s: EditorState): TocItem[] =>
  headingNodes(s).map((n) => ({ level: n.level, href: "#", text: outline(s.sliceDoc(n.from, n.to).split("\n"))[0]?.text ?? "" }));

class Cite extends WidgetType {
  readonly key: string;
  constructor(readonly pieces: Piece[]) {
    super();
    this.key = JSON.stringify(pieces);
  }
  eq(o: Cite) {
    return o.key === this.key;
  }
  toDOM() {
    const e = document.createElement("span");
    e.className = "lv-cite";
    for (const x of citeNodes(this.pieces)) e.append(x);
    // Odnośnik do bibliografii działa w podglądzie; tutaj klik ma pokazać składnię.
    for (const a of e.querySelectorAll("a")) a.replaceWith(...a.childNodes);
    return e;
  }
  ignoreEvent() {
    return false;
  }
}

// Bloki wielowierszowe muszą pochodzić ze stanu, nie z wtyczki widoku.

interface Block {
  from: number;
  to: number;
  widget: WidgetType;
}

function collectBlocks(s: EditorState, gen: number, math: MathDoc): Block[] {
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
      if (!info || n.getChildren("CodeMark").length < 2) continue;
      const kind = diagramKind(s.sliceDoc(info.from, info.to));
      if (!kind) continue;
      const code = n.getChildren("CodeText").map((c) => s.sliceDoc(c.from, c.to)).join("");
      if (code.trim()) out.push({ from: n.from, to: n.to, widget: new Diagram(kind, code, isDark()) });
    } else if (n.name === "Paragraph") {
      const m = n.firstChild;
      if (m?.name === "BlockMath" && m.from === n.from && m.to === n.to) {
        const tex = s.sliceDoc(n.from + 2, n.to - 2).trim();
        // Same definicje makr zostają widoczne, bo po narysowaniu zniknęłyby bez śladu.
        if (prepareMath(tex, true, math).tex.trim()) out.push({ from: n.from, to: n.to, widget: new MathView(tex, true, math) });
      } else if (m && m.from === n.from && m.to === n.to) {
        if (m.name === "Embed") {
          const src = s.sliceDoc(n.from, n.to);
          if (!parseEmbed(src).image) out.push({ from: n.from, to: n.to, widget: new NoteView(src, s.facet(docPath), isDark(), gen) });
        } else if ((m.name === "Link" || m.name === "WikiLink") && n.to - n.from < 8 && TOC.test(s.sliceDoc(n.from, n.to)))
          out.push({ from: n.from, to: n.to, widget: new TocView(tocItems(s)) });
      }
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

const mathOf = (s: EditorState) => (s.doc.length > MAX_BLOCK_DOC ? NO_MATH : mathInText(s.doc.toString()));
const blocks = StateField.define<{ list: Block[]; deco: DecorationSet; gen: number; math: MathDoc }>({
  create(s) {
    const math = mathOf(s);
    const list = collectBlocks(s, 0, math);
    return { list, deco: blockDeco(s, list), gen: 0, math };
  },
  update(v, tr) {
    // Bibliografia wraca po każdej zmianie plików w folderze, a wtedy mogła się też zmienić osadzona notatka.
    const disk = tr.effects.some((e) => e.is(setBib));
    const fresh = disk || tr.docChanged || tr.reconfigured || syntaxTree(tr.state) !== syntaxTree(tr.startState);
    if (!fresh && !tr.selection) return v;
    const gen = v.gen + +disk;
    const math = tr.docChanged ? mathOf(tr.state) : v.math;
    const list = fresh ? collectBlocks(tr.state, gen, math) : v.list;
    return { list, deco: blockDeco(tr.state, list), gen, math };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
});

// Cytowania w stylu CSL. Styl numeryczny zależy od całego dokumentu, więc liczymy wszystkie naraz, w przerwie w pisaniu.

interface Cited {
  at: Map<number, { raw: string; pieces: Piece[] | null }>;
  /** Do czasu przeliczenia nowe miejsce dostaje zapis takiego samego cytowania. */
  same: Map<string, Piece[] | null>;
}
const setCited = StateEffect.define<Cited>();
const cited = StateField.define<Cited>({
  create: () => ({ at: new Map(), same: new Map() }),
  update(v, tr: Transaction) {
    for (const e of tr.effects) if (e.is(setCited)) return e.value;
    if (!tr.docChanged || !v.at.size) return v;
    return { at: new Map([...v.at].map(([p, x]) => [tr.changes.mapPos(p, 1), x])), same: v.same };
  },
});

const citeWatch = ViewPlugin.fromClass(
  class {
    timer = 0;
    constructor(readonly view: EditorView) {
      this.plan(0);
    }
    update(u: ViewUpdate) {
      const redo =
        u.docChanged ||
        u.startState.facet(cslStyle) !== u.state.facet(cslStyle) ||
        u.startState.field(bibField, false) !== u.state.field(bibField, false) ||
        syntaxTree(u.state) !== syntaxTree(u.startState);
      if (redo) this.plan(400);
    }
    plan(ms: number) {
      clearTimeout(this.timer);
      const { state } = this.view;
      if (state.facet(cslStyle) && state.doc.length <= MAX_BLOCK_DOC) this.timer = window.setTimeout(() => void this.run(), ms);
    }
    async run() {
      const { state } = this.view;
      const bib = state.field(bibField, false);
      if (!bib?.size) return;
      const list: { from: number; raw: string }[] = [];
      const skip = frontmatterTo(state);
      syntaxTree(state).iterate({
        enter(n) {
          if (n.name === "Citation" && n.from > skip) list.push({ from: n.from, raw: state.sliceDoc(n.from, n.to) });
        },
      });
      const src = { bib, styled: bib, doc: state.facet(docPath), names: bibFiles(state.sliceDoc(0, 20_000)) };
      const out = await formatAll(list.map((x) => x.raw), src, state.facet(cslStyle));
      if (this.timer < 0 || this.view.state.doc !== state.doc || this.view.state.facet(cslStyle) !== state.facet(cslStyle)) return;
      const at: Cited["at"] = new Map();
      const same: Cited["same"] = new Map();
      list.forEach(({ from, raw }, i) => {
        const pieces = out?.cites[i] ?? null;
        at.set(from, { raw, pieces });
        same.set(raw, pieces);
      });
      this.view.dispatch({ effects: setCited.of({ at, same }) });
    }
    destroy() {
      clearTimeout(this.timer);
      this.timer = -1;
    }
  },
);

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
const dimMark = Decoration.mark({ class: "tok-dim" });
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
  /** Lista definicji: linia „: opis” pod terminem. */
  const definitions = (n: SyntaxNodeRef, lo: number, hi: number) => {
    const first = doc.lineAt(n.from).number;
    for (let p = Math.max(n.from, lo); p <= Math.min(n.to, hi); ) {
      const l = doc.lineAt(p);
      const at = /^ {0,3}:(?=[ \t]+\S)/.exec(l.text)?.[0].length;
      if (at && (l.number > first || n.node.prevSibling?.name === "Paragraph")) {
        out.push(line("lv-def").range(l.from));
        out.push(dimMark.range(l.from + at - 1, l.from + at));
      }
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
        if (name === "Paragraph" || name === "Task") {
          if (name === "Paragraph") definitions(n, lo, hi);
          const l = doc.lineAt(to);
          const id = BLOCK_ID.exec(l.text.slice(0, to - l.from));
          if (id) {
            const at = l.from + id.index;
            // Oznaczenie w osobnej linii zostaje widoczne, bo inaczej byłaby to pusta linia bez wyjaśnienia.
            if (live && at > from && !touches(state, l.from, l.to)) cut(at, to);
            else out.push(dimMark.range(at, to));
          }
        }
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
        } else if (name === "Embed") {
          const e = parseEmbed(state.sliceDoc(from, to));
          if (!e.image) {
            const text = from + 3;
            out.push(linkMark.range(text, to - 2));
            if (!touches(state, from, to)) {
              cut(from, text);
              cut(to - 2, to);
            }
          } else if (!touches(state, from, to)) {
            const [src, ...more] = embedSources(e.target);
            cut(from, to, Decoration.replace({ widget: new Picture(src, e.label || e.target, state.facet(docPath), e.width, e.height, more, doc.lineAt(from).text.trim() === e.raw ? e.label : "") }));
          }
          return false;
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
          const raw = state.sliceDoc(from, to);
          if (state.facet(cslStyle)) {
            const all = state.field(cited, false);
            const here = all?.at.get(from);
            const pieces = here?.raw === raw ? here.pieces : all?.same.get(raw);
            if (pieces) return void cut(from, to, Decoration.replace({ widget: new Cite(pieces) }));
          }
          const text = formatCitation(raw, bib).map((p) => p.text).join("");
          cut(from, to, Decoration.replace({ widget: new Label(text, "tok-link") }));
        } else if (name === "Image") {
          const url = n.node.getChild("URL");
          if (!url || touches(state, from, to)) return false;
          const alt = /^!\[([^\]]*)/.exec(state.sliceDoc(from, to))?.[1] ?? "";
          const src = state.sliceDoc(url.from, url.to).replace(/^<|>$/g, "");
          const title = n.node.getChild("LinkTitle");
          const caption = title && doc.lineAt(from).text.trim() === state.sliceDoc(from, to) ? state.sliceDoc(title.from + 1, title.to - 1) : "";
          cut(from, to, Decoration.replace({ widget: new Picture(src, alt, state.facet(docPath), 0, 0, [], caption) }));
          return false;
        } else if (name === "InlineMath" || name === "BlockMath") {
          if (touches(state, from, to)) return;
          const n = name === "InlineMath" ? 1 : 2;
          cut(from, to, Decoration.replace({ widget: new MathView(state.sliceDoc(from + n, to - n), false, state.field(blocks, false)?.math ?? NO_MATH) }));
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
          u.transactions.some((tr) => tr.effects.some((e) => e.is(setBib) || e.is(setCited))) ||
          syntaxTree(u.state) !== syntaxTree(u.startState)
        )
          this.decorations = inlineDeco(u.view, live);
      }
    },
    { decorations: (p) => p.decorations },
  );

export const liveView: Extension = [cited, citeWatch, inline(true), blocks, numbers];
export const sourceView: Extension = inline(false);
