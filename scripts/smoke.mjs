// Uruchamia prawdziwy program: node scripts/smoke.mjs <plik programu> [identyfikator]
// Sprawdza biblioteki (macOS), polecenia w terminalu i to, czy okno wczytuje dokument.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const bin = resolve(process.argv[2]);
const id = process.argv[3] ?? "pl.damtox.mdcraft.test";
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const mac = process.platform === "darwin";

if (mac)
  for (const arch of execFileSync("lipo", ["-archs", bin], { encoding: "utf8" }).trim().split(/\s+/)) {
    const libs = execFileSync("otool", ["-arch", arch, "-L", bin], { encoding: "utf8" }).split("\n").slice(1).filter(Boolean);
    const alien = libs.filter((l) => !/^\s+(\/usr\/lib\/|\/System\/)/.test(l));
    assert.deepEqual(alien, [], `Biblioteki spoza systemu (${arch})`);
  }

const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "mdcraft-")));
const doc = join(dir, "żółw.md");
const text = "# Żółw\r\n\r\nTekst **ważny** <script>alert(1)</script>\r\n\r\n| a | b |\r\n|---|---|\r\n| 1 | 2 |\r\n";
writeFileSync(doc, text);

// Program okienkowy na Windows nie oddaje tekstu do potoku w każdych warunkach, więc tam liczy się kod i plik.
const cli = (...a) => {
  const r = spawnSync(bin, a, { encoding: "utf8", timeout: 30_000 });
  if (r.error) throw r.error;
  return r;
};
const v = cli("--version");
assert.equal(v.status, 0, `--version: ${v.signal ?? v.status} ${v.stderr}`);
if (process.platform !== "win32") assert.equal(v.stdout.trim(), `mdCraft ${version}`);
const html = join(dir, "a.html");
assert.equal(cli("html", doc, "-o", html).status, 0);
const page = readFileSync(html, "utf8");
assert.match(page, /<table/);
assert.doesNotMatch(page, /<script/);
assert.equal(cli("search", dir, "ważny").status, 0);
assert.notEqual(cli("search", dir, "nie ma tego").status, 0);
console.log("ok   terminal");

const data = mac
  ? join(homedir(), "Library/Application Support")
  : process.platform === "win32"
    ? process.env.APPDATA
    : (process.env.XDG_DATA_HOME ?? join(homedir(), ".local/share"));
const session = join(data, id, "session.json");
const app = spawn(bin, [doc], { stdio: "inherit" });
let ended = null;
app.on("exit", (code, signal) => (ended = signal ?? code));
app.on("error", (e) => (ended = e.message));
try {
  // Sesję zapisuje interfejs po otwarciu pliku, więc wpis dowodzi, że okno, skrypty i polecenia działają.
  let open = false;
  for (let i = 0; i < 90 && !open; i++) {
    await sleep(500);
    assert.equal(ended, null, `Program zakończył się sam: ${ended}`);
    open = existsSync(session) && readFileSync(session, "utf8").includes("żółw.md") && readFileSync(session, "utf8").includes(JSON.stringify(dir).slice(1, -1));
  }
  assert.ok(open, "Okno nie otworzyło dokumentu w 45 s");
  assert.equal(readFileSync(doc, "utf8"), text, "Otwarcie zmieniło plik");
  console.log("ok   okno");
} finally {
  app.kill();
  await sleep(500);
  rmSync(dir, { recursive: true, force: true });
}
