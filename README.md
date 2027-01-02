# mdCraft

[![Testy](https://github.com/tomaszboloz/mdCraft/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/tomaszboloz/mdCraft/actions/workflows/test.yml)
[![Bezpieczeństwo](https://github.com/tomaszboloz/mdCraft/actions/workflows/security.yml/badge.svg?branch=main)](https://github.com/tomaszboloz/mdCraft/actions/workflows/security.yml)
[![Wydanie](https://img.shields.io/github/v/release/tomaszboloz/mdCraft?label=wydanie)](https://github.com/tomaszboloz/mdCraft/releases/latest)
[![Licencja MIT](https://img.shields.io/badge/licencja-MIT-0f6b5a)](LICENSE)

Szybki edytor Markdown dla macOS, Windows i Linux. Pracuje na zwykłych folderach i nie zmienia pliku, dopóki go nie zapiszesz.

[**Pobierz**](https://github.com/tomaszboloz/mdCraft/releases/latest) · [Polski](#polski) · [English](#english) · [Poradnik / Guide](docs/PORADNIK.md) · [Plan rozwoju](docs/PLAN.md) · [Zgłoś błąd](https://github.com/tomaszboloz/mdCraft/issues/new/choose)

![Okno mdCraft w jasnym motywie](docs/zrzuty/jasny.png)

<details><summary>Ciemny motyw / Dark theme</summary>

![Okno mdCraft w ciemnym motywie](docs/zrzuty/ciemny.png)

</details>

<details><summary>Zadania z folderu / Folder tasks</summary>

![Panel z zadaniami z całego folderu](docs/zrzuty/zadania.png)

</details>

<details><summary>Graf powiązań / Link graph</summary>

![Notatki i linki między nimi na grafie](docs/zrzuty/graf.png)

</details>

<details><summary>Dwa dokumenty obok siebie / Two documents side by side</summary>

![Dwa dokumenty otwarte obok siebie](docs/zrzuty/obok.png)

</details>

<details><summary>Historia wersji / Version history</summary>

![Porównanie wcześniejszej wersji z obecnym tekstem](docs/zrzuty/historia.png)

</details>

## Polski

### Co potrafi

- **Cztery widoki:** na żywo (formatowanie widać podczas pisania), źródło, podział i czytanie.
- **Prawdziwe foldery:** drzewo plików z sortowaniem i tytułami, karty, dwa dokumenty obok siebie, kilka okien, szybkie przechodzenie do pliku.
- **Szukanie i zamiana w całym folderze:** przed zapisem widzisz każdą zmianę i wybierasz pliki.
- **Połączone notatki:** `[[wikilinki]]` z podpowiedziami i podglądem po najechaniu, osadzanie `![[notatki]]`, linki zwrotne i tagi `#temat/podtemat`, których nazwę zmienisz we wszystkich plikach naraz.
- **AI z Twojej subskrypcji:** ChatGPT, Claude i Gemini poprawiają, skracają, streszczają i tłumaczą tekst. Program sam wykrywa dostępne modele, a wynik wstawiasz dopiero po sprawdzeniu.
- **Historia wersji:** porównujesz dokument z wcześniejszym zapisem i przywracasz go jednym przyciskiem.
- **Tabele:** klikasz komórkę i piszesz, Tab przechodzi dalej, polecenia dodają i usuwają wiersze oraz kolumny.
- **Zadania i metadane:** jeden panel zbiera zadania z całego folderu, drugi edytuje pola YAML, także w wielu plikach naraz.
- **Graf powiązań** pokazuje, jak łączą się notatki, a program wskaże wzmianki, z których możesz zrobić linki.
- **Zaszyfrowane notatki:** chronione hasłem, w otwartym formacie [age](https://age-encryption.org/).
- **Wzory:** KaTeX z numerami równań, odwołaniami i własnymi makrami.
- **Diagramy:** Mermaid, PlantUML, Graphviz i D2, także bez internetu.
- **Obrazy i rysunki:** obraz wklejasz lub upuszczasz, a rysunek robisz na tablicy w programie. Pliki trafiają do `assets/` obok dokumentu, a nieużywane znajdziesz i wyrzucisz jednym poleceniem.
- **Długie teksty:** konspekt z przeciąganiem rozdziałów, spis treści `[toc]`, zwijanie sekcji, tryb skupienia, numerowane nagłówki, dzienny cel słów.
- **Wklejanie i import:** tekst ze strony WWW, Worda lub Google Docs wkleja się jako Markdown, a pliki Worda, ODT, EPUB, HTML, RTF i LaTeX zamienisz na `.md`.
- **Szablony** dokumentów z tytułem, datą i godziną oraz notatka na dziś.
- **Klawiatura:** paleta poleceń, menu po wpisaniu `/`, klawisze Vim, własne skróty.
- **Praca naukowa:** cytowania `[@klucz]` z podpowiedziami i bibliografia z plików `.bib` w stylu APA, IEEE, Chicago i wielu innych (CSL).
- **Prezentacja:** slajdy z dokumentu, rozdzielone linią `---`.
- **Gramatyka:** LanguageTool uruchomiony na Twoim komputerze.
- **Git:** nowe i zmienione pliki oznaczone w drzewie, zapis wybranych zmian (commit) z programu.
- **Wtyczki** w JavaScript, odcięte od plików i sieci.
- **Eksport:** HTML, PDF, Word, EPUB, OpenDocument i LaTeX, także dla całego folderu naraz albo z wielu plików w jednym dokumencie. Word możesz oprzeć na własnym wzorcu. Import oraz eksport do Worda, EPUB, OpenDocument i LaTeX wymagają darmowego programu [Pandoc](https://pandoc.org/installing.html).
- **Terminal:** `mdcraft html` i `mdcraft search`.
- **Interfejs** po polsku i angielsku, motyw jasny, ciemny i własny w CSS.

Jak używać tych funkcji, opisuje [poradnik](docs/PORADNIK.md).

### Twoje pliki

- Otwarcie i zapisanie bez edycji nie zmienia ani bajtu. Kodowanie, BOM i końce linii zostają takie, jakie były.
- Obsługiwane kodowania: UTF-8, UTF-16 i Windows-1250.
- Zapis idzie przez plik tymczasowy, więc przerwany zapis nie uszkodzi dokumentu.
- Gdy inny program zmieni otwarty plik, mdCraft zapyta, którą wersję zachować.
- Niezapisany tekst wraca po ponownym uruchomieniu.

### Szybkość

Plik 10 MB otwiera się w około 70 ms, a wpisanie znaku zajmuje około 1 ms. To pomiar samego interfejsu w silniku WebKit na Macu z procesorem Apple; powtórzysz go poleceniem `npm run perf`. Podgląd i eksport działają do 6 mln znaków, a tabele i diagramy w widoku na żywo do 1,5 mln.

### Instalacja

Pobierz paczkę z [najnowszego wydania](https://github.com/tomaszboloz/mdCraft/releases/latest):

| System | Plik |
| --- | --- |
| macOS 13.3+ (Apple i Intel) | `.dmg` |
| Windows 10 i 11 (x64) | `-setup.exe` |
| Linux (x64 i ARM64) | `.AppImage`, `.deb` lub `.rpm` |
| Linux (x64), dowolna dystrybucja | `.flatpak` |

Pliki `.AppImage`, `.deb` i `.rpm` powstają na Ubuntu 24.04, więc wymagają równie nowego systemu. Wersja Flatpak nie aktualizuje się sama, a AI, import oraz eksport do Worda i EPUB w niej nie działają, bo piaskownica nie widzi programów z systemu.

Homebrew na macOS:

```sh
brew tap tomaszboloz/mdcraft https://github.com/tomaszboloz/mdCraft
brew install --cask mdcraft
```

Instalatory nie mają płatnych certyfikatów Apple i Microsoft, dlatego system ostrzeże przy pierwszym uruchomieniu:

- **macOS:** spróbuj otworzyć program, a potem wybierz **Ustawienia systemowe → Prywatność i ochrona → Otwórz mimo to**.
- **Windows:** wybierz **Więcej informacji → Uruchom mimo to**.

### Aktualizacje

mdCraft sam sprawdza nowe wersje. Gdy jakaś się pojawi, w pasku stanu zobaczysz przycisk **Zaktualizuj**. Program pobierze paczkę, sprawdzi jej podpis, zachowa szkice i uruchomi się ponownie. Automatyczne sprawdzanie wyłączysz w ustawieniach.

### Prywatność

Program nie ma telemetrii ani konta. Łączy się z GitHubem, aby sprawdzić aktualizacje, i wczytuje obrazy z internetu, jeśli dokument się do nich odwołuje. Jedno i drugie można wyłączyć. Gdy sam użyjesz AI, zaznaczony tekst lub cały dokument trafia do wybranej firmy: OpenAI, Anthropic albo Google. Szczegóły: [SECURITY.md](SECURITY.md).

## English

mdCraft is a fast Markdown editor for macOS, Windows and Linux. It works on ordinary folders and never changes a file until you save it.

### Features

- **Four views:** live (formatting shows as you type), source, split and reading.
- **Real folders:** file tree with sorting and titles, tabs, two documents side by side, several windows, quick file switching.
- **Find and replace across a folder:** you see every change and choose the files before anything is saved.
- **Linked notes:** `[[wikilinks]]` with suggestions and hover previews, `![[note]]` embeds, backlinks, and `#topic/subtopic` tags that you can rename in every file at once.
- **AI on your own subscription:** ChatGPT, Claude and Gemini fix, shorten, summarize and translate text. The app detects the available models, and you check each answer before inserting it.
- **Version history:** compare a document with an earlier save and restore it with one button.
- **Tables:** click a cell and type, press Tab to move on, use commands to add or delete rows and columns.
- **Tasks and metadata:** one panel collects tasks from the whole folder, another edits YAML fields, in many files at once if you like.
- **Link graph** shows how notes connect, and the app finds mentions you can turn into links.
- **Encrypted notes:** protected with a password, in the open [age](https://age-encryption.org/) format.
- **Formulas:** KaTeX with equation numbers, references and your own macros.
- **Diagrams:** Mermaid, PlantUML, Graphviz and D2, offline too.
- **Images and drawings:** paste or drop an image, or draw on the built-in board. Files go to `assets/` next to the document, and one command finds the unused ones.
- **Long texts:** outline with draggable sections, a `[toc]` table of contents, section folding, focus mode, numbered headings, a daily word goal.
- **Paste and import:** text from web pages, Word or Google Docs pastes as Markdown, and Word, ODT, EPUB, HTML, RTF and LaTeX files convert to `.md`.
- **Document templates** with title, date and time, and a daily note.
- **Keyboard:** command palette, `/` menu, Vim keys, custom shortcuts.
- **Academic writing:** `[@key]` citations with suggestions, and references from `.bib` files in APA, IEEE, Chicago and many other styles (CSL).
- **Presentation:** slides from your document, separated by `---`.
- **Grammar:** LanguageTool running on your own computer.
- **Git:** new and modified files are marked in the tree, and you can commit chosen changes from the app.
- **Plugins** in JavaScript, sealed off from your files and the network.
- **Export:** HTML, PDF, Word, EPUB, OpenDocument and LaTeX, for one file, a whole folder, or many files merged into one. Word export can use your own template. Import, and export to Word, EPUB, OpenDocument and LaTeX, need the free [Pandoc](https://pandoc.org/installing.html).
- **Terminal:** `mdcraft html` and `mdcraft search`.
- **Interface** in Polish and English, with light, dark and custom CSS themes.

The [guide](docs/PORADNIK.md#english) explains how to use them.

### Your files

Opening and saving without edits doesn't change a single byte: encoding, BOM and line endings stay as they were. Saves go through a temporary file, so an interrupted save can't damage the document. If another program changes an open file, mdCraft asks which version to keep. Unsaved text comes back after a restart.

### Install

Get a package from the [latest release](https://github.com/tomaszboloz/mdCraft/releases/latest): `.dmg` for macOS 13.3+ (Apple and Intel), `-setup.exe` for Windows 10 and 11 (x64), or `.AppImage`, `.deb` or `.rpm` for Linux (x64 and ARM64, Ubuntu 24.04 or equally recent). On other x64 distributions use `.flatpak`; it doesn’t update itself, and AI, import, and Word and EPUB export don’t work in it because the sandbox can’t see programs from your system.

With Homebrew on macOS, run `brew tap tomaszboloz/mdcraft https://github.com/tomaszboloz/mdCraft`, then `brew install --cask mdcraft`.

The installers have no paid Apple or Microsoft certificate, so your system will warn you the first time. On macOS, try to open the app, then choose **System Settings → Privacy & Security → Open Anyway**. On Windows, choose **More info → Run anyway**.

### Updates

mdCraft checks for new versions itself. When there is one, an **Update** button appears in the status bar. The app downloads the package, verifies its signature, keeps your drafts and restarts. You can turn automatic checks off in Settings.

### Privacy

No telemetry and no account. The app contacts GitHub for updates and loads internet images that a document refers to; you can turn both off. When you use AI, the selected text or the whole document goes to the company you chose: OpenAI, Anthropic or Google. More in [SECURITY.md](SECURITY.md).

## Budowanie / Building

Node.js 22+, Rust stable, [zależności systemowe Tauri / Tauri prerequisites](https://tauri.app/start/prerequisites/).

```sh
npm ci
npm run tauri dev      # wersja robocza / development
npm run tauri build    # paczki / packages
```

Rust odpowiada za pliki, wyszukiwanie i HTML, a edycja działa na CodeMirror 6. Więcej: [CONTRIBUTING.md](CONTRIBUTING.md).

## Autor i licencja / Author and license

Tomasz Bołoz, [www.damtox.pl](https://www.damtox.pl). Licencja / License: [MIT](LICENSE).

Style i tłumaczenia CSL pochodzą z projektu [Citation Style Language](https://citationstyles.org/) i mają licencję [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). / CSL styles and locales come from the [Citation Style Language](https://citationstyles.org/) project under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).

PlantUML w wersji dla przeglądarki ma licencję [MIT](https://github.com/plantuml/plantuml), Graphviz [EPL 2.0](https://graphviz.org/license/), a D2 [MPL 2.0](https://github.com/terrastruct/d2/blob/master/LICENSE.txt). / The browser build of PlantUML is under [MIT](https://github.com/plantuml/plantuml), Graphviz under [EPL 2.0](https://graphviz.org/license/) and D2 under [MPL 2.0](https://github.com/terrastruct/d2/blob/master/LICENSE.txt).
