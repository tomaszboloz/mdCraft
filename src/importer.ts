/** Import dokumentu z Worda i innych programów do nowego pliku Markdown. */
import { open as pickPath } from "@tauri-apps/plugin-dialog";
import { api } from "./api";
import { t } from "./i18n";
import { needPandoc } from "./pandoc";
import { baseName } from "./text";
import { toast } from "./ui";

/** Zwraca ścieżkę nowego pliku albo `null`, gdy użytkownik zrezygnował. Bez `dir` pyta o folder. */
export async function importFile(dir: string | null): Promise<string | null> {
  if (!(await needPandoc())) return null;
  const from = await pickPath({
    title: t("Wybierz dokument do importu", "Choose a document to import"),
    filters: [{ name: t("Dokumenty", "Documents"), extensions: ["docx", "odt", "epub", "html", "htm", "rtf", "tex"] }],
  });
  if (typeof from !== "string") return null;
  const to = dir ?? (await pickPath({ directory: true, title: t("Wybierz folder na nowy plik", "Choose a folder for the new file") }));
  if (typeof to !== "string") return null;
  toast(t("Importuję…", "Importing…"));
  const path = await api.importDocument(from, to);
  toast(`${t("Zaimportowano", "Imported")}: ${baseName(path)}`);
  return path;
}
