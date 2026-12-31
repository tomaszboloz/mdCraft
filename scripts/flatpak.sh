#!/usr/bin/env bash
# Buduje paczkę Flatpak z pliku .deb i sprawdza, czy program w niej działa: scripts/flatpak.sh <plik.deb> <wynik.flatpak>
set -euo pipefail
deb=$(realpath "$1")
out=$(realpath -m "$2")
dir=$(mktemp -d)
cp packaging/flatpak/* "$dir"
cp "$deb" "$dir/mdcraft.deb"
version=$(node -p "require('./package.json').version")
cd "$dir"
flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
flatpak-builder --user --install --install-deps-from=flathub --force-clean --repo=repo budowa pl.damtox.mdcraft.yml
test "$(flatpak run pl.damtox.mdcraft --version)" = "mdCraft $version"
# Okno w piaskownicy musi zapisać sesję z otwartym plikiem.
echo "# Próba" >"$HOME/proba-flatpak.md"
xvfb-run -a flatpak run pl.damtox.mdcraft "$HOME/proba-flatpak.md" &
for _ in $(seq 60); do
  sleep 1
  if grep -rqs proba-flatpak.md "$HOME/.var/app/pl.damtox.mdcraft/data"; then ok=1; break; fi
done
flatpak kill pl.damtox.mdcraft || true
rm -f "$HOME/proba-flatpak.md"
test "${ok:-}" = 1 || { echo "Okno w Flatpaku nie otworzyło dokumentu"; exit 1; }
mkdir -p "$(dirname "$out")"
flatpak build-bundle repo "$out" pl.damtox.mdcraft --runtime-repo=https://dl.flathub.org/repo/flathub.flatpakrepo
