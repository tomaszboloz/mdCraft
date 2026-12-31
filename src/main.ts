import { openSearchPanel } from "@codemirror/search";
import { redo, selectAll, undo } from "@codemirror/commands";
import { foldAll, unfoldAll } from "@codemirror/language";
import { type EditorState, type StateEffect, Text } from "@codemirror/state";
import { EditorView, type ViewUpdate } from "@codemirror/view";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as pickPath, save as pickSave } from "@tauri-apps/plugin-dialog";
import { openPath, openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { api, type Edit, type Entry, type Format, forgetImages, type Hit, type Plugin, type Tag } from "./api";
import { MAX_AI, openAi } from "./ai";
import { commitError, openCommit } from "./commit";
import { applyLook, loadVim, type Look, makeState, type Mode, TABLE } from "./editor";
import { insertBlock, link, prefix, table, type TableOp, wrap } from "./format";
import { getLang, plural, setLang, t } from "./i18n";
import { bibField, frontmatterTo, setBib } from "./live";
import { openPalette, type Item } from "./palette";
import { forgetBib, loadBib, onBibError } from "./cite";
import { checkGrammar, clearGrammar, MAX_GRAMMAR } from "./grammar";
import { exportFolder, exportOne, type Target } from "./exporter";
import { present } from "./present";
import { allowRemoteImages, numberPreview, renderInto } from "./render";
import { comboOf, defaults, mac, type Settings, showCombo } from "./settings";
import { baseName, countWords, dirName, isImage, isMarkdown, headingNumbers, isNetworkPath, joinPath, moveSection, outline, relPath, safeDecode, sepOf, siblingTarget, slug, stem } from "./text";
import { checkForUpdate, updateButton } from "./update";
import { ask, askName, contextMenu, dialog, h, icon, iconButton, type IconName, toast } from "./ui";

const HOME = "https://www.damtox.pl";
const MAX_PREVIEW = 6_000_000;

interface Tab {
  id: string;
  name: string;
  path: string | null;
  format: Format;
  stamp: string | null;
  readonly: boolean;
  /** null, dopóki karta z poprzedniej sesji nie zostanie pokazana. */
  state: EditorState | null;
  scroll: StateEffect<unknown> | null;
  /** Treść zapisana na dysku; null oznacza szkic odtworzony po ponownym uruchomieniu. */
  saved: Text | null;
  dirty: boolean;
  drafted: boolean;
  saving: boolean;
  cursor: number;
  draftTimer: number;
}
type Panel = "files" | "outline" | "search" | "tags" | "links";

let settings = defaults();
let tabs: Tab[] = [];
let current: Tab | null = null;
let view: EditorView | null = null;
let mode: Mode = "live";
let focus = false;
let panel: Panel = "files";
let sidebar = true;
let root: string | null = null;
let recent: string[] = [];
let version = "";
let selfUpdate = true;
const expanded = new Set<string>();
const LF: Format = { encoding: "utf8", eol: "lf" };

const app = document.getElementById("app")!;
const tabBar = h("div", { class: "tabs", role: "tablist" });
const side = h("aside", { class: "side" });
const editorHost = h("div", { class: "editor-host" });
const preview = h("article", { class: "preview", tabindex: "0" });
const bubble = h("div", { class: "bubble", role: "toolbar", hidden: true });
const statusLeft = h("div", { class: "status-left" });
const modes = h("div", { class: "modes", role: "group" });
const welcome = h("section", { class: "welcome" });
const versionButton = h("button", { type: "button", class: "version", onclick: () => run("update") });
const main = h("main", {}, editorHost, preview, welcome);

const debounce = (ms: number, f: () => void) => {
  let id = 0;
  return () => {
    clearTimeout(id);
    id = window.setTimeout(f, ms);
  };
};
const fail = (e: unknown) => toast(explain(e), true);
const explain = (e: unknown) => {
  const s = String((e as Error)?.message ?? e);
  return (
    {
      binary: t("To nie jest plik tekstowy albo ma nieznane kodowanie.", "This isn’t a text file, or its encoding is unknown."),
      readonly: t("Plik jest tylko do odczytu. Użyj „Zapisz jako”.", "The file is read-only. Use “Save as”."),
      exists: t("Taka nazwa już istnieje.", "That name already exists."),
    }[s] ?? s
  );
};

// Karty

const look = (tab: Tab): Look => ({ mode, path: tab.path, readonly: tab.readonly, focus, settings });
const newId = () => crypto.randomUUID().replaceAll("-", "");
const textOf = (tab: Tab) => tab.state!.doc.toString();
const toDoc = (s: string) => Text.of(s.split("\n"));

const hooks = {
  root: () => root,
  files: async () => (root ? await index() : tabs.flatMap((x) => x.path ?? [])),
  onLink: (target: string, wiki: boolean) => void followLink(target, wiki),
  onTag: (tag: string) => showTag(tag),
  tags: async () => (root ? await tagIndex() : []),
  onImages: (files: File[], v: EditorView) => void addImages(files, v),
  onUpdate(u: ViewUpdate) {
    if (!current || u.view !== view) return;
    current.state = u.state;
    if (u.docChanged) changed(current);
    if (u.docChanged || u.selectionSet) {
      drawStatus();
      drawBubble(u.view);
      saveSession();
    }
  },
};

const makeTab = (p: Partial<Tab>): Tab => ({
  id: newId(), name: "", path: null, format: { ...LF }, stamp: null, readonly: false, state: null,
  scroll: null, saved: null, dirty: false, drafted: false, saving: false, cursor: 0, draftTimer: 0, ...p,
});

function changed(tab: Tab) {
  const was = tab.dirty;
  tab.dirty = !tab.saved || !tab.state!.doc.eq(tab.saved);
  if (was !== tab.dirty) drawTabs();
  clearTimeout(tab.draftTimer);
  const big = tab.state!.doc.length > 5_000_000;
  tab.draftTimer = window.setTimeout(() => {
    if (tab.dirty && settings.autosave && tab.path && !tab.readonly) void save(tab, true);
    else void flushDraft(tab).catch(fail);
  }, big ? 4000 : 700);
  refreshSoon();
}

async function flushDraft(tab: Tab) {
  clearTimeout(tab.draftTimer);
  if (!tab.state) return;
  if (tab.dirty) {
    await api.saveDraft(tab.id, textOf(tab));
    tab.drafted = true;
  } else if (tab.drafted) {
    tab.drafted = false;
    await api.dropDraft(tab.id);
  }
  saveSession();
}

function newTab(text = "") {
  const used = new Set(tabs.map((x) => x.name));
  let n = 1;
  const name = () => `${t("Bez tytułu", "Untitled")}${n > 1 ? ` ${n}` : ""}`;
  while (used.has(name())) n++;
  const tab = makeTab({ name: name(), saved: Text.empty });
  tab.state = makeState(text, look(tab), hooks);
  tabs.push(tab);
  void show(tab);
  if (text) changed(tab);
  return tab;
}

function remember(path: string) {
  recent = [path, ...recent.filter((r) => r !== path)].slice(0, 12);
  shareSoon();
}

async function openFile(path: string, at?: { line: number; col: number; len: number }) {
  let tab = tabs.find((x) => x.path === path);
  if (!tab) {
    tab = makeTab({ path, name: baseName(path) });
    try {
      await loadTab(tab);
    } catch (e) {
      recent = recent.filter((r) => r !== path);
      return fail(`${baseName(path)}: ${explain(e)}`);
    }
    // Drugie kliknięcie mogło w tym czasie otworzyć ten sam plik.
    const twin = tabs.find((x) => x.path === path);
    if (twin) tab = twin;
    else {
      // Pusta karta startowa ustępuje miejsca otwieranemu plikowi.
      if (current && !current.path && !current.dirty && current.state?.doc.length === 0) tabs = tabs.filter((x) => x !== current);
      tabs.push(tab);
    }
  }
  remember(path);
  await show(tab);
  if (at && view) jump(at.line, at.col, at.len);
}

async function loadTab(tab: Tab) {
  if (tab.drafted) {
    const text = await api.loadDraft(tab.id);
    tab.state = makeState(text, look(tab), hooks, tab.cursor);
    tab.dirty = true;
    return;
  }
  if (!tab.path) {
    tab.saved = Text.empty;
    tab.state = makeState("", look(tab), hooks);
    return;
  }
  const d = await api.open(tab.path);
  Object.assign(tab, { format: d.format, stamp: d.stamp, readonly: d.readonly });
  tab.state = makeState(d.text, look(tab), hooks, tab.cursor);
  tab.saved = tab.state.doc;
}

let showing = 0;
async function show(tab: Tab | null) {
  const turn = ++showing;
  if (current && view) {
    current.state = view.state;
    current.scroll = view.scrollSnapshot();
  }
  if (tab && !tab.state) {
    try {
      await loadTab(tab);
    } catch (e) {
      tabs = tabs.filter((x) => x !== tab);
      fail(`${tab.name}: ${explain(e)}`);
      if (turn === showing) await show(current && tabs.includes(current) ? current : (tabs[0] ?? null));
      return;
    }
    if (turn !== showing) return;
  }
  current = tab;
  bubble.hidden = true;
  document.body.dataset.mode = tab ? mode : "none"; // ukryty edytor nie przyjąłby fokusu
  if (tab) {
    if (view) view.setState(tab.state!);
    else {
      view = new EditorView({ state: tab.state!, parent: editorHost });
      view.scrollDOM.addEventListener("scroll", syncScroll, { passive: true });
    }
    applyLook(view, look(tab));
    if (tab.scroll) view.dispatch({ effects: tab.scroll });
    if (mode !== "read") view.focus();
  }
  void refreshBib();
  grammarSoon();
  void getCurrentWindow().setTitle(tab ? `${tab.name} – mdCraft` : "mdCraft");
  drawAll();
  saveSession();
}

async function closeTab(tab: Tab) {
  if (tab.dirty) {
    const a = await ask(
      t(`Zapisać zmiany w „${tab.name}”?`, `Save changes to “${tab.name}”?`),
      t("Bez zapisania zmiany przepadną.", "Your changes will be lost if you don’t save them."),
      [
        { id: "drop", label: t("Nie zapisuj", "Don’t save"), kind: "danger" },
        { id: "save", label: t("Zapisz", "Save"), kind: "primary" },
      ],
    );
    if (!a || (a === "save" && !(await save(tab)))) return;
  }
  clearTimeout(tab.draftTimer);
  if (tab.drafted) void api.dropDraft(tab.id).catch(fail);
  const i = tabs.indexOf(tab);
  tabs = tabs.filter((x) => x !== tab);
  if (tab === current) {
    current = null;
    await show(tabs[Math.min(i, tabs.length - 1)] ?? null);
  } else {
    drawTabs();
    saveSession();
  }
}

// Zapis

async function save(tab = current, quiet = false, force = false): Promise<boolean> {
  if (!tab) return false;
  if (!tab.state) await loadTab(tab);
  if (!tab.path) return quiet ? false : saveAs(tab);
  if (tab.saving) return false;
  tab.saving = true;
  const doc = tab.state!.doc;
  try {
    tab.stamp = await api.save(tab.path, doc.toString(), tab.format, force ? null : tab.stamp, settings.history);
    tab.saved = doc;
    tab.saving = false;
    changed(tab);
    await flushDraft(tab);
    drawTabs();
    if (!quiet) toast(t("Zapisano", "Saved"));
    return true;
  } catch (e) {
    tab.saving = false;
    if (e === "conflict") return quiet ? (toast(conflictText(tab), true), false) : resolveConflict(tab);
    if (e === "unencodable") {
      if (quiet) return false;
      const a = await ask(
        t("Zmienić kodowanie na UTF-8?", "Change encoding to UTF-8?"),
        t("Plik używa Windows-1250, które nie ma części wpisanych znaków.", "The file uses Windows-1250, which lacks some of the characters you typed."),
        [{ id: "yes", label: t("Zapisz jako UTF-8", "Save as UTF-8"), kind: "primary" }],
      );
      if (!a) return false;
      tab.format = { ...tab.format, encoding: "utf8" };
      return save(tab);
    }
    fail(e);
    return false;
  }
}

const conflictText = (tab: Tab) =>
  t(`„${tab.name}” zmienił się na dysku. Zapisz ręcznie, aby wybrać wersję.`, `“${tab.name}” changed on disk. Save manually to choose a version.`);

async function resolveConflict(tab: Tab) {
  const a = await ask(
    t("Plik zmienił się na dysku", "The file changed on disk"),
    t(`Inny program zapisał „${tab.name}”. Którą wersję zachować?`, `Another program saved “${tab.name}”. Which version do you want to keep?`),
    [
      { id: "disk", label: t("Wczytaj z dysku", "Load from disk") },
      { id: "mine", label: t("Zachowaj moją", "Keep mine"), kind: "primary" },
    ],
  );
  if (a === "mine") return save(tab, false, true);
  if (a === "disk") await reload(tab).catch(fail);
  return false;
}

async function saveAs(tab = current): Promise<boolean> {
  if (!tab) return false;
  if (!tab.state) await loadTab(tab);
  const title = outline(tab.state!.doc.iterLines())[0]?.text.replace(/[\\/:*?"<>|]/g, "").trim().slice(0, 80);
  const file = tab.path ? tab.name : `${title || tab.name}.md`;
  const dir = tab.path ? dirName(tab.path) : root;
  const path = await pickSave({
    defaultPath: dir ? joinPath(dir, file) : file,
    filters: [{ name: "Markdown", extensions: ["md", "markdown", "txt"] }],
  });
  if (!path) return false;
  const other = tabs.find((x) => x.path === path && x !== tab);
  if (other) {
    toast(t("Ten plik jest otwarty w innej karcie.", "That file is open in another tab."), true);
    return false;
  }
  const doc = tab.state!.doc;
  try {
    // Systemowe okno zapisu pytało już o zastąpienie istniejącego pliku.
    const stamp = await api.save(path, doc.toString(), tab.format, null, settings.history);
    Object.assign(tab, { path, stamp, name: baseName(path), readonly: false, saved: doc });
  } catch (e) {
    fail(e);
    return false;
  }
  changed(tab);
  await flushDraft(tab);
  remember(path);
  if (tab === current && view) applyLook(view, look(tab));
  files = null;
  drawAll();
  toast(t("Zapisano", "Saved"));
  return true;
}

/** Wczytuje plik ponownie jako zwykłą zmianę, więc cofanie nadal działa. */
async function reload(tab: Tab) {
  const d = await api.open(tab.path!);
  const doc = toDoc(d.text);
  Object.assign(tab, { format: d.format, stamp: d.stamp, readonly: d.readonly, saved: doc });
  const spec = { changes: { from: 0, to: tab.state!.doc.length, insert: doc }, selection: { anchor: Math.min(tab.state!.selection.main.head, doc.length) } };
  if (tab === current && view) view.dispatch(spec);
  else tab.state = tab.state!.update(spec).state;
  changed(tab);
}

let checking = false;
let renaming = false;
async function checkDisk() {
  if (checking || renaming) return;
  checking = true;
  try {
    for (const tab of [...tabs]) {
      if (!tab.path || !tab.stamp || !tab.state || tab.saving) continue;
      const known = tab.stamp;
      const s = await api.diskState(tab.path, known);
      // Własny zapis w trakcie sprawdzania unieważnia wynik.
      if (tab.saving || tab.stamp !== known || !tabs.includes(tab)) continue;
      if (s === "changed" && !tab.dirty) await reload(tab);
      else if (s === "missing" && !tab.dirty) {
        tab.saved = null;
        changed(tab);
      }
    }
  } catch (e) {
    fail(e);
  } finally {
    checking = false;
  }
}

// Folder roboczy

let files: Promise<string[]> | null = null;
let tagList: Promise<Tag[]> | null = null;
const tagIndex = () => (tagList ??= root ? api.tags(root).catch(() => []) : Promise.resolve([]));
const index = () => (files ??= root ? api.listFiles(root).catch(() => []) : Promise.resolve([]));

async function setRoot(dir: string | null) {
  root = dir;
  files = null;
  tagList = null;
  openTag = null;
  git = null;
  expanded.clear();
  panel = "files";
  sidebar = true;
  await api.watch(dir).catch(fail);
  drawAll();
  void refreshGit();
  saveSession();
}

let git: Awaited<ReturnType<typeof api.gitStatus>> = null;
async function refreshGit() {
  const at = root;
  const s = at ? await api.gitStatus(at).catch(() => null) : null;
  if (at !== root || JSON.stringify(s) === JSON.stringify(git)) return;
  git = s;
  if (panel === "files") void drawSide();
}

async function pickFolder() {
  const d = await pickPath({ directory: true });
  if (d) await setRoot(d);
}
async function pickFiles() {
  const f = await pickPath({
    multiple: true,
    filters: [
      { name: "Markdown", extensions: ["md", "markdown", "mdown", "mkd", "mdx", "qmd", "rmd", "txt"] },
      { name: t("Wszystkie pliki", "All files"), extensions: ["*"] },
    ],
  });
  for (const p of f ?? []) await openFile(p);
}

async function createIn(dir: string, folder: boolean) {
  const name = await askName(
    folder ? t("Nowy folder", "New folder") : t("Nowy plik", "New file"),
    folder ? "" : `${t("notatka", "note")}.md`,
    t("Utwórz", "Create"),
  );
  if (!name) return;
  const path = joinPath(dir, folder || isMarkdown(name) ? name : `${name}.md`);
  try {
    await (folder ? api.createFolder(path) : api.createFile(path));
  } catch (e) {
    return fail(e);
  }
  files = null;
  expanded.add(dir);
  if (folder) void drawSide();
  else await openFile(path);
}

async function renamePath(e: Entry) {
  const name = await askName(t("Zmień nazwę", "Rename"), e.name, t("Zmień", "Rename"));
  if (!name || name === e.name) return;
  const to = joinPath(dirName(e.path), name);
  const open: [Tab, Edit[]][] = [];
  let fix: string | null = null;
  renaming = true;
  try {
    const dirty = tabs.filter((x) => x.dirty && x.path);
    if (root) {
      const plan = await api.renamePlan(root, e.path, to);
      for (const tab of dirty) {
        if (!tab.state) await loadTab(tab);
        const edits = await api.relink(root, e.path, to, tab.path!, textOf(tab));
        if (edits.length) open.push([tab, edits]);
      }
      if (plan.links || open.length) {
        const n = plural(plan.links || open.reduce((s, x) => s + x[1].length, 0), "link", "linki", "linków", ["link", "links"]);
        const a = await ask(
          t(`Poprawić linki do „${e.name}”?`, `Fix links to “${e.name}”?`),
          t(`Zmiana nazwy dotyczy: ${n}. Bez poprawki przestaną działać.`, `This rename affects ${n}. They will break if you don’t fix them.`),
          [
            { id: "no", label: t("Tylko zmień nazwę", "Only rename") },
            { id: "fix", label: t("Zmień i popraw linki", "Rename and fix links"), kind: "primary" },
          ],
        );
        if (!a) return;
        if (a === "fix") fix = root;
      }
    }
    const done = await api.rename(fix, e.path, to, dirty.map((x) => x.path!));
    if (done.failed.length) toast(`${t("Nie udało się poprawić linków w", "Couldn’t fix links in")}: ${done.failed.map(baseName).join(", ")}`, true);
    for (const tab of tabs)
      if (tab.path === e.path || tab.path?.startsWith(e.path + sepOf(e.path))) {
        tab.path = to + tab.path.slice(e.path.length);
        tab.name = baseName(tab.path);
      }
    if (fix)
      for (const [tab, edits] of open) {
        const spec = { changes: edits };
        if (tab === current && view) view.dispatch(spec);
        else {
          tab.state = tab.state!.update(spec).state;
          changed(tab);
        }
      }
  } catch (x) {
    return fail(x);
  } finally {
    renaming = false;
  }
  void checkDisk();
  files = null;
  if (view && current) applyLook(view, look(current));
  drawAll();
  saveSession();
}

async function trashPath(e: Entry) {
  const ok = await ask(t(`Przenieść „${e.name}” do kosza?`, `Move “${e.name}” to the trash?`), t("Możesz go stamtąd przywrócić.", "You can restore it from there."), [
    { id: "yes", label: t("Do kosza", "Move to trash"), kind: "danger" },
  ]);
  if (!ok) return;
  try {
    await api.trash(e.path);
  } catch (x) {
    return fail(x);
  }
  files = null;
  await checkDisk();
  void drawSide();
}

async function followLink(target: string, wiki: boolean) {
  if (/^(https?:|mailto:)/i.test(target)) return void openUrl(target).catch(fail);
  const [file, hash] = safeDecode(target).split("#");
  if (isNetworkPath(file)) return toast(t("Link prowadzi do zasobu sieciowego. Otwórz go ręcznie.", "The link points to a network location. Open it manually."), true);
  if (file) {
    let path: string | null = null;
    if (wiki) {
      const want = file.trim().toLowerCase();
      const tail = want.split("/").pop()!;
      const same = (await hooks.files()).filter((f) => [stem(f).toLowerCase(), baseName(f).toLowerCase()].includes(tail));
      path = same.find((f) => f.toLowerCase().replaceAll("\\", "/").replace(/\.[^.]+$/, "").endsWith(want)) ?? same[0] ?? null;
      const dir = current?.path ? dirName(current.path) : root;
      if (!path && dir) {
        const ok = await ask(t(`Utworzyć „${file.trim()}.md”?`, `Create “${file.trim()}.md”?`), t("Ta notatka jeszcze nie istnieje.", "This note doesn’t exist yet."), [
          { id: "yes", label: t("Utwórz", "Create"), kind: "primary" },
        ]);
        if (!ok) return;
        path = joinPath(dir, `${file.trim()}.md`);
        try {
          await api.createFile(path);
        } catch (e) {
          return fail(e);
        }
        files = null;
      }
    } else if (current?.path) path = joinPath(dirName(current.path), file);
    if (!path) return toast(t("Najpierw zapisz dokument lub otwórz folder.", "Save the document or open a folder first."), true);
    if (!isMarkdown(path)) return void revealItemInDir(path).catch(fail);
    await openFile(path);
  }
  if (hash && current?.state) {
    const found = outline(current.state.doc.iterLines()).find((x) => slug(x.text) === slug(hash) || x.text === hash);
    if (found) jump(found.line);
  }
}

async function addImages(list: File[], v: EditorView, pos?: number) {
  if (!current) return;
  if (!current.path) {
    toast(t("Obraz trafi do folderu obok dokumentu, więc najpierw go zapisz.", "The image goes in a folder next to the document, so save it first."));
    if (!(await saveAs())) return;
  }
  const tab = current;
  const links: string[] = [];
  for (const f of list) {
    const ext = f.type.split("/")[1]?.replace("svg+xml", "svg").replace("jpeg", "jpg") || "png";
    const name = f.name && !/^image\.\w+$/.test(f.name) ? f.name : `${stem(tab.path!)}-${new Date().toLocaleString("sv").replace(/\D/g, "")}.${ext}`;
    try {
      links.push(`![](${encodeURI(await api.saveImage(tab.path!, name, new Uint8Array(await f.arrayBuffer())))})`);
    } catch (e) {
      fail(e);
    }
  }
  if (!links.length || current !== tab) return;
  const r = v.state.selection.main;
  const from = pos ?? r.from;
  const insert = links.join("\n");
  v.dispatch({ changes: { from, to: pos == null ? r.to : from, insert }, selection: { anchor: from + insert.length }, userEvent: "input.paste" });
}

function jump(line: number, col = 0, len = 0) {
  if (!view) return;
  if (mode === "read") setMode("live");
  const l = view.state.doc.line(Math.min(line, view.state.doc.lines));
  const from = Math.min(l.from + col, l.to);
  view.dispatch({
    selection: { anchor: from, head: Math.min(from + len, l.to) },
    effects: EditorView.scrollIntoView(from, { y: len ? "center" : "start", yMargin: 24 }),
  });
  view.focus();
}

// Podgląd

let previewed: { doc: Text; dark: boolean } | null = null;
let rendering = 0;
const dark = () => document.documentElement.dataset.theme === "dark";

async function drawPreview(force = false) {
  if (!current?.state || (mode !== "split" && mode !== "read" && !force)) return;
  const doc = current.state.doc;
  if (previewed?.doc === doc && previewed.dark === dark()) return;
  if (doc.length > MAX_PREVIEW) {
    preview.replaceChildren(h("p", { class: "empty" }, t("Ten dokument jest za duży na podgląd. Edycja działa normalnie.", "This document is too large to preview. Editing works as usual.")));
    return;
  }
  const turn = ++rendering;
  try {
    await renderInto(preview, doc.toString(), current.path, { dark: dark(), copy: true, alive: () => turn === rendering });
    if (turn === rendering) previewed = { doc, dark: dark() };
  } catch (e) {
    fail(e);
  }
}

let anchors: { doc: Text; list: [number, HTMLElement][] } | null = null;
function syncScroll() {
  if (mode !== "split" || !view || previewed?.doc !== view.state.doc) return;
  if (anchors?.doc !== previewed.doc)
    anchors = {
      doc: previewed.doc,
      list: [...preview.children].flatMap((e): [number, HTMLElement][] => {
        const n = parseInt((e as HTMLElement).dataset.sourcepos ?? "");
        return n ? [[n, e as HTMLElement]] : [];
      }),
    };
  const top = view.lineBlockAtHeight(view.scrollDOM.scrollTop);
  const line = view.state.doc.lineAt(top.from).number;
  const next = anchors.list.findIndex(([n]) => n > line);
  const i = next < 0 ? anchors.list.length - 1 : Math.max(next - 1, 0);
  const a = anchors.list[i];
  if (!a) return;
  const b = anchors.list[i + 1];
  const part = b ? Math.min(1, Math.max(0, (line - a[0]) / (b[0] - a[0]))) : 0;
  preview.scrollTop = a[1].offsetTop + part * ((b?.[1].offsetTop ?? a[1].offsetTop) - a[1].offsetTop) - 24;
}

preview.onauxclick = (e) => e.preventDefault();
preview.onclick = (e) => {
  const a = (e.target as HTMLElement).closest("a");
  if (!a) return;
  e.preventDefault();
  const href = a.getAttribute("href") ?? "";
  if (href.startsWith("#")) {
    const id = safeDecode(href.slice(1));
    [...preview.querySelectorAll("[id]")].find((x) => x.id === id || x.id === `user-content-${id}`)?.scrollIntoView();
  } else void followLink(href, a.hasAttribute("data-wikilink"));
};

const exportTo = (f: Target) => async () => {
  if (current?.state) await exportOne(f, textOf(current), current.name, current.path).catch(fail);
};

async function showHistory() {
  const tab = current;
  if (!tab?.state || document.querySelector("dialog")) return;
  if (!tab.path) return toast(t("Najpierw zapisz dokument.", "Save the document first."));
  const list = await api.versions(tab.path);
  if (!list.length)
    return toast(settings.history ? t("Pierwsza wersja powstanie przy zapisie.", "The first version is kept when you save.") : t("Historia wersji jest wyłączona w ustawieniach.", "Version history is turned off in Settings."));
  const { openVersions } = await import("./versions");
  const text = await openVersions(tab.path, tab.name, tab.state.doc, list);
  if (text === null || tab !== current || !view) return;
  if (view.state.readOnly) return fail("readonly");
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: toDoc(text) }, selection: { anchor: 0 }, userEvent: "input" });
  toast(t("Przywrócono wersję. Zapisz plik, aby ją zachować.", "Version restored. Save the file to keep it."));
}

