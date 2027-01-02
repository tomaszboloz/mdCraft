# Bezpieczeństwo / Security

## Zgłaszanie podatności

Zgłoś ją prywatnie: [formularz GitHub](https://github.com/tomaszboloz/mdCraft/security/advisories/new). Nie opisuj jej w publicznym zgłoszeniu. Podaj wersję, system, kroki i możliwe skutki. Poprawki dostaje najnowsze wydanie.

## Report a vulnerability

Report it privately through the [GitHub form](https://github.com/tomaszboloz/mdCraft/security/advisories/new), not in a public issue. Include the version, operating system, steps and possible impact. Fixes go into the latest release.

## Model zagrożeń

Plik `.md` może pochodzić od obcej osoby, dlatego mdCraft traktuje jego treść jako niezaufaną:

- HTML z dokumentu przechodzi przez DOMPurify; skrypty, style, formularze i ramki są usuwane.
- Polityka CSP dopuszcza wyłącznie skrypty i moduły WebAssembly wbudowane w program.
- Diagramy PlantUML, Graphviz i D2 powstają w osobnym wątku z limitem 15 sekund. Gotowy rysunek jest wstawiany jako obraz, więc nie uruchomi skryptu i nie pobierze niczego z sieci.
- Okno programu nie może przejść na inną stronę.
- Obrazy ze ścieżek sieciowych (`\\serwer\…`) nie są wczytywane, bo Windows wysłałby na serwer dane logowania.
- Obrazy z internetu zdradzają autorowi dokumentu, że go otwierasz. Możesz je wyłączyć w ustawieniach.
- Wtyczki działają w osobnym silniku JavaScript bez dostępu do plików, sieci i okna programu, z limitem 3 sekund i 128 MB. Wtyczka może jednak zmienić tekst, na którym ją uruchomisz.
- Stan git odczytuje libgit2, które nie uruchamia programów z konfiguracji repozytorium.
- Zapis w git obejmuje tylko wybrane pliki. Nie uruchamia hooków ani filtrów i niczego nie wysyła.
- AI działa tylko na Twoje polecenie. Tekst trafia do OpenAI, Anthropic albo Google przez ich oficjalny program na Twoim komputerze. mdCraft wyłącza temu programowi narzędzia, uruchamia go w pustym folderze i nie przekazuje mu kluczy API ze środowiska. Polecenia ukryte w dokumencie mogą zniekształcić odpowiedź, dlatego przeczytaj ją przed wstawieniem.
- Zaszyfrowana notatka to plik w formacie age z kluczem wyliczanym z hasła (scrypt). Hasło jest tylko w pamięci programu, póki karta jest otwarta, a szkice takiej notatki też są szyfrowane. Nazwa pliku i obrazy pozostają jawne. Inne okna zamykają jawną wersję. Po zaszyfrowaniu zwykła wersja leży w koszu, a starsze kopie mogą być w git i kopiach zapasowych.
- Nieużywane załączniki trafiają do kosza dopiero po zaznaczeniu. Program wymienia pliki, których nie mógł przeczytać.
- Historia wersji to niezaszyfrowane kopie dokumentów w folderze danych programu. Możesz ją wyłączyć i usunąć w ustawieniach.
- Word, EPUB, OpenDocument i LaTeX tworzy zainstalowany przez Ciebie Pandoc z oczyszczonego HTML.
- Własny motyw to CSS, który może zmienić wygląd całego okna i wczytać obraz z internetu. Używaj motywów, którym ufasz.
- Wklejany HTML przechodzi przez DOMPurify i jest zamieniany na Markdown bez uruchamiania skryptów i pobierania obrazów. Osadzone notatki przechodzą to samo czyszczenie co dokument i muszą leżeć w otwartym folderze.
- Import uruchamia Pandoc w trybie `--sandbox`, więc importowany plik nie wczyta innych plików z dysku.
- Zamiana w folderze oraz zmiana tagów, metadanych i wzmianek pokazują zmiany przed zapisem i obejmują tylko zaznaczone pliki.
- Tekst do sprawdzenia gramatyki trafia tylko pod adres 127.0.0.1.
- Paczka aktualizacji instaluje się tylko z poprawnym podpisem minisign.

Program nie zbiera danych. Poza AI łączy się z GitHubem, aby sprawdzić aktualizacje (można to wyłączyć), oraz pobiera obrazy, do których odwołuje się dokument.

Kod przy każdej zmianie sprawdzają CodeQL, `cargo deny` i `npm audit`. Otwarty alert na gałęzi `main` zatrzymuje sprawdzanie.

Instalatory nie mają certyfikatu Apple Developer ID ani Windows Authenticode.
