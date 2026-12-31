/** Cytowania w stylu Pandoc: [@klucz, s. 3; @drugi], z bibliografią z plików .bib. */
import DOMPurify from "dompurify";
import { api, type CiteGroup, type Source } from "./api";
import { getLang, t } from "./i18n";
import { relativeTo } from "./paths";
import { dirName, joinPath } from "./text";
import { toast } from "./ui";

export const CITATION = /\[(?=[^[\]\n]*\](?![([]))(?:[^[\]\n]*?[\s;-])?@[\p{L}\d_][^[\]\n]*\](?![([])/u;

/** Pliki z pola `bibliography` w metadanych dokumentu. */
export function bibFiles(text: string): string[] {
  const meta = /^---\r?\n([\s\S]*?)\r?\n---\s*(?:\n|$)/.exec(text.slice(0, 20_000))?.[1] ?? "";
  const m = /^bibliography:[ \t]*(.*(?:\r?\n[ \t]*-[ \t].*)*)/m.exec(meta);
  if (!m) return [];
  return m[1]
    .split(/[\n,]/)
    .map((s) => s.replace(/^[\s[]*(?:-\s)?\s*["']?|["']?[\s\]]*$/g, ""))
    .filter(Boolean);
}

export type Bib = Map<string, Source>;
const cache = new Map<string, Promise<Bib>>();
let onError: (e: unknown) => void = () => {};
export const onBibError = (f: typeof onError) => (onError = f);
export const forgetBib = () => {
  cache.clear();
  styled.clear();
};

export function loadBib(doc: string | null, text: string): Promise<Bib> {
  if (!doc) return Promise.resolve(new Map());
  const names = bibFiles(text);
  const key = JSON.stringify([doc, names]);
  let b = cache.get(key);
  if (!b) {
    b = api.bibliography(doc, names).then(
      (l) => new Map(l.map((s) => [s.key, s])),
      (e) => (onError(e), new Map()),
    );
    cache.set(key, b);
  }
  return b;
}

const names = (s: Source, max: number) => {
  const a = s.authors.map((x) => x[0]);
  if (!a.length) return s.title;
  if (a.length > max) return `${a[0]} ${t("i in.", "et al.")}`;
  return a.length > 1 ? `${a.slice(0, -1).join(", ")} ${t("i", "&")} ${a.at(-1)}` : a[0];
};
const year = (s: Source) => s.year || t("b.d.", "n.d.");

export interface Part {
  text: string;
  key?: string;
}
const ITEM = /^\s*(.*?)(-?)@([\p{L}\d_](?:[\p{L}\d_:.#$%&+?<>~/-]*[\p{L}\d_])?)(.*)$/u;
/** Rozkłada „[zob. @a, s. 3; -@b]” na fragmenty tekstu; `key` oznacza cytowaną pozycję. */
export function formatCitation(raw: string, bib: Bib): Part[] {
  const out: Part[] = [{ text: "(" }];
  raw
    .slice(1, -1)
    .split(";")
    .forEach((piece, i) => {
      if (i) out.push({ text: "; " });
      const m = ITEM.exec(piece);
      if (!m) return void out.push({ text: piece.trim() });
      const [, before, bare, key, after] = m;
      const s = bib.get(key);
      if (before) out.push({ text: before });
      out.push(s ? { key, text: bare ? year(s) : `${names(s, 2)}, ${year(s)}` } : { text: `${key}?` });
      if (after.trim()) out.push({ text: after.trimEnd() });
    });
  out.push({ text: ")" });
  return out;
}

/** Opis pozycji. Fragmenty z `em` są kursywą. */
export function describe(s: Source): { text: string; em?: boolean }[] {
  const people = s.authors
    .map(([n, g]) => (g ? `${n}, ${g.split(/[\s.]+/).filter(Boolean).map((x) => `${[...x][0]}.`).join(" ")}` : n))
    .join(", ");
  const end = (x: string) => (/[.?!]$/.test(x) ? `${x} ` : `${x}. `);
  const out: { text: string; em?: boolean }[] = [];
  const title = { text: s.title, em: !s.container };
  if (people) out.push({ text: `${people} (${year(s)}). ` }, title);
  else out.push(title, { text: ` (${year(s)})` });
  out.push({ text: end(s.title).slice(s.title.length) });
  if (s.container) {
    out.push({ text: s.container, em: true });
    const vol = s.volume + (s.number ? `(${s.number})` : "");
    out.push({ text: `${[vol && ` ${vol}`, s.pages && ` ${s.pages}`].filter(Boolean).map((x) => `,${x}`).join("")}. ` });
  }
  if (s.publisher) out.push({ text: end(s.publisher) });
  return out;
}

// Style CSL

/** Dokument, z którego pochodzi część treści. Osadzona notatka może mieć własną bibliografię. */
export interface Origin {
  doc: string | null;
  text: string;
}
export interface Sources {
  /** Wszystkie znane pozycje. */
  bib: Bib;
  /** Pozycje, które style CSL odczytają z plików `names` względem `doc`. */
  styled: Bib;
  doc: string | null;
  names: string[];
}

/** Bibliografie wszystkich dokumentów razem. Przy takim samym kluczu wygrywa pierwszy dokument. */
export async function loadSources(origins: Origin[]): Promise<Sources> {
  const seen = new Set<string>();
  const list: { doc: string; names: string[]; bib: Bib }[] = [];
  for (const { doc, text } of origins) {
    if (!doc) continue;
    const names = bibFiles(text);
    const key = JSON.stringify([dirName(doc), names]);
    if (seen.has(key)) continue;
    seen.add(key);
    const bib = await loadBib(doc, text);
    if (bib.size) list.push({ doc, names, bib });
  }
  const first = list[0];
  if (!first) return { bib: new Map(), styled: new Map(), doc: null, names: [] };
  const { doc } = first;
  const bib = list.length > 1 ? new Map([...list].reverse().flatMap((x) => [...x.bib])) : first.bib;
  // Bez pola `bibliography` nie znamy nazw plików, więc nie da się ich połączyć w jedno zapytanie.
  if (list.length < 2 || list.some((x) => !x.names.length)) return { bib, styled: first.bib, doc, names: first.names };
  const names = list.flatMap((x) => x.names.map((n) => relativeTo(doc, joinPath(dirName(x.doc), n))));
  return { bib, styled: bib, doc, names: [...new Set(names)] };
}

export interface Piece {
  before: string;
  html: string;
  after: string;
  keys: string[];
}
interface Chunk {
  before: string;
  after: string;
  items: CiteGroup["items"];
}
/** Dzieli cytowanie na grupy dla stylu CSL. Styl nie zna wstępów typu „zob.”, więc pozycja ze wstępem zaczyna nową grupę. */
export function citeChunks(raw: string, bib: Bib): Chunk[] {
  const out: Chunk[] = [{ before: "", after: "", items: [] }];
  for (const piece of raw.slice(1, -1).split(";")) {
    const m = ITEM.exec(piece);
    const before = m?.[1].trim();
    if (!m) out.at(-1)!.after += piece.trim() && `; ${piece.trim()}`;
    else if (!bib.has(m[3])) out.at(-1)!.after += ` (${m[3]}?)`;
    else {
      if (before && out.at(-1)!.items.length) out.push({ before: "", after: "", items: [] });
      const c = out.at(-1)!;
      if (before) c.before = before;
      c.items.push({ key: m[3], locator: m[4].replace(/^[\s,]+/, "").trimEnd(), suppressAuthor: !!m[2] });
    }
  }
  return out;
}

export interface Styled {
  /** Cytowania w kolejności z dokumentu; `null`, gdy zostaje wbudowany zapis autor–rok. */
  cites: (Piece[] | null)[];
  bibliography: { key: string; html: string }[];
}
const styled = new Map<string, Promise<Styled | null>>();
let warned = "";

/** Formatuje wszystkie cytowania dokumentu naraz, bo styl numeryczny liczy ich kolejność. Błąd stylu daje `null`. */
export function formatAll(raws: string[], src: Sources, style: string): Promise<Styled | null> {
  const { doc, names } = src;
  if (!style || !doc || !raws.length) return Promise.resolve(null);
  const key = JSON.stringify([doc, names, style, getLang(), raws]);
  let r = styled.get(key);
  if (r) return r;
  if (styled.size > 20) styled.clear();
  const chunks = raws.map((x) => citeChunks(x, src.styled));
  const groups = chunks.flat().filter((c) => c.items.length);
  if (!groups.length) return Promise.resolve(null);
  r = (async () => {
    try {
      const out = await api.formatCitations(doc, names, style, getLang(), groups.map(({ items }) => ({ items })));
      if (out?.citations.length !== groups.length) throw t("niepełna odpowiedź", "incomplete answer");
      let i = 0;
      const cites = chunks.map((list) =>
        list[0].items.length ? list.map((c) => ({ before: c.before, after: c.after, keys: c.items.map((x) => x.key), html: out.citations[i++] })) : null,
      );
      warned = "";
      return { cites, bibliography: out.bibliography };
    } catch (e) {
      // Jeden komunikat na styl, a nie jeden na każdą przerwę w pisaniu.
      if (warned !== style) toast(`${t("Nie udało się użyć stylu cytowań", "Couldn’t use the citation style")}: ${e}`, true);
      warned = style;
      return null;
    }
  })();
  styled.set(key, r);
  return r;
}

const clean = (html: string) =>
  DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: ["i", "em", "b", "strong", "sup", "sub", "span", "div", "a"],
    ALLOWED_ATTR: ["href"],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  }) as DocumentFragment;

/** Cytowanie w stylu CSL jako węzły DOM, z odnośnikiem do bibliografii, gdy dotyczy jednej pozycji. */
export function citeNodes(pieces: Piece[]): (Node | string)[] {
  return pieces.flatMap((p, i): (Node | string)[] => {
    const f = clean(p.html);
    if (p.before) {
      const first = document.createTreeWalker(f, NodeFilter.SHOW_TEXT).nextNode();
      const s = first?.nodeValue ?? "";
      if (first && /^[([]/.test(s)) first.nodeValue = `${s[0]}${p.before} ${s.slice(1)}`;
      else f.prepend(`${p.before} `);
    }
    if (p.keys.length !== 1 || f.querySelector("a")) return [i ? " " : "", f, p.after];
    const a = document.createElement("a");
    a.href = `#src-${p.keys[0]}`;
    a.append(f);
    return [i ? " " : "", a, p.after];
  });
}

const ALL = new RegExp(CITATION, "gu");
function citeTexts(root: DocumentFragment) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const out: Text[] = [];
  for (let n = w.nextNode(); n; n = w.nextNode())
    if (n.nodeValue!.includes("@") && !n.parentElement?.closest("code, pre, a, [data-math-style]")) out.push(n as Text);
  return out;
}
/** Cytowania w kolejności, w jakiej zamieni je `citeDom`. */
export const citationsIn = (root: DocumentFragment) => citeTexts(root).flatMap((n) => [...n.nodeValue!.matchAll(ALL)].map((m) => m[0]));

/** Zamienia cytowania w gotowym HTML i dopisuje bibliografię. Tekst trafia do DOM bez interpretacji. */
export function citeDom(root: DocumentFragment, bib: Bib, csl: Styled | null = null) {
  if (!bib.size) return;
  const used = new Set<string>();
  let nth = 0;
  for (const n of citeTexts(root)) {
    const s = n.nodeValue!;
    const kids: (Node | string)[] = [];
    let at = 0;
    for (const m of s.matchAll(ALL)) {
      kids.push(s.slice(at, m.index));
      at = m.index + m[0].length;
      const done = csl?.cites[nth++];
      if (done) {
        kids.push(...citeNodes(done));
        continue;
      }
      for (const p of formatCitation(m[0], bib)) {
        if (!p.key) {
          kids.push(p.text);
          continue;
        }
        used.add(p.key);
        const a = document.createElement("a");
        a.href = `#src-${p.key}`;
        a.textContent = p.text;
        kids.push(a);
      }
    }
    if (at) n.replaceWith(...kids, s.slice(at));
  }
  const ready = csl?.bibliography ?? [];
  for (const x of ready) used.delete(x.key);
  if (!used.size && !ready.length) return;
  const box = document.createElement("section");
  box.className = "sources";
  const h = box.appendChild(document.createElement("h2"));
  h.textContent = t("Bibliografia", "References");
  for (const x of ready) {
    const p = box.appendChild(document.createElement("div"));
    p.className = "source";
    p.id = `src-${x.key}`;
    p.append(clean(x.html));
  }
  const plain = (s: Source) => describe(s).map((x) => x.text).join("");
  for (const s of [...used].map((k) => bib.get(k)!).sort((a, b) => plain(a).localeCompare(plain(b)))) {
    const p = box.appendChild(document.createElement("p"));
    p.id = `src-${s.key}`;
    for (const x of describe(s)) {
      const e = x.em ? document.createElement("em") : null;
      if (e) e.textContent = x.text;
      p.append(e ?? x.text);
    }
    if (/^https?:\/\//i.test(s.url)) {
      const a = p.appendChild(document.createElement("a"));
      a.href = a.textContent = s.url;
    }
  }
  root.append(box);
}