// Szablony

async function newFromTemplate() {
  if (document.querySelector("dialog")) return;
  const dir = await api.userFolder("templates");
  const list = (await api.listFiles(dir)).filter(isMarkdown);
  if (!list.length) return void revealItemInDir(dir).catch(fail);
  await openPalette("", async () => list.map((p): Item => ({ label: stem(p), run: () => void useTemplate(p).catch(fail) })), () => [], t("Wybierz szablon", "Choose a template"));
}
async function useTemplate(path: string) {
  let { text } = await api.open(path);
  text = text.replace(/\r\n?/g, "\n");
  if (/\{\{\s*title\s*\}\}/.test(text)) {
    const title = await askName(t("Tytuł dokumentu", "Document title"), stem(path), t("Utwórz", "Create"), false);
    if (!title) return;
    text = text.replace(/\{\{\s*title\s*\}\}/g, () => title);
  }
  const now = new Date();
  newTab(
    text
      .replace(/\{\{\s*date\s*\}\}/g, now.toLocaleDateString("sv"))
      .replace(/\{\{\s*time\s*\}\}/g, now.toLocaleTimeString(getLang(), { hour: "2-digit", minute: "2-digit" })),
  );
}
async function saveTemplate() {
  if (!current?.state) return;
  const text = textOf(current);
  const name = await askName(t("Zapisz jako szablon", "Save as template"), stem(current.name), t("Zapisz", "Save"));
  if (!name) return;
  const path = joinPath(await api.userFolder("templates"), `${name.replace(/\.md$/i, "")}.md`);
  await api.createFile(path);
  await api.save(path, text, LF, null);
  toast(t("Zapisano szablon", "Template saved"));
}

