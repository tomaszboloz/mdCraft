/** Eksport do pliku i eksport całego folderu. Word, EPUB, ODT i LaTeX powstają przez Pandoc. */
import { open as pickPath, save as pickSave } from "@tauri-apps/plugin-dialog";
import { api } from "./api";
import { getLang, plural, t } from "./i18n";
import { needPandoc } from "./pandoc";
import { type Aliases, aliasMap, relativeHref, wikiTarget } from "./paths";
import { mergedHtml, standaloneHtml } from "./render";
import { baseName, dirName, isMarkdown, joinPath, relPath, safeDecode, stem } from "./text";
import { dialog, h, toast } from "./ui";

export const FORMATS = {
  html: ["HTML", "html"],
  docx: ["Word", "docx"],
  epub: ["EPUB", "epub"],
  odt: ["OpenDocument", "odt"],
  latex: ["LaTeX", "tex"],
} as const;
export type Target = keyof typeof FORMATS;

const ready = async (f: Target) => f === "html" || needPandoc();

export async function exportOne(f: Target, text: string, name: string, doc: string | null, root: string | null = null) {
  if (!(await ready(f))) return;
  const [label, ext] = FORMATS[f];
  const file = `${stem(name)}.${ext}`;
  const path = await pickSave({ defaultPath: doc ? joinPath(dirName(doc), file) : file, filters: [{ name: label, extensions: [ext] }] });
  if (!path) return;
  toast(t("Eksportuję…", "Exporting…"));
  await api.exportFile(path, f, stem(name), getLang(), await standaloneHtml(text, stem(name), doc, getLang(), { images: f !== "html", root }));
  toast(`${t("Wyeksportowano", "Exported")}: ${baseName(path)}`);
}

