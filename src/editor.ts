import { autocompletion, closeBrackets, closeBracketsKeymap, type CompletionContext, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentLess, indentMore } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxTree, codeFolding, foldGutter, foldKeymap, HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, type Extension, Prec } from "@codemirror/state";
import { crosshairCursor, drawSelection, dropCursor, EditorView, keymap, rectangularSelection, scrollPastEnd, ViewPlugin, type ViewUpdate, Decoration, type DecorationSet } from "@codemirror/view";
import { tags as T } from "@lezer/highlight";
import { insertBlock, tableTab } from "./format";
import { phrases, t } from "./i18n";
import { describe } from "./cite";
import { bibField, cslStyle, docPath, liveView, notesRoot, numbering, openLink, sourceView } from "./live";
import { pasting } from "./paste";
import { peek } from "./peek";
import { citeStyle } from "./render";
import { smartTyping } from "./smart";
import type { Tag } from "./api";
import type { Settings } from "./settings";
import { extras, hashTag, highlightTag, mathTag, wikiTag } from "./syntax";
import { relPath, stem } from "./text";

export type Mode = "live" | "source" | "split" | "read";

const style = HighlightStyle.define([
  { tag: T.heading, class: "tok-heading" },
  { tag: T.strong, class: "tok-strong" },
  { tag: T.emphasis, class: "tok-em" },
  { tag: T.strikethrough, class: "tok-strike" },
  { tag: T.monospace, class: "tok-code" },
  { tag: [T.link, wikiTag], class: "tok-link" },
  { tag: hashTag, class: "tok-tag" },
  { tag: T.url, class: "tok-url" },
  { tag: highlightTag, class: "tok-mark" },
  { tag: mathTag, class: "tok-math" },
  { tag: [T.processingInstruction, T.contentSeparator, T.labelName], class: "tok-dim" },
  { tag: T.comment, class: "tok-comment" },
  { tag: [T.keyword, T.operatorKeyword, T.modifier], class: "tok-kw" },
  { tag: [T.string, T.special(T.string), T.regexp], class: "tok-str" },
  { tag: [T.number, T.bool, T.null, T.atom], class: "tok-num" },
  { tag: [T.function(T.variableName), T.function(T.propertyName), T.definition(T.variableName)], class: "tok-fn" },
  { tag: [T.typeName, T.className, T.tagName, T.namespace], class: "tok-type" },
  { tag: [T.propertyName, T.attributeName], class: "tok-prop" },
]);

const parts = { mode: new Compartment(), path: new Compartment(), prefs: new Compartment(), vim: new Compartment(), focus: new Compartment() };

let vim: Extension | null = null;
export const loadVim = async () => (vim ??= (await import("@replit/codemirror-vim")).vim({ status: true }));

export interface Look {
  mode: Mode;
  path: string | null;
  readonly: boolean;
  focus: boolean;
  settings: Settings;
}

const active = Decoration.line({ class: "cm-now" });
/** Tryb skupienia: bieżący akapit w pełnym kontraście, kursor na środku ekranu. */
const focusMode: Extension = [
  EditorView.editorAttributes.of({ class: "focus-mode" }),
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(v: EditorView) {
        this.decorations = this.build(v);
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.selectionSet) this.decorations = this.build(u.view);
      }
      build(v: EditorView) {
        const { doc, selection } = v.state;
        const l = doc.lineAt(selection.main.head);
        let a = l.number;
        let b = a;
        while (a > 1 && l.number - a < 200 && doc.line(a - 1).text.trim() && l.text.trim()) a--;
        while (b < doc.lines && b - l.number < 200 && doc.line(b + 1).text.trim() && l.text.trim()) b++;
        const out = [];
        for (let n = a; n <= b; n++) out.push(active.range(doc.line(n).from));
        return Decoration.set(out);
      }
    },
    { decorations: (p) => p.decorations },
  ),
  EditorState.transactionExtender.of((tr) =>
    tr.docChanged && tr.isUserEvent("input")
      ? { effects: EditorView.scrollIntoView(tr.newSelection.main.head, { y: "center" }) }
      : null,
  ),
];

function look(l: Look) {
  citeStyle(l.settings.csl);
  return {
    mode: l.mode === "live" ? liveView : sourceView,
    path: [docPath.of(l.path), numbering.of(l.settings.numbered), cslStyle.of(l.settings.csl)],
    prefs: [
      EditorState.phrases.of(phrases()),
      EditorState.readOnly.of(l.readonly),
      EditorView.contentAttributes.of({
        spellcheck: String(l.settings.spellcheck),
        autocorrect: "off",
        lang: l.settings.lang,
        "aria-label": t("Treść dokumentu", "Document text"),
      }),
      l.settings.smart ? smartTyping(l.settings.lang) : [],
    ],
    vim: l.settings.vim && vim ? vim : [],
    focus: l.focus ? focusMode : [],
  };
}

export function applyLook(view: EditorView, l: Look) {
  const v = look(l);
  view.dispatch({ effects: (Object.keys(parts) as (keyof typeof parts)[]).map((k) => parts[k].reconfigure(v[k])) });
}