// Git

async function commit() {
  if (document.querySelector("dialog")) return;
  if (!root || !git) return toast(t("Otwórz folder z repozytorium git.", "Open a folder with a git repository."));
  for (const tab of tabs) if (tab.dirty && tab.path?.startsWith(root + sepOf(root)) && !(await save(tab, true))) return;
  await refreshGit();
  if (!Object.keys(git.files).length) return toast(t("Brak zmian do zapisania", "No changes to commit"));
  const base = root;
  const c = await openCommit(base, git.branch, git.files);
  if (!c) return;
  try {
    toast(`${t("Zapisano w git", "Committed")}: ${await api.gitCommit(base, c.files, c.message)}`);
  } catch (e) {
    toast(commitError(e), true);
  }
  await refreshGit();
}

// AI

async function ai() {
  if (!view || !current || document.querySelector("dialog")) return;
  if (mode === "read" || view.state.readOnly) return toast(t("Przejdź do edycji, aby użyć AI.", "Switch to an editing view to use AI."));
  const v = view;
  const { doc, selection } = v.state;
  const r = selection.main;
  const from = r.empty ? 0 : r.from;
  const to = r.empty ? doc.length : r.to;
  const text = doc.sliceString(from, to);
  if (!text.trim()) return toast(t("Najpierw napisz lub zaznacz tekst.", "Write or select some text first."));
  if (text.length > MAX_AI) return toast(t("Zaznacz krótszy fragment, do 200 000 znaków.", "Select a shorter passage, up to 200,000 characters."), true);
  const out = await openAi({ text, whole: r.empty, prefs: settings.ai, remember: (p) => change({ ai: p }, true) });
  if (!out) return void v.focus();
  if (v.state.doc !== doc) return toast(t("Dokument zmienił się w trakcie, więc niczego nie wstawiono.", "The document changed meanwhile, so nothing was inserted."), true);
  const insert = toDoc(out.how === "below" ? `\n\n${out.text}\n` : out.text);
  v.dispatch({ changes: { from: out.how === "below" ? to : from, to, insert }, userEvent: "input", scrollIntoView: true });
  v.focus();
}

// Rozdziały

const heads = (s: EditorState) => {
  const end = frontmatterTo(s);
  return outline(s.doc.iterLines(), end < 0 ? 0 : s.doc.lineAt(end).number);
};
function moveTo(from: number, to: number) {
  if (!view || !current || view.state.readOnly) return;
  const { doc } = view.state;
  const m = moveSection([...doc.iterLines()], heads(view.state), from, to);
  if (!m) return;
  view.dispatch({ changes: { from: doc.line(m.first).from, to: doc.line(m.last).to, insert: toDoc(m.text) }, userEvent: "move" });
  const at = view.state.doc.line(m.line).from;
  view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }) });
  void drawSide();
}
function moveSibling(i: number, up: boolean) {
  const to = view ? siblingTarget(heads(view.state), i, up) : -1;
  if (to >= 0) moveTo(i, to);
  return to >= 0;
}
const moveCurrent = (up: boolean) =>
  ed((v) => {
    const line = v.state.doc.lineAt(v.state.selection.main.head).number;
    const i = heads(v.state).findLastIndex((x) => x.line <= line);
    if (i < 0) toast(t("Ustaw kursor w rozdziale.", "Place the cursor in a section."));
    else moveSibling(i, up);
  });

