# Bezpieczeństwo / Security

## Zgłaszanie podatności

Zgłoś ją prywatnie: [formularz GitHub](https://github.com/tomaszboloz/mdCraft/security/advisories/new). Nie opisuj jej w publicznym zgłoszeniu. Podaj wersję, system, kroki i możliwe skutki. Poprawki dostaje najnowsze wydanie.

## Report a vulnerability

Report it privately through the [GitHub form](https://github.com/tomaszboloz/mdCraft/security/advisories/new), not in a public issue. Include the version, operating system, steps and possible impact. Fixes go into the latest release.

## Model zagrożeń

Plik `.md` może pochodzić od obcej osoby, dlatego mdCraft traktuje jego treść jako niezaufaną:

- HTML z dokumentu przechodzi przez DOMPurify; skrypty, style, formularze i ramki są usuwane.
- Polityka CSP dopuszcza wyłącznie skrypty wbudowane w program.
- Okno programu nie może przejść na inną stronę.
- Obrazy ze ścieżek sieciowych (`\\serwer\…`) nie są wczytywane, bo Windows wysłałby na serwer dane logowania.
- Obrazy z internetu zdradzają autorowi dokumentu, że go otwierasz. Możesz je wyłączyć w ustawieniach.
- Paczka aktualizacji instaluje się tylko z poprawnym podpisem minisign.

Program nie zbiera danych. Łączy się z GitHubem, aby sprawdzić aktualizacje (można to wyłączyć), oraz pobiera obrazy, do których odwołuje się dokument.

Instalatory nie mają certyfikatu Apple Developer ID ani Windows Authenticode.
