/** Eksport do pliku i eksport całego folderu. Word, EPUB, ODT i LaTeX powstają przez Pandoc. */
import { open as pickPath, save as pickSave } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api } from "./api";
import { getLang, plural, t } from "./i18n";
import { standaloneHtml } from "./render";
import { baseName, dirName, isMarkdown, joinPath, relPath, safeDecode, stem } from "./text";
import { ask, dialog, h, toast } from "./ui";

export const FORMATS = {
  html: ["HTML", "html"],
  docx: ["Word", "docx"],
  epub: ["EPUB", "epub"],
  odt: ["OpenDocument", "odt"],
  latex: ["LaTeX", "tex"],
} as const;
export type Target = keyof typeof FORMATS;

async function ready(f: Target) {
  if (f === "html" || (await api.hasPandoc())) return true;
  const a = await ask(
    t("Potrzebny jest Pandoc", "Pandoc is required"),
    t("mdCraft tworzy ten format darmowym programem Pandoc. Zainstaluj go i spróbuj ponownie.", "mdCraft creates this format with the free Pandoc program. Install it and try again."),
    [{ id: "get", label: t("Pobierz Pandoc", "Get Pandoc"), kind: "primary" }],
  );
  if (a) await openUrl("https://pandoc.org/installing.html");
  return false;
}

export async function exportOne(f: Target, text: string, name: string, doc: string | null) {
  if (!(await ready(f))) return;
  const [label, ext] = FORMATS[f];
  const file = `${stem(name)}.${ext}`;
  const path = await pickSave({ defaultPath: doc ? joinPath(dirName(doc), file) : file, filters: [{ name: label, extensions: [ext] }] });
  if (!path) return;
  toast(t("Eksportuję…", "Exporting…"));
  await api.exportFile(path, f, stem(name), getLang(), await standaloneHtml(text, stem(name), doc, getLang(), { images: f !== "html" }));
  toast(`${t("Wyeksportowano", "Exported")}: ${baseName(path)}`);
}

/** Linki między dokumentami mają prowadzić do ich wyeksportowanych wersji. */
export function exportedLink(href: string, wiki: boolean, from: string, files: string[], ext: string): string {
  if (/^([a-z][a-z\d+.-]*:|#|\/\/)/i.test(href)) return href;
  const [file, hash] = href.split("#");
  const tail = hash ? `#${hash}` : "";
  if (!wiki) return isMarkdown(safeDecode(file)) ? file.replace(/\.[^.]+$/, `.${ext}`) + tail : href;
  const want = safeDecode(file).trim().toLowerCase().replaceAll("\\", "/").replace(/\.md$/, "");
  const hits = files.filter((f) => stem(f).toLowerCase() === want.split("/").pop());
  const to = hits.find((f) => f.toLowerCase().replaceAll("\\", "/").replace(/\.[^.]+$/, "").endsWith(want)) ?? hits[0];
  if (!to) return href;
  const a = dirName(from).split(/[\\/]/);
  const b = to.split(/[\\/]/);
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const rel = [...a.slice(i).map(() => ".."), ...b.slice(i)].join("/").replace(/\.[^./]+$/, `.${ext}`);
  return encodeURI(rel) + tail;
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
  const failed: string[] = [];
  const used = new Set<string>();
  for (const [i, path] of list.entries()) {
    toast(`${t("Eksportuję", "Exporting")} ${i + 1}/${list.length}`);
    try {
      const { text } = await api.open(path);
      const html = await standaloneHtml(text, stem(path), path, getLang(), { images: f !== "html", link: (x, w) => exportedLink(x, w, path, list, ext) });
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