// Okna

const newWindow = (list: string[] = []) => api.openWindow(list).catch(fail);
async function detach(tab: Tab) {
  if ((tab.dirty || !tab.path) && !(await save(tab))) return;
  await newWindow([tab.path!]);
  await closeTab(tab);
}

let bibTurn = 0;
/** Bibliografia dla widoku na żywo i podpowiedzi. */
async function refreshBib() {
  const tab = current;
  if (!tab?.path || !tab.state || !view) return;
  const turn = ++bibTurn;
  const bib = await loadBib(tab.path, tab.state.sliceDoc(0, 20_000));
  if (turn === bibTurn && tab === current && view.state.field(bibField) !== bib) view.dispatch({ effects: setBib.of(bib) });
}

let grammarDown = false;
async function grammar(manual: boolean) {
  if (!view || !current || mode === "read") return;
  if (view.state.doc.length > MAX_GRAMMAR) {
    if (manual) toast(t("Dokument jest za długi, aby sprawdzić go w całości.", "The document is too long to check at once."), true);
    return;
  }
  try {
    const n = await checkGrammar(view, settings.grammarPort);
    grammarDown = false;
    if (manual && n !== null) toast(n ? plural(n, "uwaga", "uwagi", "uwag", ["issue", "issues"]) : t("Brak uwag", "No issues"));
  } catch (e) {
    // Przy sprawdzaniu w tle wystarczy jeden komunikat, a nie jeden na każdą przerwę w pisaniu.
    if (manual || !grammarDown)
      toast(
        e === "offline"
          ? t(`Uruchom LanguageTool na tym komputerze (port ${settings.grammarPort}).`, `Start LanguageTool on this computer (port ${settings.grammarPort}).`)
          : String(e),
        true,
      );
    grammarDown = true;
  }
}
const grammarSoon = debounce(1500, () => settings.grammar && void grammar(false));

let plugins: Plugin[] = [];
async function loadPlugins() {
  plugins = await api.listPlugins(settings.lang).catch(() => []);
}
async function runPlugin(file: string, id: string) {
  if (!view || !current || mode === "read" || view.state.readOnly) return;
  const v = view;
  const { doc, selection } = v.state;
  const r = selection.main;
  const from = r.empty ? 0 : r.from;
  const to = r.empty ? doc.length : r.to;
  const text = doc.sliceString(from, to);
  try {
    const out = await api.runPlugin(file, id, { text, whole: r.empty, lang: settings.lang });
    if (v.state.doc !== doc) return toast(t("Tekst zmienił się w trakcie. Uruchom wtyczkę ponownie.", "The text changed meanwhile. Run the plugin again."), true);
    if (out === text) return toast(t("Wtyczka niczego nie zmieniła", "The plugin changed nothing"));
    v.dispatch({ changes: { from, to, insert: toDoc(out) }, userEvent: "input", scrollIntoView: true });
    v.focus();
  } catch (e) {
    toast(`${file}: ${e === "timeout" ? t("przekroczony limit 3 sekund", "exceeded the 3-second limit") : e}`, true);
  }
}
const showFolder = (kind: "plugins" | "templates" | "themes") => async () => openPath(await api.userFolder(kind)).catch(fail);
const showPlugins = showFolder("plugins");

const startShow = async () => {
  if (current?.state && !document.querySelector("dialog")) await present(textOf(current), current.path, dark()).catch(fail);
};

async function print() {
  if (!current) return;
  await drawPreview(true);
  await api.print().catch(fail);
}

async function copyHtml() {
  if (!view) return;
  const r = view.state.selection.main;
  const text = r.empty ? view.state.doc.toString() : view.state.sliceDoc(r.from, r.to);
  const path = current?.path ?? null;
  const host = h("div");
  const html = renderInto(host, text, path, { dark: false, embed: true }).then(() => {
    for (const e of host.querySelectorAll("[data-sourcepos]")) e.removeAttribute("data-sourcepos");
    return new Blob([host.innerHTML], { type: "text/html" });
  });
  try {
    await navigator.clipboard.write([new ClipboardItem({ "text/html": html, "text/plain": new Blob([text], { type: "text/plain" }) })]);
    toast(t("Skopiowano z formatowaniem", "Copied with formatting"));
  } catch (e) {
    fail(e);
  }
}

// Polecenia

interface Cmd {
  id: string;
  pl: string;
  en: string;
  key?: string;
  run: () => unknown;
}
const ed = (c: (v: EditorView) => unknown) => () => {
  if (!view || !current || mode === "read") return;
  c(view);
  view.focus();
};
const tableCmd = (op: TableOp, pl: string, en: string, key?: string): Cmd => ({
  id: `table.${op}`, pl: `Tabela: ${pl}`, en: `Table: ${en}`, key,
  run: ed((v) => table(op)(v) || toast(t("Ustaw kursor w tabeli.", "Place the cursor in a table."))),
});
const nextTab = (d: number) => {
  if (current && tabs.length > 1) void show(tabs[(tabs.indexOf(current) + d + tabs.length) % tabs.length]);
};

