/** Własne makra LaTeX, numery równań i odwołania do nich. */
import { frontmatterEnd } from "./text";

export interface MathDoc {
  macros: Record<string, string>;
  /** Etykieta z `\label{…}` → numer albo treść `\tag{…}`. */
  labels: Map<string, string>;
  /** Zmienia się, gdy wzory trzeba narysować od nowa. */
  sig: string;
}

/** Treść w nawiasach klamrowych od pozycji `at` i miejsce za nimi. */
function group(s: string, at: number): [string, number] | null {
  let depth = 0;
  for (let i = at; i < s.length; i++) {
    if (s[i] === "\\") i++;
    else if (s[i] === "{") depth++;
    else if (s[i] === "}" && !--depth) return [s.slice(at + 1, i), i + 1];
  }
  return null;
}

const DEF = /\\(newcommand|renewcommand|providecommand|DeclareMathOperator|g?def)(\*?)\s*(?:\{\s*(\\[a-zA-Z]+)\s*\}|(\\[a-zA-Z]+))\s*(?:\[\d\]\s*)?(?:#\d\s*)*(?=\{)/g;
/** Zbiera definicje do `into` i zwraca wzór bez nich. */
export function takeMacros(tex: string, into: Record<string, string>) {
  if (!/\\(?:new|renew|provide)command|\\DeclareMath|\\g?def\b/.test(tex)) return tex;
  let out = "";
  let at = 0;
  DEF.lastIndex = 0;
  for (let m = DEF.exec(tex); m; m = DEF.exec(tex)) {
    const g = group(tex, m.index + m[0].length);
    if (!g) break;
    const body = m[1] === "DeclareMathOperator" ? `\\operatorname${m[2]}{${g[0]}}` : g[0];
    into[m[3] ?? m[4]] = body;
    out += tex.slice(at, m.index);
    DEF.lastIndex = at = g[1];
  }
  return out + tex.slice(at);
}

/** Pole `macros` w metadanych: wcięte linie `\RR: \mathbb{R}`. */
export function metaMacros(text: string, into: Record<string, string>) {
  const lines = text.slice(0, 20_000).split("\n");
  const end = frontmatterEnd(lines);
  const from = lines.findIndex((l, i) => i < end && /^macros:\s*$/.test(l));
  if (from < 0) return;
  for (const l of lines.slice(from + 1, end - 1)) {
    const m = /^\s+(['"]?)\\{0,2}([a-zA-Z]+)\1\s*:\s*(.+?)\s*$/.exec(l);
    if (!m) {
      if (/^\S/.test(l)) break;
      continue;
    }
    const q = /^(["'])(.*)\1$/.exec(m[3]);
    into[`\\${m[2]}`] = !q ? m[3] : q[1] === '"' ? q[2].replaceAll("\\\\", "\\") : q[2].replaceAll("''", "'");
  }
}

const LABEL = /\\label\s*\{([^{}]+)\}/g;
const TAG = /\\tag\*?\s*(?=\{)/;
const labelsIn = (tex: string) => [...tex.matchAll(LABEL)].map((m) => m[1].trim());

/** `sources`: treść plików z metadanymi; `blocks`: wzory blokowe w kolejności występowania. */
export function mathDoc(sources: string[], blocks: string[]): MathDoc {
  const macros: Record<string, string> = {};
  // Przy takiej samej nazwie wygrywa pierwszy dokument, czyli ten otwarty.
  for (const s of [...sources].reverse()) metaMacros(s, macros);
  for (const b of blocks) takeMacros(b, macros);
  const labels = new Map<string, string>();
  let n = 0;
  for (const b of blocks) {
    const names = labelsIn(b);
    if (!names.length) continue;
    const tag = TAG.exec(b);
    const text = tag && group(b, tag.index + tag[0].length)?.[0];
    const no = text || String(++n);
    for (const x of names) if (!labels.has(x)) labels.set(x, no);
  }
  return { macros, labels, sig: JSON.stringify([macros, [...labels]]) };
}
export const NO_MATH = mathDoc([], []);

/** Wzory blokowe z samego tekstu, bez bloków kodu. */
export function mathInText(text: string): MathDoc {
  if (!/\\(?:label|(?:new|renew|provide)command|DeclareMath|g?def)\b|^macros:/m.test(text)) return NO_MATH;
  const clean = text.replace(/^( {0,3})(`{3,}(?!`)|~{3,}(?!~))[^\n]*\n[\s\S]*?(?:^ {0,3}\2[`~]*[ \t]*$|$(?![\s\S]))/gm, "").replace(/`[^`\n]*`/g, "");
  return mathDoc([text], [...clean.matchAll(/\$\$([^$]+)\$\$/g)].map((m) => m[1]));
}

const ENV: Record<string, string> = { align: "aligned", gather: "gathered", multline: "gathered", alignat: "alignedat", equation: "" };
export interface Formula {
  tex: string;
  /** Numer równania, jeśli ma etykietę. */
  no?: string;
  /** Etykiety, czyli miejsca, do których prowadzą odwołania. */
  ids: string[];
}
/** Zamienia zapis LaTeX spoza KaTeX na taki, który KaTeX rozumie. */
export function prepareMath(src: string, block: boolean, doc: MathDoc): Formula {
  let tex = takeMacros(src, {});
  const ids = block ? labelsIn(tex) : [];
  if (doc.labels.size) tex = tex.replace(/\\(eq)?ref\s*\{([^{}]+)\}/g, (_, eq, id) => refText(doc, !!eq, id.trim()).replace(/^.*$/, (s) => `\\text{${s}}`));
  if (!block) return { tex, ids };
  tex = tex.replace(LABEL, "");
  if (!ids.length) {
    // KaTeX numerowałby te wzory osobno, od jedynki.
    if (doc.labels.size) tex = tex.replace(/\\(begin|end)\{(align|gather|alignat|equation)\}/g, "\\$1{$2*}");
    return { tex, ids };
  }
  const tag = TAG.exec(tex);
  if (tag) {
    const g = group(tex, tag.index + tag[0].length);
    if (g) tex = tex.slice(0, tag.index) + tex.slice(g[1]);
  }
  tex = tex.replace(/\\(begin|end)\{(align|gather|multline|alignat|equation)\*?\}/g, (_, side, env) => (ENV[env] ? `\\${side}{${ENV[env]}}` : ""));
  return { tex: tex.trim(), no: doc.labels.get(ids[0]), ids };
}
export const refText = (doc: MathDoc, eq: boolean, id: string) => {
  const n = doc.labels.get(id) ?? "?";
  return eq ? `(${n})` : n;
};
/** Wzór, który jest samym odwołaniem: `$\eqref{eq:x}$`. */
export function onlyRef(tex: string): { eq: boolean; id: string } | null {
  const m = /^\s*\\(eq)?ref\s*\{([^{}]+)\}\s*$/.exec(tex);
  return m && { eq: !!m[1], id: m[2].trim() };
}
