# Historia zmian

## 1.4.0

- Panel metadanych: edycja pól YAML, zmiana nazwy, usuwanie i dopisywanie pola w wielu plikach. / Metadata panel: edit YAML fields, and rename, remove or add a field in many files.
- Panel zadań z całego folderu, z terminami. / Task panel for the whole folder, with due dates.
- Graf powiązań między notatkami. / A graph of links between notes.
- Zaszyfrowane notatki w otwartym formacie age. / Encrypted notes in the open age format.
- Diagramy PlantUML, Graphviz i D2, bez internetu. / PlantUML, Graphviz and D2 diagrams, offline.
- Numerowane równania, odwołania `\eqref` i własne makra LaTeX. / Numbered equations, `\eqref` references and your own LaTeX macros.
- Rysunki: tablica zapisuje SVG obok dokumentu, a rysunek można potem poprawić. / Drawings: the board saves an SVG next to the document, and you can edit it later.
- Aliasy notatek, linki do akapitu `[[Notatka#^id]]`, wzmianki bez linku i ulubione pliki. / Note aliases, paragraph links `[[Note#^id]]`, unlinked mentions and favorite files.
- Podpisy pod obrazami. / Image captions.
- Wyszukiwanie nieużywanych załączników i przenoszenie ich do kosza. / Find unused attachments and move them to the trash.
- Zmiana nagłówka z konspektu poprawia linki do niego w całym folderze, z podglądem przed zapisem. / Renaming a heading from the outline fixes links to it across the folder, with a preview before saving.
- Wklejany HTML przechodzi dodatkowe czyszczenie, a błąd z otwartego alertu zatrzymuje sprawdzanie kodu na GitHubie. / Pasted HTML gets extra sanitizing, and an open code scanning alert now fails the check on GitHub.
- Naprawione: odświeżenie konspektu zabierało fokus klawiaturze. / Fixed: refreshing the outline took keyboard focus away.

## 1.3.0

- Zamiana tekstu w całym folderze oraz zmiana i usuwanie tagów, z podglądem przed zapisem. / Replace across a folder, rename and remove tags, with a preview before saving.
- Dwa dokumenty obok siebie. / Two documents side by side.
- Drzewo plików: sortowanie, tytuły zamiast nazw, pliki ukryte. / File tree: sorting, titles instead of names, hidden files.
- Wklejanie ze stron WWW i Worda jako Markdown; import Worda, ODT, EPUB, HTML, RTF i LaTeX. / Paste from web pages and Word as Markdown; import Word, ODT, EPUB, HTML, RTF and LaTeX.
- Spis treści `[toc]`, osadzanie `![[notatki]]`, listy definicji, podgląd linku po najechaniu. / `[toc]`, `![[note]]` embeds, definition lists, link previews on hover.
- Style cytowań CSL, na przykład APA i IEEE. / CSL citation styles such as APA and IEEE.
- Eksport wielu plików jako jeden dokument i własny wzorzec Worda. / Export many files as one document, and your own Word template.
- Notatka na dziś, domyślny szablon, cel słów, polskie cudzysłowy, wstecz i dalej, ponowne otwarcie karty. / Daily note, default template, word goal, curly quotes, back and forward, reopen closed tab.
- Naprawione: tekst wpisany w chwili, gdy inny program zmieniał plik, mógł zniknąć. / Fixed: text typed while another program was changing the file could be lost.
- Naprawione: uszkodzony plik `.bib` mógł zamknąć program, a wyłączenie obrazów z internetu nie obejmowało obrazów w SVG i diagramach. / Fixed: a damaged `.bib` file could close the app, and turning off internet images did not cover SVG and diagrams.

## 1.2.1

- Instalator Windows nie pyta o język, tylko używa języka systemu. Dzięki temu aktualizacja z programu nie zatrzymuje się na pytaniu. / The Windows installer uses the system language instead of asking, so in-app updates no longer stop at a question.

## 1.2.0

- AI z Twojej subskrypcji ChatGPT, Claude lub Gemini, z wykrywaniem modeli. / AI on your ChatGPT, Claude or Gemini subscription, with model detection.
- Tagi `#temat/podtemat` z panelem i podpowiedziami. / `#topic/subtopic` tags with a panel and suggestions.
- Historia wersji z porównaniem i przywracaniem. / Version history with comparison and restore.
- Przeciąganie rozdziałów w konspekcie. / Drag sections in the outline.
- Szablony dokumentów i własne motywy CSS. / Document templates and custom CSS themes.
- Eksport do Worda, EPUB, OpenDocument i LaTeX przez Pandoc oraz eksport całego folderu. / Export to Word, EPUB, OpenDocument and LaTeX with Pandoc, and whole-folder export.
- Kilka okien, zapis zmian w git, przycisk kopiowania kodu. / Several windows, git commits, a copy button for code.
- Instalacja przez Homebrew i paczka Flatpak. / Homebrew install and a Flatpak package.

## 1.1.0

- Zmiana nazwy pliku lub folderu poprawia prowadzące do niego linki. / Renaming a file or folder fixes the links to it.
- Wtyczki JavaScript bez dostępu do plików i sieci. / JavaScript plugins with no access to files or the network.
- Gramatyka przez LanguageTool na Twoim komputerze. / Grammar checking with LanguageTool on your own computer.
- Cytowania `[@klucz]` i bibliografia z plików `.bib`. / `[@key]` citations and references from `.bib` files.
- Prezentacja z dokumentu, numery nagłówków, numery stron na wydruku. / Presentation mode, numbered headings, page numbers in print.
- Stan plików git w drzewie. / Git file status in the tree.
- Polecenia `mdcraft html` i `mdcraft search` w terminalu. / `mdcraft html` and `mdcraft search` in the terminal.

## 1.0.1

- Numer wersji w stopce; kliknięcie sprawdza aktualizacje. / Version number in the footer; click it to check for updates.
- Program częściej sprawdza, czy jest nowa wersja. / The app checks for new versions more often.

## 1.0.0

Pierwsze wydanie. / First release.

- Edycja na żywo, źródło, podział i czytanie. / Live, source, split and reading views.
- Foldery, karty, szukanie w folderze, konspekt, wikilinki i linki zwrotne. / Folders, tabs, folder search, outline, wikilinks and backlinks.
- Tabele, KaTeX, Mermaid, obrazy ze schowka, klawisze Vim, własne skróty. / Tables, KaTeX, Mermaid, pasted images, Vim keys, custom shortcuts.
- Eksport do HTML i PDF. / HTML and PDF export.
- Podpisane aktualizacje z poziomu programu. / Signed in-app updates.
