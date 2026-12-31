// Przykładowa wtyczka mdCraft / Sample mdCraft plugin.
// run() dostaje { text, whole, lang } i zwraca nowy tekst. text to zaznaczenie
// albo cały dokument (wtedy whole === true). Wtyczka nie widzi plików ani sieci.
plugin({
  name: { pl: "Tekst", en: "Text" },
  commands: [
    {
      id: "sort",
      name: { pl: "Sortuj linie", en: "Sort lines" },
      run({ text }) {
        const abc = "aąbcćdeęfghijklłmnńoópqrsśtuvwxyzźż";
        const key = (s) => [...s.toLowerCase()].map((c) => String.fromCharCode(abc.includes(c) ? 200 + abc.indexOf(c) : c.charCodeAt(0) % 200)).join("");
        return text.split("\n").sort((a, b) => (key(a) < key(b) ? -1 : 1)).join("\n");
      },
    },
    {
      id: "nbsp",
      name: { pl: "Twarde spacje po a, i, o, u, w, z", en: "Non-breaking spaces after Polish one-letter words" },
      run: ({ text }) => text.replace(/(^|[\s(„])([aiouwzAIOUWZ]) (?=\S)/gm, "$1$2\u00a0"),
    },
  ],
});
