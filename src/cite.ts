/** Cytowania w stylu Pandoc: [@klucz, s. 3; @drugi], z bibliografią z plików .bib. */
import { api, type Source } from "./api";
import { t } from "./i18n";

export const CITATION = /\[(?:[^[\]\n]*?[\s;-])?@[\p{L}\d_][^[\]\n]*\](?![([])/u;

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
export const forgetBib = () => cache.clear();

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
/** Rozkłada „[zob. @a, s. 3; -@b]” na fragmenty tekstu; `key` oznacza cytowaną pozycję. */
export function formatCitation(raw: string, bib: Bib): Part[] {
  const out: Part[] = [{ text: "(" }];
  raw
    .slice(1, -1)
    .split(";")
    .forEach((piece, i) => {
      if (i) out.push({ text: "; " });
      const m = /^\s*(.*?)(-?)@([\p{L}\d_](?:[\p{L}\d_:.#$%&+?<>~/-]*[\p{L}\d_])?)(.*)$/u.exec(piece);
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

/** Zamienia cytowania w gotowym HTML i dopisuje bibliografię. Tekst trafia do DOM bez interpretacji. */
export function citeDom(root: DocumentFragment, bib: Bib) {
  if (!bib.size) return;
  const used = new Set<string>();
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let n = w.nextNode(); n; n = w.nextNode())
    if (n.nodeValue!.includes("@") && !n.parentElement?.closest("code, pre, a, [data-math-style]")) nodes.push(n as Text);
  const all = new RegExp(CITATION, "gu");
  for (const n of nodes) {
    const s = n.nodeValue!;
    const kids: (Node | string)[] = [];
    let at = 0;
    for (const m of s.matchAll(all)) {
      kids.push(s.slice(at, m.index));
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
      at = m.index + m[0].length;
    }
    if (at) n.replaceWith(...kids, s.slice(at));
  }
  if (!used.size) return;
  const box = document.createElement("section");
  box.className = "sources";
  const h = box.appendChild(document.createElement("h2"));
  h.textContent = t("Bibliografia", "References");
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
