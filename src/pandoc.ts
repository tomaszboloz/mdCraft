/** Sprawdzenie, czy jest Pandoc. Bez niego program podaje, skąd go wziąć. */
import { openUrl } from "@tauri-apps/plugin-opener";
import { api } from "./api";
import { t } from "./i18n";
import { ask } from "./ui";

export async function needPandoc() {
  if (await api.hasPandoc()) return true;
  const a = await ask(
    t("Potrzebny jest Pandoc", "Pandoc is required"),
    t("mdCraft obsługuje ten format darmowym programem Pandoc. Zainstaluj go i spróbuj ponownie.", "mdCraft handles this format with the free Pandoc program. Install it and try again."),
    [{ id: "get", label: t("Pobierz Pandoc", "Get Pandoc"), kind: "primary" }],
  );
  if (a) await openUrl("https://pandoc.org/installing.html");
  return false;
}
