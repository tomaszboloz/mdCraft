/** Aktualizacja z GitHub Releases. Podpis paczki sprawdza Rust, zanim cokolwiek zostanie zainstalowane. */
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { t } from "./i18n";
import { ask, h, toast } from "./ui";

/** Przycisk w pasku stanu. Pojawia się tylko, gdy jest nowa wersja. */
export const updateButton = h("button", { type: "button", class: "update", hidden: true });

let found: Update | null = null;
let busy = false;

const label = () => t(`Zaktualizuj do ${found!.version}`, `Update to ${found!.version}`);

export async function checkForUpdate(manual: boolean, persist: () => Promise<void>) {
  if (busy) return;
  try {
    found = await check({ timeout: 20_000 });
  } catch (e) {
    if (manual) toast(`${t("Nie udało się sprawdzić aktualizacji", "Couldn’t check for updates")}: ${e}`, true);
    return;
  }
  updateButton.hidden = !found;
  if (!found) {
    if (manual) toast(t("Masz najnowszą wersję", "You have the latest version"));
    return;
  }
  updateButton.textContent = label();
  updateButton.onclick = () => void install(persist);
  if (!manual) return;
  const notes = (found.body ?? "").trim().slice(0, 600);
  const a = await ask(
    t(`Dostępna wersja ${found.version}`, `Version ${found.version} is available`),
    notes || t("Niezapisane teksty wrócą po ponownym uruchomieniu.", "Unsaved text will come back after the restart."),
    [{ id: "go", label: t("Zaktualizuj i uruchom ponownie", "Update and restart"), kind: "primary" }],
  );
  if (a) await install(persist);
}

async function install(persist: () => Promise<void>) {
  if (busy || !found) return;
  busy = true;
  updateButton.disabled = true;
  try {
    let size = 0;
    let got = 0;
    await found.download((e) => {
      if (e.event === "Started") size = e.data.contentLength ?? 0;
      else if (e.event === "Progress") got += e.data.chunkLength;
      const part = size ? ` ${Math.min(100, Math.round((got / size) * 100))}%` : "";
      updateButton.textContent = t("Pobieranie", "Downloading") + part;
    });
    updateButton.textContent = t("Instalowanie…", "Installing…");
    // Na Windows instalator zamyka program, więc szkice muszą być na dysku wcześniej.
    await persist();
    await found.install();
    await relaunch();
  } catch (e) {
    toast(`${t("Aktualizacja nie powiodła się", "The update failed")}: ${e}`, true);
    updateButton.textContent = label();
  } finally {
    busy = false;
    updateButton.disabled = false;
  }
}
