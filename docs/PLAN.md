# Plan rozwoju

Lista powstała z najwyżej głosowanych otwartych zgłoszeń w publicznych repozytoriach edytorów Markdown. Liczby głosów (👍) pochodzą z 31 grudnia 2026.

## Jest w 1.0

| Czego brakowało użytkownikom | Gdzie | Głosy | W mdCraft |
| --- | --- | --- | --- |
| Klawisze Vim | Typora / MarkText | 239 / 103 | Ustawienia → Klawisze Vim |
| Zwijanie tekstu, list i kodu | Typora | 133 | Strzałka na marginesie |
| Karty na Windows i Linuksie | Typora | 120 | Na każdym systemie |
| Wikilinki | Typora / MarkText | 104 / 10 | `[[` z podpowiedziami |
| Plik zmienia się od samego otwarcia | MarkText | 44 | Test: bajty zostają te same |
| Linki zwrotne | Typora / Zettlr | 39 / 37 | Panel „Linki zwrotne” |
| Własne skróty klawiszowe | Zettlr | 32 | Ustawienia |
| Znikające puste linie | MarkText | 20 | Treść nie jest przepisywana |
| Bloki uwag | MarkText / Zettlr | 12 / 7 | `> [!NOTE]` |
| Przenoszenie linii w górę i w dół | MarkText | 12 | Alt+↑ i Alt+↓ |
| Upuszczanie obrazów do folderu | Zettlr | 10 | Folder `assets/` |

## Jest w 1.1

| Czego brakowało użytkownikom | Gdzie | Głosy | W mdCraft |
| --- | --- | --- | --- |
| Wtyczki | Typora | 249 | Pliki `.js`, uruchamiane z palety |
| Gramatyka | Typora / MarkText | 145 / 13 | Lokalny LanguageTool |
| Przypisy naukowe | Typora | 121 | `[@klucz]` i pliki `.bib` |
| Wiersz poleceń | Typora | 100 | `mdcraft html`, `mdcraft search` |
| Git | Typora / Zettlr | 76 / 29 | Stan plików i gałąź w drzewie |
| Tryb prezentacji | Typora | 72 | Polecenie „Prezentacja” |
| Numerowane nagłówki | MarkText | 33 | Ustawienia |
| Numery stron w PDF | MarkText | 12 | Stopka wydruku |
| Poprawianie linków po zmianie nazwy | Zettlr | 4 | Program pyta i poprawia |

## Jest w 1.2

| Funkcja | W mdCraft |
| --- | --- |
| AI z własnej subskrypcji | ChatGPT, Claude i Gemini, Ctrl/Cmd+J |
| Tagi | Panel „Tagi”, `#temat/podtemat` |
| Zmiana kolejności rozdziałów | Przeciąganie w konspekcie |
| Historia wersji | Porównanie i przywracanie |
| Szablony dokumentów | Folder szablonów |
| Word, EPUB, OpenDocument, LaTeX | Przez Pandoc, także cały folder |
| Własne motywy | Pliki `.css` |
| Zapisywanie zmian w git | Wybrane pliki z opisem |
| Kilka okien | Ctrl/Cmd+Shift+N |
| Kopiowanie kodu | Przycisk w podglądzie |
| Homebrew i Flatpak | Opis w README |

## Jest w 1.3

Liczby przy Obsidian to polubienia wpisu na [forum](https://forum.obsidian.md/c/feature-requests/8), a przy Typora 👍 na GitHubie.

| Czego brakowało użytkownikom | Gdzie | Głosy | W mdCraft |
| --- | --- | --- | --- |
| Tytuł zamiast nazwy pliku | Obsidian | 390 | Menu nad drzewem plików |
| Zmiana nazwy tagu wszędzie | Obsidian | 290 | Panel „Tagi”, prawy przycisk |
| Osadzanie notatek | Obsidian | 281 | `![[Notatka]]` |
| Zamiana w całym folderze | Obsidian | 268 | Panel szukania, z podglądem |
| Sortowanie plików | Obsidian | 253 | Menu nad drzewem plików |
| Domyślny szablon notatki | Obsidian | 204 | Ustawienia |
| Listy definicji | Obsidian / Typora | 149 / 42 | `: opis` pod terminem |
| Wklejanie z WWW, import z Worda | | | Schowek i Pandoc |
| Dwa dokumenty obok siebie | | | Ctrl/Cmd+Shift+B |
| Style cytowań CSL, spis treści, cel słów | | | Ustawienia, `[toc]` |

## Jest w 1.4

| Funkcja | W mdCraft |
| --- | --- |
| Poprawianie linków po zmianie nagłówka | Konspekt, prawy przycisk lub F2 |
| Metadane w wielu plikach | Panel „Metadane” |
| Zadania z całego folderu | Panel „Zadania” |
| Graf powiązań | Polecenie „Graf powiązań” |
| Zamiana wzmianek na linki | Panel „Linki zwrotne” |
| Aliasy i linki do akapitu | `aliases:` i `[[Notatka#^id]]` |
| Ulubione pliki | Prawy przycisk w drzewie |
| Zaszyfrowane notatki | Pliki `.md.age` |
| PlantUML, Graphviz i D2 | Blok kodu z nazwą języka |
| Numery równań i makra LaTeX | `\label`, `\eqref`, `macros:` |
| Podpisy obrazów | `![opis](plik.png "Podpis")` |
| Tablica do rysowania | Polecenie „Rysunek” |
| Nieużywane załączniki | Polecenie „Nieużywane załączniki” |

## Do zrobienia

| Pomysł | Skąd | Uwagi |
| --- | --- | --- |
| Certyfikaty Apple i Microsoft | | Wymagają płatnych kont autora; usuną ostrzeżenie przy instalacji |
| Oficjalne katalogi winget i Flathub | | Opisy pakietów są w folderze `packaging/`; wymagają zgłoszenia i akceptacji |
| AI i Pandoc w wersji Flatpak | | Piaskownica nie widzi programów z systemu |
| Własna synchronizacja | | Teraz działa folder w iCloud, Dropboksie lub Syncthing |
| Wzory i diagramy w `mdcraft html` | | Teraz zostają jako kod |
| Biblioteki PlantUML, na przykład C4 | | Program nie pobiera ich z internetu |

Zagłosuj na pomysł lub dodaj własny w [zgłoszeniach](https://github.com/tomaszboloz/mdCraft/issues).
