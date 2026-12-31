// TODO-SCALENIE: zaślepka. Właściwy plik pisze agent od treści dokumentu.
import { t } from "./i18n";
import { toast } from "./ui";

export async function importFile(_dir: string | null): Promise<string | null> {
  toast(t("Import nie jest jeszcze dostępny.", "Import isn’t available yet."), true);
  return null;
}
