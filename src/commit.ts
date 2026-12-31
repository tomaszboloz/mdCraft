/** Zapis zmian w git. Obejmuje tylko zaznaczone pliki i nigdy nie wysyła ich na serwer. */
import { t } from "./i18n";
import { relPath } from "./text";
import { dialog, h } from "./ui";

export const commitError = (e: unknown) =>
  ({
    identity: t('Git nie zna Twojego imienia. Uruchom w terminalu: git config --global user.name "Imię" oraz user.email.', 'Git doesn’t know your name. Run in a terminal: git config --global user.name "Name", then user.email.'),
    signing: t("To repozytorium wymaga podpisanych zmian. Zapisz je poleceniem git commit.", "This repository requires signed commits. Use git commit."),
    state: t("Trwa scalanie lub rebase. Dokończ je w programie git.", "A merge or rebase is in progress. Finish it in git."),
    filter: t("Wybrany plik używa filtra, na przykład Git LFS. Zapisz go poleceniem git commit.", "A chosen file uses a filter such as Git LFS. Use git commit."),
    empty: t("Wybrane pliki nie mają zmian.", "The chosen files have no changes."),
  })[String(e)] ?? String(e);

export function openCommit(root: string, branch: string, files: Record<string, string>) {
  return dialog<{ files: string[]; message: string }>(
    (done) => {
      const list = Object.entries(files).filter(([, s]) => s !== "conflict").map(([f]) => f).sort();
      const boxes = list.map((f) => h("input", { type: "checkbox", checked: true, value: f }));
      const message = h("textarea", { rows: 3, "aria-label": t("Opis zmian", "Commit message"), placeholder: t("Co się zmieniło?", "What changed?") });
      const go = h("button", { type: "submit", class: "primary", disabled: true }, t("Zapisz w git", "Commit"));
      const check = () => (go.disabled = !message.value.trim() || !boxes.some((b) => b.checked));
      message.oninput = check;
      for (const b of boxes) b.onchange = check;
      message.onkeydown = (e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !go.disabled) go.click();
      };
      queueMicrotask(() => message.focus());
      return [
        h(
          "form",
          {
            onsubmit: (e: Event) => {
              e.preventDefault();
              done({ files: boxes.filter((b) => b.checked).map((b) => b.value), message: message.value.trim() });
            },
          },
          h("h2", {}, `${t("Zapisz zmiany w git", "Commit changes")}${branch ? ` (${branch})` : ""}`),
          h("div", { class: "commit-files" }, ...list.map((f, i) => h("label", {}, boxes[i], h("span", {}, relPath(root, f))))),
          message,
          h("p", {}, t("Zmiany zostają na tym komputerze. mdCraft nie wysyła ich na serwer.", "Changes stay on this computer. mdCraft doesn’t push them.")),
          h("div", { class: "actions" }, h("button", { type: "button", onclick: () => done(null) }, t("Anuluj", "Cancel")), go),
        ),
      ];
    },
    "modal commit",
    t("Zapisz zmiany w git", "Commit changes"),
  );
}
