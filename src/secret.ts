/** Hasło do zaszyfrowanej notatki. Zostaje tylko w pamięci okna. */
import { t } from "./i18n";
import { dialog, h } from "./ui";

export const isSecret = (p: string | null) => !!p && /\.age$/i.test(p);
export const MIN_PASSWORD = 8;

/** `fresh`: nowe hasło, wpisywane dwa razy. */
export function askPassword(title: string, text: string, action: string, fresh = false, error = "") {
  return dialog<string>(
    (done) => {
      const field = (label: string, kind: string) => h("input", { type: "password", "aria-label": label, placeholder: label, autocomplete: kind });
      const one = field(t("Hasło", "Password"), fresh ? "new-password" : "current-password");
      const two = field(t("Powtórz hasło", "Repeat password"), "new-password");
      const said = h("p", { class: "error", role: "alert" }, error);
      queueMicrotask(() => one.focus());
      return [
        h(
          "form",
          {
            class: "secret",
            onsubmit: (e: Event) => {
              e.preventDefault();
              if (fresh && [...one.value].length < MIN_PASSWORD) said.textContent = t("Hasło musi mieć co najmniej 8 znaków.", "The password needs at least 8 characters.");
              else if (fresh && one.value !== two.value) said.textContent = t("Hasła się różnią.", "The passwords don’t match.");
              else if (one.value) done(one.value);
            },
          },
          h("h2", {}, title),
          h("p", {}, text),
          one,
          fresh ? two : null,
          said,
          h("div", { class: "actions" }, h("button", { type: "button", onclick: () => done(null) }, t("Anuluj", "Cancel")), h("button", { type: "submit", class: "primary" }, action)),
        ),
      ];
    },
    "modal",
    title,
  );
}
