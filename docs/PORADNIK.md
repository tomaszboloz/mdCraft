# Poradnik / Guide

[Polski](#polski) · [English](#english)

## Polski

### AI: ChatGPT, Claude i Gemini

mdCraft korzysta z oficjalnych programów tych firm, zalogowanych na Twoje konto. Nie potrzebujesz klucza API. Zainstaluj co najmniej jeden i zaloguj się w terminalu:

| Usługa | Program | Logowanie |
| --- | --- | --- |
| ChatGPT | [Codex CLI](https://github.com/openai/codex) | `codex login` |
| Claude | [Claude Code](https://github.com/anthropics/claude-code) | `claude auth login` |
| Gemini | Antigravity CLI | `agy login` |

Zaznacz tekst i naciśnij Ctrl/Cmd+J. Bez zaznaczenia polecenie dotyczy całego dokumentu. Lista modeli pochodzi z Twojego konta. Odpowiedź możesz poprawić, a do dokumentu trafi dopiero po kliknięciu **Zastąp** lub **Wstaw poniżej**. Zapytania zużywają limit Twojej subskrypcji.

### Tagi

Wpisz `#temat` albo `#praca/pilne`. Tag zaczyna się po spacji i ma w sobie choć jedną literę. Tagi możesz też podać w metadanych: `tags: [praca, plan]`. Panel **Tagi** pokazuje wszystkie tagi z folderu, a Ctrl/Cmd+klik na tagu otwiera pliki, które go mają.

### Rozdziały

W konspekcie przeciągnij nagłówek w nowe miejsce. Rozdział przenosi się razem z podrozdziałami. Z klawiatury: Alt+↑ i Alt+↓ na pozycji konspektu.

### Historia wersji

Każdy zapis zostawia kopię na Twoim komputerze: do 100 wersji pliku, przez 90 dni, dla plików do 5 MB. Zapisy w odstępie krótszym niż 5 minut łączą się w jeden. **Historia wersji** (Ctrl/Cmd+Alt+H) porównuje kopię z obecnym tekstem. W ustawieniach wyłączysz historię albo ją usuniesz.

### Szablony

**Nowy z szablonu** (Ctrl/Cmd+Alt+N) tworzy dokument z pliku `.md` w folderze szablonów. Program podstawia `{{title}}`, `{{date}}` i `{{time}}`. Własny szablon dodasz poleceniem **Zapisz jako szablon**.

### Word, EPUB, OpenDocument i LaTeX

Zainstaluj [Pandoc](https://pandoc.org/installing.html), a potem wybierz z palety format eksportu. **Eksportuj cały folder** zapisuje wszystkie dokumenty do nowego folderu i nie zmienia oryginałów.

### Git

Gdy folder ma zmiany, nad drzewem plików pojawia się przycisk **Git: zapisz zmiany**. Zaznacz pliki i wpisz opis. Commit zostaje na Twoim komputerze; wysyłasz go sam poleceniem `git push`. Hooki repozytorium się nie uruchamiają.

### Okna

Ctrl/Cmd+Shift+N otwiera nowe okno. Kartę przeniesiesz do osobnego okna prawym przyciskiem myszy. Okna wracają po ponownym uruchomieniu.

### Własny motyw

Polecenie **Folder motywów** otwiera folder z przykładem. Dodaj tam plik `.css` i wybierz go w ustawieniach. Najważniejsze zmienne:

| Zmienna | Co zmienia |
| --- | --- |
| `--bg`, `--panel`, `--code` | Tło tekstu, panelu i kodu |
| `--text`, `--soft` | Tekst główny i pomocniczy |
| `--line`, `--hover`, `--tint` | Linie, podświetlenie, zaznaczona pozycja |
| `--accent`, `--on-accent` | Przyciski i linki oraz tekst na przyciskach |

Ciemną wersję ustaw w `:root[data-theme="dark"]`. Wydruk zawsze ma jasne kolory.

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

### AI: ChatGPT, Claude and Gemini

mdCraft uses the official programs of these companies, signed in to your account. You don’t need an API key. Install at least one and sign in from a terminal: [Codex CLI](https://github.com/openai/codex) with `codex login`, [Claude Code](https://github.com/anthropics/claude-code) with `claude auth login`, or Antigravity CLI with `agy login`.

Select text and press Ctrl/Cmd+J. With no selection, the request covers the whole document. The model list comes from your account. You can edit the answer, and it enters the document only when you click **Replace** or **Insert below**. Requests count towards your subscription limit.

### Tags

Type `#topic` or `#work/urgent`. A tag starts after a space and contains at least one letter. You can also use metadata: `tags: [work, plan]`. The **Tags** panel lists every tag in the folder, and Ctrl/Cmd+click on a tag shows the files that have it.

### Sections

Drag a heading in the outline to move the section with its subsections. From the keyboard, press Alt+↑ or Alt+↓ on an outline item.

### Version history

Each save keeps a copy on your computer: up to 100 versions per file, for 90 days, for files up to 5 MB. Saves less than 5 minutes apart are merged. **Version history** (Ctrl/Cmd+Alt+H) compares a copy with the current text. You can turn the history off or delete it in Settings.

### Templates

**New from template** (Ctrl/Cmd+Alt+N) starts a document from a `.md` file in the templates folder and fills in `{{title}}`, `{{date}}` and `{{time}}`. Add your own with **Save as template**.

### Word, EPUB, OpenDocument and LaTeX

Install [Pandoc](https://pandoc.org/installing.html), then choose an export format from the palette. **Export whole folder** writes every document to a new folder and leaves the originals unchanged.

### Git

When the folder has changes, a **Git: commit changes** button appears above the file tree. Tick the files and describe the change. The commit stays on your computer; push it yourself with `git push`. Repository hooks don’t run.

### Windows

Ctrl/Cmd+Shift+N opens a new window. Right-click a tab to move it to its own window. Windows come back after a restart.

### Custom theme

**Themes folder** opens a folder with a sample. Add a `.css` file there and choose it in Settings. The main variables are `--bg`, `--panel` and `--code` (backgrounds), `--text` and `--soft` (text), `--line`, `--hover` and `--tint` (lines and highlights), `--accent` and `--on-accent` (buttons and links). Put dark colors in `:root[data-theme="dark"]`. Print always uses light colors.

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
