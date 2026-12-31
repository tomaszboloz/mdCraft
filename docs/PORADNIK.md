# Poradnik / Guide

[Polski](#polski) · [English](#english)

## Polski

### Cytowania

Połóż plik `.bib` obok dokumentu albo wskaż go w metadanych:

```yaml
---
bibliography: zrodla.bib
---
```

Wpisz `[@` i wybierz pozycję. `[@kowalski2020, s. 3; @nowak2021]` pokaże się jako (Kowalski, 2020, s. 3; Nowak, 2021), a `-@klucz` poda sam rok. Podgląd, wydruk i HTML dostają na końcu listę źródeł.

### Gramatyka

1. Pobierz [LanguageTool](https://languagetool.org/download/LanguageTool-stable.zip) i rozpakuj. Potrzebna jest Java 17 lub nowsza.
2. W jego folderze uruchom `java -cp languagetool-server.jar org.languagetool.server.HTTPServer --port 8081`.
3. W mdCraft wybierz z palety **Sprawdź gramatykę** albo włącz sprawdzanie na stałe w ustawieniach.

### Prezentacja

Rozdziel slajdy linią `---` i wybierz **Prezentacja** (Ctrl/Cmd+Shift+Enter). Bez linii nowy slajd zaczyna się od nagłówka H1 lub H2. Strzałki zmieniają slajd, Esc kończy.

### Wtyczki

Polecenie **Folder wtyczek** otwiera folder z [przykładem](wtyczka-przyklad.js). Wtyczka to plik `.js`:

```js
plugin({
  name: "Moja wtyczka",
  commands: [{ id: "wielkie", name: "Wielkie litery", run: ({ text }) => text.toUpperCase() }],
});
```

`run` dostaje zaznaczenie albo cały dokument i zwraca nowy tekst. Polecenia pojawiają się w palecie, a zmianę można cofnąć.

### Terminal

```sh
mdcraft html notatka.md -o notatka.html
mdcraft search ~/Notatki "szukany tekst" --case
```

Na macOS program jest w `/Applications/mdCraft.app/Contents/MacOS/mdcraft`.

## English

### Citations

Put a `.bib` file next to the document, or name it in the metadata with `bibliography: sources.bib`. Type `[@` and pick an entry. `[@smith2020, p. 3]` shows as (Smith, 2020, p. 3), and `-@key` gives the year only. The preview, print and HTML get a list of references at the end.

### Grammar

Download [LanguageTool](https://languagetool.org/download/LanguageTool-stable.zip) (Java 17 or newer) and run `java -cp languagetool-server.jar org.languagetool.server.HTTPServer --port 8081` in its folder. Then choose **Check grammar** from the palette, or turn it on in Settings.

### Presentation

Separate slides with `---` and choose **Presentation** (Ctrl/Cmd+Shift+Enter). Without separators, each H1 or H2 starts a slide. Arrow keys move, Esc ends.

### Plugins

**Plugins folder** opens a folder with a [sample](wtyczka-przyklad.js). `run` gets the selection, or the whole document, and returns new text. Commands appear in the palette and can be undone.

### Terminal

`mdcraft html note.md -o note.html` converts a file, and `mdcraft search ~/Notes "text" --case` searches a folder. On macOS the program is at `/Applications/mdCraft.app/Contents/MacOS/mdcraft`.
