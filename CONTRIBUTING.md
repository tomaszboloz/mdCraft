# Współpraca / Contributing

Potrzebujesz Node.js 22+, Rust stable i [zależności systemowych Tauri](https://tauri.app/start/prerequisites/).

```sh
npm ci
npm run tauri dev
```

Przed otwarciem pull requesta uruchom:

```sh
npm run build && npm test
npx playwright install chromium webkit
npm run test:e2e -- chromium && npm run test:e2e -- webkit
cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

Zasady:

- Otwarcie i zapisanie pliku bez edycji nie może zmienić ani jednego bajtu.
- Każdy napis w interfejsie ma wersję polską i angielską: `t("polski", "English")`.
- Duże biblioteki wczytuj dopiero przy użyciu.

## Wydanie

1. Podnieś `version` w `package.json` i `src-tauri/Cargo.toml`, uruchom `npm install --package-lock-only` i `cargo check`.
2. Dopisz sekcję w `CHANGELOG.md`.
3. Po scaleniu do `main` wypchnij tag `vX.Y.Z`. GitHub zbuduje, podpisze i opublikuje paczki.

By contributing you agree that your work is released under the MIT License.
