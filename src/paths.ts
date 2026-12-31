/** Ścieżki względne i cele wikilinków. */
import { dirName, safeDecode, sepOf, stem } from "./text";

/** Ścieżka do `to` względem folderu pliku `from`, z ukośnikami `/`. Na innym dysku Windows zostaje pełna. */
export function relativeTo(from: string, to: string) {
  const a = dirName(from).split(/[\\/]/);
  const b = to.split(/[\\/]/);
  const win = sepOf(from) === "\\";
  let i = 0;
  while (i < a.length && i < b.length - 1 && (win ? a[i].toLowerCase() === b[i].toLowerCase() : a[i] === b[i])) i++;
  if (!i) return to;
  return [...a.slice(i).map(() => ".."), ...b.slice(i)].join("/");
}
export const relativeHref = (from: string, to: string) => encodeURI(relativeTo(from, to)).replace(/[?#]/g, encodeURIComponent);

const norm = (p: string) => p.toLowerCase().replaceAll("\\", "/");
/** Plik, na który wskazuje `[[nazwa]]` albo `[[folder/nazwa]]`. */
export function wikiTarget(name: string, files: string[]): string | undefined {
  const want = norm(safeDecode(name).trim()).replace(/\.md$/, "");
  const hits = files.filter((f) => stem(f).toLowerCase() === want.split("/").pop());
  return hits.find((f) => norm(f).replace(/\.[^.]+$/, "").endsWith(want)) ?? hits[0];
}
