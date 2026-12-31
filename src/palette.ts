import { fuzzy } from "./text";
import { dialog, h } from "./ui";
import { t } from "./i18n";

export interface Item {
  label: string;
  hint?: string;
  search?: string;
  run: () => void;
}

/** Jedno okno na wszystko: nazwa pliku otwiera plik, „>” szuka polecenia. */
export async function openPalette(start: string, files: () => Promise<Item[]>, commands: () => Item[], hint = t("Nazwa pliku albo > polecenie", "File name, or > for commands")) {
  const picked = await dialog<Item>(
    (done) => {
      const input = h("input", {
        type: "text",
        role: "combobox",
        "aria-expanded": "true",
        "aria-controls": "pal-list",
        "aria-autocomplete": "list",
        placeholder: hint,
        "aria-label": t("Szukaj plików i poleceń", "Search files and commands"),
        spellcheck: "false",
        value: start,
      });
      const list = h("div", { id: "pal-list", role: "listbox", "aria-label": t("Wyniki", "Results") });
      let shown: Item[] = [];
      let at = 0;
      let fileItems: Item[] | null = null;
      const mark = () => {
        [...list.children].forEach((e, i) => e.setAttribute("aria-selected", String(i === at)));
        input.setAttribute("aria-activedescendant", shown.length ? `pal-${at}` : "");
        list.children[at]?.scrollIntoView({ block: "nearest" });
      };
      const draw = () => {
        const cmd = input.value.startsWith(">");
        const q = (cmd ? input.value.slice(1) : input.value).trim();
        const all = cmd ? commands() : fileItems;
        shown = (all ?? [])
          .map((i) => ({ i, s: fuzzy(q, i.search ?? i.label) }))
          .filter((x) => x.s >= 0 || !q)
          .sort((a, b) => b.s - a.s)
          .slice(0, 60)
          .map((x) => x.i);
        at = 0;
        list.replaceChildren(
          ...shown.map((item, i) =>
            h(
              "div",
              { id: `pal-${i}`, role: "option", class: "pal-item", onclick: () => done(item) },
              h("span", {}, item.label),
              h("small", {}, item.hint ?? ""),
            ),
          ),
        );
        if (!shown.length) list.append(h("p", { class: "empty" }, all ? t("Brak wyników", "No results") : "…"));
        mark();
      };
      input.oninput = draw;
      input.onkeydown = (e) => {
        if (e.key === "Enter" && shown[at]) done(shown[at]);
        else if (e.key === "ArrowDown") at = Math.min(at + 1, shown.length - 1);
        else if (e.key === "ArrowUp") at = Math.max(at - 1, 0);
        else return;
        e.preventDefault();
        mark();
      };
      files().then((f) => {
        fileItems = f;
        if (!input.value.startsWith(">")) draw();
      });
      queueMicrotask(() => {
        draw();
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      });
      return [input, list];
    },
    "palette",
    t("Paleta", "Palette"),
  );
  picked?.run();
}