export interface Hooks {
  root: () => string | null;
  files: () => Promise<string[]>;
  onUpdate: (u: ViewUpdate) => void;
  onLink: (target: string, wiki: boolean) => void;
  onTag: (tag: string) => void;
  tags: () => Promise<Tag[]>;
  aliases: () => Promise<[string, string][]>;
  onImages: (files: File[], view: EditorView) => void;
}

function linkAt(view: EditorView, pos: number) {
  const l = view.state.doc.lineAt(pos);
  const x = pos - l.from;
  for (const m of l.text.matchAll(/\[\[([^\]|\n]+)[^\]\n]*\]\]|\[[^\]\n]*\]\(<?([^)\s>]+)[^)\n]*\)|<?(https?:\/\/[^\s<>)]+)|\\(?:eq)?ref\{([^{}\n]+)\}/g))
    if (x >= m.index && x <= m.index + m[0].length) return m[4] ? { target: `#eq-${m[4]}`, wiki: true } : { target: m[1] ?? m[2] ?? m[3], wiki: !!m[1] };
  return null;
}

function slash(cx: CompletionContext) {
  const m = cx.matchBefore(/^\s*\/[\p{L}]*/u);
  if (!m) return null;
  const from = m.from + m.text.indexOf("/");
  const today = new Date().toLocaleDateString("sv");
  const opts: [string, string, string][] = [
    [t("nagłówek 1", "heading 1"), "#", "# ‸"],
    [t("nagłówek 2", "heading 2"), "##", "## ‸"],
    [t("nagłówek 3", "heading 3"), "###", "### ‸"],
    [t("lista", "list"), "-", "- ‸"],
    [t("lista numerowana", "numbered list"), "1.", "1. ‸"],
    [t("zadanie", "task"), "[ ]", "- [ ] ‸"],
    [t("tabela", "table"), "| |", TABLE()],
    [t("kod", "code"), "```", "```‸\n\n```"],
    [t("cytat", "quote"), ">", "> ‸"],
    [t("uwaga", "note"), "[!NOTE]", "> [!NOTE]\n> ‸"],
    [t("ostrzeżenie", "warning"), "[!WARNING]", "> [!WARNING]\n> ‸"],
    [t("wzór", "formula"), "$$", "$$\n‸\n$$"],
    [t("diagram", "diagram"), "mermaid", "```mermaid\nflowchart LR\n  A[‸] --> B\n```"],
    ["plantuml", "@startuml", "```plantuml\nAla -> Ola: ‸\n```"],
    ["graphviz", "digraph", "```dot\ndigraph {\n  a -> b‸\n}\n```"],
    ["d2", "a -> b", "```d2\na -> b: ‸\n```"],
    [t("równanie z numerem", "numbered equation"), "\\label", "$$\n‸\n\\label{eq:1}\n$$"],
    [t("linia", "divider"), "---", "---\n‸"],
    [t("spis treści", "contents"), "[toc]", "[toc]\n\n‸"],
    [t("definicja", "definition"), ":", `${t("Termin", "Term")}‸\n: ${t("Opis", "Description")}`],
    [t("data", "date"), today, today],
  ];
  return {
    from,
    options: opts.map(([label, detail, tpl], i) => ({
      label: `/${label}`,
      detail,
      boost: -i,
      apply: (view: EditorView, _: unknown, a: number, b: number) => {
        view.dispatch({ changes: { from: a, to: b } });
        insertBlock(view, tpl);
      },
    })),
    validFor: /^\/[\p{L}\d ]*$/u,
  };
}

export const TABLE = () =>
  `| ${t("Kolumna", "Column")} 1‸ | ${t("Kolumna", "Column")} 2 |\n| --- | --- |\n|  |  |`;

