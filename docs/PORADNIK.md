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

Prawy przycisk na tagu w panelu zmienia jego nazwę albo usuwa go we wszystkich plikach. Najpierw zobaczysz listę zmian.

### Szukanie i zamiana w folderze

Otwórz panel szukania i rozwiń strzałką pole **Zamień na**. **Podgląd** pokazuje każdy plik przed zmianą i po niej; odznacz te, których nie chcesz ruszać. Gdy historia wersji jest włączona, poprzednia treść zostaje w historii.

### Dwa dokumenty obok siebie

Ctrl/Cmd+Shift+B dzieli okno, a F6 przechodzi do drugiego panelu. Plik otworzysz obok także z menu prawego przycisku w drzewie i na karcie. Oba panele można edytować i każdy ma własny widok.

### Drzewo plików

Przycisk z trzema liniami nad drzewem ustawia kolejność, pokazuje tytuły zamiast nazw plików oraz pliki ukryte.

### Wklejanie i import

Tekst skopiowany ze strony WWW, Worda lub Google Docs wkleja się jako Markdown. Ctrl/Cmd+Shift+V wkleja go bez formatowania. **Importuj dokument** zamienia plik Worda, ODT, EPUB, HTML, RTF lub LaTeX na nowy plik `.md`, a obrazy z Worda, ODT, EPUB i RTF zapisuje w `assets/`. Import wymaga programu [Pandoc](https://pandoc.org/installing.html).

### Spis treści i osadzanie notatek

`[toc]` w osobnej linii pokazuje spis treści. `![[Notatka]]` wstawia treść innej notatki, `![[Notatka#Rozdział]]` tylko jeden rozdział, a `![[zdjęcie.png|300]]` obraz o szerokości 300 pikseli.

Listę definicji zapiszesz tak:

```md
Termin
: Wyjaśnienie
```

### Notatka na dziś, cel słów i cudzysłowy

**Notatka na dziś** otwiera lub tworzy plik z dzisiejszą datą. Folder, szablon i dzienny cel słów ustawisz w ustawieniach. Tam też włączysz zamianę prostych cudzysłowów na polskie i `--` na myślnik; Backspace zaraz po zamianie ją cofa.

### Rozdziały

W konspekcie przeciągnij nagłówek w nowe miejsce. Rozdział przenosi się razem z podrozdziałami. Z klawiatury: Alt+↑ i Alt+↓ na pozycji konspektu.

Prawy przycisk albo F2 na pozycji konspektu zmienia treść nagłówka razem z linkami do niego, w tym dokumencie i w całym folderze. Zmiany w innych plikach zobaczysz przed zapisem. Nagłówek przepisany ręcznie w tekście nie poprawia linków.

### Historia wersji

Każdy zapis zostawia kopię na Twoim komputerze: do 100 wersji pliku, przez 90 dni, dla plików do 5 MB. Zapisy w odstępie krótszym niż 5 minut łączą się w jeden. **Historia wersji** (Ctrl/Cmd+Alt+H) porównuje kopię z obecnym tekstem. W ustawieniach wyłączysz historię albo ją usuniesz.

### Szablony

**Nowy z szablonu** (Ctrl/Cmd+Alt+N) tworzy dokument z pliku `.md` w folderze szablonów. Program podstawia `{{title}}`, `{{date}}` i `{{time}}`. Własny szablon dodasz poleceniem **Zapisz jako szablon**.

### Word, EPUB, OpenDocument i LaTeX

Zainstaluj [Pandoc](https://pandoc.org/installing.html), a potem wybierz z palety format eksportu. **Eksportuj cały folder** zapisuje wszystkie dokumenty do nowego folderu i nie zmienia oryginałów. **Eksportuj folder jako jeden dokument** łączy wybrane pliki w ustalonej kolejności.

Własny wygląd Worda: polecenie **Folder eksportu** otwiera folder, w którym zapisz wzorzec `reference.docx` (dla OpenDocument `reference.odt`).

### Metadane

Panel **Metadane** pokazuje pola z początku dokumentu. Zmiana jednego pola nie rusza pozostałych. Prawy przycisk na nazwie zmienia ją albo usuwa pole we wszystkich plikach, a **Dopisz pole do wielu plików** dodaje je tam, gdzie go nie ma. Przed zapisem zobaczysz listę zmian.

### Zadania z folderu

Panel **Zadania** zbiera linie `- [ ] zadanie` ze wszystkich plików. Termin dopisz jako `termin:2027-05-01` albo `📅 2027-05-01`. Kliknięcie tekstu otwiera plik, a zaznaczenie pola zmienia go od razu.

### Aliasy, linki do akapitu i wzmianki

`aliases: [Mapa, Plan miasta]` w metadanych dodaje notatce inne nazwy, których możesz używać w `[[linkach]]`. **Kopiuj link do akapitu** dopisuje na końcu akapitu oznaczenie `^id` i kopiuje gotowy link `[[Notatka#^id]]`. Pod linkami zwrotnymi program pokazuje **wzmianki bez linku**, czyli miejsca z nazwą notatki, i zamienia wybrane na linki.

### Graf powiązań i ulubione

**Graf powiązań** rysuje notatki z folderu i linki między nimi. Kliknij punkt, aby otworzyć notatkę. Ulubiony plik dodasz prawym przyciskiem w drzewie; zobaczysz go na górze listy.

### Zaszyfrowane notatki

**Zaszyfruj notatkę** tworzy plik `Notatka.md.age`, który otworzysz tylko z hasłem. Ten sam format odczyta program [age](https://age-encryption.org/).

- Hasła nie da się odzyskać.
- Zwykła wersja trafia do kosza, a jej historia w mdCraft znika. Opróżnij kosz. Kopie w git i kopiach zapasowych zostają.
- Szyfrowana jest treść. Nazwa pliku i obrazy z `assets/` pozostają jawne.
- Zaszyfrowane notatki nie mają historii wersji i nie pojawiają się w wynikach szukania.

### Diagramy

Blok kodu z nazwą `mermaid`, `plantuml`, `dot` lub `d2` zamienia się w rysunek:

````md
```dot
digraph { pomysł -> szkic -> tekst }
```
````

Wszystko działa bez internetu. Z tego powodu PlantUML nie wczyta zewnętrznych bibliotek ani plików przez `!include`.

### Równania i makra

Równanie z etykietą dostaje numer, a `\eqref` do niego odsyła:

```md
$$
E = mc^2 \label{energia}
$$

Ze wzoru $\eqref{energia}$ wynika…
```

Własne skróty wpisz w metadanych:

```yaml
---
macros:
  \RR: \mathbb{R}
---
```

### Obrazy, podpisy i rysunki

Podpis pod obrazem zapiszesz jako `![opis](plik.png "Podpis")` albo `![[plik.png|Podpis|300]]`. Obraz musi stać sam w akapicie.

**Rysunek** otwiera tablicę i wstawia gotowy plik SVG. Aby go poprawić, ustaw kursor przy obrazie i wybierz to samo polecenie.

**Nieużywane załączniki** pokazuje pliki, do których nie prowadzi żaden dokument z folderu. Zaznaczone trafiają do kosza.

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

Wpisz `[@` i wybierz pozycję. `[@kowalski2020, s. 3; @nowak2021]` pokaże się jako (Kowalski, 2020, s. 3; Nowak, 2021), a `-@klucz` poda sam rok. Podgląd, wydruk i eksport dostają na końcu listę źródeł.

Styl, na przykład APA lub IEEE, wybierasz w ustawieniach w polu **Styl cytowań**. Własny plik `.csl` włóż do folderu z polecenia **Folder eksportu**.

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

Right-click a tag in the panel to rename or remove it in every file. You see the list of changes first.

### Find and replace in a folder

Open the search panel and expand **Replace with**. The preview shows each file before and after; untick the ones you want to leave alone. With version history on, the previous text stays in the history.

### Two documents side by side

Ctrl/Cmd+Shift+B splits the window and F6 moves to the other pane. You can also right-click a file or tab to open it beside the current one. Both panes are editable and each has its own view.

### File tree

The button with three lines above the tree sets the order and shows titles instead of file names, or hidden files.

### Paste and import

Text copied from a web page, Word or Google Docs pastes as Markdown. Ctrl/Cmd+Shift+V pastes it without formatting. **Import document** turns a Word, ODT, EPUB, HTML, RTF or LaTeX file into a new `.md` file and saves images from Word, ODT, EPUB and RTF in `assets/`. Import needs [Pandoc](https://pandoc.org/installing.html).

### Table of contents and embeds

`[toc]` on its own line shows a table of contents. `![[Note]]` inserts another note, `![[Note#Section]]` only one section, and `![[photo.png|300]]` an image 300 pixels wide. Write a definition list as a term on one line and `: explanation` on the next.

### Daily note, word goal and quotes

**Today’s note** opens or creates a file with today’s date. Set its folder, the template and the daily word goal in Settings. You can also turn on curly quotes and dashes there; press Backspace right after a change to undo it.

### Sections

Drag a heading in the outline to move the section with its subsections. From the keyboard, press Alt+↑ or Alt+↓ on an outline item.

### Version history

Each save keeps a copy on your computer: up to 100 versions per file, for 90 days, for files up to 5 MB. Saves less than 5 minutes apart are merged. **Version history** (Ctrl/Cmd+Alt+H) compares a copy with the current text. You can turn the history off or delete it in Settings.

### Templates

**New from template** (Ctrl/Cmd+Alt+N) starts a document from a `.md` file in the templates folder and fills in `{{title}}`, `{{date}}` and `{{time}}`. Add your own with **Save as template**.

### Word, EPUB, OpenDocument and LaTeX

Install [Pandoc](https://pandoc.org/installing.html), then choose an export format from the palette. **Export whole folder** writes every document to a new folder and leaves the originals unchanged. **Export folder as one document** merges the files you choose, in your order.

For your own Word styling, save a `reference.docx` (or `reference.odt`) in the folder opened by **Export folder (templates and styles)**. You can put your own `.csl` citation styles there too, then choose one in Settings.

### Metadata

The **Metadata** panel shows the fields at the top of a document. Editing one leaves the others untouched. Right-click a name to rename or remove the field in every file, or use **Add a field to many files**. You see the list of changes before anything is saved.

### Folder tasks

The **Tasks** panel collects `- [ ] task` lines from every file. Write a due date as `due:2027-05-01` or `📅 2027-05-01`. Click the text to open the file, or tick the box to change it right away.

### Aliases, paragraph links and mentions

`aliases: [Map, City plan]` in the metadata gives a note other names to use in `[[links]]`. **Copy link to paragraph** adds a `^id` mark to the paragraph and copies a `[[Note#^id]]` link. Below the backlinks, the app lists **unlinked mentions** of the note and turns the ones you choose into links.

### Link graph and favorites

**Link graph** draws the notes in the folder and the links between them. Click a dot to open the note. Right-click a file in the tree to make it a favorite; it then stays at the top of the list.

### Encrypted notes

**Encrypt note** creates a `Note.md.age` file that opens only with a password. The [age](https://age-encryption.org/) program reads the same format.

- The password can’t be recovered.
- The plain version goes to the trash and its mdCraft history is deleted. Empty the trash. Copies in git and in backups remain.
- Only the text is encrypted. The file name and images in `assets/` stay readable.
- Encrypted notes have no version history and don’t appear in search results.

### Diagrams

A code block named `mermaid`, `plantuml`, `dot` or `d2` turns into a drawing. Everything works offline, so PlantUML can’t load external libraries or files with `!include`.

### Equations and macros

A `$$` equation with `\label{energy}` gets a number, and `$\eqref{energy}$` refers to it. Put your own shortcuts in the metadata under `macros:`, one per line, such as `\RR: \mathbb{R}`.

### Images, captions and drawings

Write a caption as `![alt](file.png "Caption")` or `![[file.png|Caption|300]]`. The image must be alone in its paragraph.

**Drawing** opens a board and inserts an SVG file. To edit it later, place the cursor at the image and choose the same command.

**Unused attachments** lists files that no document in the folder refers to. The ones you tick go to the trash.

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
