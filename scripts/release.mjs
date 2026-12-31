// collect:  kopiuje zbudowane paczki i podpisy do wydanie/
// packages: tworzy opisy dla Homebrew i winget na podstawie wydanie/
// manifest: tworzy latest.json, z którego korzysta aktualizacja w programie, oraz SHA256SUMS.txt
import { createHash } from "node:crypto";
import { copyFileSync, globSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

const OUT = "wydanie";
const URL_BASE = "https://github.com/tomaszboloz/mdCraft";
const sha = (f) => createHash("sha256").update(readFileSync(`${OUT}/${f}`)).digest("hex");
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
  const sums = readdirSync(OUT).sort().map((f) => `${sha(f)}  ${f}`);
  writeFileSync(`${OUT}/SHA256SUMS.txt`, `${sums.join("\n")}\n`);
} else if (process.argv[2] === "packages") {
  mkdirSync("Casks", { recursive: true });
  writeFileSync(
    "Casks/mdcraft.rb",
    `cask "mdcraft" do
  version "${version}"
  sha256 "${sha(`mdCraft_${version}_universal.dmg`)}"

  url "${URL_BASE}/releases/download/v#{version}/mdCraft_#{version}_universal.dmg"
  name "mdCraft"
  desc "Markdown editor for ordinary folders"
  homepage "${URL_BASE}"

  livecheck do
    url :url
    strategy :github_latest
  end

  auto_updates true
  depends_on macos: :ventura

  app "mdCraft.app"

  zap trash: [
    "~/Library/Application Support/pl.damtox.mdcraft",
    "~/Library/Caches/pl.damtox.mdcraft",
    "~/Library/WebKit/pl.damtox.mdcraft",
  ]
end
`,
  );
  const dir = "packaging/winget";
  mkdirSync(dir, { recursive: true });
  const id = "TomaszBoloz.mdCraft";
  const head = (type) =>
    `# yaml-language-server: $schema=https://aka.ms/winget-manifest.${type}.1.12.0.schema.json\nPackageIdentifier: ${id}\nPackageVersion: ${version}\n`;
  const tail = (type) => `ManifestType: ${type}\nManifestVersion: 1.12.0\n`;
  writeFileSync(`${dir}/${id}.yaml`, `${head("version")}DefaultLocale: en-US\n${tail("version")}`);
  writeFileSync(
    `${dir}/${id}.installer.yaml`,
    `${head("installer")}InstallerType: nullsoft
Scope: user
UpgradeBehavior: install
FileExtensions: [md, markdown, mdown, mkd]
Installers:
  - Architecture: x64
    InstallerUrl: ${URL_BASE}/releases/download/v${version}/mdCraft_${version}_x64-setup.exe
    InstallerSha256: ${sha(`mdCraft_${version}_x64-setup.exe`).toUpperCase()}
${tail("installer")}`,
  );
  const locale = (lang, type, desc) =>
    writeFileSync(
      `${dir}/${id}.locale.${lang}.yaml`,
      `${head(type)}PackageLocale: ${lang}
Publisher: Tomasz Bołoz
PublisherUrl: https://www.damtox.pl
PackageName: mdCraft
PackageUrl: ${URL_BASE}
License: MIT
LicenseUrl: ${URL_BASE}/blob/main/LICENSE
ShortDescription: ${desc}
ReleaseNotesUrl: ${URL_BASE}/releases/tag/v${version}
${type === "defaultLocale" ? "Moniker: mdcraft\nTags: [markdown, editor, notes]\n" : ""}${tail(type)}`,
    );
  locale("en-US", "defaultLocale", "Fast Markdown editor that works on ordinary folders");
  locale("pl-PL", "locale", "Szybki edytor Markdown pracujący na zwykłych folderach");
} else throw new Error("Użycie: node scripts/release.mjs collect|manifest|packages");
