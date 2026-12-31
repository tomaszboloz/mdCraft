/** Dzienny cel słów: ile słów przybyło dzisiaj we wszystkich oknach. */
import type { ChangeDesc, Text } from "@codemirror/state";
import { countWords } from "./text";

/** Zmiana liczby słów. Liczy tylko linie objęte zmianą, więc duży plik nie spowalnia pisania. */
export function wordDelta(before: Text, after: Text, changes: ChangeDesc) {
  let a = Infinity, b = -1, c = Infinity, d = -1;
  changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    a = Math.min(a, fromA);
    b = Math.max(b, toA);
    c = Math.min(c, fromB);
    d = Math.max(d, toB);
  });
  if (b < 0) return 0;
  const words = (t: Text, from: number, to: number) => countWords(t.iterRange(t.lineAt(from).from, t.lineAt(to).to)).words;
  return words(after, c, d) - words(before, a, b);
}

/** Nowy stan licznika. Suma może być ujemna: usunięcie akapitu i cofnięcie ma dać zero, a nie zysk. */
export const addWords = (was: { date: string; words: number } | null, date: string, n: number) => ({
  date,
  words: (was?.date === date ? was.words : 0) + n,
});

export const today = () => new Date().toLocaleDateString("sv");
const KEY = "words-today";
// Pamięć przeglądarki jest wspólna dla okien programu, więc każde dolicza do tej samej sumy.
const read = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null") as { date: string; words: number } | null;
  } catch {
    return null;
  }
};
export const wordsToday = () => Math.max(0, addWords(read(), today(), 0).words);
export function countToday(n: number) {
  if (!n) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(addWords(read(), today(), n)));
  } catch {
    // Brak miejsca w pamięci nie może przeszkodzić w pisaniu.
  }
}
