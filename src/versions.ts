/** Okno historii wersji: lista zapisów i porównanie z bieżącym tekstem. */
import { MergeView } from "@codemirror/merge";
import { EditorState, Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { api, type Version } from "./api";
import { getLang, phrases, t } from "./i18n";
import { dialog, h } from "./ui";

export function openVersions(path: string, name: string, now: Text, list: Version[]): Promise<string | null> {
  let merge: MergeView | null = null;
  return dialog<string>(
    (done) => {
      const host = h("div", { class: "diff" });
      const restore = h("button", { type: "button", class: "primary", disabled: true }, t("Przywróć tę wersję", "Restore this version"));
      let turn = 0;
      let text = "";
      const ext = [EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.lineWrapping, EditorState.phrases.of(phrases()), EditorState.lineSeparator.of("\n")];
      const pick = async (v: Version, b: HTMLElement) => {
        const at = ++turn;
        for (const x of rows.children) x.setAttribute("aria-pressed", String(x === b));
        try {
          const s = await api.loadVersion(path, v.id);
          if (at !== turn) return;
          text = s;
          merge?.destroy();
          host.replaceChildren();
          const old = Text.of(s.split("\n"));
          merge = new MergeView({ a: { doc: old, extensions: ext }, b: { doc: now, extensions: ext }, parent: host, collapseUnchanged: { margin: 2, minSize: 6 }, gutter: false });
          restore.disabled = old.eq(now);
        } catch (e) {
          host.replaceChildren(h("p", { class: "error" }, String(e)));
          restore.disabled = true;
        }
      };
      const when = new Intl.DateTimeFormat(getLang(), { dateStyle: "medium", timeStyle: "short" });
      const rows = h(
        "div",
        { class: "version-list" },
        ...list.map((v) => {
          const b = h("button", { type: "button", class: "row", "aria-pressed": "false" }, h("span", {}, when.format(v.time)), v.id.endsWith("-d") ? h("small", {}, t("z dysku", "from disk")) : null);
          b.onclick = () => void pick(v, b);
          return b;
        }),
      );
      restore.onclick = () => done(text);
      queueMicrotask(() => (rows.firstElementChild as HTMLElement | null)?.click());
      return [
        h("h2", {}, `${t("Historia", "History")}: ${name}`),
        h("p", {}, t("Po lewej wybrana wersja, po prawej obecny tekst.", "The chosen version is on the left, the current text on the right.")),
        h("div", { class: "versions" }, rows, host),
        h("div", { class: "actions" }, h("button", { type: "button", onclick: () => done(null) }, t("Zamknij", "Close")), restore),
      ];
    },
    "modal history",
    t("Historia wersji", "Version history"),
  ).finally(() => merge?.destroy());
}