const commands: Cmd[] = [
  { id: "file.new", pl: "Nowy dokument", en: "New document", key: "Mod-N", run: () => newTab() },
  { id: "template.new", pl: "Nowy z szablonu…", en: "New from template…", key: "Mod-Alt-N", run: () => newFromTemplate().catch(fail) },
  { id: "template.save", pl: "Zapisz jako szablon…", en: "Save as template…", run: () => saveTemplate().catch(fail) },
  { id: "template.folder", pl: "Folder szablonów", en: "Templates folder", run: showFolder("templates") },
  { id: "window.new", pl: "Nowe okno", en: "New window", key: "Mod-Shift-N", run: () => newWindow() },
  { id: "window.detach", pl: "Przenieś kartę do nowego okna", en: "Move tab to new window", run: () => current && detach(current).catch(fail) },
  { id: "file.open", pl: "Otwórz plik…", en: "Open file…", key: "Mod-O", run: pickFiles },
  { id: "folder.open", pl: "Otwórz folder…", en: "Open folder…", key: "Mod-Shift-O", run: pickFolder },
  { id: "folder.close", pl: "Zamknij folder", en: "Close folder", run: () => setRoot(null) },
  { id: "file.save", pl: "Zapisz", en: "Save", key: "Mod-S", run: () => save() },
  { id: "file.saveAs", pl: "Zapisz jako…", en: "Save as…", key: "Mod-Shift-S", run: () => saveAs() },
  { id: "file.close", pl: "Zamknij kartę", en: "Close tab", key: "Mod-W", run: () => current && closeTab(current) },
  { id: "file.reveal", pl: "Pokaż w folderze", en: "Reveal in folder", run: () => current?.path && revealItemInDir(current.path).catch(fail) },
  { id: "tab.next", pl: "Następna karta", en: "Next tab", key: mac ? "Ctrl-Tab" : "Mod-Tab", run: () => nextTab(1) },
  { id: "tab.prev", pl: "Poprzednia karta", en: "Previous tab", key: mac ? "Ctrl-Shift-Tab" : "Mod-Shift-Tab", run: () => nextTab(-1) },
  { id: "palette.files", pl: "Przejdź do pliku…", en: "Go to file…", key: "Mod-P", run: () => palette("") },
  { id: "palette", pl: "Paleta poleceń…", en: "Command palette…", key: "Mod-Shift-P", run: () => palette("> ") },
  { id: "find", pl: "Znajdź i zamień w dokumencie", en: "Find and replace in document", key: "Mod-F", run: () => { if (mode === "read") setMode("live"); if (view && current) openSearchPanel(view); } },
  { id: "find.folder", pl: "Szukaj w folderze", en: "Search in folder", key: "Mod-Shift-F", run: () => openPanel("search") },
  { id: "panel.files", pl: "Panel: pliki", en: "Panel: files", key: "Mod-Shift-E", run: () => openPanel("files") },
  { id: "panel.outline", pl: "Panel: konspekt", en: "Panel: outline", key: "Mod-Shift-L", run: () => openPanel("outline") },
  { id: "panel.tags", pl: "Panel: tagi", en: "Panel: tags", run: () => openPanel("tags") },
  { id: "panel.links", pl: "Panel: linki zwrotne", en: "Panel: backlinks", run: () => openPanel("links") },
  { id: "view.sidebar", pl: "Pokaż lub ukryj panel boczny", en: "Toggle sidebar", key: "Mod-\\", run: () => { sidebar = !sidebar; drawAll(); saveSession(); } },
  { id: "view.live", pl: "Widok: na żywo", en: "View: live", key: "Mod-Alt-1", run: () => setMode("live") },
  { id: "view.source", pl: "Widok: źródło", en: "View: source", key: "Mod-Alt-2", run: () => setMode("source") },
  { id: "view.split", pl: "Widok: podział", en: "View: split", key: "Mod-Alt-3", run: () => setMode("split") },
  { id: "view.read", pl: "Widok: czytanie", en: "View: reading", key: "Mod-Alt-4", run: () => setMode("read") },
  { id: "view.focus", pl: "Tryb skupienia", en: "Focus mode", key: "Mod-Shift-D", run: () => { focus = !focus; if (view && current) applyLook(view, look(current)); drawAll(); } },
  { id: "view.theme", pl: "Przełącz jasny i ciemny motyw", en: "Toggle light and dark theme", run: () => change({ theme: dark() ? "light" : "dark" }) },
  { id: "fold.all", pl: "Zwiń wszystkie sekcje", en: "Fold all sections", run: ed(foldAll) },
  { id: "fold.none", pl: "Rozwiń wszystkie sekcje", en: "Unfold all sections", run: ed(unfoldAll) },
  { id: "section.up", pl: "Przenieś rozdział wyżej", en: "Move section up", key: "Mod-Alt-Shift-ArrowUp", run: moveCurrent(true) },
  { id: "section.down", pl: "Przenieś rozdział niżej", en: "Move section down", key: "Mod-Alt-Shift-ArrowDown", run: moveCurrent(false) },
  { id: "ai", pl: "AI: popraw, streść, przetłumacz…", en: "AI: fix, summarize, translate…", key: "Mod-J", run: () => ai().catch(fail) },
  { id: "history", pl: "Historia wersji…", en: "Version history…", key: "Mod-Alt-H", run: () => showHistory().catch(fail) },
  { id: "git.commit", pl: "Git: zapisz zmiany…", en: "Git: commit changes…", run: () => commit().catch(fail) },
  { id: "edit.undo", pl: "Cofnij", en: "Undo", run: ed(undo) },
  { id: "edit.redo", pl: "Ponów", en: "Redo", run: ed(redo) },
  { id: "edit.selectAll", pl: "Zaznacz wszystko", en: "Select all", key: "Mod-A", run: selectEverything },
  { id: "edit.copyHtml", pl: "Kopiuj z formatowaniem", en: "Copy with formatting", key: "Mod-Shift-C", run: copyHtml },
  { id: "fmt.bold", pl: "Pogrubienie", en: "Bold", key: "Mod-B", run: ed(wrap("**")) },
  { id: "fmt.italic", pl: "Kursywa", en: "Italic", key: "Mod-I", run: ed(wrap("*")) },
  { id: "fmt.strike", pl: "Przekreślenie", en: "Strikethrough", key: "Mod-Shift-X", run: ed(wrap("~~")) },
  { id: "fmt.mark", pl: "Zakreślenie", en: "Highlight", key: "Mod-Shift-H", run: ed(wrap("==")) },
  { id: "fmt.code", pl: "Kod w tekście", en: "Inline code", key: "Mod-E", run: ed(wrap("`")) },
  { id: "fmt.link", pl: "Link", en: "Link", key: "Mod-K", run: ed(link) },
  ...([1, 2, 3, 4, 5, 6] as const).map((n): Cmd => ({ id: `fmt.h${n}`, pl: `Nagłówek ${n}`, en: `Heading ${n}`, key: `Mod-${n}`, run: ed(prefix(`h${n}`)) })),
  { id: "fmt.p", pl: "Zwykły tekst", en: "Plain text", key: "Mod-0", run: ed(prefix("p")) },
  { id: "fmt.bullet", pl: "Lista", en: "List", key: "Mod-Shift-8", run: ed(prefix("bullet")) },
  { id: "fmt.ordered", pl: "Lista numerowana", en: "Numbered list", key: "Mod-Shift-7", run: ed(prefix("ordered")) },
  { id: "fmt.task", pl: "Lista zadań", en: "Task list", key: "Mod-Shift-9", run: ed(prefix("task")) },
  { id: "fmt.quote", pl: "Cytat", en: "Quote", run: ed(prefix("quote")) },
  { id: "table.new", pl: "Tabela: wstaw", en: "Table: insert", key: "Mod-Alt-T", run: ed((v) => insertBlock(v, TABLE())) },
  tableCmd("format", "wyrównaj zapis", "tidy source"),
  tableCmd("row", "dodaj wiersz", "add row", "Mod-Enter"),
  tableCmd("col", "dodaj kolumnę", "add column"),
  tableCmd("delRow", "usuń wiersz", "delete row"),
  tableCmd("delCol", "usuń kolumnę", "delete column"),
  tableCmd("left", "kolumna do lewej", "align left"),
  tableCmd("center", "kolumna do środka", "align center"),
  tableCmd("right", "kolumna do prawej", "align right"),
  { id: "export.html", pl: "Eksportuj do HTML…", en: "Export to HTML…", run: exportTo("html") },
  { id: "export.docx", pl: "Eksportuj do Worda…", en: "Export to Word…", run: exportTo("docx") },
  { id: "export.epub", pl: "Eksportuj do EPUB…", en: "Export to EPUB…", run: exportTo("epub") },
  { id: "export.odt", pl: "Eksportuj do OpenDocument…", en: "Export to OpenDocument…", run: exportTo("odt") },
  { id: "export.latex", pl: "Eksportuj do LaTeX…", en: "Export to LaTeX…", run: exportTo("latex") },
  { id: "export.folder", pl: "Eksportuj cały folder…", en: "Export whole folder…", run: async () => (root ? exportFolder(root, await index()).catch(fail) : pickFolder()) },
  { id: "export.pdf", pl: "Drukuj lub zapisz PDF…", en: "Print or save PDF…", key: "Mod-Alt-P", run: print },
  { id: "present", pl: "Prezentacja", en: "Presentation", key: "Mod-Shift-Enter", run: startShow },
  { id: "view.numbers", pl: "Numeruj nagłówki", en: "Number headings", run: () => change({ numbered: !settings.numbered }) },
  { id: "grammar", pl: "Sprawdź gramatykę (LanguageTool)", en: "Check grammar (LanguageTool)", key: "Mod-Alt-G", run: () => grammar(true) },
  { id: "plugins", pl: "Folder wtyczek", en: "Plugins folder", run: showPlugins },
  { id: "themes", pl: "Folder motywów", en: "Themes folder", run: showFolder("themes") },
  { id: "settings", pl: "Ustawienia…", en: "Settings…", key: "Mod-,", run: openSettings },
  { id: "update", pl: "Sprawdź aktualizacje…", en: "Check for updates…", run: () => (selfUpdate ? checkForUpdate(true, persistAll) : toast(t("Tę wersję aktualizuje Flatpak.", "Flatpak updates this version."))) },
  { id: "about", pl: "O programie mdCraft", en: "About mdCraft", run: about },
];
const byId = new Map(commands.map((c) => [c.id, c]));
const keyOf = (c: Cmd) => settings.keys[c.id] ?? c.key ?? "";
const label = (c: Cmd) => t(c.pl, c.en);
const run = (id: string) => void byId.get(id)?.run();

function selectEverything() {
  const a = document.activeElement;
  if (a instanceof HTMLInputElement) a.select();
  else if (mode === "read" || preview.contains(a)) getSelection()?.selectAllChildren(preview);
  else if (view) selectAll(view);
}

const palette = (start: string) => {
  if (document.querySelector("dialog")) return;
  void loadPlugins();
  void openPalette(
    start,
    async () => {
      const list = [...new Set([...recent, ...(await index())])];
      return list.map((p): Item => ({ label: baseName(p), hint: relPath(root, dirName(p)), search: relPath(root, p), run: () => void openFile(p) }));
    },
    () => [
      ...commands.filter((c) => !c.id.startsWith("palette")).map((c): Item => ({ label: label(c), hint: showCombo(keyOf(c)), run: () => void c.run() })),
      ...plugins.flatMap((p) => p.commands.map((c): Item => ({ label: `${p.name}: ${c.name}`, hint: t("wtyczka", "plugin"), run: () => void runPlugin(p.file, c.id) }))),
    ],
  );
};

addEventListener(
  "keydown",
  (e) => {
    const combo = comboOf(e);
    if (!combo) return;
    const modal = !!document.querySelector("dialog");
    const c = commands.find((c) => keyOf(c) === combo);
    if (!c || (modal && c.id !== "edit.selectAll")) return;
    // Skrót formatujący nie działa, gdy kursor jest w polu wyszukiwania.
    const field = e.target instanceof HTMLInputElement;
    if (field && /^(fmt|table|edit\.copy)/.test(c.id)) return;
    e.preventDefault();
    e.stopPropagation();
    void c.run();
  },
  true,
);

// Rysowanie

function setMode(m: Mode) {
  mode = m;
  if (view && current) applyLook(view, look(current));
  drawAll();
  if (m === "read") preview.focus();
  else view?.focus();
  saveSession();
}

