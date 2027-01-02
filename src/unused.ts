/** Okno z załącznikami, o których nie wspomina żaden plik. */
import { t } from "./i18n";
import { baseName, relPath } from "./text";
import { dialog, h } from "./ui";

export const fileSize = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1e6).toFixed(1)} MB`);

/** Nazwy wymienione w niezapisanym tekście też się liczą. */
export function notMentioned<T extends { path: string }>(files: T[], texts: string[]) {
  const plain = (s: string) => s.normalize("NFC").toLowerCase();
  const all = texts.map((s) => {
    const clear = s.replace(/\\([!-/:-@[-`{-~])/g, "$1").replace(/(?:%[\da-f]{2})+/gi, (x) => {
      try {
        return decodeURIComponent(x);
      } catch {
        return x;
      }
    });
    return plain(`${s}\n${clear}`);
  });
  return files.filter((f) => !all.some((s) => s.includes(plain(baseName(f.path)))));
}

export function openUnused(root: string, files: { path: string; size: number }[], unread: string[]) {
  const label = t("Nieużywane załączniki", "Unused attachments");
  return dialog<string[]>(
    (done) => {
      const boxes = files.map((f) => h("input", { type: "checkbox", value: f.path }));
      const every = h("input", { type: "checkbox" });
      const go = h("button", { type: "button", class: "danger" });
      const chosen = () => files.filter((_, i) => boxes[i].checked);
      const sync = () => {
        const c = chosen();
        go.disabled = !c.length;
        go.textContent = `${t("Do kosza", "Move to trash")} (${c.length}, ${fileSize(c.reduce((n, f) => n + f.size, 0))})`;
        every.checked = c.length === files.length;
        every.indeterminate = !!c.length && !every.checked;
      };
      for (const b of boxes) b.onchange = sync;
      every.onchange = () => {
        for (const b of boxes) b.checked = every.checked;
        sync();
      };
      go.onclick = () => done(chosen().map((f) => f.path));
      sync();
      return [
        h("h2", {}, label),
        h("p", {}, t("Żaden plik w tym folderze nie wspomina o nich z nazwy. Mogą ich używać pliki spoza folderu.", "No file in this folder mentions them by name. Files outside the folder may still use them.")),
        ...(unread.length ? [h("p", { class: "error" }, `${t("Nie dało się przeczytać, więc sprawdź sam", "Couldn’t be read, so check yourself")}: ${unread.slice(0, 8).map((p) => relPath(root, p)).join(", ")}${unread.length > 8 ? "…" : ""}`)] : []),
        h("label", { class: "change-all" }, every, t("Wszystkie", "All")),
        h("div", { class: "commit-files" }, ...files.map((f, i) => h("label", {}, boxes[i], h("span", {}, relPath(root, f.path)), h("i", { class: "count" }, fileSize(f.size))))),
        h("div", { class: "actions" }, h("button", { type: "button", onclick: () => done(null) }, t("Anuluj", "Cancel")), go),
      ];
    },
    "modal changes",
    label,
  );
}
