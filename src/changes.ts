/** Podgląd zmian w wielu plikach. Nic się nie zapisuje, dopóki użytkownik nie potwierdzi. */
import type { Change } from "./api";
import { plural, t } from "./i18n";
import { relPath, sameEnds } from "./text";
import { dialog, h } from "./ui";

const AROUND = 60;
const WORD = /[\p{L}\p{N}_]/u;
/** Różnica rozszerzona do całych słów, bo pół słowa źle się czyta. */
function difference(a: string, b: string) {
  let [x, y] = sameEnds(a, b);
  while (x && WORD.test(a[x - 1])) x--;
  while (y && WORD.test(a[a.length - y])) y--;
  return [x, y];
}
/** Linia z zaznaczoną różnicą. Długa linia jest przycięta wokół zmiany. */
function line(text: string, from: number, to: number, tag: "del" | "ins") {
  const a = Math.max(0, from - AROUND);
  const b = Math.min(text.length, to + AROUND);
  return h("div", { class: `chg chg-${tag}` }, a ? "…" : "", text.slice(a, from), h(tag, {}, text.slice(from, to)), text.slice(to, b), b < text.length ? "…" : "");
}

export function openChanges(o: { title: string; root: string; list: Change[]; notes: string[]; action: (n: string) => string; danger?: boolean }) {
  return dialog<string[]>(
    (done) => {
      const boxes = o.list.map((c) => h("input", { type: "checkbox", checked: true, "aria-label": relPath(o.root, c.path) }));
      const all = h("input", { type: "checkbox", checked: true });
      const go = h("button", { type: "button", class: o.danger ? "danger" : "primary" });
      const sum = h("span");
      const count = () => {
        const on = o.list.filter((_, i) => boxes[i].checked);
        const n = on.reduce((s, c) => s + c.count, 0);
        const files = plural(on.length, "plik", "pliki", "plików", ["file", "files"]);
        const changes = plural(n, "zmiana", "zmiany", "zmian", ["change", "changes"]);
        sum.textContent = `${files}, ${changes}`;
        go.textContent = o.action(changes);
        go.disabled = !on.length;
        all.checked = on.length === o.list.length;
        all.indeterminate = !!on.length && !all.checked;
      };
      all.onchange = () => {
        for (const b of boxes) b.checked = all.checked;
        count();
      };
      for (const b of boxes) b.onchange = count;
      go.onclick = () => done(o.list.filter((_, i) => boxes[i].checked).map((c) => c.path));
      count();
      const rows = o.list.map((c, i) => {
        const d = h("details", {}, h("summary", {}, h("span", {}, relPath(o.root, c.path)), h("i", { class: "count" }, String(c.count))));
        // Przykłady powstają dopiero po rozwinięciu, bo plików mogą być tysiące.
        const fill = () => {
          if (!d.open || d.childElementCount > 1) return;
          for (const s of c.samples) {
            const [x, y] = difference(s.before, s.after);
            d.append(h("div", { class: "sample" }, h("small", {}, String(s.line)), h("div", {}, line(s.before, x, s.before.length - y, "del"), line(s.after, x, s.after.length - y, "ins"))));
          }
          if (c.count > c.samples.length && c.samples.length >= 20) d.append(h("p", { class: "empty" }, t("Pokazujemy pierwsze 20 zmian.", "Showing the first 20 changes.")));
        };
        d.ontoggle = fill;
        if (i < 3) {
          d.open = true;
          fill();
        }
        return h("div", { class: "change-file" }, boxes[i], d);
      });
      return [
        h("h2", {}, o.title),
        h("label", { class: "change-all" }, all, sum),
        h("div", { class: "change-list" }, ...rows),
        ...o.notes.map((n) => h("p", { class: "change-note" }, n)),
        h("div", { class: "actions" }, h("button", { type: "button", onclick: () => done(null) }, t("Anuluj", "Cancel")), go),
      ];
    },
    "modal changes",
    o.title,
  );
}