/** Podpowiedzi po „[@”: szuka w kluczu, autorach i tytule. */
function cite(cx: CompletionContext) {
  const m = cx.matchBefore(/\[(?:[^[\]\n]*[\s;-])?@[^\s;,[\]]*/);
  const bib = cx.state.field(bibField);
  if (!m || !bib.size) return null;
  const from = m.from + m.text.lastIndexOf("@") + 1;
  const q = cx.state.sliceDoc(from, cx.pos).toLowerCase();
  const options = [...bib.values()]
    .map((s) => ({ s, text: describe(s).map((x) => x.text).join("") }))
    .filter(({ s, text }) => `${s.key} ${text}`.toLowerCase().includes(q))
    .slice(0, 50)
    .map(({ s, text }) => ({
      label: s.key,
      detail: text.length > 60 ? `${text.slice(0, 60)}…` : text,
      apply: (view: EditorView, _: unknown, a: number, b: number) => {
        const insert = s.key + (view.state.sliceDoc(b, b + 1) === "]" ? "" : "]");
        view.dispatch({ changes: { from: a, to: b, insert }, selection: { anchor: a + s.key.length + 1 } });
      },
    }));
  return { from, options, filter: false };
}

/** Etykiety równań po `\\eqref{` i `\\ref{`. */
function equations(cx: CompletionContext) {
  const m = cx.matchBefore(/\\(?:eq)?ref\{[^{}\n]*/);
  if (!m) return null;
  const names = new Set([...cx.state.doc.toString().matchAll(/\\label\s*\{([^{}\n]+)\}/g)].map((x) => x[1].trim()));
  return { from: m.from + m.text.indexOf("{") + 1, options: [...names].map((label) => ({ label })), validFor: /^[^{}\n]*$/ };
}

const hashtags = (h: Hooks) => async (cx: CompletionContext) => {
  const m = cx.matchBefore(/(?:^|[\s([{,;])#[\p{L}\p{N}_][\p{L}\p{N}_/-]*/u);
  if (!m) return null;
  const list = await h.tags();
  return {
    from: m.from + m.text.indexOf("#") + 1,
    options: list.map((x) => ({ label: x.name, detail: String(x.files) })),
    validFor: /^[\p{L}\p{N}_/-]*$/u,
  };
};

const wiki = (h: Hooks) => async (cx: CompletionContext) => {
  const m = cx.matchBefore(/\[\[[^\]|\n]*/);
  if (!m) return null;
  const [files, aliases] = await Promise.all([h.files(), h.aliases()]);
  const put = (text: string) => (view: EditorView, _: unknown, from: number, to: number) => {
    const close = view.state.sliceDoc(to, to + 2) === "]]" ? 2 : 0;
    const insert = `${text}]]`;
    view.dispatch({ changes: { from, to: to + close, insert }, selection: { anchor: from + insert.length } });
  };
  return {
    from: m.from + 2,
    options: [
      ...files.map((f) => ({ label: stem(f), detail: relPath(h.root(), f), apply: put(stem(f)) })),
      // Link przez nazwę pliku działa też w programach, które nie znają aliasów.
      ...aliases.filter(([a]) => !/[[\]|#]/.test(a)).map(([a, f]) => ({ label: a, detail: `→ ${stem(f)}`, apply: put(a === stem(f) ? a : `${stem(f)}|${a}`) })),
    ],
    validFor: /^[^\]|\n]*$/,
  };
};

export function makeState(text: string, l: Look, hooks: Hooks, cursor = 0) {
  const v = look(l);
  const doc = EditorState.create({ doc: text, extensions: EditorState.lineSeparator.of("\n") }).doc;
  return EditorState.create({
    doc,
    selection: { anchor: Math.min(cursor, doc.length) },
    extensions: [
      parts.vim.of(v.vim),
      // Bez tego edytor po cichu zamieniałby \r\n, a plik zmieniałby się od samego otwarcia.
      EditorState.lineSeparator.of("\n"),
      EditorView.clipboardInputFilter.of((s) => s.replace(/\r\n?/g, "\n")),
      bibField,
      notesRoot.of(hooks.root),
      openLink.of(hooks.onLink),
      pasting,
      peek,
      scrollPastEnd(),
      parts.path.of(v.path),
      parts.prefs.of(v.prefs),
      history(),
      drawSelection(),
      dropCursor(),
      rectangularSelection(),
      crosshairCursor(),
      EditorState.allowMultipleSelections.of(true),
      EditorView.lineWrapping,
      EditorView.perLineTextDirection.of(true),
      markdown({ base: markdownLanguage, codeLanguages: languages, extensions: extras }),
      syntaxHighlighting(style),
      codeFolding(),
      foldGutter({
        markerDOM(open) {
          const e = document.createElement("span");
          e.className = open ? "fold open" : "fold";
          e.textContent = "›";
          e.title = open ? t("Zwiń", "Fold") : t("Rozwiń", "Unfold");
          return e;
        },
      }),
      closeBrackets(),
      autocompletion({ override: [slash, wiki(hooks), cite, equations, hashtags(hooks)], icons: false }),
      search({ top: true }),
      highlightSelectionMatches({ minSelectionLength: 3 }),
      Prec.high(
        keymap.of([
          { key: "Tab", run: (view) => tableTab(1)(view) || indentMore(view) },
          { key: "Shift-Tab", run: (view) => tableTab(-1)(view) || indentLess(view) },
        ]),
      ),
      keymap.of([...closeBracketsKeymap, ...completionKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...defaultKeymap]),
      EditorView.domEventHandlers({
        mousedown(e, view) {
          if (e.button || !(e.metaKey || e.ctrlKey)) return false;
          const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
          const node = pos == null ? null : syntaxTree(view.state).resolveInner(pos, 1);
          if (node?.name === "Hashtag") {
            e.preventDefault();
            hooks.onTag(view.state.sliceDoc(node.from + 1, node.to));
            return true;
          }
          const hit = pos == null ? null : linkAt(view, pos);
          if (!hit) return false;
          e.preventDefault();
          hooks.onLink(hit.target, hit.wiki);
          return true;
        },
        paste(e, view) {
          const imgs = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
          if (!imgs.length || e.clipboardData?.getData("text/plain")) return false;
          e.preventDefault();
          hooks.onImages(imgs, view);
          return true;
        },
      }),
      EditorView.updateListener.of(hooks.onUpdate),
      parts.mode.of(v.mode),
      parts.focus.of(v.focus),
    ],
  });
}