/** Linki między dokumentami mają prowadzić do ich wyeksportowanych wersji. */
export function exportedLink(href: string, wiki: boolean, from: string, files: string[], ext: string, aliases?: Aliases): string {
  if (/^([a-z][a-z\d+.-]*:|#|\/\/)/i.test(href)) return href;
  const [file, hash] = href.split("#");
  const tail = hash ? `#${hash}` : "";
  if (!wiki) return isMarkdown(safeDecode(file)) ? file.replace(/\.[^.]+$/, `.${ext}`) + tail : href;
  const to = wikiTarget(file, files, aliases);
  return to ? relativeHref(from, to).replace(/\.[^./]+$/, `.${ext}`) + tail : href;
}

export async function exportFolder(root: string, files: string[]) {
  const list = files.filter(isMarkdown);
  if (!list.length) return toast(t("W tym folderze nie ma plików Markdown.", "There are no Markdown files in this folder."));
  const f = await dialog<Target>(
    (done) => {
      const s = h("select", { "aria-label": t("Format", "Format") }, ...Object.entries(FORMATS).map(([k, [l]]) => h("option", { value: k }, l)));
      return [
        h("h2", {}, t("Eksportuj folder", "Export folder")),
        h("p", {}, `${plural(list.length, "dokument", "dokumenty", "dokumentów", ["document", "documents"])}. ${t("Powstanie nowy folder, a obecne pliki się nie zmienią.", "This creates a new folder and leaves your files unchanged.")}`),
        s,
        h("div", { class: "actions" }, h("button", { type: "button", onclick: () => done(null) }, t("Anuluj", "Cancel")), h("button", { type: "button", class: "primary", onclick: () => done(s.value as Target) }, t("Wybierz miejsce…", "Choose location…"))),
      ];
    },
    "modal",
    t("Eksportuj folder", "Export folder"),
  );
  if (!f || !(await ready(f))) return;
  const where = await pickPath({ directory: true });
  if (!where) return;
  const ext = FORMATS[f][1];
  const out = joinPath(where, `${baseName(root)}-${ext}-${new Date().toLocaleString("sv").replace(/[: ]/g, "-")}`);
  const aliases = aliasMap(await api.aliases(root).catch(() => []));
  const failed: string[] = [];
  const used = new Set<string>();
  for (const [i, path] of list.entries()) {
    toast(`${t("Eksportuję", "Exporting")} ${i + 1}/${list.length}`);
    try {
      const { text } = await api.open(path);
      const html = await standaloneHtml(text, stem(path), path, getLang(), { images: f !== "html", root, link: (x, w) => exportedLink(x, w, path, list, ext, aliases) });
      const rel = relPath(root, path).replace(/\.[^.]+$/, "");
      // „a.md” i „a.txt” dałyby ten sam plik wynikowy.
      const name = used.has(rel.toLowerCase()) ? `${rel}-${path.split(".").pop()}` : rel;
      used.add(name.toLowerCase());
      await api.exportFile(joinPath(out, `${name}.${ext}`), f, stem(path), getLang(), html);
    } catch (e) {
      failed.push(`${baseName(path)} (${e})`);
    }
  }
  if (failed.length) toast(`${t("Nie udało się wyeksportować", "Couldn’t export")}: ${failed.slice(0, 5).join(", ")}${failed.length > 5 ? "…" : ""}`, true);
  else toast(`${t("Wyeksportowano", "Exported")}: ${baseName(out)}`);
}

/** Lista plików do scalenia. Kolejność zmieniają przyciski, więc wystarczy klawiatura. */
function mergeList(root: string, files: string[]) {
  const list = h("ul", { class: "merge-list" });
  const said = h("div", { class: "sr", "aria-live": "polite" });
  const refresh = () =>
    [...list.children].forEach((li, i) => {
      const [up, down] = li.querySelectorAll("button");
      up.disabled = !i;
      down.disabled = i === list.children.length - 1;
    });
  for (const path of files) {
    const name = relPath(root, path);
    const move = (dir: -1 | 1) => (e: MouseEvent) => {
      const other = dir < 0 ? li.previousElementSibling : li.nextElementSibling;
      if (!other) return;
      if (dir < 0) other.before(li);
      else other.after(li);
      refresh();
      const b = e.currentTarget as HTMLButtonElement;
      (b.disabled ? li.querySelector<HTMLButtonElement>("button:not(:disabled)") : b)?.focus();
      li.scrollIntoView({ block: "nearest" });
      said.textContent = t(`${name}: miejsce ${[...list.children].indexOf(li) + 1} z ${files.length}`, `${name}: position ${[...list.children].indexOf(li) + 1} of ${files.length}`);
    };
    const button = (text: string, label: string, dir: -1 | 1) => h("button", { type: "button", title: label, "aria-label": `${label}: ${name}`, onclick: move(dir) }, text);
    const li = h(
      "li",
      { "data-path": path },
      h("label", {}, h("input", { type: "checkbox", checked: true }), h("span", {}, name)),
      button("↑", t("Przenieś wyżej", "Move up"), -1),
      button("↓", t("Przenieś niżej", "Move down"), 1),
    );
    list.append(li);
  }
  refresh();
  return { list, said, chosen: () => [...list.querySelectorAll<HTMLElement>("li")].filter((li) => li.querySelector("input")!.checked).map((li) => li.dataset.path!) };
}

/** Łączy wybrane pliki w jeden dokument. Oryginały się nie zmieniają. */
export async function exportMerged(root: string, files: string[]): Promise<void> {
  const all = files.filter(isMarkdown);
  if (!all.length) return toast(t("W tym folderze nie ma plików Markdown.", "There are no Markdown files in this folder."));
  const c = await dialog<{ f: Target; title: string; list: string[] }>(
    (done) => {
      const { list, said, chosen } = mergeList(root, all);
      const format = h("select", { id: "merge-format" }, ...Object.entries(FORMATS).map(([k, [l]]) => h("option", { value: k }, l)));
      const title = h("input", { id: "merge-title", type: "text", value: baseName(root) });
      const every = h("input", { type: "checkbox", checked: true });
      const go = h("button", { type: "submit", class: "primary" }, t("Wybierz miejsce…", "Choose location…"));
      const sync = () => {
        const n = chosen().length;
        go.disabled = !n;
        every.checked = n === all.length;
        every.indeterminate = n > 0 && n < all.length;
      };
      every.onchange = () => {
        for (const x of list.querySelectorAll("input")) x.checked = every.checked;
        sync();
      };
      list.onchange = sync;
      return [
        h(
          "form",
          {
            onsubmit: (e: Event) => {
              e.preventDefault();
              done({ f: format.value as Target, title: title.value.trim() || baseName(root), list: chosen() });
            },
          },
          h("h2", {}, t("Scal pliki w jeden dokument", "Merge files into one document")),
          h("p", {}, t("Zaznacz pliki i ustaw ich kolejność. Oryginały się nie zmienią.", "Select files and set their order. The originals stay unchanged.")),
          h("label", { class: "merge-all" }, every, t("Wszystkie", "All")),
          list,
          said,
          h("div", { class: "merge-fields" }, h("label", { for: "merge-title" }, t("Tytuł", "Title")), title, h("label", { for: "merge-format" }, t("Format", "Format")), format),
          h("div", { class: "actions" }, h("button", { type: "button", onclick: () => done(null) }, t("Anuluj", "Cancel")), go),
        ),
      ];
    },
    "modal merge",
    t("Scal pliki w jeden dokument", "Merge files into one document"),
  );
  if (!c || !(await ready(c.f))) return;
  const [label, ext] = FORMATS[c.f];
  const name = c.title.replace(/[\\/:*?"<>|]/g, "-");
  const out = await pickSave({ defaultPath: joinPath(root, `${name}.${ext}`), filters: [{ name: label, extensions: [ext] }] });
  if (!out) return;
  toast(t("Eksportuję…", "Exporting…"));
  const parts: { path: string; text: string }[] = [];
  for (const path of c.list)
    try {
      parts.push({ path, text: (await api.open(path)).text });
    } catch (e) {
      // Dokument bez jednego rozdziału wyglądałby na kompletny, więc nie powstaje wcale.
      throw `${relPath(root, path)}: ${e}`;
    }
  await api.exportFile(out, c.f, c.title, getLang(), await mergedHtml(parts, c.title, out, getLang(), { aliases: aliasMap(await api.aliases(root).catch(() => [])), images: c.f !== "html", root }));
  toast(`${t("Wyeksportowano", "Exported")}: ${baseName(out)}`);
}
