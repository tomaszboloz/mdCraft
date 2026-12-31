export type Lang = "pl" | "en";
let lang: Lang = "pl";
export const setLang = (l: Lang) => {
  lang = l;
  document.documentElement.lang = l;
};
export const getLang = () => lang;

/** Tekst polski i angielski leżą obok siebie, więc żadne tłumaczenie nie może się zgubić. */
export const t = (pl: string, en: string) => (lang === "pl" ? pl : en);

/** Odmiana liczebnika: 1 słowo, 2 słowa, 5 słów. */
export function plural(n: number, one: string, few: string, many: string, en: [string, string]) {
  if (lang === "en") return `${n.toLocaleString("en")} ${n === 1 ? en[0] : en[1]}`;
  const d = n % 10;
  const h = n % 100;
  const form = n === 1 ? one : d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many;
  return `${n.toLocaleString("pl")} ${form}`;
}

/** Napisy wbudowanego panelu wyszukiwania. */
export const phrases = (): Record<string, string> =>
  lang === "en"
    ? {}
    : {
        "$ unchanged lines": "Linie bez zmian: $",
        Find: "Znajdź",
        Replace: "Zamień na",
        next: "następny",
        previous: "poprzedni",
        all: "wszystkie",
        "match case": "wielkość liter",
        "by word": "całe słowa",
        regexp: "regex",
        replace: "zamień",
        "replace all": "zamień wszystkie",
        close: "zamknij",
        "current match": "bieżące trafienie",
        "replaced $ matches": "zamieniono: $",
        "replaced match on line $": "zamieniono w linii $",
        "on line": "w linii",
        "Go to line": "Przejdź do linii",
        go: "przejdź",
        "Folded lines": "Zwinięte linie",
        "Unfolded lines": "Rozwinięte linie",
        to: "do",
        "folded code": "zwinięty fragment",
        unfold: "rozwiń",
        "Fold line": "Zwiń",
        "Unfold line": "Rozwiń",
      };
