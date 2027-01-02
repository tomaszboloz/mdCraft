/** Czyste funkcje na tekście: ścieżki, konspekt, tabele, dopasowanie rozmyte. */

export const sepOf = (p: string) => (p.includes("\\") && !p.startsWith("/") ? "\\" : "/");
export const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
export const dirName = (p: string) => p.slice(0, Math.max(p.search(/[\\/][^\\/]*$/), 0));
export const stem = (p: string) => baseName(p).replace(/\.age$/i, "").replace(/\.[^.]+$/, "");
export const isMarkdown = (p: string) => /\.(md|markdown|mdown|mkd|mdx|qmd|rmd|txt)$/i.test(p);
export const isImage = (p: string) => /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i.test(p);

export function joinPath(dir: string, rel: string) {
  if (/^([a-z]:[\\/]|[\\/])/i.test(rel)) return rel;
  const sep = sepOf(dir);
  const out = dir.split(/[\\/]/);
  for (const part of rel.split(/[\\/]/)) {
    if (part === "..") out.pop();
    else if (part && part !== ".") out.push(part);
  }
  return out.join(sep);
}

/** Ścieżka sieciowa z dokumentu: na Windows samo jej odczytanie wysłałoby poświadczenia na obcy serwer. */
export const isNetworkPath = (p: string) => /^[\\/]{2}/.test(p);

export const relPath = (root: string | null, p: string) =>
  root && p.startsWith(root) ? p.slice(root.length + 1) : p;

export function safeDecode(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
    .replace(/ /g, "-");

/** Kotwica w dokumencie: `^id` oznacza akapit, a reszta to treść nagłówka. */
export const anchor = (hash: string) => {
  const s = hash.trim();
  return s.startsWith("^") ? s.toLowerCase() : slug(s);
};
/** Oznaczenie akapitu na końcu linii, na przykład ` ^a1b2c3`. */
export const BLOCK_ID = /(^|[ \t])\^([a-zA-Z0-9-]+)[ \t]*$/;

type Lines = Iterable<string>;
export interface Heading {
  level: number;
  text: string;
  line: number;
}

/** Numer ostatniej linii metadanych YAML albo 0, gdy ich nie ma. */
export function frontmatterEnd(lines: Lines, limit = 200) {
  let n = 0;
  for (const l of lines) {
    n++;
    if (n === 1 && l.trimEnd() !== "---") return 0;
    if (n > 1 && l.trimEnd() === "---") return n;
    if (n >= limit) break;
  }
  return 0;
}

export function outline(lines: Lines, skip = 0): Heading[] {
  const out: Heading[] = [];
  let fence = "";
  let prev = "";
  let n = 0;
  for (const raw of lines) {
    n++;
    if (n <= skip) continue;
    // Większość linii odpada na pierwszym znaku, dzięki czemu duże pliki liczą się szybko.
    const c = raw.charCodeAt(0);
    if (c !== 35 && c !== 32 && c !== 96 && c !== 126 && c !== 61 && c !== 45) {
      prev = fence ? "" : raw;
      continue;
    }
    const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(raw);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = "";
      prev = "";
      continue;
    }
    if (f && !(f[1][0] === "`" && f[2].includes("`"))) {
      fence = f[1];
      prev = "";
      continue;
    }
    const h = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(raw);
    if (h) {
      out.push({ level: h[1].length, text: plain(h[2] ?? ""), line: n });
      prev = "";
      continue;
    }
    const s = /^ {0,3}(=+|-+)[ \t]*$/.exec(raw);
    if (s && prev.trim() && !/^ {0,3}([-*+>|]|\d+[.)])/.test(prev)) {
      out.push({ level: s[1][0] === "=" ? 1 : 2, text: plain(prev.trim()), line: n - 1 });
      prev = "";
      continue;
    }
    prev = raw;
  }
  return out;
}

