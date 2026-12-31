// collect:  kopiuje zbudowane paczki i podpisy do wydanie/
// manifest: tworzy latest.json, z którego korzysta aktualizacja w programie, oraz SHA256SUMS.txt
import { createHash } from "node:crypto";
import { copyFileSync, globSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

const OUT = "wydanie";
const { version } = JSON.parse(readFileSync("package.json", "utf8"));

/** Klucz platformy w latest.json → końcówka nazwy paczki. */
const PLATFORMS = {
  "darwin-aarch64": "_universal.app.tar.gz",
  "darwin-x86_64": "_universal.app.tar.gz",
  "windows-x86_64": "_x64-setup.exe",
  "linux-x86_64": "_amd64.AppImage",
  "linux-x86_64-appimage": "_amd64.AppImage",
  "linux-x86_64-deb": "_amd64.deb",
  "linux-x86_64-rpm": ".x86_64.rpm",
  "linux-aarch64": "_aarch64.AppImage",
  "linux-aarch64-appimage": "_aarch64.AppImage",
  "linux-aarch64-deb": "_arm64.deb",
  "linux-aarch64-rpm": ".aarch64.rpm",
};

if (process.argv[2] === "collect") {
  mkdirSync(OUT, { recursive: true });
  const found = globSync("src-tauri/target/{,*/}release/bundle/{macos,dmg,nsis,deb,rpm,appimage}/mdCraft*.{dmg,exe,deb,rpm,AppImage,app.tar.gz,sig}");
  if (!found.some((f) => f.endsWith(".sig"))) throw new Error("Brak podpisów aktualizacji. Sprawdź sekret TAURI_SIGNING_PRIVATE_KEY.");
  for (const f of found) copyFileSync(f, `${OUT}/${basename(f).replace(/^mdCraft\.app\.tar\.gz/, `mdCraft_${version}_universal.app.tar.gz`)}`);
} else if (process.argv[2] === "manifest") {
  const files = readdirSync(OUT);
  const platforms = {};
  for (const [key, end] of Object.entries(PLATFORMS)) {
    const file = files.find((f) => f.endsWith(end));
    if (!file || !files.includes(`${file}.sig`)) throw new Error(`Brak podpisanej paczki dla ${key} (*${end})`);
    platforms[key] = {
      signature: readFileSync(`${OUT}/${file}.sig`, "utf8").trim(),
      url: `https://github.com/tomaszboloz/mdCraft/releases/download/v${version}/${encodeURIComponent(file)}`,
    };
  }
  const log = readFileSync("CHANGELOG.md", "utf8").split(/^## /m).find((s) => s.startsWith(`${version}\n`));
  if (!log) throw new Error(`CHANGELOG.md nie ma sekcji ${version}`);
  const notes = log.slice(version.length).trim();
  writeFileSync("notatki.md", `${notes}\n`);
  writeFileSync(`${OUT}/latest.json`, JSON.stringify({ version, notes, pub_date: new Date().toISOString(), platforms }, null, 2));
  const sums = readdirSync(OUT).sort().map((f) => `${createHash("sha256").update(readFileSync(`${OUT}/${f}`)).digest("hex")}  ${f}`);
  writeFileSync(`${OUT}/SHA256SUMS.txt`, `${sums.join("\n")}\n`);
} else throw new Error("Użycie: node scripts/release.mjs collect|manifest");
