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

## Polski

### Co potrafi

- **Cztery widoki:** na żywo (formatowanie widać podczas pisania), źródło, podział i czytanie.
- **Prawdziwe foldery:** drzewo plików, karty, szybkie przechodzenie do pliku, szukanie w całym folderze.
- **Połączone notatki:** `[[wikilinki]]` z podpowiedziami i lista linków zwrotnych.
- **Tabele:** klikasz komórkę i piszesz, Tab przechodzi dalej, polecenia dodają i usuwają wiersze oraz kolumny.
- **Wzory i diagramy:** KaTeX i Mermaid, także bez internetu.
- **Obrazy:** wklejasz lub upuszczasz, a plik trafia do `assets/` obok dokumentu.
- **Długie teksty:** konspekt, zwijanie sekcji, tryb skupienia.
- **Klawiatura:** paleta poleceń, menu po wpisaniu `/`, klawisze Vim, własne skróty.
- **Praca naukowa:** cytowania `[@klucz]` z podpowiedziami i bibliografia z plików `.bib`.
- **Prezentacja:** slajdy z dokumentu, rozdzielone linią `---`.
- **Gramatyka:** LanguageTool uruchomiony na Twoim komputerze.
- **Git:** nowe i zmienione pliki oznaczone w drzewie.
- **Wtyczki** w JavaScript, odcięte od plików i sieci.
- **Eksport:** HTML w jednym pliku, PDF przez okno drukowania, kopiowanie z formatowaniem.
- **Interfejs** po polsku i angielsku, motyw jasny i ciemny.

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

Paczki dla Linuksa powstają na Ubuntu 24.04, więc wymagają równie nowego systemu.

Instalatory nie mają płatnych certyfikatów Apple i Microsoft, dlatego system ostrzeże przy pierwszym uruchomieniu:

- **macOS:** spróbuj otworzyć program, a potem wybierz **Ustawienia systemowe → Prywatność i ochrona → Otwórz mimo to**.
- **Windows:** wybierz **Więcej informacji → Uruchom mimo to**.

### Aktualizacje

mdCraft sam sprawdza nowe wersje. Gdy jakaś się pojawi, w pasku stanu zobaczysz przycisk **Zaktualizuj**. Program pobierze paczkę, sprawdzi jej podpis, zachowa szkice i uruchomi się ponownie. Automatyczne sprawdzanie wyłączysz w ustawieniach.

### Prywatność

Program nie ma telemetrii ani konta. Łączy się z GitHubem, aby sprawdzić aktualizacje, i wczytuje obrazy z internetu, jeśli dokument się do nich odwołuje. Jedno i drugie można wyłączyć. Szczegóły: [SECURITY.md](SECURITY.md).

## English

mdCraft is a fast Markdown editor for macOS, Windows and Linux. It works on ordinary folders and never changes a file until you save it.

### Features

- **Four views:** live (formatting shows as you type), source, split and reading.
- **Real folders:** file tree, tabs, quick file switching, search across the folder.
- **Linked notes:** `[[wikilinks]]` with suggestions, and a list of backlinks.
- **Tables:** click a cell and type, press Tab to move on, use commands to add or delete rows and columns.
- **Formulas and diagrams:** KaTeX and Mermaid, offline too.
- **Images:** paste or drop one and the file goes to `assets/` next to the document.
- **Long texts:** outline, section folding, focus mode.
- **Keyboard:** command palette, `/` menu, Vim keys, custom shortcuts.
- **Academic writing:** `[@key]` citations with suggestions, and references from `.bib` files.
- **Presentation:** slides from your document, separated by `---`.
- **Grammar:** LanguageTool running on your own computer.
- **Git:** new and modified files are marked in the tree.
- **Plugins** in JavaScript, sealed off from your files and the network.
- **Export:** single-file HTML, PDF through the print dialog, copy with formatting.
- **Interface** in Polish and English, light and dark themes.

### Your files

Opening and saving without edits doesn't change a single byte: encoding, BOM and line endings stay as they were. Saves go through a temporary file, so an interrupted save can't damage the document. If another program changes an open file, mdCraft asks which version to keep. Unsaved text comes back after a restart.

### Install

Get a package from the [latest release](https://github.com/tomaszboloz/mdCraft/releases/latest): `.dmg` for macOS 13.3+ (Apple and Intel), `-setup.exe` for Windows 10 and 11 (x64), or `.AppImage`, `.deb` or `.rpm` for Linux (x64 and ARM64, Ubuntu 24.04 or equally recent).

The installers have no paid Apple or Microsoft certificate, so your system will warn you the first time. On macOS, try to open the app, then choose **System Settings → Privacy & Security → Open Anyway**. On Windows, choose **More info → Run anyway**.

### Updates

mdCraft checks for new versions itself. When there is one, an **Update** button appears in the status bar. The app downloads the package, verifies its signature, keeps your drafts and restarts. You can turn automatic checks off in Settings.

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
