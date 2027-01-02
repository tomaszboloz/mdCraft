/** Wklejanie HTML jako Markdown. Kod HTML czyścimy w martwym dokumencie: skrypty się nie wykonują, a obrazy nie pobierają. */
import { isolateHistory } from "@codemirror/commands";
import { type Extension, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import DOMPurify from "dompurify";
import type TurndownService from "turndown";
import { verbatimAt } from "./smart";
import { formatTable, type Align } from "./text";

const MAX_HTML = 4_000_000;
// Style i klasy zostają, bo po nich poznajemy listy i pogrubienia z Worda oraz Google Docs.
const parse = (html: string) => DOMPurify.sanitize(html, { RETURN_DOM: true }) as HTMLElement;
const css = (e: Element) => (e.getAttribute("style") ?? "").toLowerCase();
const MONO = /font-family:[^;]*(?:mono|menlo|consolas|courier|"?fira code)/;
const BOLD = /font-weight:\s*(?:bold|[6-9]00)/;
const FORMAT = "h1, h2, h3, h4, h5, h6, ul, ol, table, a[href], strong, em, del, s, strike, blockquote, code, pre, hr, img, mark, dl";

/** Czy HTML ma formatowanie, które warto zachować. Kod skopiowany z edytora to tylko kolorowy tekst. */
export function worthConverting(body: HTMLElement): boolean {
  let only: Element = body;
  for (;;) {
    const kids = [...only.children].filter((x) => !/^(META|STYLE|LINK|TITLE)$/.test(x.tagName));
    const text = [...only.childNodes].some((n) => n.nodeType === 3 && n.nodeValue!.trim());
    if (kids.length !== 1 || text) break;
    only = kids[0];
    if (/^(PRE|CODE)$/.test(only.tagName) || (MONO.test(css(only)) && /white-space:\s*(?:pre|break)/.test(css(only)))) return false;
  }
  if (/^(A|IMG|H[1-6]|STRONG|EM|TABLE|UL|OL|BLOCKQUOTE)$/.test(only.tagName)) return true;
  if (body.querySelector(FORMAT)) return true;
  return [...body.querySelectorAll("b, i, [style]")].some((e) => {
    const s = css(e);
    if (e.tagName === "B") return !/font-weight:\s*(?:normal|400)/.test(s);
    if (e.tagName === "I") return !!e.textContent!.trim();
    return !!e.textContent!.trim() && (BOLD.test(s) || /font-style:\s*italic|text-decoration[^;]*line-through|mso-list:/.test(s));
  });
}

const unwrap = (e: Element) => e.replaceWith(...e.childNodes);

/** Word zapisuje listy jako akapity z poziomem w stylu i numerem w treści. */
function wordLists(body: HTMLElement) {
  let stack: { level: number; list: HTMLElement }[] = [];
  let prev: Element | null = null;
  for (const p of body.querySelectorAll("p[style*='mso-list'], p[class*='MsoListParagraph']")) {
    const level = +(/mso-list:[^;]*level(\d)/.exec(css(p))?.[1] ?? 0);
    if (!level) continue;
    const mark = [...p.querySelectorAll("span")].find((x) => /mso-list:\s*ignore/.test(css(x)));
    const ordered = /^\s*\(?[\da-z]{1,4}[.)]/i.test(mark?.textContent ?? "");
    mark?.remove();
    if (p.previousElementSibling !== prev || !prev) stack = [];
    while (stack.length && stack.at(-1)!.level > level) stack.pop();
    if (!stack.length || stack.at(-1)!.level < level) {
      const list = body.ownerDocument.createElement(ordered ? "ol" : "ul");
      const host = stack.at(-1)?.list.lastElementChild;
      if (host) host.append(list);
      else {
        p.before(list);
        prev = list;
      }
      stack.push({ level, list });
    }
    const li = body.ownerDocument.createElement("li");
    li.append(...p.childNodes);
    stack.at(-1)!.list.append(li);
    p.remove();
  }
}

/** Sprowadza HTML z Worda, Google Docs i stron do zwykłych znaczników. */
export function tidy(body: HTMLElement) {
  // Biblioteka liczy długie ciągi spacji w czasie kwadratowym, a w tekście nic nie znaczą.
  const texts = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const n = texts.currentNode as Text;
    if (/\s{100}/.test(n.data) && !n.parentElement!.closest("pre")) n.data = n.data.replace(/\s{100,}/g, (x) => x.slice(0, 100));
  }
  for (const e of body.querySelectorAll("script, style, meta, link, title, xml, noscript, template, iframe, object, embed, svg, button, select, textarea, [hidden]")) e.remove();
  for (const e of body.querySelectorAll("[style]")) if (/display:\s*none|visibility:\s*hidden/.test(css(e))) e.remove();
  const comments = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_COMMENT);
  const dead: Node[] = [];
  while (comments.nextNode()) dead.push(comments.currentNode);
  for (const n of dead) (n as ChildNode).remove();
  wordLists(body);
  for (const e of [...body.querySelectorAll("*")]) if (e.tagName.includes(":")) unwrap(e);
  for (const e of body.querySelectorAll("b")) if (/font-weight:\s*(?:normal|400)/.test(css(e))) unwrap(e);
  for (const e of body.querySelectorAll("span, font")) {
    if (e.closest("pre")) continue;
    const s = css(e);
    let inner: Element = e;
    const wrap = (tag: string) => {
      const n = e.ownerDocument.createElement(tag);
      n.append(...inner.childNodes);
      inner.append(n);
      inner = n;
    };
    if (!e.textContent!.trim()) continue;
    if (BOLD.test(s) && !e.closest("h1, h2, h3, h4, h5, h6, b, strong, th")) wrap("strong");
    if (/font-style:\s*italic/.test(s) && !e.closest("i, em")) wrap("em");
    if (/text-decoration[^;]*line-through/.test(s) && !e.closest("s, del, strike")) wrap("del");
  }
  // Google Docs wstawia listę podrzędną obok punktu, a nie w nim.
  for (const e of body.querySelectorAll("ul > ul, ul > ol, ol > ul, ol > ol")) if (e.previousElementSibling?.tagName === "LI") e.previousElementSibling.append(e);
  for (const e of body.querySelectorAll("li > p:only-of-type, li > div:only-of-type")) {
    const rest = [...e.parentElement!.children].filter((x) => x !== e && !/^(UL|OL|INPUT)$/.test(x.tagName));
    if (!rest.length) unwrap(e);
  }
  for (const pre of body.querySelectorAll("pre")) {
    for (const br of pre.querySelectorAll("br")) br.replaceWith("\n");
    const names = [pre.querySelector("code"), pre, pre.parentElement].map((x) => `${x?.className ?? ""} ${x?.getAttribute("data-lang") ?? ""}`).join(" ");
    const lang = /(?:lang(?:uage)?-|highlight-(?:source|text)-|brush:\s*)([\w+#-]+)/i.exec(names)?.[1] ?? "";
    pre.setAttribute("data-lang", lang);
    pre.textContent = pre.textContent!.replace(/\n$/, "");
  }
  // Tabela z jedną komórką służy tylko do układu strony, a tabela w tabeli nie ma zapisu w Markdown.
  for (const e of [...body.querySelectorAll("table")].reverse())
    if (e.parentElement?.closest("table") || e.rows.length * (e.rows[0]?.cells.length ?? 0) < 2) {
      const div = e.ownerDocument.createElement("div");
      for (const c of e.querySelectorAll("td, th")) div.append(...c.childNodes, " ");
      e.replaceWith(div);
    }
}

const URL_OK = /^(https?|mailto|tel|ftp):/i;
/** Adres bez znaków, które przerwałyby składnię linku, albo pusty napis dla adresów niebezpiecznych i lokalnych. */
function address(s: string | null) {
  const u = (s ?? "").trim().replace(/[\u0000-\u001f]/g, "");
  return URL_OK.test(u) ? u.replace(/[\s()<>\\"`|]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`) : "";
}
// Wyrażenia typu `\s+$` na linii z tysiącami spacji liczą się minutami, więc końce przycinamy ręcznie.
const trimLine = (s: string) => {
  let n = s.length;
  while (n && (s[n - 1] === " " || s[n - 1] === "\t")) n--;
  const rest = s.slice(n);
  return rest === "  " ? s : s.slice(0, n);
};
const oneLine = (s: string, glue: string) => s.split("\n").map((x, i, all) => (i ? (i < all.length - 1 ? x.trim() : x.trimStart()) : all.length > 1 ? x.trimEnd() : x)).filter((x, i, all) => x || !i || i === all.length - 1).join(glue);
/** Znaczniki muszą przylegać do tekstu, a spacje zostają na zewnątrz. */
const wrapText = (s: string, a: string, b: string) => {
  const t = s.trim();
  const i = s.indexOf(t);
  return t ? s.slice(0, i) + a + t + b + s.slice(i + t.length) : s;
};
const flat = (s: string) => s.replace(/\s+/g, " ").trim();

let service: Promise<TurndownService> | undefined;
const load = () =>
  (service ??= import("turndown").then(({ default: Turndown }) => {
    const td = new Turndown({ headingStyle: "atx", hr: "---", bulletListMarker: "-", codeBlockStyle: "fenced", emDelimiter: "*" });
    const escape = td.escape.bind(td);
    // Znak < z tekstu strony nie może stać się w dokumencie znacznikiem HTML.
    td.escape = (s) => escape(s).replace(/(?<=[\p{L}\p{N}])\\_(?=[\p{L}\p{N}])/gu, "_").replace(/<(?=[a-z/!?])/gi, "\\<").replace(/&(?=#?\w+;)/g, "\\&");
    td.addRule("link", {
      filter: "a",
      replacement(text, node) {
        const url = address((node as Element).getAttribute("href"));
        if (!url || !text.trim()) return text;
        const plain = flat(node.textContent ?? "");
        if (plain === (node as Element).getAttribute("href")) return url;
        return wrapText(oneLine(text, " "), "[", `](${url})`);
      },
    });
    td.addRule("image", {
      filter: "img",
      replacement(_, node) {
        const e = node as Element;
        const alt = td.escape(flat(e.getAttribute("alt") ?? ""));
        const url = address(e.getAttribute("src"));
        // Obraz o boku 1 piksela to licznik wyświetleń.
        if (["width", "height"].some((k) => /^[01](px)?$/.test(e.getAttribute(k) ?? ""))) return "";
        return /^https?:/i.test(url) ? `![${alt}](${url})` : alt;
      },
    });
    td.addRule("strike", { filter: ["del", "s", "strike"] as never, replacement: (s) => wrapText(s, "~~", "~~") });
    td.addRule("mark", { filter: "mark", replacement: (s) => wrapText(s, "==", "==") });
    td.addRule("subsup", { filter: ["sub", "sup"], replacement: (s, n) => (s.trim() ? `<${n.nodeName.toLowerCase()}>${s}</${n.nodeName.toLowerCase()}>` : "") });
    td.addRule("task", {
      filter: (n) => n.nodeName === "INPUT",
      replacement: (_, n) => ((n as Element).getAttribute("type") === "checkbox" && (n as Element).closest("li") ? ((n as Element).hasAttribute("checked") ? "[x] " : "[ ] ") : ""),
    });
    td.addRule("item", {
      filter: "li",
      replacement(text, node, options) {
        const list = node.parentNode as Element | null;
        const start = +(list?.getAttribute?.("start") ?? 1) || 1;
        const n = list ? [...list.children].filter((x) => x.nodeName === "LI").indexOf(node as Element) : 0;
        const mark = list?.nodeName === "OL" ? `${start + n}. ` : `${options.bulletListMarker} `;
        const body = text.trim().replace(/^(\[[ x]\]) +/, "$1 ").replace(/\n(?=[^\n])/g, `\n${" ".repeat(mark.length)}`);
        return `${mark}${body}${node.nextSibling ? "\n" : ""}`;
      },
    });
    td.addRule("code", {
      filter: "pre",
      replacement(_, node) {
        const code = node.textContent ?? "";
        const fence = "`".repeat(Math.max(3, ...[...code.matchAll(/`{3,}/g)].map((m) => m[0].length + 1)));
        return `\n\n${fence}${(node as Element).getAttribute("data-lang") ?? ""}\n${code}\n${fence}\n\n`;
      },
    });
    td.addRule("cell", { filter: ["td", "th"], replacement: (s) => `${oneLine(s.trim(), "<br>").replace(/\\?\|/g, "\\|")}\u0001` });
    td.addRule("row", { filter: "tr", replacement: (s) => `${s}\u0002` });
    td.addRule("sections", { filter: ["thead", "tbody", "tfoot"], replacement: (s) => s });
    td.addRule("columns", { filter: ["colgroup", "col"], replacement: () => "" });
    td.addRule("table", {
      filter: "table",
      replacement(text, node) {
        const rows = text.split("\u0002").slice(0, -1).map((r) => r.split("\u0001").slice(0, -1).map((c) => c.trim()));
        const n = Math.max(0, ...rows.map((r) => r.length));
        if (!n) return "";
        for (const r of rows) while (r.length < n) r.push("");
        const cells = [...((node as HTMLTableElement).rows[0]?.cells ?? [])];
        const align = Array.from({ length: n }, (_, i): Align => (/(?:^|[^-])(?:text-align:\s*)?(center|right)/.exec(`${cells[i]?.getAttribute("align") ?? ""} ${/text-align:\s*\w+/.exec(cells[i] ? css(cells[i]) : "")?.[0] ?? ""}`)?.[1] ?? "") as Align);
        const caption = flat((node as Element).querySelector("caption")?.textContent ?? "");
        return `\n\n${caption ? `${td.escape(caption)}\n\n` : ""}${formatTable({ rows, align })}\n\n`;
      },
    });
    td.addRule("caption", { filter: "caption", replacement: () => "" });
    return td;
  }));

export async function htmlToMarkdown(body: HTMLElement) {
  const td = await load();
  tidy(body);
  return td
    .turndown(body)
    .replace(/[\u0001\u0002]/g, "")
    .replace(/\u00a0/g, " ")
    .split("\n")
    .map(trimLine)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function insert(view: EditorView, text: string, blocks = false) {
  const { state } = view;
  const r = state.selection.main;
  let s = text.replace(/\r\n?/g, "\n");
  if (blocks && (/\n/.test(s) || /^(?:#{1,6} |[-*+>] |\d+\. |\||```)/.test(s))) {
    // Blok wklejony w środku zdania musi zacząć się od nowej linii.
    if (state.sliceDoc(state.doc.lineAt(r.from).from, r.from).trim()) s = `\n\n${s}`;
    if (state.sliceDoc(r.to, state.doc.lineAt(r.to).to).trim()) s = `${s}\n\n`;
  }
  view.dispatch(state.replaceSelection(state.toText(s)), { userEvent: "input.paste", annotations: isolateHistory.of("full"), scrollIntoView: true });
}

let plainUntil = 0;
function onPaste(e: ClipboardEvent, view: EditorView) {
  const data = e.clipboardData;
  const plain = Date.now() < plainUntil;
  plainUntil = 0;
  if (!data || view.state.readOnly) return false;
  const text = data.getData("text/plain");
  if (plain) {
    if (!text) return false;
    e.preventDefault();
    insert(view, text);
    return true;
  }
  const html = data.getData("text/html");
  if (!html || html.length > MAX_HTML || data.types.includes("vscode-editor-data")) return false;
  if (view.state.selection.ranges.length > 1 || verbatimAt(view.state, view.state.selection.main.from)) return false;
  const body = parse(html);
  if (!worthConverting(body)) return false;
  e.preventDefault();
  const { doc } = view.state;
  void htmlToMarkdown(body)
    .catch(() => text)
    .then((md) => {
      // Pierwsze wklejenie czeka na bibliotekę; w tym czasie można było przejść do innej karty.
      if (view.state.doc === doc && (md || text)) insert(view, md || text, !!md);
    });
  return true;
}

/** Skrót zostawiamy przeglądarce, a gdy ona nie wklei tekstu, czytamy schowek sami. */
function plainPaste(view: EditorView) {
  const until = (plainUntil = Date.now() + 1000);
  setTimeout(() => {
    if (plainUntil !== until || view.state.readOnly) return;
    plainUntil = 0;
    void navigator.clipboard?.readText().then((s) => s && insert(view, s), () => {});
  }, 80);
  return false;
}

export const pasting: Extension = [
  Prec.high(EditorView.domEventHandlers({ paste: onPaste })),
  Prec.highest(keymap.of([{ key: "Mod-Shift-v", run: plainPaste }])),
];