function drawTabs() {
  tabBar.setAttribute("aria-label", t("Otwarte dokumenty", "Open documents"));
  tabBar.replaceChildren(
    ...tabs.map((tab) => {
      const on = tab === current;
      const e = h(
        "div",
        { class: `tab${on ? " on" : ""}${tab.dirty ? " dirty" : ""}`, title: tab.path ?? tab.name },
        h(
          "button",
          {
            class: "tab-name", type: "button", role: "tab", "aria-selected": String(on), tabindex: on ? "0" : "-1",
            "aria-label": tab.dirty ? `${tab.name}, ${t("niezapisany", "unsaved")}` : null,
            onclick: () => tab !== current && show(tab),
            onauxclick: (e: MouseEvent) => e.button === 1 && closeTab(tab),
            oncontextmenu: (e: MouseEvent) => {
              e.preventDefault();
              contextMenu(e.clientX, e.clientY, [
                { label: t("Przenieś do nowego okna", "Move to new window"), run: () => void detach(tab).catch(fail) },
                { label: t("Zamknij", "Close"), run: () => void closeTab(tab) },
              ]);
            },
            onkeydown: (e: KeyboardEvent) => {
              const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
              if (!d) return;
              const next = tabs[(tabs.indexOf(tab) + d + tabs.length) % tabs.length];
              void show(next).then(() => tabBar.querySelector<HTMLElement>(".tab.on .tab-name")?.focus());
            },
          },
          tab.name,
        ),
        iconButton("close", `${t("Zamknij", "Close")} ${tab.name}`, () => void closeTab(tab), "tab-close"),
      );
      return e;
    }),
  );
  tabBar.querySelector(".tab.on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

const PANELS: [Panel, IconName, string, string][] = [
  ["files", "files", "Pliki", "Files"],
  ["outline", "outline", "Konspekt", "Outline"],
  ["search", "search", "Szukaj w folderze", "Search in folder"],
  ["tags", "tag", "Tagi", "Tags"],
  ["links", "links", "Linki zwrotne", "Backlinks"],
];
function openPanel(p: Panel) {
  panel = p;
  sidebar = true;
  drawAll();
  if (p === "search") side.querySelector("input")?.focus();
}

const sideBody = h("div", { class: "side-body" });
let sideTurn = 0;
async function drawSide() {
  const turn = ++sideTurn;
  if (!sidebar || focus) return;
  side.setAttribute("aria-label", t("Panel boczny", "Sidebar"));
  side.replaceChildren(
    h(
      "nav",
      { class: "side-nav" },
      ...PANELS.map(([id, ic, pl, en]) => {
        const b = iconButton(ic, t(pl, en), () => openPanel(id));
        b.setAttribute("aria-pressed", String(id === panel));
        return b;
      }),
    ),
    sideBody,
  );
  const top = sideBody.scrollTop;
  const kids = await { files: treePanel, outline: outlinePanel, search: searchPanel, tags: tagsPanel, links: linksPanel }[panel]();
  if (turn !== sideTurn) return;
  sideBody.replaceChildren(...kids);
  sideBody.scrollTop = top;
  if (panel === "search") sideBody.querySelector("input")?.focus();
}

const openFolderButton = () => h("button", { type: "button", class: "wide", onclick: pickFolder }, t("Otwórz folder", "Open folder"));

const GIT = { new: ["N", "nowy", "new"], modified: ["M", "zmieniony", "modified"], conflict: ["!", "konflikt", "conflict"] } as const;
function gitBadge(e: Entry) {
  if (!git) return null;
  if (e.dir) {
    const inside = e.path + sepOf(e.path);
    return Object.keys(git.files).some((f) => f.startsWith(inside)) ? h("i", { class: "git", title: t("zawiera zmiany", "contains changes") }, "•") : null;
  }
  const s = git.files[e.path];
  return s ? h("i", { class: `git git-${s}`, title: `Git: ${t(GIT[s][1], GIT[s][2])}` }, GIT[s][0]) : null;
}

async function treePanel() {
  if (!root) return [h("p", { class: "empty" }, t("Otwórz folder z plikami Markdown, a zobaczysz go tutaj.", "Open a folder of Markdown files to see it here.")), openFolderButton()];
  const base = root;
  const level = async (dir: string, depth: number): Promise<Node[]> => {
    const list = await api.listDir(dir).catch(() => [] as Entry[]);
    const rows = await Promise.all(
      list.map(async (e) => {
        const isOpen = expanded.has(e.path);
        const row = h(
          "button",
          {
            type: "button", class: `row${e.path === current?.path ? " on" : ""}`, title: e.name,
            style: `padding-inline-start:${10 + depth * 14}px`, "aria-expanded": e.dir ? String(isOpen) : null,
            onclick: () => {
              if (!e.dir) return void openFile(e.path);
              if (!expanded.delete(e.path)) expanded.add(e.path);
              void drawSide();
              saveSession();
            },
            oncontextmenu: (ev: MouseEvent) => {
              ev.preventDefault();
              const dir = e.dir ? e.path : dirName(e.path);
              contextMenu(ev.clientX, ev.clientY, [
                ...(e.dir ? [] : [{ label: t("Otwórz w nowym oknie", "Open in new window"), run: () => void newWindow([e.path]) }]),
                { label: t("Nowy plik", "New file"), run: () => void createIn(dir, false) },
                { label: t("Nowy folder", "New folder"), run: () => void createIn(dir, true) },
                null,
                { label: t("Zmień nazwę", "Rename"), run: () => void renamePath(e) },
                { label: t("Pokaż w folderze", "Reveal in folder"), run: () => void revealItemInDir(e.path).catch(fail) },
                null,
                { label: t("Przenieś do kosza", "Move to trash"), danger: true, run: () => void trashPath(e) },
              ]);
            },
          },
          icon(e.dir ? "chevron" : "doc"),
          h("span", {}, e.dir ? e.name : e.name.replace(/\.md$/i, "")),
          gitBadge(e),
        );
        return [row, ...(e.dir && isOpen ? await level(e.path, depth + 1) : [])];
      }),
    );
    return rows.flat();
  };
  const rows = await level(base, 0);
  return [
    h(
      "div",
      { class: "side-title" },
      h("strong", { title: base }, baseName(base), git?.branch ? h("small", { title: t("Gałąź git", "Git branch") }, git.branch) : null),
      git && Object.keys(git.files).length ? iconButton("check", label(byId.get("git.commit")!), () => run("git.commit")) : null,
      iconButton("plus", t("Nowy plik", "New file"), () => void createIn(base, false)),
      iconButton("folder", t("Nowy folder", "New folder"), () => void createIn(base, true)),
    ),
    ...rows,
    ...(rows.length ? [] : [h("p", { class: "empty" }, t("W tym folderze nie ma plików Markdown.", "There are no Markdown files in this folder."))]),
  ];
}

async function outlinePanel() {
  const s = current?.state;
  const list = s ? heads(s) : [];
  if (!list.length) return [h("p", { class: "empty" }, t("Dodaj nagłówek, a pojawi się tutaj.", "Add a heading and it will appear here."))];
  const min = Math.min(...list.map((x) => x.level));
  const nums = settings.numbered ? headingNumbers(list.map((x) => x.level)) : [];
  const rows = list.slice(0, 3000).map((x, i) => {
    const b = h("button", { type: "button", class: "row outline-row", title: x.text, style: `padding-inline-start:${12 + (x.level - min) * 13}px` }, h("span", {}, [nums[i], x.text || "—"].filter(Boolean).join(" ")));
    b.onclick = () => b.dataset.moved || jump(x.line);
    b.onkeydown = (e) => {
      if (!e.altKey || !/^Arrow(Up|Down)$/.test(e.key)) return;
      e.preventDefault();
      if (moveSibling(i, e.key === "ArrowUp"))
        void drawSide().then(() => {
          const at = heads(view!.state).findIndex((y) => y.line === view!.state.doc.lineAt(view!.state.selection.main.head).number);
          sideBody.querySelectorAll<HTMLElement>(".outline-row")[at]?.focus();
        });
    };
    b.onpointerdown = (e) => dragSection(e, i, b, rows);
    return b;
  });
  return rows;
}

/** Własne przeciąganie, bo okno Tauri na Windows przejmuje systemowe „przeciągnij i upuść”. */
function dragSection(down: PointerEvent, from: number, row: HTMLElement, rows: HTMLElement[]) {
  if (down.button || mode === "read" || view?.state.readOnly) return;
  const doc = view?.state.doc;
  let to = -1;
  let moving = false;
  const clear = () => rows.forEach((x) => x.classList.remove("drop-before", "drop-after"));
  const move = (e: PointerEvent) => {
    if (!moving && Math.abs(e.clientY - down.clientY) < 6) return;
    moving = true;
    row.dataset.moved = "1";
    row.classList.add("dragged");
    clear();
    to = rows.findIndex((x) => {
      const b = x.getBoundingClientRect();
      return e.clientY < b.top + b.height / 2;
    });
    if (to < 0) to = rows.length;
    if (to < rows.length) rows[to].classList.add("drop-before");
    else rows.at(-1)!.classList.add("drop-after");
  };
  const stop = (e: Event) => {
    if (e instanceof KeyboardEvent && e.key !== "Escape") return;
    removeEventListener("pointermove", move);
    for (const n of ["pointerup", "pointercancel", "keydown"]) removeEventListener(n, stop, true);
    clear();
    row.classList.remove("dragged");
    setTimeout(() => delete row.dataset.moved);
    if (moving && e.type === "pointerup" && view?.state.doc === doc) moveTo(from, to);
  };
  addEventListener("pointermove", move);
  for (const n of ["pointerup", "pointercancel", "keydown"]) addEventListener(n, stop, true);
}

let openTag: string | null = null;
function showTag(tag: string) {
  openTag = tag;
  openPanel("tags");
}
async function tagsPanel() {
  if (!root) return [h("p", { class: "empty" }, t("Otwórz folder, aby zobaczyć tagi ze wszystkich plików.", "Open a folder to see tags from all files.")), openFolderButton()];
  if (openTag) {
    const back = h("button", { type: "button", class: "row", onclick: () => { openTag = null; void drawSide(); } }, h("span", {}, `← ${t("Wszystkie tagi", "All tags")}`));
    const hits = await api.tagHits(root, openTag).catch(() => []);
    return [back, h("div", { class: "side-title" }, h("strong", {}, `#${openTag}`)), ...(hits.length ? hitList(hits) : [h("p", { class: "empty" }, t("Żaden zapisany plik nie ma tego tagu.", "No saved file has this tag."))])];
  }
  const list = await tagIndex();
  if (!list.length) return [h("p", { class: "empty" }, t("Wpisz #temat w tekście albo dodaj tags w metadanych. Tag z ukośnikiem, na przykład #praca/pilne, trafi do grupy.", "Type #topic in the text or add tags to the metadata. A slash, as in #work/urgent, puts a tag in a group."))];
  return list.map((x) => {
    const depth = x.name.split("/").length - 1;
    return h("button", { type: "button", class: "row", title: `#${x.name}`, style: `padding-inline-start:${10 + depth * 14}px`, onclick: () => showTag(x.name) }, h("span", {}, depth ? x.name.split("/").pop()! : `#${x.name}`), h("i", { class: "count" }, String(x.files)));
  });
}

function hitList(hits: Hit[]) {
  const out: Node[] = [];
  let last = "";
  for (const x of hits) {
    if (x.path !== last) out.push(h("div", { class: "hit-file", title: x.path }, relPath(root, x.path)));
    last = x.path;
    out.push(
      h(
        "button",
        { type: "button", class: "hit", onclick: () => void openFile(x.path, x) },
        x.preview.slice(0, x.preview_at),
        h("mark", {}, x.preview.slice(x.preview_at, x.preview_at + x.len)),
        x.preview.slice(x.preview_at + x.len),
      ),
    );
  }
  return out;
}

const query = { text: "", case: false, regex: false };
const results = h("div", { class: "results", "aria-live": "polite" });
let searchTurn = 0;
async function runSearch() {
  const turn = ++searchTurn;
  if (!root || !query.text) return results.replaceChildren();
  try {
    const r = await api.search(root, query.text, query.case, query.regex);
    if (turn !== searchTurn) return;
    const n = r.hits.length;
    results.replaceChildren(
      h("p", { class: "empty" }, n ? plural(n, "trafienie", "trafienia", "trafień", ["match", "matches"]) + (r.truncated ? "+" : "") : t("Brak trafień", "No matches"), r.skipped ? ` · ${t("pominięte pliki", "skipped files")}: ${r.skipped}` : ""),
      ...hitList(r.hits),
    );
  } catch {
    if (turn === searchTurn) results.replaceChildren(h("p", { class: "empty" }, t("Niepoprawne wyrażenie regularne", "Invalid regular expression")));
  }
}
const searchSoon = debounce(140, runSearch);

async function searchPanel() {
  if (!root) return [h("p", { class: "empty" }, t("Otwórz folder, aby przeszukać wszystkie pliki.", "Open a folder to search all files.")), openFolderButton()];
  const input = h("input", { type: "search", value: query.text, placeholder: t("Szukaj w folderze", "Search in folder"), "aria-label": t("Szukaj w folderze", "Search in folder"), spellcheck: "false" });
  input.oninput = () => {
    query.text = input.value;
    searchSoon();
  };
  const flag = (k: "case" | "regex", text: string, title: string) => {
    const b = h("button", { type: "button", class: "flag", title, "aria-label": title, "aria-pressed": String(query[k]) }, text);
    b.onclick = () => {
      query[k] = !query[k];
      b.setAttribute("aria-pressed", String(query[k]));
      void runSearch();
    };
    return b;
  };
  void runSearch();
  return [h("div", { class: "search-row" }, input, flag("case", "Aa", t("Wielkość liter", "Match case")), flag("regex", ".*", t("Wyrażenie regularne", "Regular expression"))), results];
}

async function linksPanel() {
  if (!root || !current?.path) return [h("p", { class: "empty" }, t("Otwórz folder i dokument, aby zobaczyć, które pliki do niego linkują.", "Open a folder and a document to see which files link to it."))];
  const hits = await api.backlinks(root, current.path).catch(() => []);
  return hits.length ? hitList(hits) : [h("p", { class: "empty" }, t(`Żaden plik nie linkuje do „${stem(current.path)}”. Wpisz [[ w innym pliku, aby dodać link.`, `No file links to “${stem(current.path)}”. Type [[ in another file to add a link.`))];
}

function drawModes() {
  const all: [Mode, string][] = [["live", t("Na żywo", "Live")], ["source", t("Źródło", "Source")], ["split", t("Podział", "Split")], ["read", t("Czytanie", "Reading")]];
  modes.setAttribute("aria-label", t("Widok", "View"));
  modes.hidden = !current;
  modes.replaceChildren(...all.map(([m, l]) => h("button", { type: "button", "aria-pressed": String(m === mode), title: showCombo(keyOf(byId.get(`view.${m}`)!)), onclick: () => setMode(m) }, l)));
}

const ENC = { utf8: "UTF-8", utf8bom: "UTF-8 BOM", utf16le: "UTF-16 LE", utf16be: "UTF-16 BE", windows1250: "Windows-1250" };
const drawStatus = debounce(120, () => {
  const s = current?.state;
  if (!s || !current) return statusLeft.replaceChildren();
  const r = s.selection.main;
  const l = s.doc.lineAt(r.head);
  const parts = [`${t("w.", "Ln")} ${l.number}, ${t("kol.", "Col")} ${r.head - l.from + 1}`];
  if (s.doc.length < 5_000_000) {
    const { words, chars } = countWords(r.empty ? s.doc.iterLines() : [s.sliceDoc(r.from, r.to)]);
    parts.push(plural(words, "słowo", "słowa", "słów", ["word", "words"]));
    if (r.empty) parts.push(`${Math.max(1, Math.round(words / 220))} min`);
    else parts.push(plural(chars, "znak", "znaki", "znaków", ["character", "characters"]));
  } else parts.push(`${(s.doc.length / 1e6).toFixed(1)} MB`);
  parts.push(ENC[current.format.encoding], { lf: "LF", crlf: "CRLF", mixed: t("mieszane końce linii", "mixed line endings") }[current.format.eol]);
  if (current.readonly) parts.push(t("tylko do odczytu", "read-only"));
  statusLeft.replaceChildren(...parts.map((p) => h("span", {}, p)));
});

function drawBubble(v: EditorView) {
  const r = v.state.selection.main;
  if (r.empty || mode === "read" || !v.hasFocus || v.state.readOnly) {
    bubble.hidden = true;
    return;
  }
  v.requestMeasure({
    key: "bubble",
    read: () => ({ a: v.coordsAtPos(r.from), b: v.coordsAtPos(r.to), host: main.getBoundingClientRect() }),
    write: ({ a, b, host }) => {
      const at = a ?? b;
      if (!at) return void (bubble.hidden = true);
      bubble.hidden = false;
      const w = bubble.offsetWidth;
      const up = at.top - host.top - 46;
      bubble.style.top = `${up > 4 ? up : Math.min((b ?? at).bottom - host.top + 8, host.height - 48)}px`;
      bubble.style.left = `${Math.max(8, Math.min(at.left - host.left, host.width - w - 8))}px`;
    },
  });
}

function buildBubble() {
  bubble.setAttribute("aria-label", t("Formatowanie", "Formatting"));
  const items: [string, string, string][] = [["fmt.bold", "B", "b"], ["fmt.italic", "I", "i"], ["fmt.strike", "S", "s"], ["fmt.mark", "A", "m"], ["fmt.code", "<>", "c"], ["fmt.h2", "H2", ""], ["fmt.h3", "H3", ""], ["fmt.bullet", "•", ""], ["fmt.task", "☑", ""], ["fmt.quote", "❝", ""]];
  const btn = (id: string, kids: Node | string, cls = "") => {
    const c = byId.get(id)!;
    const name = [label(c), showCombo(keyOf(c))].filter(Boolean).join("  ");
    return h("button", { type: "button", class: `b-${cls}`, title: name, "aria-label": label(c), onmousedown: (e: Event) => e.preventDefault(), onclick: () => run(id) }, kids);
  };
  bubble.replaceChildren(...items.map(([id, s, c]) => btn(id, s, c)), btn("fmt.link", icon("links")), btn("ai", icon("spark")));
}

function drawWelcome() {
  welcome.hidden = !!current;
  if (current) return;
  const act = (id: string) => h("button", { type: "button", class: "big", onclick: () => run(id) }, h("span", {}, label(byId.get(id)!)), h("kbd", {}, showCombo(keyOf(byId.get(id)!))));
  welcome.replaceChildren(
    h("div", { class: "welcome-in" },
      h("h1", {}, "mdCraft"),
      h("div", { class: "starts" }, act("file.new"), act("file.open"), act("folder.open"), act("palette")),
      recent.length ? h("h2", {}, t("Ostatnie", "Recent")) : null,
      ...recent.slice(0, 6).map((p) => h("button", { type: "button", class: "row", title: p, onclick: () => void openFile(p) }, icon("doc"), h("span", {}, baseName(p)), h("small", {}, dirName(p)))),
    ),
  );
}

function drawAll() {
  document.body.dataset.mode = current ? mode : "none";
  document.body.classList.toggle("no-side", !sidebar || focus);
  document.body.classList.toggle("focused", focus);
  drawTabs();
  drawModes();
  drawStatus();
  drawWelcome();
  void drawSide();
  void drawPreview();
}

const refreshSoon = debounce(220, () => {
  void drawPreview().then(syncScroll);
  void refreshBib();
  grammarSoon();
  if (panel === "outline") void drawSide();
});

// Ustawienia

const media = matchMedia("(prefers-color-scheme: dark)");
const themeStyle = document.head.appendChild(h("style"));
let themeName = "";
async function loadStyle() {
  const name = settings.style;
  if (name === themeName) return;
  themeName = name;
  const css = name ? await api.loadTheme(name).catch((e) => (toast(`${t("Motyw", "Theme")} ${name}: ${e}`, true), "")) : "";
  if (name === themeName) themeStyle.textContent = css;
}

async function applySettings() {
  const d = document.documentElement;
  setLang(settings.lang);
  allowRemoteImages(settings.remoteImages);
  numberPreview(settings.numbered);
  previewed = null;
  d.dataset.theme = settings.theme === "system" ? (media.matches ? "dark" : "light") : settings.theme;
  d.dataset.font = settings.font;
  d.style.setProperty("--text-size", `${settings.size}px`);
  d.style.setProperty("--text-width", `${settings.width}ch`);
  void getCurrentWindow().setTheme(settings.theme === "system" ? null : settings.theme).catch(() => {});
  document.head.append(themeStyle); // po stylach wczytanych później
  await loadStyle();
  if (settings.vim) await loadVim();
  if (view && current) applyLook(view, look(current));
  versionButton.textContent = `v${version}`;
  versionButton.title = t("Sprawdź aktualizacje", "Check for updates");
  versionButton.setAttribute("aria-label", `mdCraft ${version}. ${versionButton.title}`);
  buildTop();
  buildBubble();
  drawAll();
}
media.onchange = () => void applySettings();

/** `quiet`: zapamiętaj bez przerysowania okna. */
function change(p: Partial<Settings>, quiet = false) {
  const lang = settings.lang;
  settings = { ...settings, ...p };
  shareSoon();
  if (quiet) return;
  void applySettings();
  if (settings.lang !== lang) {
    void api.setMenu(settings.lang);
    void loadPlugins();
  }
  if ("grammar" in p && view) {
    if (p.grammar) void grammar(true);
    else clearGrammar(view);
  }
}

async function openSettings() {
  if (document.querySelector("dialog")) return;
  const [, themes] = await Promise.all([loadPlugins(), api.themes().catch(() => [] as string[])]);
  void dialog<void>(
    (done) => {
      const body = h("div", { class: "settings-body" });
      const title = h("h2");
      const close = h("button", { type: "button", class: "primary", onclick: () => done(null) });
      const draw = () => {
        title.textContent = t("Ustawienia", "Settings");
        close.textContent = t("Gotowe", "Done");
        const field = (name: string, control: HTMLElement) => h("label", { class: "field" }, h("span", {}, name), control);
        const select = <K extends keyof Settings>(k: K, opts: [Settings[K], string][]) => {
          const s = h("select", {}, ...opts.map(([v, l]) => h("option", { value: v, selected: settings[k] === v }, l)));
          s.onchange = () => {
            change({ [k]: s.value });
            draw();
          };
          return s;
        };
        const check = (k: "spellcheck" | "vim" | "autosave" | "remoteImages" | "autoUpdate" | "numbered" | "grammar" | "history") => {
          const c = h("input", { type: "checkbox", checked: settings[k] });
          c.onchange = () => change({ [k]: c.checked });
          return c;
        };
        const range = (k: "size" | "width", min: number, max: number) => {
          const c = h("input", { type: "range", min, max, value: settings[k] });
          c.oninput = () => change({ [k]: +c.value });
          return c;
        };
        const port = () => {
          const c = h("input", { type: "number", min: 1, max: 65535, value: settings.grammarPort });
          c.onchange = () => c.checkValidity() && c.value && change({ grammarPort: +c.value });
          return c;
        };
        const keyRow = (c: Cmd) => {
          const b = h("button", { type: "button", class: "key" }, showCombo(keyOf(c)) || "—");
          b.onclick = () => {
            b.textContent = t("Naciśnij skrót…", "Press keys…");
            const grab = (e: KeyboardEvent) => {
              e.preventDefault();
              e.stopImmediatePropagation();
              const combo = comboOf(e);
              if (!combo) return;
              removeEventListener("keydown", grab, true);
              if (combo !== "Escape") {
                const plain = !/^(Mod|Ctrl|Alt)-|^F\d+$/.test(combo);
                if (combo === "Backspace" || combo === "Delete") change({ keys: { ...settings.keys, [c.id]: "" } });
                else if (plain) toast(t("Skrót musi zawierać Ctrl, Cmd lub Alt.", "A shortcut needs Ctrl, Cmd or Alt."), true);
                else {
                  const keys = { ...settings.keys };
                  for (const o of commands) if (keyOf(o) === combo) keys[o.id] = "";
                  keys[c.id] = combo;
                  change({ keys });
                }
              }
              const y = body.scrollTop;
              draw();
              body.scrollTop = y;
            };
            keyGrab = grab;
            window.addEventListener("keydown", grab, true);
          };
          return field(label(c), b);
        };
        body.replaceChildren(
          field(t("Język", "Language"), select("lang", [["pl", "Polski"], ["en", "English"]])),
          field(t("Motyw", "Theme"), select("theme", [["system", t("Jak w systemie", "Match system")], ["light", t("Jasny", "Light")], ["dark", t("Ciemny", "Dark")]])),
          field(t("Własny motyw", "Custom theme"), select("style", [["", t("Brak", "None")], ...themes.map((x): [string, string] => [x, x.replace(/\.css$/, "")])])),
          field(t("Krój pisma", "Font"), select("font", [["sans", t("Bezszeryfowy", "Sans serif")], ["serif", t("Szeryfowy", "Serif")], ["mono", t("Maszynowy", "Monospace")]])),
          field(t("Wielkość tekstu", "Text size"), range("size", 12, 26)),
          field(t("Szerokość kolumny", "Column width"), range("width", 50, 140)),
          field(t("Sprawdzanie pisowni", "Spell check"), check("spellcheck")),
          field(t("Zapisuj automatycznie", "Save automatically"), check("autosave")),
          field(t("Zachowuj historię wersji przez 90 dni", "Keep version history for 90 days"), check("history")),
          field(t("Numeruj nagłówki", "Number headings"), check("numbered")),
          field(t("Gramatyka przez lokalny LanguageTool", "Grammar with local LanguageTool"), check("grammar")),
          field(t("Port LanguageTool", "LanguageTool port"), port()),
          field(t("Wczytuj obrazy z internetu", "Load images from the internet"), check("remoteImages")),
          selfUpdate ? field(t("Sprawdzaj aktualizacje automatycznie", "Check for updates automatically"), check("autoUpdate")) : "",
          field(t("Klawisze Vim", "Vim keys"), check("vim")),
          h("h3", {}, t("Wtyczki", "Plugins")),
          h("p", { class: "empty" }, t("Wtyczka to plik .js, który dostaje tekst i oddaje tekst. Nie widzi plików ani internetu. Uruchomisz ją z palety poleceń.", "A plugin is a .js file that takes text and returns text. It can’t see your files or the internet. Run it from the command palette.")),
          ...plugins.map((p) => field(p.name || p.file, h("small", { class: p.error ? "error" : "" }, p.error || plural(p.commands.length, "polecenie", "polecenia", "poleceń", ["command", "commands"])))),
          h("button", { type: "button", class: "wide", onclick: showPlugins }, t("Otwórz folder wtyczek", "Open plugins folder")),
          h("h3", {}, t("Motywy, szablony i historia", "Themes, templates and history")),
          h("button", { type: "button", class: "wide", onclick: showFolder("themes") }, t("Otwórz folder motywów", "Open themes folder")),
          h("button", { type: "button", class: "wide", onclick: showFolder("templates") }, t("Otwórz folder szablonów", "Open templates folder")),
          h("button", { type: "button", class: "wide", onclick: () => void wipeHistory() }, t("Usuń całą historię wersji", "Delete all version history")),
          h("h3", {}, t("Skróty klawiszowe", "Keyboard shortcuts")),
          h("p", { class: "empty" }, t("Kliknij skrót i naciśnij nowy. Backspace go usuwa.", "Click a shortcut and press a new one. Backspace removes it.")),
          ...commands.map(keyRow),
          h("button", { type: "button", class: "wide", onclick: () => { change({ keys: {} }); draw(); } }, t("Przywróć domyślne skróty", "Restore default shortcuts")),
        );
      };
      draw();
      return [title, body, h("div", { class: "actions" }, close)];
    },
    "modal settings",
    t("Ustawienia", "Settings"),
  ).then(() => {
    if (keyGrab) removeEventListener("keydown", keyGrab, true);
    keyGrab = null;
  });
}
async function wipeHistory() {
  const a = await ask(t("Usunąć historię wersji wszystkich plików?", "Delete the version history of all files?"), t("Same pliki zostaną. Historii nie da się odzyskać.", "Your files stay. The history can’t be recovered."), [{ id: "yes", label: t("Usuń historię", "Delete history"), kind: "danger" }]);
  if (a) await api.clearHistory().then(() => toast(t("Usunięto historię", "History deleted")), fail);
}
let keyGrab: ((e: KeyboardEvent) => void) | null = null;

function about() {
  if (document.querySelector("dialog")) return;
  void dialog<void>(
    (done) => [
      h("h2", {}, "mdCraft"),
      h("p", {}, `${t("Wersja", "Version")} ${version}`),
      h("p", {}, `${t("Autor", "Author")}: Tomasz Bołoz`, h("br"), h("a", { href: HOME, onclick: (e: Event) => { e.preventDefault(); void openUrl(HOME).catch(fail); } }, "www.damtox.pl")),
      h("div", { class: "actions" }, h("button", { type: "button", class: "primary", onclick: () => done(null) }, t("Zamknij", "Close"))),
    ],
    "modal",
    "mdCraft",
  );
}

// Sesja

const sessionData = () => ({
  root, mode, panel, sidebar, expanded: [...expanded], active: current?.id,
  tabs: tabs.filter((x) => x.path || x.drafted).map((x) => ({ id: x.id, name: x.name, path: x.path, format: x.format, stamp: x.stamp, readonly: x.readonly, drafted: x.drafted, cursor: x.state?.selection.main.head ?? x.cursor })),
});
let booted = false;
const saveSession = debounce(500, () => {
  if (booted) void api.saveSession(sessionData()).catch(fail);
});

let unshared = false;
const share = async () => {
  if (!booted || !unshared) return;
  unshared = false;
  await api.saveShared({ settings, recent });
};
const shareLater = debounce(300, () => void share().catch(fail));
function shareSoon() {
  unshared = true;
  shareLater();
}

/** Szkice i sesja na dysk. Dlatego program nie musi o nic pytać przed wyjściem ani aktualizacją. */
async function persist() {
  for (const tab of tabs) await flushDraft(tab);
  await api.saveSession(sessionData());
  await share();
}
const persistAll = async () => {
  await persist();
  await api.persistOthers();
};

/** Zamyka to okno, a ostatnie okno kończy pracę programu i zachowuje szkice. */
async function closeWindow() {
  if (quitting || document.querySelector("dialog")) return;
  if ((await api.windowCount()) < 2) return quit();
  for (const tab of [...tabs]) if (tab.dirty) await closeTab(tab);
  if (tabs.some((x) => x.dirty)) return;
  await share();
  booted = false;
  await api.closeWindow();
}

let quitting = false;
async function quit() {
  if (quitting) return;
  quitting = true;
  try {
    await persistAll();
  } catch (e) {
    const a = await ask(t("Nie udało się zachować szkiców", "Couldn’t keep your drafts"), explain(e), [{ id: "quit", label: t("Zakończ mimo to", "Quit anyway"), kind: "danger" }]);
    if (!a) {
      quitting = false;
      return;
    }
  }
  await api.quit();
}

const topBar = h("header", { class: "top" });
function buildTop() {
  topBar.replaceChildren(
    iconButton("sidebar", label(byId.get("view.sidebar")!), () => run("view.sidebar")),
    tabBar,
    iconButton("plus", label(byId.get("file.new")!), () => run("file.new")),
    h("span", { class: "grow" }),
    iconButton("search", label(byId.get("palette.files")!), () => run("palette.files")),
    iconButton("gear", label(byId.get("settings")!), () => run("settings")),
  );
}

async function start() {
  app.append(topBar, side, main, h("footer", {}, statusLeft, h("span", { class: "grow" }), updateButton, versionButton, modes));
  main.append(bubble);
  const b = await api.boot();
  version = b.version;
  const s = b.session;
  selfUpdate = b.updates;
  // Do wersji 1.1 ustawienia były częścią sesji.
  settings = { ...defaults(), ...(b.shared?.settings ?? s?.settings) };
  recent = b.shared?.recent ?? s?.recent ?? [];
  if (s) {
    ({ root = null, mode = "live", panel = "files", sidebar = true } = s);
    for (const e of s.expanded ?? []) expanded.add(e);
    tabs = (s.tabs ?? []).map((x: Partial<Tab>) => makeTab({ ...x, dirty: !!x.drafted }));
  }
  await applySettings();
  const active = tabs.find((x) => x.id === s?.active) ?? tabs[0] ?? null;
  if (active) await show(active);
  booted = true;
  document.body.classList.add("ready");
  const receive = async (paths: string[]) => {
    for (const p of paths) await (isMarkdown(p) || /\.[^\\/]+$/.test(p) ? openFile(p) : setRoot(p));
  };
  await receive(b.files);
  if (root) void api.watch(root).catch(() => {});
  onBibError((e) => toast(`${t("Bibliografia", "References")}: ${e}`, true));
  void refreshGit();
  void loadPlugins();
  void api.setMenu(settings.lang);
  // Nasłuch na tym oknie: zdarzenia dla innych okien tu nie docierają.
  const on = <T>(name: string, f: (x: T) => unknown) => void getCurrentWebviewWindow().listen<T>(name, (e) => f(e.payload));
  on("persist", () => persist().then(() => api.persisted(null), (e) => api.persisted(explain(e))));
  on<{ settings: Settings; recent: string[] }>("shared", (x) => {
    settings = { ...defaults(), ...x.settings };
    recent = x.recent;
    void applySettings();
  });
  on<string[]>("open-files", receive);
  on<string>("menu", (id) => (id === "quit" ? void quit() : run(id)));
  on("fs-changed", () => {
    files = null;
    tagList = null;
    forgetImages();
    forgetBib();
    previewed = null;
    void refreshBib();
    void drawPreview();
    void refreshGit();
    void checkDisk();
    if (panel === "files" || panel === "links" || panel === "tags") void drawSide();
  });
  void getCurrentWindow().onCloseRequested((e) => {
    e.preventDefault();
    void closeWindow().catch(fail);
  });
  void getCurrentWebview().onDragDropEvent(async ({ payload: p }) => {
    if (p.type !== "drop") return;
    const pics = p.paths.filter(isImage);
    await receive(p.paths.filter((x) => !isImage(x)));
    if (!pics.length || !view || !current) return;
    const at = p.position.toLogical(devicePixelRatio);
    const pos = view.posAtCoords({ x: at.x, y: at.y }) ?? view.state.selection.main.head;
    const list = await Promise.all(pics.map(async (x) => new File([await api.readImage(x)], baseName(x))));
    await addImages(list, view, pos);
  });
  let checkedAt = 0;
  const autoCheck = () => {
    if (!selfUpdate || !settings.autoUpdate || Date.now() - checkedAt < 30 * 60_000) return;
    checkedAt = Date.now();
    void checkForUpdate(false, persistAll);
  };
  setTimeout(autoCheck, 2000);
  setInterval(autoCheck, 3600_000);
  addEventListener("focus", () => {
    void checkDisk();
    void refreshGit();
    autoCheck();
  });
  addEventListener("contextmenu", (e) => {
    if (!(e.target as HTMLElement).closest(".cm-content, input, .preview")) e.preventDefault();
  });
}
start().catch(fail);