/** Miejsce treści nagłówka w linii, bez krzyżyków na początku i końcu. */
export function headingSpan(line: string): [number, number] {
  const m = /^( {0,3}#{1,6}[ \t]+)(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(line);
  if (m) return [m[1].length, m[1].length + m[2].length];
  // Sam krzyżyk bez treści albo nagłówek podkreślony znakami === lub ---.
  if (/^ {0,3}#{1,6}$/.test(line)) return [line.length, line.length];
  return [line.length - line.trimStart().length, line.trimEnd().length];
}

/**
 * Przenosi rozdział `from` (z podrozdziałami) przed nagłówek `to`; `to` równe liczbie nagłówków oznacza koniec.
 * Zwraca nową treść linii od `first` do `last` i nową linię nagłówka.
 */
export function moveSection(lines: string[], heads: { level: number; line: number }[], from: number, to: number) {
  const end = lines.length - (lines.at(-1) === "" ? 1 : 0);
  const a = heads[from].line;
  const after = heads.slice(from + 1).find((x) => x.level <= heads[from].level);
  const b = after ? after.line - 1 : end;
  const t = to < heads.length ? heads[to].line : end + 1;
  if (t >= a && t <= b + 1) return null;
  const block = lines.slice(a - 1, b);
  const rest = t < a ? lines.slice(t - 1, a - 1) : lines.slice(b, t - 1);
  const [x, y] = t < a ? [block, rest] : [rest, block];
  // Bez pustej linii nagłówek podkreślony znakami === skleiłby się z akapitem nad nim.
  const gap = x.at(-1)!.trim() ? [""] : [];
  // Pusta linia, która rozdzielała rozdziały, nie zostaje na końcu pliku.
  if (gap.length && Math.max(b, t - 1) === end && y.length > 1 && !y.at(-1)!.trim()) y.pop();
  const first = Math.min(a, t);
  return { first, last: t < a ? b : t - 1, text: [...x, ...gap, ...y].join("\n"), line: t < a ? first : first + x.length + gap.length };
}

/** Cel dla przesunięcia rozdziału o jedno miejsce wśród rozdziałów tego samego poziomu albo -1. */
export function siblingTarget(heads: { level: number }[], i: number, up: boolean): number {
  const { level } = heads[i];
  const step = up ? -1 : 1;
  let j = i + step;
  while (heads[j] && heads[j].level > level) j += step;
  if (heads[j]?.level !== level) return -1;
  if (up) return j;
  j++;
  while (heads[j] && heads[j].level > level) j++;
  return j;
}

/** Numery nagłówków, np. 1.2. Jedyny H1 na początku to tytuł i nie dostaje numeru. */
export function headingNumbers(levels: number[]): string[] {
  const title = levels[0] === 1 && levels.lastIndexOf(1) === 0 && levels.length > 1;
  const stack: { level: number; n: number }[] = [];
  return levels.map((level, i) => {
    if (title && !i) return "";
    let last = 0;
    while (stack.length && stack.at(-1)!.level >= level) last = stack.pop()!.n;
    stack.push({ level, n: last + 1 });
    return stack.map((x) => x.n).join(".");
  });
}

const plain = (s: string) =>
  s
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/(\*\*|__|~~|==|`|\*)/g, "");

/** Wynik dopasowania rozmytego: wyższy jest lepszy, -1 oznacza brak. */
export function fuzzy(query: string, target: string) {
  const q = query.toLowerCase();
  const s = target.toLowerCase();
  if (!q) return 0;
  const at = s.indexOf(q);
  if (at >= 0) return 1000 - at - s.length / 100 + (at === 0 || /[\s/\\_.-]/.test(s[at - 1]) ? 200 : 0);
  let i = 0;
  let score = 0;
  let last = -2;
  for (const ch of q) {
    if (ch === " ") continue;
    const j = s.indexOf(ch, i);
    if (j < 0) return -1;
    score += j === last + 1 ? 8 : j === 0 || /[\s/\\_.-]/.test(s[j - 1]) ? 6 : 1;
    last = j;
    i = j + 1;
  }
  return score - s.length / 100;
}

export type Align = "" | "left" | "center" | "right";
export interface Table {
  rows: string[][];
  align: Align[];
}
export interface Cell {
  text: string;
  /** Pozycja treści komórki w linii. */
  from: number;
  to: number;
}

export function splitRow(line: string): Cell[] {
  const cells: Cell[] = [];
  let start = 0;
  let code = false;
  const push = (end: number) => {
    const raw = line.slice(start, end);
    const lead = raw.length - raw.trimStart().length;
    const text = raw.trim();
    const from = text ? start + lead : Math.min(start + 1, end);
    cells.push({ text, from, to: from + text.length });
    start = end + 1;
  };
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\\") i++;
    else if (line[i] === "`") code = !code && line.indexOf("`", i + 1) > 0;
    else if (line[i] === "|" && !code) push(i);
  }
  push(line.length);
  if (/^\s*\|/.test(line)) cells.shift();
  if (cells.length > 1 && !cells.at(-1)!.text && /\|\s*$/.test(line)) cells.pop();
  return cells;
}

export function parseTable(src: string): Table | null {
  const lines = src.split("\n");
  if (lines.length < 2) return null;
  const marks = splitRow(lines[1]).map((c) => c.text);
  if (!marks.length || !marks.every((m) => /^:?-+:?$/.test(m))) return null;
  const align = marks.map((m): Align =>
    m.startsWith(":") ? (m.endsWith(":") && m.length > 1 ? "center" : "left") : m.endsWith(":") ? "right" : "",
  );
  const rows = [lines[0], ...lines.slice(2)].map((l) => {
    const r = splitRow(l).map((c) => c.text);
    while (r.length < align.length) r.push("");
    return r;
  });
  // Nadmiarowych komórek nie wolno zgubić, więc tabela rośnie do najszerszego wiersza.
  const n = Math.max(...rows.map((r) => r.length));
  while (align.length < n) align.push("");
  for (const r of rows) while (r.length < n) r.push("");
  return { rows, align };
}

const width = (s: string) => [...s].length;

export function formatTable({ rows, align }: Table) {
  const w = align.map((_, i) => Math.max(3, ...rows.map((r) => width(r[i]))));
  const pad = (s: string, i: number) => {
    const gap = w[i] - width(s);
    if (align[i] === "right") return " ".repeat(gap) + s;
    if (align[i] === "center") return " ".repeat(gap >> 1) + s + " ".repeat(gap - (gap >> 1));
    return s + " ".repeat(gap);
  };
  const row = (r: string[]) => `| ${r.map(pad).join(" | ")} |`;
  const rule = align.map((a, i) => {
    const l = a === "left" || a === "center" ? ":" : "";
    const r = a === "right" || a === "center" ? ":" : "";
    return l + "-".repeat(w[i] - l.length - r.length) + r;
  });
  return [row(rows[0]), `| ${rule.join(" | ")} |`, ...rows.slice(1).map(row)].join("\n");
}

export function countWords(chunks: Lines) {
  let words = 0;
  let chars = 0;
  for (const s of chunks) {
    chars += s.length;
    words += s.match(/[\p{L}\p{N}]+(?:['’.-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
  }
  return { words, chars };
}

/** Długość wspólnego początku i końca dwóch napisów, do pokazania samej różnicy. */
export function sameEnds(a: string, b: string): [number, number] {
  const max = Math.min(a.length, b.length);
  let x = 0;
  while (x < max && a[x] === b[x]) x++;
  // Nie wolno rozciąć pary zastępczej, na przykład emoji.
  if (x && /[\ud800-\udbff]/.test(a[x - 1])) x--;
  let y = 0;
  while (y < max - x && a[a.length - 1 - y] === b[b.length - 1 - y]) y++;
  if (y && /[\udc00-\udfff]/.test(a[a.length - y])) y--;
  return [x, y];
}

/** Kolejność w drzewie: foldery zawsze pierwsze, przy tej samej dacie decyduje nazwa. */
export function sortEntries<T extends { dir: boolean; modified: number; created: number }>(list: T[], by: "name" | "modified" | "created", desc: boolean, name: (e: T) => string): T[] {
  const c = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const names = new Map(list.map((e) => [e, name(e)]));
  const byName = (a: T, b: T) => c.compare(names.get(a)!, names.get(b)!);
  const k = desc ? -1 : 1;
  return [...list].sort((a, b) => +b.dir - +a.dir || (by === "name" ? k * byName(a, b) : k * (a[by] - b[by]) || byName(a, b)));
}

/** Podstawia pola szablonu. Bez tytułu kursor staje w miejscu pierwszego {{title}}. */
export function fillTemplate(text: string, title: string, date: string, time: string) {
  const src = text.replace(/\r\n?/g, "\n").replace(/\{\{\s*date\s*\}\}/g, () => date).replace(/\{\{\s*time\s*\}\}/g, () => time);
  const at = src.search(TITLE);
  return { text: src.replace(new RegExp(TITLE, "g"), () => title), cursor: at < 0 ? 0 : at + title.length };
}
export const TITLE = /\{\{\s*title\s*\}\}/;

/** Nazwa tagu bez krzyżyka albo null, gdy edytor by jej nie rozpoznał. */
export function tagName(s: string) {
  const n = s.trim().replace(/^#/, "");
  return /^(?=[\p{N}_/-]*\p{L})[\p{L}\p{N}_][\p{L}\p{N}_/-]*$/u.test(n) && !/\/$|\/\//.test(n) ? n : null;
}

export const DUE = /(?:📅\s*|\b(?:due|termin)::?\s*)(\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))\b/iu;
/** Zadania z niezapisanego tekstu. Pliki na dysku czyta tak samo `tasks.rs`. */
export function taskLines(lines: Lines) {
  const out: { line: number; text: string; done: boolean; due: string | null }[] = [];
  let fence = "";
  let n = 0;
  for (const l of lines) {
    n++;
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(l)?.[1];
    if (f && (!fence || (f[0] === fence[0] && f.length >= fence.length))) fence = fence ? "" : f;
    const m = fence ? null : /^[\s>]*(?:[-*+]|\d{1,9}[.)])\s+\[([ xX])\]\s+(\S.*)$/.exec(l);
    if (m) out.push({ line: n, text: m[2].trimEnd(), done: m[1] !== " ", due: DUE.exec(m[2])?.[1] ?? null });
  }
  return out;
}
