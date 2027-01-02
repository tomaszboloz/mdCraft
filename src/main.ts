import { openSearchPanel } from "@codemirror/search";
import { isolateHistory, redo, selectAll, undo } from "@codemirror/commands";
import { foldAll, unfoldAll } from "@codemirror/language";
import { Annotation, type EditorState, type StateEffect, Text, type TransactionSpec } from "@codemirror/state";
import { EditorView, type ViewUpdate } from "@codemirror/view";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as pickPath, save as pickSave } from "@tauri-apps/plugin-dialog";
import { openPath, openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { api, type Change, type ChangeResult, type Edit, type Entry, type Format, forgetImages, type Hit, imageBlob, type MetaOp, type Plugin, type Tag, type Task } from "./api";
import { MAX_AI, openAi } from "./ai";
import { anchorHere } from "./anchor";
import { openChanges } from "./changes";
import { commitError, openCommit } from "./commit";
import { applyLook, loadVim, type Look, makeState, type Mode, TABLE } from "./editor";
import { insertBlock, link, prefix, table, type TableOp, wrap } from "./format";
import { countToday, today, wordDelta, wordsToday } from "./goal";
import { getLang, plural, setLang, t } from "./i18n";
import { importFile } from "./importer";
import { bibField, frontmatterTo, redrawPictures, setBib } from "./live";
import { metaPanel, validKey, yamlText } from "./meta";
import { openPalette, type Item } from "./palette";
import { type Aliases, aliasMap } from "./paths";
import { forgetBib, loadBib, onBibError } from "./cite";
import { checkGrammar, clearGrammar, MAX_GRAMMAR } from "./grammar";
import { exportFolder, exportMerged, exportOne, type Target } from "./exporter";
import { present } from "./present";
import { allowRemoteImages, embedSources, localPath, numberPreview, renderInto } from "./render";
import { askPassword, isSecret } from "./secret";
import { comboOf, defaults, linux, mac, type Settings, showCombo } from "./settings";
import { baseName, BLOCK_ID, countWords, DUE, dirName, fillTemplate, isImage, isMarkdown, headingNumbers, headingSpan, isNetworkPath, joinPath, moveSection, outline, relPath, safeDecode, sepOf, siblingTarget, slug, sortEntries, stem, tagName, taskLines, TITLE } from "./text";
import { Trail } from "./trail";
import { checkForUpdate, updateButton } from "./update";
import { ask, askName, contextMenu, dialog, h, icon, iconButton, type IconName, toast } from "./ui";
import { notMentioned, openUnused } from "./unused";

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
  loading: Promise<void> | null;
  /** Hasło zaszyfrowanej notatki. Nigdy nie trafia na dysk. */
  password: string | null;
}
type Panel = "files" | "outline" | "search" | "tags" | "links" | "tasks" | "meta";
/** Miejsce na jeden dokument. Okno ma jeden panel albo dwa obok siebie. */
interface Pane {
  el: HTMLElement;
  host: HTMLElement;
  preview: HTMLElement;
  name: HTMLElement;
  close: HTMLElement;
  tab: Tab | null;
  view: EditorView | null;
  mode: Mode;
  /** Numery ostatnich zadań: wynik starszego zadania przepada. */
  turn: number;
  rendering: number;
  bibTurn: number;
  drawn: { doc: Text; dark: boolean } | null;
  anchors: { doc: Text; list: [number, HTMLElement][] } | null;
}

let settings = defaults();
let tabs: Tab[] = [];
let focus = false;
let panel: Panel = "files";
let sidebar = true;
let root: string | null = null;
let recent: string[] = [];
let favorites: string[] = [];
let version = "";
let selfUpdate = true;
const expanded = new Set<string>();
const LF: Format = { encoding: "utf8", eol: "lf" };

const app = document.getElementById("app")!;
const tabBar = h("div", { class: "tabs", role: "tablist" });
const side = h("aside", { class: "side" });
const bubble = h("div", { class: "bubble", role: "toolbar", hidden: true });
const statusLeft = h("div", { class: "status-left" });
const modes = h("div", { class: "modes", role: "group" });
const welcome = h("section", { class: "welcome" });
const versionButton = h("button", { type: "button", class: "version", onclick: () => run("update") });
const main = h("main", {}, welcome);
let pane = makePane("live");
/** Jeden lub dwa. `pane` to ten, w którym ostatnio był fokus, i na nim działają polecenia. */
let panes = [pane];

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
      password: t("Złe hasło.", "Wrong password."),
      weak: t("Hasło musi mieć co najmniej 8 znaków.", "The password needs at least 8 characters."),
      symlink: t("To tylko dowiązanie. Otwórz i zaszyfruj plik, na który wskazuje.", "This is only a link. Open and encrypt the file it points to."),
      verify: t("Kopia nie zgadza się z oryginałem, więc niczego nie usunięto.", "The copy doesn’t match the original, so nothing was removed."),
      cancelled: t("Anulowano.", "Cancelled."),
      field: t("Nazwa pola nie może zawierać dwukropka ani zaczynać się od znaku specjalnego.", "A field name can’t contain a colon or start with a special character."),
      drawing: t("Tego pliku nie utworzyła tablica mdCraft.", "This file wasn’t made with the mdCraft drawing board."),
      heading: t("Z tą treścią nagłówek przestałby być nagłówkiem albo miejscem, do którego da się linkować.", "With this text it would no longer be a heading you can link to."),
    }[s] ?? s
  );
};

// Karty

const look = (tab: Tab, p = paneOf(tab) ?? pane): Look => ({ mode: p.mode, path: tab.path, readonly: tab.readonly, focus, settings });
const newId = () => crypto.randomUUID().replaceAll("-", "");
const textOf = (tab: Tab) => tab.state!.doc.toString();
const toDoc = (s: string) => Text.of(s.split("\n"));

/** Zmiana wczytana przez program, a nie napisana. Nie liczy się do celu słów. */
const fromDisk = Annotation.define<boolean>();

const hooks = {
  root: () => root,
  files: async () => (root ? await index() : tabs.flatMap((x) => x.path ?? [])),
  onLink: (target: string, wiki: boolean) => void followLink(target, wiki),
  onTag: (tag: string) => showTag(tag),
  tags: async () => (root ? await tagIndex() : []),
  aliases: () => aliasIndex(),
  onImages: (files: File[], v: EditorView) => void addImages(files, v),
  onUpdate(u: ViewUpdate) {
    const p = panes.find((x) => x.view === u.view);
    const tab = p?.tab;
    if (!tab) return;
    tab.state = u.state;
    if (u.docChanged) {
      if (settings.goal && !u.transactions.some((tr) => tr.annotation(fromDisk)))
        countToday(wordDelta(u.startState.doc, u.state.doc, u.changes));
      changed(tab);
    }
    if (!u.docChanged && !u.selectionSet) return;
    if (p === pane) {
      drawStatus();
      drawBubble(u.view);
    }
    saveSession();
  },
};

// Panele

function makePane(mode: Mode): Pane {
  const host = h("div", { class: "editor-host" });
  const preview = h("article", { class: "preview", tabindex: "0" });
  const name = h("span");
  const close = iconButton("close", "", () => closePane(p));
  const el = h("section", { class: "pane" }, h("div", { class: "pane-head", onclick: () => focusPane(p) }, name, close), h("div", { class: "pane-body" }, host, preview));
  const p: Pane = { el, host, preview, name, close, tab: null, view: null, mode, turn: 0, rendering: 0, bibTurn: 0, drawn: null, anchors: null };
  el.addEventListener("focusin", () => activate(p));
  el.addEventListener("pointerdown", () => activate(p), true);
  close.addEventListener("click", (e) => e.stopPropagation());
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
  main.append(el);
  return p;
}
const paneOf = (tab: Tab) => panes.find((p) => p.tab === tab);
const otherPane = () => panes.find((p) => p !== pane);
const freeTab = () => tabs.find((x) => !paneOf(x)) ?? null;

function focusPane(p: Pane) {
  activate(p);
  if (p.mode === "read") p.preview.focus();
  else p.view?.focus();
}

function activate(p: Pane) {
  if (p === pane || !panes.includes(p)) return;
  mark();
  pane = p;
  if (p.tab) visit(p.tab);
  bubble.hidden = true;
  grammarSoon();
  drawAll();
  saveSession();
}

/** Zapamiętuje w karcie stan edytora, zanim panel pokaże coś innego. */
function keep(p: Pane) {
  if (!p.tab || !p.view) return;
  p.tab.state = p.view.state;
  p.tab.scroll = p.view.scrollSnapshot();
}

function closePane(p: Pane) {
  if (panes.length < 2 || !panes.includes(p)) return;
  keep(p);
  const { tab } = p;
  if (p === pane) mark();
  panes = panes.filter((x) => x !== p);
  p.tab = null;
  p.turn++;
  p.rendering++;
  p.view?.destroy();
  p.view = null;
  p.el.remove();
  if (tab && !tab.path && !tab.dirty && !tab.state?.doc.length) tabs = tabs.filter((x) => x !== tab);
  if (p === pane) focusPane(panes[0]);
  else drawAll();
  saveSession();
}

/** Drugi panel z ostatnio używaną kartą, a przy dwóch panelach powrót do jednego. */
async function splitWindow() {
  const other = otherPane();
  if (other) return closePane(other);
  if (!pane.tab) return;
  const last = trail.list.findLast((x) => tabs.some((y) => y.id === x.id && !paneOf(y)));
  await openBeside(tabs.find((x) => x.id === last?.id) ?? freeTab() ?? blankTab());
}

async function openBeside(tab: Tab) {
  if (!pane.tab || (paneOf(tab) && panes.length > 1)) return show(tab);
  if (tab === pane.tab) return splitWindow();
  let p = otherPane();
  if (!p) {
    p = makePane(pane.mode === "split" ? "live" : pane.mode);
    panes.push(p);
  }
  await show(tab, p, true);
}

// Historia odwiedzin

const trail = new Trail();
let closed: { path: string; cursor: number }[] = [];
const headOf = (tab: Tab) => tab.state?.selection.main.head ?? tab.cursor;
/** Zapisuje, gdzie był kursor w opuszczanym miejscu. */
function mark() {
  const { tab } = pane;
  if (tab && trail.here?.id === tab.id) Object.assign(trail.here, { path: tab.path, pos: headOf(tab) });
}
const visit = (tab: Tab, isJump = false) => trail.visit({ id: tab.id, path: tab.path, pos: headOf(tab) }, isJump);

async function travel(d: 1 | -1) {
  mark();
  const to = trail.step(d, (x) => !!x.path || tabs.some((y) => y.id === x.id));
  if (!to) return;
  const { id, path, pos } = to;
  const tab = tabs.find((x) => x.id === id) ?? (path ? await openTab(path) : null);
  if (!tab) return;
  await show(tab);
  if (pane.tab !== tab || !pane.view) return;
  const at = Math.min(pos, pane.view.state.doc.length);
  if (headOf(tab) !== at) pane.view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }) });
}

async function reopen() {
  for (let c = closed.pop(); c; c = closed.pop()) {
    const { path, cursor } = c;
    if (!tabs.some((x) => x.path === path)) return openFile(path, undefined, cursor);
  }
  toast(t("Nie ma zamkniętych kart.", "There are no closed tabs."));
}

const makeTab = (p: Partial<Tab>): Tab => ({
  id: newId(), name: "", path: null, format: { ...LF }, stamp: null, readonly: false, state: null,
  scroll: null, saved: null, dirty: false, drafted: false, saving: false, cursor: 0, draftTimer: 0, loading: null, password: null, ...p,
});

function changed(tab: Tab) {
  const was = tab.dirty;
  tab.dirty = !tab.saved || !tab.state!.doc.eq(tab.saved);
  if (was !== tab.dirty) drawTabs();
  clearTimeout(tab.draftTimer);
  const big = tab.state!.doc.length > 5_000_000;
  tab.draftTimer = window.setTimeout(() => {
    if (!tabs.includes(tab)) return;
    if (tab.dirty && settings.autosave && tab.path && !tab.readonly) void save(tab, true);
    else void flushDraft(tab).catch(fail);
  }, isSecret(tab.path) ? 5000 : big ? 4000 : 700); // samo szyfrowanie trwa około sekundy
  refreshSoon();
}

async function flushDraft(tab: Tab) {
  clearTimeout(tab.draftTimer);
  if (!tab.state) return;
  if (tab.dirty) {
    if (tab.password !== null) await api.saveSecretDraft(tab.id, textOf(tab), tab.password);
    else await api.saveDraft(tab.id, textOf(tab));
    tab.drafted = true;
  } else if (tab.drafted) {
    tab.drafted = false;
    await api.dropDraft(tab.id);
  }
  saveSession();
}

/** Nowa karta bez pliku. Sam szablon nie jest zmianą, więc nie trzeba go zapisywać przy zamykaniu. */
function blankTab(text = "", cursor = 0, clean = true) {
  const used = new Set(tabs.map((x) => x.name));
  let n = 1;
  const name = () => `${t("Bez tytułu", "Untitled")}${n > 1 ? ` ${n}` : ""}`;
  while (used.has(name())) n++;
  const tab = makeTab({ name: name(), saved: Text.empty });
  tab.state = makeState(text, look(tab), hooks, cursor);
  if (clean) tab.saved = tab.state.doc;
  tabs.push(tab);
  return tab;
}
function newTab(text = "", cursor = 0, clean = true) {
  const tab = blankTab(text, cursor, clean);
  void show(tab);
  if (!clean) changed(tab);
}

function remember(path: string) {
  recent = [path, ...recent.filter((r) => r !== path)].slice(0, 12);
  shareSoon();
}

/** Karta z tym plikiem, w razie potrzeby nowa. Niczego nie pokazuje. */
async function openTab(path: string, cursor = 0): Promise<Tab | null> {
  const known = tabs.find((x) => x.path === path);
  if (known) return known;
  const tab = makeTab({ path, name: baseName(path), cursor });
  try {
    await loadTab(tab);
  } catch (e) {
    if (e === "cancelled") return null;
    recent = recent.filter((r) => r !== path);
    fail(`${baseName(path)}: ${explain(e)}`);
    return null;
  }
  // Drugie kliknięcie mogło w tym czasie otworzyć ten sam plik.
  const twin = tabs.find((x) => x.path === path);
  if (twin) return twin;
  tabs.push(tab);
  return tab;
}

async function openFile(path: string, at?: { line: number; col: number; len: number }, cursor = 0) {
  const from = pane;
  const isNew = !tabs.some((x) => x.path === path);
  const tab = await openTab(path, cursor);
  if (!tab) return;
  const p = panes.includes(from) ? from : pane;
  // Pusta karta startowa ustępuje miejsca otwieranemu plikowi.
  const old = p.tab;
  if (isNew && old && old !== tab && !old.path && !old.dirty) tabs = tabs.filter((x) => x !== old);
  remember(path);
  await show(tab, p);
  const shown = paneOf(tab);
  if (at && shown) jump(at.line, at.col, at.len, shown);
}

async function openPathBeside(path: string) {
  const tab = await openTab(path);
  if (!tab) return;
  remember(path);
  await openBeside(tab);
}

/** Pyta o hasło, dopóki nie będzie dobre. Rezygnacja to błąd `cancelled`. */
async function unlock<T>(tab: Tab, work: (password: string) => Promise<T>): Promise<T> {
  for (let p = tab.password, error = ""; ; p = null) {
    p ??= await askPassword(t(`Otwórz „${tab.name}”`, `Open “${tab.name}”`), t("Ta notatka jest zaszyfrowana.", "This note is encrypted."), t("Otwórz", "Open"), false, error);
    if (p === null) throw "cancelled";
    try {
      const out = await work(p);
      tab.password = p;
      return out;
    } catch (e) {
      if (e !== "password") throw e;
      error = explain(e);
    }
  }
}
const readDisk = (tab: Tab) => (isSecret(tab.path) ? unlock(tab, (p) => api.openSecret(tab.path!, p)) : api.open(tab.path!));
const writeDisk = (path: string, text: string, format: Format, known: string | null, password: string | null) =>
  isSecret(path) ? api.saveSecret(path, text, format, known, password ?? "") : api.save(path, text, format, known, settings.history);

/** Jedno wczytanie naraz: drugie podmieniłoby stan karty, którą ktoś już edytuje. */
const loadTab = (tab: Tab) => (tab.loading ??= readTab(tab).finally(() => (tab.loading = null)));
async function readTab(tab: Tab) {
  if (tab.drafted) {
    const text = isSecret(tab.path) ? await unlock(tab, (p) => api.loadSecretDraft(tab.id, p)) : await api.loadDraft(tab.id);
    tab.state = makeState(text, look(tab), hooks, tab.cursor);
    tab.dirty = true;
    return;
  }
  if (!tab.path) {
    tab.saved = Text.empty;
    tab.state = makeState("", look(tab), hooks);
    return;
  }
  const d = await readDisk(tab);
  Object.assign(tab, { format: d.format, stamp: d.stamp, readonly: d.readonly });
  tab.state = makeState(d.text, look(tab), hooks, tab.cursor);
  tab.saved = tab.state.doc;
}

/**
 * Pokazuje kartę w panelu. Karta widoczna już w drugim panelu zostaje tam, a fokus przechodzi do niej.
 * `grab`: panel ma stać się aktywny.
 */
async function show(tab: Tab | null, p = pane, grab = p === pane): Promise<void> {
  const twin = tab && paneOf(tab);
  if (twin && twin !== p) {
    if (!p.tab) closePane(p);
    if (grab) focusPane(twin);
    return;
  }
  const turn = ++p.turn;
  const from = pane;
  if (grab) mark();
  keep(p);
  if (tab && !tab.state) {
    try {
      await loadTab(tab);
    } catch (e) {
      if (e === "cancelled") {
        // Karta zostaje na pasku, bo może mieć niezapisany szkic.
        if (turn === p.turn && !p.tab) await show(tabs.find((x) => !paneOf(x) && (x.state || !isSecret(x.path))) ?? null, p, grab);
        else drawAll();
        return;
      }
      tabs = tabs.filter((x) => x !== tab);
      fail(`${tab.name}: ${explain(e)}`);
      if (turn === p.turn) await show(p.tab && tabs.includes(p.tab) ? p.tab : freeTab(), p, grab);
      return;
    }
    if (turn !== p.turn) return;
    if (paneOf(tab) && paneOf(tab) !== p) return show(tab, p, grab);
  }
  p.tab = tab;
  if (!tab && panes.length > 1) return closePane(p);
  // Ktoś mógł w trakcie wczytywania przejść do drugiego panelu. Nie zabieramy mu fokusu.
  const take = grab && pane === from;
  if (take) {
    pane = p;
    bubble.hidden = true;
  }
  p.el.dataset.mode = tab ? p.mode : "none"; // ukryty edytor nie przyjąłby fokusu
  if (tab) {
    if (p.view) p.view.setState(tab.state!);
    else {
      p.view = new EditorView({ state: tab.state!, parent: p.host });
      p.view.scrollDOM.addEventListener("scroll", () => syncScroll(p), { passive: true });
    }
    applyLook(p.view, look(tab));
    if (tab.scroll) p.view.dispatch({ effects: tab.scroll });
    if (take) {
      visit(tab);
      if (p.mode !== "read") p.view.focus();
    }
  }
  void refreshBib(p);
  grammarSoon();
  drawAll();
  saveSession();
}

async function closeTab(tab: Tab, canReopen = true) {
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
  if (canReopen && tab.path) closed = [...closed.slice(-29), { path: tab.path, cursor: headOf(tab) }];
  const i = tabs.indexOf(tab);
  tabs = tabs.filter((x) => x !== tab);
  const p = paneOf(tab);
  if (!p) {
    drawTabs();
    saveSession();
    return;
  }
  p.tab = null;
  await show([...tabs.slice(i), ...tabs.slice(0, i).reverse()].find((x) => !paneOf(x)) ?? null, p);
}

// Zapis

async function save(tab = pane.tab, quiet = false, force = false): Promise<boolean> {
  if (!tab) return false;
  try {
    if (!tab.state) await loadTab(tab);
  } catch (e) {
    if (e !== "cancelled") fail(e);
    return false;
  }
  if (!tab.path) return quiet ? false : saveAs(tab);
  if (tab.saving) return false;
  tab.saving = true;
  const doc = tab.state!.doc;
  try {
    tab.stamp = await writeDisk(tab.path, doc.toString(), tab.format, force ? null : tab.stamp, tab.password);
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

const relook = () => {
  for (const p of panes) if (p.view && p.tab) applyLook(p.view, look(p.tab));
};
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

async function saveAs(tab = pane.tab): Promise<boolean> {
  if (!tab) return false;
  if (!tab.state) await loadTab(tab);
  const title = outline(tab.state!.doc.iterLines())[0]?.text.replace(/[\\/:*?"<>|]/g, "").trim().slice(0, 80);
  const file = tab.path ? tab.name : `${title || tab.name}.md`;
  const dir = tab.path ? dirName(tab.path) : root;
  const path = await pickSave({
    defaultPath: dir ? joinPath(dir, file) : file,
    filters: [isSecret(tab.path) ? { name: t("Zaszyfrowane notatki", "Encrypted notes"), extensions: ["age"] } : { name: "Markdown", extensions: ["md", "markdown", "txt"] }],
  });
  if (!path) return false;
  const other = tabs.find((x) => x.path === path && x !== tab);
  if (other) {
    toast(t("Ten plik jest otwarty w innej karcie.", "That file is open in another tab."), true);
    return false;
  }
  let password = isSecret(path) ? tab.password : null;
  if (isSecret(path) && password === null) {
    password = await newPassword(baseName(path));
    if (password === null) return false;
  } else if (tab.password !== null && !isSecret(path)) {
    const a = await ask(t("Zapisać bez szyfrowania?", "Save without encryption?"), t(`Plik „${baseName(path)}” przeczyta każdy, kto ma dostęp do dysku.`, `Anyone with access to the disk can read “${baseName(path)}”.`), [{ id: "yes", label: t("Zapisz bez szyfrowania", "Save without encryption"), kind: "danger" }]);
    if (!a) return false;
  }
  const doc = tab.state!.doc;
  try {
    // Systemowe okno zapisu pytało już o zastąpienie istniejącego pliku.
    const stamp = await writeDisk(path, doc.toString(), tab.format, null, password);
    Object.assign(tab, { path, stamp, password, name: baseName(path), readonly: false, saved: doc });
  } catch (e) {
    fail(e);
    return false;
  }
  changed(tab);
  await flushDraft(tab);
  remember(path);
  const v = paneOf(tab)?.view;
  if (v) applyLook(v, look(tab));
  files = null;
  drawAll();
  toast(t("Zapisano", "Saved"));
  return true;
}

/** Zmienia treść karty, także tej, której nie widać. */
function edit(tab: Tab, spec: TransactionSpec) {
  const v = paneOf(tab)?.view;
  const all = { ...spec, annotations: [fromDisk.of(true), isolateHistory.of("full")] };
  if (v) return v.dispatch(all);
  tab.state = tab.state!.update(all).state;
  changed(tab);
}

/** Wczytuje plik ponownie jako zwykłą zmianę, więc cofanie nadal działa. */
async function reload(tab: Tab) {
  const before = tab.state!.doc;
  const d = await readDisk(tab);
  // Tekst wpisany w czasie odczytu jest ważniejszy; przy zapisie program zapyta o wersję.
  if (tab.state!.doc !== before || tab.saving) return changed(tab);
  const doc = toDoc(d.text);
  Object.assign(tab, { format: d.format, stamp: d.stamp, readonly: d.readonly, saved: doc });
  edit(tab, { changes: { from: 0, to: tab.state!.doc.length, insert: doc }, selection: { anchor: Math.min(tab.state!.selection.main.head, doc.length) } });
  changed(tab);
}

let checking = false;
let checkAgain = false;
let renaming = false;
async function checkDisk() {
  if (renaming) return;
  if (checking) return void (checkAgain = true);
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
  if (checkAgain) {
    checkAgain = false;
    await checkDisk();
  }
}

// Folder roboczy

let files: Promise<string[]> | null = null;
let tagList: Promise<Tag[]> | null = null;
let metaList: Promise<Tag[]> | null = null;
let aliasList: Promise<[string, string][]> | null = null;
const metaIndex = () => (metaList ??= root ? api.metaNames(root).catch(() => []) : Promise.resolve([]));
const aliasIndex = () => (aliasList ??= root ? api.aliases(root).catch(() => []) : Promise.resolve([]));
const forgetIndex = () => (files = tagList = metaList = aliasList = null);
const tagIndex = () => (tagList ??= root ? api.tags(root).catch(() => []) : Promise.resolve([]));
const index = () => (files ??= root ? api.listFiles(root).catch(() => []) : Promise.resolve([]));

async function setRoot(dir: string | null) {
  root = dir;
  forgetIndex();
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
      { name: "Markdown", extensions: ["md", "markdown", "mdown", "mkd", "mdx", "qmd", "rmd", "txt", "age"] },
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
  let cursor = 0;
  try {
    if (folder) await api.createFolder(path);
    else cursor = await createDoc(path);
  } catch (e) {
    return fail(e);
  }
  files = null;
  expanded.add(dir);
  if (folder) void drawSide();
  else await openFile(path, undefined, cursor);
}

async function renamePath(e: Entry) {
  const name = await askName(t("Zmień nazwę", "Rename"), e.name, t("Zmień", "Rename"));
  if (!name || name === e.name) return;
  const to = joinPath(dirName(e.path), name);
  if (!e.dir && isSecret(e.path) !== isSecret(to)) return toast(t("Końcówka .age oznacza zaszyfrowany plik. Zmień szyfrowanie poleceniem z palety.", "The .age ending marks an encrypted file. Change encryption with a command from the palette."), true);
  const open: [Tab, Edit[]][] = [];
  let fix: string | null = null;
  renaming = true;
  try {
    const dirty = tabs.filter((x) => x.dirty && x.path && !isSecret(x.path));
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
    for (const x of [...tabs, ...closed, ...trail.list])
      if (x.path === e.path || x.path?.startsWith(e.path + sepOf(e.path))) x.path = to + x.path.slice(e.path.length);
    favorites = favorites.map((x) => (x === e.path || x.startsWith(e.path + sepOf(e.path)) ? to + x.slice(e.path.length) : x));
    shareSoon();
    for (const tab of tabs) if (tab.path) tab.name = baseName(tab.path);
    if (fix) for (const [tab, edits] of open) edit(tab, { changes: edits });
  } catch (x) {
    return fail(x);
  } finally {
    renaming = false;
  }
  void checkDisk();
  files = null;
  relook();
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

// Zmiany w wielu plikach

/** Pyta o niezapisane karty z folderu. Zwraca pliki do pominięcia albo null, gdy użytkownik zrezygnuje. */
async function settle(base: string): Promise<string[] | null> {
  const dirty = tabs.filter((x) => x.dirty && !isSecret(x.path) && x.path?.startsWith(base + sepOf(base)));
  if (!dirty.length) return [];
  const a = await ask(
    t("Zapisać otwarte pliki?", "Save open files?"),
    `${t("Mają niezapisane zmiany", "They have unsaved changes")}: ${dirty.map((x) => x.name).join(", ")}.`,
    [
      { id: "skip", label: t("Pomiń te pliki", "Skip these files") },
      { id: "save", label: t("Zapisz i kontynuuj", "Save and continue"), kind: "primary" },
    ],
  );
  if (!a) return null;
  if (a === "skip") return dirty.map((x) => x.path!);
  for (const tab of dirty) {
    while (tab.saving) await new Promise((go) => setTimeout(go, 30));
    if (tab.dirty && !(await save(tab))) return null;
  }
  return [];
}

/** Podgląd, wybór plików i dopiero potem zmiana na dysku. */
async function changeFiles(o: { title: string; action: (n: string) => string; danger?: boolean; none?: () => void; plan: (root: string) => Promise<Change[]>; apply: (files: string[]) => Promise<ChangeResult> }) {
  if (!root || document.querySelector("dialog")) return false;
  const base = root;
  const skip = await settle(base);
  if (!skip) return false;
  const list = (await o.plan(base)).filter((c) => !skip.includes(c.path));
  if (!list.length) return o.none ? o.none() : toast(t("Nie ma nic do zmiany.", "There is nothing to change.")), false;
  const names = (l: string[]) => l.slice(0, 10).map((x) => relPath(base, x)).join(", ") + (l.length > 10 ? "…" : "");
  const chosen = await openChanges({
    ...o, root: base, list,
    notes: [
      ...(skip.length ? [`${t("Pominięte, bo niezapisane", "Skipped because unsaved")}: ${names(skip)}`] : []),
      settings.history ? t("Obecna treść plików trafi do historii wersji.", "The current text of each file goes to version history.") : t("Historia wersji jest wyłączona, więc tej zmiany nie cofniesz.", "Version history is off, so you can’t undo this."),
    ],
  });
  if (!chosen) return false;
  // Karta zmieniona już po pytaniu o zapis: jej plik zostaje nietknięty.
  const busy = chosen.filter((f) => tabs.some((x) => x.path === f && x.dirty));
  const r = await o.apply(chosen.filter((f) => !busy.includes(f)));
  const bad = [...busy, ...r.failed];
  const done = `${t("Zmienione pliki", "Changed files")}: ${r.files}, ${t("zmiany", "changes")}: ${r.changes}`;
  toast(bad.length ? `${done}. ${t("Nie udało się zmienić", "Couldn’t change")}: ${names(bad)}` : done, !!bad.length);
  forgetIndex();
  await checkDisk();
  void drawSide();
  return true;
}

function replaceInFolder() {
  if (!query.text) return toast(t("Wpisz, czego szukać.", "Type what to look for."));
  const o = { query: query.text, replacement: query.to, case: query.case, regex: query.regex };
  return changeFiles({
    title: t(`Zamiana „${o.query}” na „${o.replacement}”`, `Replace “${o.query}” with “${o.replacement}”`),
    action: (n) => `${t("Zamień", "Replace")} (${n})`,
    plan: (base) => api.replacePlan(base, o),
    apply: (f) => api.replaceApply(f, o, settings.history),
  });
}

async function changeTag(from: string, remove: boolean) {
  let to: string | null = null;
  if (!remove) {
    const name = await askName(t(`Nowa nazwa tagu #${from}`, `New name for #${from}`), from, t("Dalej", "Next"), false);
    if (!name) return;
    to = tagName(name);
    if (!to) return toast(t("Tag może mieć litery, cyfry, _, - i /, w tym choć jedną literę.", "A tag can use letters, digits, _, - and /, with at least one letter."), true);
    if (to === from) return;
  }
  const ok = await changeFiles({
    title: to ? t(`Tag #${from} zmieni się na #${to}`, `Rename #${from} to #${to}`) : t(`Usunięcie tagu #${from}`, `Remove #${from}`),
    action: (n) => `${to ? t("Zmień nazwę", "Rename") : t("Usuń tag", "Remove tag")} (${n})`,
    danger: !to,
    plan: (base) => api.tagPlan(base, from, to),
    apply: (f) => api.tagApply(f, from, to, settings.history),
  });
  if (ok && openTag === from) {
    openTag = to;
    void drawSide();
  }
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
      path = same.find((f) => f.toLowerCase().replaceAll("\\", "/").replace(/\.[^.]+$/, "").endsWith(want)) ?? same[0] ?? (await aliases()).get(want) ?? null;
      const dir = pane.tab?.path ? dirName(pane.tab.path) : root;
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
    } else if (pane.tab?.path) path = joinPath(dirName(pane.tab.path), file);
    if (!path) return toast(t("Najpierw zapisz dokument lub otwórz folder.", "Save the document or open a folder first."), true);
    if (!isMarkdown(path) && !isSecret(path)) return void revealItemInDir(path).catch(fail);
    await openFile(path);
  }
  if (hash && pane.tab?.state) {
    const { doc } = pane.tab.state;
    const mark = hash.startsWith("^") ? hash.slice(1).trim().toLowerCase() : "";
    const eq = hash.startsWith("eq-") ? `\\label{${hash.slice(3)}}` : "";
    if (mark || eq) {
      let n = 0;
      for (const l of doc.iterLines()) {
        n++;
        if (mark ? BLOCK_ID.exec(l)?.[2].toLowerCase() === mark : l.includes(eq)) return jump(n);
      }
      if (mark) return toast(t("W tej notatce nie ma takiego akapitu.", "This note has no such paragraph."), true);
    }
    const found = outline(pane.tab.state.doc.iterLines()).find((x) => slug(x.text) === slug(hash) || x.text === hash);
    if (found) jump(found.line);
  }
}

const aliases = async (): Promise<Aliases> => aliasMap(await aliasIndex());

// Metadane

const nameOf = (s: string) => t(`„${s}”`, `“${s}”`);
function changeMeta(op: MetaOp, title: string, action: string, danger = false) {
  return changeFiles({ title, action: (n) => `${action} (${n})`, danger, plan: (base) => api.metaPlan(base, op), apply: (f) => api.metaApply(f, op, settings.history) });
}
async function askField(title: string, value: string) {
  const name = await askName(title, value, t("Dalej", "Next"), false);
  if (name && !validKey(name)) return fail("field"), null;
  return name;
}
async function renameField(from: string) {
  const to = await askField(t(`Nowa nazwa pola ${nameOf(from)}`, `New name for the field ${nameOf(from)}`), from);
  if (to && to !== from) await changeMeta({ from, to }, t(`Pole ${nameOf(from)} zmieni się na ${nameOf(to)}`, `Rename field ${nameOf(from)} to ${nameOf(to)}`), t("Zmień nazwę", "Rename"));
}
const removeField = (from: string) => changeMeta({ from }, t(`Usunięcie pola ${nameOf(from)}`, `Remove field ${nameOf(from)}`), t("Usuń pole", "Remove field"), true);
async function insertField() {
  const to = await askField(t("Pole do dopisania", "Field to add"), "");
  if (!to) return;
  const value = await askName(t(`Wartość pola ${nameOf(to)}`, `Value of ${nameOf(to)}`), "", t("Dalej", "Next"), false);
  if (value) await changeMeta({ to, value: yamlText(value) }, t(`Dopisanie pola ${nameOf(to)}`, `Add field ${nameOf(to)}`), t("Dopisz", "Add"));
}
async function propertiesPanel() {
  const { tab } = pane;
  if (!tab?.state) return [h("p", { class: "empty" }, t("Otwórz dokument, aby zobaczyć jego metadane.", "Open a document to see its metadata."))];
  const names = await metaIndex();
  return metaPanel({
    names,
    readonly: tab.readonly,
    text: () => textOf(tab),
    apply: (c) => c && tabs.includes(tab) && edit(tab, { changes: c }),
    redraw: () => void drawSide(),
    addMany: () => void insertField().catch(fail),
    menu: (e, name) => {
      e.preventDefault();
      contextMenu(e.clientX, e.clientY, [
        { label: t("Zmień nazwę we wszystkich plikach…", "Rename in all files…"), run: () => void renameField(name).catch(fail) },
        { label: t("Usuń ze wszystkich plików…", "Remove from all files…"), danger: true, run: () => void removeField(name).catch(fail) },
      ]);
    },
  });
}

// Zadania z całego folderu

let taskView: "open" | "due" | "all" = "open";
async function tickTask(x: Task, done: boolean) {
  const tab = tabs.find((y) => y.path === x.path && y.dirty && y.state);
  if (tab) {
    const l = x.line <= tab.state!.doc.lines ? tab.state!.doc.line(x.line) : null;
    const at = l ? /\[[ xX]\]/.exec(l.text)?.index : undefined;
    if (l && at !== undefined && l.text.includes(x.text)) edit(tab, { changes: { from: l.from + at + 1, to: l.from + at + 2, insert: done ? "x" : " " } });
  } else if (!(await api.taskToggle(x, done, settings.history))) toast(t("To zadanie zmieniło się w pliku.", "This task has changed in the file."), true);
  else await checkDisk();
  await drawSide();
}
async function tasksPanel() {
  if (!root) return [h("p", { class: "empty" }, t("Otwórz folder, aby zobaczyć zadania ze wszystkich plików.", "Open a folder to see tasks from all files.")), openFolderButton()];
  const unsaved = tabs.filter((x) => x.dirty && x.state && x.path?.startsWith(root + sepOf(root!)) && isMarkdown(x.path));
  const all = [
    ...(await api.tasks(root).catch((): Task[] => [])).filter((x) => !unsaved.some((y) => y.path === x.path)),
    ...unsaved.flatMap((x) => taskLines(x.state!.doc.iterLines()).map((y) => ({ ...y, path: x.path! }))),
  ];
  const now = today();
  const list = all.filter((x) => taskView === "all" || (!x.done && (taskView === "open" || x.due)));
  if (taskView === "due") list.sort((a, b) => a.due!.localeCompare(b.due!));
  const views: [typeof taskView, string][] = [["open", t("Otwarte", "Open")], ["due", t("Z terminem", "With a date")], ["all", t("Wszystkie", "All")]];
  const out: Node[] = [h("div", { class: "seg", role: "group", "aria-label": t("Zadania", "Tasks") }, ...views.map(([v, l]) => h("button", { type: "button", "aria-pressed": String(v === taskView), onclick: () => { taskView = v; void drawSide(); } }, l)))];
  let last = "";
  for (const x of list) {
    if (x.path !== last) out.push(h("div", { class: "hit-file", title: x.path }, relPath(root, x.path)));
    last = x.path;
    const box = h("input", { type: "checkbox", checked: x.done, "aria-label": x.text });
    box.onchange = () => void tickTask(x, box.checked).catch(fail);
    out.push(
      h("div", { class: `task${x.done ? " done" : ""}` }, box,
        h("button", { type: "button", onclick: () => void openFile(x.path, { line: x.line, col: 0, len: 0 }) }, x.text.replace(DUE, "").trim() || x.text),
        x.due ? h("i", { class: !x.done && x.due < now ? "count late" : "count", title: t("Termin", "Due") }, x.due) : null),
    );
  }
  if (!list.length) out.push(h("p", { class: "empty" }, taskView === "due" ? t("Dopisz termin:2026-05-01 albo 📅 2026-05-01 do zadania, a pojawi się tutaj.", "Add due:2026-05-01 or 📅 2026-05-01 to a task and it will appear here.") : t("Wpisz „- [ ] ” w dowolnym pliku, a zadanie pojawi się tutaj.", "Type “- [ ] ” in any file and the task will appear here.")));
  return out;
}

// Ulubione, graf i porządki

function toggleFavorite(path: string) {
  favorites = favorites.includes(path) ? favorites.filter((x) => x !== path) : [...favorites, path];
  shareSoon();
  void drawSide();
}
const needFolder = () => toast(t("Najpierw otwórz folder.", "Open a folder first."));
async function showGraph() {
  if (!root) return needFolder();
  if (document.querySelector("dialog")) return;
  const [g, m] = await Promise.all([api.graph(root), import("./graph")]);
  if (!g.files.length) return toast(t("W tym folderze nie ma plików Markdown.", "There are no Markdown files in this folder."));
  const path = await m.openGraph(g, pane.tab?.path ?? null);
  if (path) await openFile(path);
}
/** Plik zaszyfrowano lub odszyfrowano w innym oknie. */
async function converted(from: string, to: string) {
  const tab = tabs.find((x) => x.path === from);
  for (const x of [...closed, ...trail.list]) if (x.path === from) x.path = to;
  if (!tab) return;
  clearTimeout(tab.draftTimer);
  if (tab.dirty) {
    // Bez ścieżki automatyczny zapis nie odtworzy jawnego pliku, a tekst nie przepada.
    Object.assign(tab, { path: null, stamp: null, saved: null });
    drawAll();
    return toast(t(`„${tab.name}” zmieniono w innym oknie na „${baseName(to)}”. Tutaj został niezapisany tekst.`, `“${tab.name}” became “${baseName(to)}” in another window. Your unsaved text is still here.`), true);
  }
  await closeTab(tab, false);
}
async function cleanAttachments() {
  if (!root) return needFolder();
  if (document.querySelector("dialog")) return;
  const base = root;
  // Obraz może być wspomniany tylko w niezapisanym tekście, także w innym oknie.
  await persistAll();
  const r = await api.unusedFiles(base);
  for (const tab of tabs) if (tab.drafted && !tab.state && !isSecret(tab.path)) await loadTab(tab);
  const list = notMentioned(r.files, tabs.flatMap((x) => (x.state ? [textOf(x)] : [])));
  if (!list.length) return toast(t("Każdy załącznik jest używany.", "Every attachment is in use."));
  const chosen = await openUnused(base, list, r.unread);
  if (!chosen) return;
  const failed: string[] = [];
  for (const p of chosen) await api.trash(p).catch(() => failed.push(baseName(p)));
  if (failed.length) toast(`${t("Nie udało się przenieść", "Couldn’t move")}: ${failed.slice(0, 5).join(", ")}`, true);
  else toast(`${t("Przeniesione do kosza", "Moved to trash")}: ${chosen.length}`);
  void drawSide();
}
async function copyLink() {
  const { tab, view } = pane;
  if (!tab?.path || !view) return toast(t("Najpierw zapisz dokument.", "Save the document first."));
  const hash = anchorHere(view);
  if (!hash) return toast(t("Ustaw kursor w akapicie, do którego ma prowadzić link.", "Place the cursor in the paragraph to link to."));
  const link = `[[${stem(tab.path)}#${hash}]]`;
  await navigator.clipboard.writeText(link);
  toast(`${t("Skopiowano", "Copied")}: ${link}`);
}

// Rysunki

async function drawing() {
  const { view: v, tab } = pane;
  if (!v || !tab || pane.mode === "read" || v.state.readOnly || document.querySelector("dialog")) return;
  const l = v.state.doc.lineAt(v.state.selection.main.head);
  const at = v.state.selection.main.head - l.from;
  const pics = l.length > 2000 ? [] : [...l.text.matchAll(/!\[[^\]]*\]\(<?([^)\s>]+\.svg)[^)]*\)|!\[\[([^\]|]+\.svg)[^\]]*\]\]/gi)];
  const pic = pics.find((m) => at >= m.index && at <= m.index + m[0].length) ?? (pics.length === 1 ? pics[0] : undefined);
  const { openDrawing, readDrawing } = await import("./draw");
  for (const src of pic ? (pic[1] ? [pic[1]] : embedSources(pic[2].trim())) : []) {
    const path = localPath(src, tab.path);
    const old = path && (await imageBlob(path).then((b) => b.text(), () => null));
    if (!old) continue;
    const shapes = readDrawing(old);
    if (!shapes) return fail("drawing");
    const svg = await openDrawing(shapes);
    if (!svg) return v.focus();
    await api.saveDrawing(path, svg);
    forgetImages();
    redrawPictures();
    for (const p of panes) {
      p.drawn = null;
      p.view?.dispatch({ effects: setBib.of(p.view.state.field(bibField)) });
    }
    drawPreviews();
    return v.focus();
  }
  const svg = await openDrawing();
  if (!svg) return v.focus();
  const name = `${t("rysunek", "drawing")}-${new Date().toLocaleString("sv").replace(/\D/g, "")}.svg`;
  await addImages([new File([svg], name, { type: "image/svg+xml" })], v, v.state.selection.main.to);
  v.focus();
}

// Szyfrowanie

const newPassword = (name: string) =>
  askPassword(t(`Zaszyfruj „${name}”`, `Encrypt “${name}”`), t("Hasła nie da się odzyskać. Bez niego nikt nie otworzy tej notatki, także autor programu.", "The password can’t be recovered. Without it nobody can open this note, not even the app’s author."), t("Zaszyfruj", "Encrypt"), true);

async function toggleSecret() {
  const { tab } = pane;
  if (!tab?.state || document.querySelector("dialog")) return;
  if ((tab.dirty || !tab.path) && !(await save(tab))) return;
  while (tab.saving) await new Promise((go) => setTimeout(go, 30));
  const path = tab.path!;
  const on = !isSecret(path);
  const password = on
    ? await newPassword(tab.name)
    : await askPassword(t(`Zdejmij szyfrowanie z „${tab.name}”`, `Remove encryption from “${tab.name}”`), t("Powstanie zwykły plik Markdown, a zaszyfrowany trafi do kosza.", "This creates a plain Markdown file and moves the encrypted one to the trash."), t("Zdejmij szyfrowanie", "Remove encryption"));
  if (password === null || tab.dirty || tab.path !== path) return;
  // Zniknięcie pliku to tutaj nie błąd, więc nie wolno zamienić karty w niezapisany szkic.
  renaming = true;
  let next: Tab;
  // Okno zasłania edytor. Tekst wpisany w trakcie zginąłby albo wrócił na dysk bez szyfrowania.
  const wait = h("dialog", { class: "modal" }, h("p", { role: "status" }, on ? t("Szyfruję…", "Encrypting…") : t("Zdejmuję szyfrowanie…", "Removing encryption…")));
  wait.oncancel = (e) => e.preventDefault();
  // Drugie Esc zamyka okno mimo `preventDefault`, więc wraca ono na miejsce.
  wait.onclose = () => wait.isConnected && wait.showModal();
  document.body.append(wait);
  wait.showModal();
  try {
    const to = await api.convertSecret(path, password);
    for (const x of [...closed, ...trail.list]) if (x.path === path) x.path = to;
    recent = recent.map((x) => (x === path ? to : x));
    favorites = favorites.map((x) => (x === path ? to : x));
    shareSoon();
    next = makeTab({ path: to, name: baseName(to), cursor: headOf(tab), password: on ? password : null });
    tab.dirty = false;
    // Jawny szkic z czasu sprzed szyfrowania nie może zostać na dysku.
    await flushDraft(tab);
    await api.dropDraft(tab.id);
    await loadTab(next);
    tabs.splice(tabs.indexOf(tab), 1, next);
  } finally {
    clearTimeout(tab.draftTimer);
    renaming = false;
    wait.remove();
  }
  const p = paneOf(tab);
  if (p) {
    p.tab = null;
    await show(next, p);
  } else drawAll();
  forgetIndex();
  void drawSide();
  toast(
    on
      ? t("Zaszyfrowano. Zwykła wersja leży w koszu, więc go opróżnij. Kopie w git i w kopiach zapasowych zostały.", "Encrypted. The plain version is in the trash, so empty it. Copies in git and in backups remain.")
      : t("Zdjęto szyfrowanie", "Encryption removed"),
  );
}

async function addImages(list: File[], v: EditorView, pos?: number) {
  const tab = panes.find((p) => p.view === v)?.tab;
  if (!tab) return;
  if (!tab.path) {
    toast(t("Obraz trafi do folderu obok dokumentu, więc najpierw go zapisz.", "The image goes in a folder next to the document, so save it first."));
    if (!(await saveAs(tab))) return;
  }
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
  if (!links.length || paneOf(tab)?.view !== v) return;
  const r = v.state.selection.main;
  const from = pos ?? r.from;
  const insert = links.join("\n");
  v.dispatch({ changes: { from, to: pos == null ? r.to : from, insert }, selection: { anchor: from + insert.length }, userEvent: "input.paste" });
}

function jump(line: number, col = 0, len = 0, p = pane) {
  const v = p.view;
  if (!v || !p.tab) return;
  activate(p);
  if (p.mode === "read") setMode("live");
  mark();
  const l = v.state.doc.line(Math.min(line, v.state.doc.lines));
  const from = Math.min(l.from + col, l.to);
  v.dispatch({
    selection: { anchor: from, head: Math.min(from + len, l.to) },
    effects: EditorView.scrollIntoView(from, { y: len ? "center" : "start", yMargin: 24 }),
  });
  visit(p.tab, true);
  v.focus();
}

// Podgląd

const dark = () => document.documentElement.dataset.theme === "dark";

async function drawPreview(p = pane, force = false) {
  if (!p.tab?.state || (p.mode !== "split" && p.mode !== "read" && !force)) return;
  const { path, state: { doc } } = p.tab;
  if (p.drawn?.doc === doc && p.drawn.dark === dark()) return;
  if (doc.length > MAX_PREVIEW) {
    p.preview.replaceChildren(h("p", { class: "empty" }, t("Ten dokument jest za duży na podgląd. Edycja działa normalnie.", "This document is too large to preview. Editing works as usual.")));
    return;
  }
  const turn = ++p.rendering;
  try {
    await renderInto(p.preview, doc.toString(), path, { dark: dark(), copy: true, root, alive: () => turn === p.rendering });
    if (turn === p.rendering) p.drawn = { doc, dark: dark() };
  } catch (e) {
    fail(e);
  }
}
const drawPreviews = () => panes.map((p) => drawPreview(p).then(() => syncScroll(p)));

function syncScroll(p: Pane) {
  const { view: v, preview } = p;
  if (p.mode !== "split" || !v || p.drawn?.doc !== v.state.doc) return;
  if (p.anchors?.doc !== p.drawn.doc)
    p.anchors = {
      doc: p.drawn.doc,
      list: [...preview.children].flatMap((e): [number, HTMLElement][] => {
        const n = parseInt((e as HTMLElement).dataset.sourcepos ?? "");
        return n ? [[n, e as HTMLElement]] : [];
      }),
    };
  const { list } = p.anchors;
  const top = v.lineBlockAtHeight(v.scrollDOM.scrollTop);
  const line = v.state.doc.lineAt(top.from).number;
  const next = list.findIndex(([n]) => n > line);
  const i = next < 0 ? list.length - 1 : Math.max(next - 1, 0);
  const a = list[i];
  if (!a) return;
  const b = list[i + 1];
  const part = b ? Math.min(1, Math.max(0, (line - a[0]) / (b[0] - a[0]))) : 0;
  preview.scrollTop = a[1].offsetTop + part * ((b?.[1].offsetTop ?? a[1].offsetTop) - a[1].offsetTop) - 24;
}

const exportTo = (f: Target) => async () => {
  if (pane.tab?.state) await exportOne(f, textOf(pane.tab), pane.tab.name, pane.tab.path, root).catch(fail);
};

async function showHistory() {
  const tab = pane.tab;
  if (!tab?.state || document.querySelector("dialog")) return;
  if (!tab.path) return toast(t("Najpierw zapisz dokument.", "Save the document first."));
  if (isSecret(tab.path)) return toast(t("Zaszyfrowane notatki nie mają historii wersji, bo jej kopie byłyby jawne.", "Encrypted notes have no version history, because its copies would be readable."));
  const list = await api.versions(tab.path);
  if (!list.length)
    return toast(settings.history ? t("Pierwsza wersja powstanie przy zapisie.", "The first version is kept when you save.") : t("Historia wersji jest wyłączona w ustawieniach.", "Version history is turned off in Settings."));
  const { openVersions } = await import("./versions");
  const text = await openVersions(tab.path, tab.name, tab.state.doc, list);
  const v = paneOf(tab)?.view;
  if (text === null || !v) return;
  if (v.state.readOnly) return fail("readonly");
  v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: toDoc(text) }, selection: { anchor: 0 }, userEvent: "input" });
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
function fill(text: string, title: string) {
  const now = new Date();
  return fillTemplate(text, title, now.toLocaleDateString("sv"), now.toLocaleTimeString(getLang(), { hour: "2-digit", minute: "2-digit" }));
}
async function useTemplate(path: string) {
  const { text } = await api.open(path);
  let title = "";
  if (TITLE.test(text)) {
    title = (await askName(t("Tytuł dokumentu", "Document title"), stem(path), t("Utwórz", "Create"), false)) ?? "";
    if (!title) return;
  }
  newTab(fill(text, title).text, 0, false);
}
/** Treść nowego dokumentu z szablonu wybranego w ustawieniach. */
async function starter(title: string) {
  if (!settings.template) return { text: "", cursor: 0 };
  try {
    return fill((await api.open(joinPath(await api.userFolder("templates"), settings.template))).text, title);
  } catch (e) {
    toast(`${t("Szablon", "Template")} ${settings.template}: ${explain(e)}`, true);
    return { text: "", cursor: 0 };
  }
}
async function newDocument() {
  const s = await starter("");
  newTab(s.text, s.cursor);
}
/** Tworzy plik z szablonu nowego dokumentu. Zwraca miejsce kursora. */
async function createDoc(path: string) {
  const s = await starter(stem(path));
  await api.createFile(path);
  if (s.text) await api.save(path, s.text, LF, null);
  return s.cursor;
}

async function openDaily() {
  if (!root) return toast(t("Najpierw otwórz folder na notatki.", "Open a folder for your notes first."));
  const dir = joinPath(root, settings.daily);
  const path = joinPath(dir, `${today()}.md`);
  const there = tabs.some((x) => x.path === path) || (await api.listDir(dir).catch(() => [])).some((e) => e.path === path);
  if (there) return openFile(path);
  const cursor = await createDoc(path);
  files = null;
  await openFile(path, undefined, cursor);
  void drawSide();
}

async function importDocument() {
  const path = await importFile(root ?? (pane.tab?.path ? dirName(pane.tab.path) : null));
  if (!path) return;
  files = null;
  await openFile(path);
  void drawSide();
}
const mergeFolder = async () => (root ? exportMerged(root, (await index()).filter(isMarkdown)) : pickFolder());

async function saveTemplate() {
  if (!pane.tab?.state) return;
  const text = textOf(pane.tab);
  const name = await askName(t("Zapisz jako szablon", "Save as template"), stem(pane.tab.name), t("Zapisz", "Save"));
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
  if (!pane.view || !pane.tab || document.querySelector("dialog")) return;
  if (pane.mode === "read" || pane.view.state.readOnly) return toast(t("Przejdź do edycji, aby użyć AI.", "Switch to an editing view to use AI."));
  const v = pane.view;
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
  if (!pane.view || !pane.tab || pane.view.state.readOnly) return;
  const { doc } = pane.view.state;
  const m = moveSection([...doc.iterLines()], heads(pane.view.state), from, to);
  if (!m) return;
  pane.view.dispatch({ changes: { from: doc.line(m.first).from, to: doc.line(m.last).to, insert: toDoc(m.text) }, userEvent: "move" });
  const at = pane.view.state.doc.line(m.line).from;
  pane.view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }) });
  void drawSide();
}
function moveSibling(i: number, up: boolean) {
  const to = pane.view ? siblingTarget(heads(pane.view.state), i, up) : -1;
  if (to >= 0) moveTo(i, to);
  return to >= 0;
}
/** Zmienia nagłówek razem z linkami do niego. Własny dokument zmienia edytor, więc działa cofanie. */
async function renameHeading(i: number) {
  const { tab } = pane;
  if (!tab?.state || tab.readonly || document.querySelector("dialog")) return;
  const { doc } = tab.state;
  const head = heads(tab.state)[i];
  if (!head) return;
  const line = doc.line(head.line);
  const [a, b] = headingSpan(line.text);
  const old = line.text.slice(a, b);
  const text = await askName(t("Zmień nagłówek", "Rename heading"), old, t("Zmień", "Rename"), false);
  if (!text || text === old) return;
  // Po samym krzyżyku potrzebna jest spacja.
  const own = { from: line.from + a, to: line.from + b, insert: a && line.text[a - 1] === "#" ? ` ${text}` : text };
  const before = doc.toString();
  const what = { root, doc: tab.path ?? "", before, after: before.slice(0, own.from) + own.insert + before.slice(own.to) };
  const plan = await api.headingPlan(what);
  const changeOwn = () => {
    // Dokument mógł się zmienić na dysku, gdy okno czekało na odpowiedź.
    if (!tabs.includes(tab) || tab.state!.doc !== doc) throw new Error(t("Dokument zmienił się w międzyczasie. Spróbuj ponownie.", "The document changed in the meantime. Try again."));
    edit(tab, { changes: [own, ...plan.own.filter((e) => e.to < own.from || e.from > own.to)], userEvent: "input" });
    void drawSide();
  };
  if (!plan.others.length) {
    changeOwn();
    if (plan.own.length) toast(`${t("Poprawione linki", "Fixed links")}: ${plan.own.length}`);
    return;
  }
  await changeFiles({
    title: t(`Linki do „${head.text}”`, `Links to “${head.text}”`),
    action: (n) => `${t("Zmień nagłówek i linki", "Rename heading and links")} (${n})`,
    none: () => {
      changeOwn();
      toast(t("Nagłówek zmieniony. Linki w niezapisanych plikach zostały bez zmian.", "Heading renamed. Links in unsaved files were left as they were."));
    },
    plan: async () => plan.others,
    async apply(files) {
      const dirty = tab.dirty;
      changeOwn();
      // Linki w innych plikach mają prowadzić do nagłówka, który jest już na dysku.
      if (!dirty && !(await save(tab, true))) return { files: 0, changes: 0, failed: files };
      return api.headingApply(files, what, settings.history);
    },
  });
}
const sectionAt = (s: EditorState) => {
  const line = s.doc.lineAt(s.selection.main.head).number;
  return heads(s).findLastIndex((x) => x.line <= line);
};
const noSection = () => toast(t("Ustaw kursor w rozdziale.", "Place the cursor in a section."));
const moveCurrent = (up: boolean) =>
  ed((v) => {
    const i = sectionAt(v.state);
    if (i < 0) noSection();
    else moveSibling(i, up);
  });

// Okna

const newWindow = (list: string[] = []) => api.openWindow(list).catch(fail);
async function detach(tab: Tab) {
  if ((tab.dirty || !tab.path) && !(await save(tab))) return;
  await newWindow([tab.path!]);
  await closeTab(tab, false);
}

/** Bibliografia dla widoku na żywo i podpowiedzi. */
async function refreshBib(p = pane) {
  const { tab } = p;
  if (!tab?.path || !tab.state || !p.view) return;
  const turn = ++p.bibTurn;
  const bib = await loadBib(tab.path, tab.state.sliceDoc(0, 20_000));
  if (turn === p.bibTurn && tab === p.tab && p.view && p.view.state.field(bibField) !== bib) p.view.dispatch({ effects: setBib.of(bib) });
}

let grammarDown = false;
async function grammar(manual: boolean) {
  if (!pane.view || !pane.tab || pane.mode === "read") return;
  if (pane.view.state.doc.length > MAX_GRAMMAR) {
    if (manual) toast(t("Dokument jest za długi, aby sprawdzić go w całości.", "The document is too long to check at once."), true);
    return;
  }
  try {
    const n = await checkGrammar(pane.view, settings.grammarPort);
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
  if (!pane.view || !pane.tab || pane.mode === "read" || pane.view.state.readOnly) return;
  const v = pane.view;
  const { doc, selection } = v.state;
  const r = selection.main;
  const from = r.empty ? 0 : r.from;
  const to = r.empty ? doc.length : r.to;
  const text = doc.sliceString(from, to);
  try {
    const out = await api.runPlugin(file, id, { text, whole: r.empty, lang: settings.lang });
    if (v.state.doc !== doc || !panes.some((p) => p.view === v)) return toast(t("Tekst zmienił się w trakcie. Uruchom wtyczkę ponownie.", "The text changed meanwhile. Run the plugin again."), true);
    if (out === text) return toast(t("Wtyczka niczego nie zmieniła", "The plugin changed nothing"));
    v.dispatch({ changes: { from, to, insert: toDoc(out) }, userEvent: "input", scrollIntoView: true });
    v.focus();
  } catch (e) {
    toast(`${file}: ${e === "timeout" ? t("przekroczony limit 3 sekund", "exceeded the 3-second limit") : e}`, true);
  }
}
const showFolder = (kind: Parameters<typeof api.userFolder>[0]) => async () => openPath(await api.userFolder(kind)).catch(fail);
const showPlugins = showFolder("plugins");

const startShow = async () => {
  if (pane.tab?.state && !document.querySelector("dialog")) await present(textOf(pane.tab), pane.tab.path, dark(), root).catch(fail);
};

async function print() {
  if (!pane.tab) return;
  await drawPreview(pane, true);
  await api.print().catch(fail);
}

async function copyHtml() {
  if (!pane.view) return;
  const r = pane.view.state.selection.main;
  const text = r.empty ? pane.view.state.doc.toString() : pane.view.state.sliceDoc(r.from, r.to);
  const path = pane.tab?.path ?? null;
  const host = h("div");
  const html = renderInto(host, text, path, { dark: false, embed: true, root }).then(() => {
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
  if (!pane.view || !pane.tab || pane.mode === "read") return;
  c(pane.view);
  pane.view.focus();
};
const tableCmd = (op: TableOp, pl: string, en: string, key?: string): Cmd => ({
  id: `table.${op}`, pl: `Tabela: ${pl}`, en: `Table: ${en}`, key,
  run: ed((v) => table(op)(v) || toast(t("Ustaw kursor w tabeli.", "Place the cursor in a table."))),
});
const nextTab = (d: number) => {
  // Karta z drugiego panelu jest już widoczna, więc przełączanie ją omija.
  const list = tabs.filter((x) => x === pane.tab || !paneOf(x));
  if (pane.tab && list.length > 1) void show(list[(list.indexOf(pane.tab) + d + list.length) % list.length]);
};

const commands: Cmd[] = [
  { id: "file.new", pl: "Nowy dokument", en: "New document", key: "Mod-N", run: newDocument },
  { id: "daily", pl: "Notatka na dziś", en: "Today’s note", run: () => openDaily().catch(fail) },
  { id: "template.new", pl: "Nowy z szablonu…", en: "New from template…", key: "Mod-Alt-N", run: () => newFromTemplate().catch(fail) },
  { id: "template.save", pl: "Zapisz jako szablon…", en: "Save as template…", run: () => saveTemplate().catch(fail) },
  { id: "template.folder", pl: "Folder szablonów", en: "Templates folder", run: showFolder("templates") },
  { id: "window.new", pl: "Nowe okno", en: "New window", key: "Mod-Shift-N", run: () => newWindow() },
  { id: "window.detach", pl: "Przenieś kartę do nowego okna", en: "Move tab to new window", run: () => pane.tab && detach(pane.tab).catch(fail) },
  { id: "file.open", pl: "Otwórz plik…", en: "Open file…", key: "Mod-O", run: pickFiles },
  { id: "folder.open", pl: "Otwórz folder…", en: "Open folder…", key: "Mod-Shift-O", run: pickFolder },
  { id: "file.import", pl: "Importuj dokument…", en: "Import document…", run: () => importDocument().catch(fail) },
  { id: "folder.close", pl: "Zamknij folder", en: "Close folder", run: () => setRoot(null) },
  { id: "file.save", pl: "Zapisz", en: "Save", key: "Mod-S", run: () => save() },
  { id: "file.saveAs", pl: "Zapisz jako…", en: "Save as…", key: "Mod-Shift-S", run: () => saveAs() },
  { id: "file.close", pl: "Zamknij kartę", en: "Close tab", key: "Mod-W", run: () => pane.tab && closeTab(pane.tab) },
  { id: "tab.reopen", pl: "Otwórz ponownie zamkniętą kartę", en: "Reopen closed tab", key: "Mod-Shift-T", run: reopen },
  { id: "file.reveal", pl: "Pokaż w folderze", en: "Reveal in folder", run: () => pane.tab?.path && revealItemInDir(pane.tab.path).catch(fail) },
  { id: "tab.next", pl: "Następna karta", en: "Next tab", key: mac ? "Ctrl-Tab" : "Mod-Tab", run: () => nextTab(1) },
  { id: "tab.prev", pl: "Poprzednia karta", en: "Previous tab", key: mac ? "Ctrl-Shift-Tab" : "Mod-Shift-Tab", run: () => nextTab(-1) },
  // Na Linuksie Ctrl+Alt+strzałka zwykle przełącza pulpity, więc zostaje samo Alt.
  { id: "nav.back", pl: "Wstecz", en: "Back", key: linux ? "Alt-ArrowLeft" : "Mod-Alt-ArrowLeft", run: () => travel(-1) },
  { id: "nav.forward", pl: "Dalej", en: "Forward", key: linux ? "Alt-ArrowRight" : "Mod-Alt-ArrowRight", run: () => travel(1) },
  { id: "palette.files", pl: "Przejdź do pliku…", en: "Go to file…", key: "Mod-P", run: () => palette("") },
  { id: "palette", pl: "Paleta poleceń…", en: "Command palette…", key: "Mod-Shift-P", run: () => palette("> ") },
  { id: "find", pl: "Znajdź i zamień w dokumencie", en: "Find and replace in document", key: "Mod-F", run: () => { if (pane.mode === "read") setMode("live"); if (pane.view && pane.tab) openSearchPanel(pane.view); } },
  { id: "find.folder", pl: "Szukaj w folderze", en: "Search in folder", key: "Mod-Shift-F", run: () => openPanel("search") },
  { id: "panel.files", pl: "Panel: pliki", en: "Panel: files", key: "Mod-Shift-E", run: () => openPanel("files") },
  { id: "panel.outline", pl: "Panel: konspekt", en: "Panel: outline", key: "Mod-Shift-L", run: () => openPanel("outline") },
  { id: "panel.tags", pl: "Panel: tagi", en: "Panel: tags", run: () => openPanel("tags") },
  { id: "panel.links", pl: "Panel: linki zwrotne", en: "Panel: backlinks", run: () => openPanel("links") },
  { id: "panel.tasks", pl: "Panel: zadania", en: "Panel: tasks", run: () => openPanel("tasks") },
  { id: "panel.meta", pl: "Panel: metadane", en: "Panel: metadata", run: () => openPanel("meta") },
  { id: "graph", pl: "Graf powiązań…", en: "Link graph…", run: () => showGraph().catch(fail) },
  { id: "draw", pl: "Rysunek: wstaw lub popraw…", en: "Drawing: insert or edit…", run: () => drawing().catch(fail) },
  { id: "block.link", pl: "Kopiuj link do akapitu", en: "Copy link to paragraph", run: () => copyLink().catch(fail) },
  { id: "favorite", pl: "Dodaj do ulubionych lub usuń z nich", en: "Add to or remove from favorites", run: () => pane.tab?.path && toggleFavorite(pane.tab.path) },
  { id: "meta.add", pl: "Metadane: dopisz pole do wielu plików…", en: "Metadata: add a field to many files…", run: () => (root ? insertField().catch(fail) : needFolder()) },
  { id: "unused", pl: "Nieużywane załączniki…", en: "Unused attachments…", run: () => cleanAttachments().catch(fail) },
  { id: "secret", pl: "Zaszyfruj notatkę lub zdejmij szyfrowanie…", en: "Encrypt note or remove encryption…", run: () => toggleSecret().catch(fail) },
  { id: "view.sidebar", pl: "Pokaż lub ukryj panel boczny", en: "Toggle sidebar", key: "Mod-\\", run: () => { sidebar = !sidebar; drawAll(); saveSession(); } },
  { id: "pane.split", pl: "Podziel okno lub złącz panele", en: "Split window or join panes", key: "Mod-Shift-B", run: splitWindow },
  { id: "pane.other", pl: "Przejdź do drugiego panelu", en: "Go to other pane", key: "F6", run: () => { const p = otherPane(); if (p) focusPane(p); } },
  { id: "view.live", pl: "Widok: na żywo", en: "View: live", key: "Mod-Alt-1", run: () => setMode("live") },
  { id: "view.source", pl: "Widok: źródło", en: "View: source", key: "Mod-Alt-2", run: () => setMode("source") },
  { id: "view.split", pl: "Widok: podział", en: "View: split", key: "Mod-Alt-3", run: () => setMode("split") },
  { id: "view.read", pl: "Widok: czytanie", en: "View: reading", key: "Mod-Alt-4", run: () => setMode("read") },
  { id: "view.focus", pl: "Tryb skupienia", en: "Focus mode", key: "Mod-Shift-D", run: () => { focus = !focus; relook(); drawAll(); } },
  { id: "view.theme", pl: "Przełącz jasny i ciemny motyw", en: "Toggle light and dark theme", run: () => change({ theme: dark() ? "light" : "dark" }) },
  { id: "fold.all", pl: "Zwiń wszystkie sekcje", en: "Fold all sections", run: ed(foldAll) },
  { id: "fold.none", pl: "Rozwiń wszystkie sekcje", en: "Unfold all sections", run: ed(unfoldAll) },
  { id: "section.up", pl: "Przenieś rozdział wyżej", en: "Move section up", key: "Mod-Alt-Shift-ArrowUp", run: moveCurrent(true) },
  { id: "section.down", pl: "Przenieś rozdział niżej", en: "Move section down", key: "Mod-Alt-Shift-ArrowDown", run: moveCurrent(false) },
  {
    id: "section.rename",
    pl: "Zmień nagłówek i linki do niego…",
    en: "Rename heading and its links…",
    run: ed((v) => {
      const i = sectionAt(v.state);
      if (i < 0) noSection();
      else void renameHeading(i).catch(fail);
    }),
  },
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
  { id: "toc", pl: "Wstaw spis treści", en: "Insert table of contents", run: ed((v) => insertBlock(v, "[toc]")) },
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
  { id: "export.merged", pl: "Eksportuj folder jako jeden dokument…", en: "Export folder as one document…", run: () => mergeFolder().catch(fail) },
  { id: "export.user", pl: "Folder eksportu (wzorce i style)", en: "Export folder (templates and styles)", run: showFolder("export") },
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
  else if (pane.mode === "read" || pane.preview.contains(a)) getSelection()?.selectAllChildren(pane.preview);
  else if (pane.view) selectAll(pane.view);
}

const palette = (start: string) => {
  if (document.querySelector("dialog")) return;
  void loadPlugins();
  void openPalette(
    start,
    async () => {
      const list = [...new Set([...recent, ...(await index())])];
      return [
        ...list.map((p): Item => ({ label: baseName(p), hint: relPath(root, dirName(p)), search: relPath(root, p), run: () => void openFile(p) })),
        ...(await aliasIndex()).map(([a, p]): Item => ({ label: a, hint: `→ ${baseName(p)}`, run: () => void openFile(p) })),
      ];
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
    const field = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    if (field && /^(fmt|table|edit\.copy)/.test(c.id)) return;
    e.preventDefault();
    e.stopPropagation();
    void c.run();
  },
  true,
);

// Rysowanie

function setMode(m: Mode) {
  pane.mode = m;
  relook();
  drawAll();
  if (m === "read") pane.preview.focus();
  else pane.view?.focus();
  saveSession();
}

function drawTabs() {
  for (const p of panes) {
    p.name.textContent = `${p.tab?.name ?? ""}${p.tab?.dirty ? " •" : ""}`;
    p.el.setAttribute("aria-label", p.tab?.name ?? "");
    p.close.title = t("Zamknij panel", "Close pane");
    p.close.setAttribute("aria-label", p.close.title);
  }
  tabBar.setAttribute("aria-label", t("Otwarte dokumenty", "Open documents"));
  tabBar.replaceChildren(
    ...tabs.map((tab) => {
      const on = tab === pane.tab;
      const e = h(
        "div",
        { class: `tab${on ? " on" : paneOf(tab) ? " beside" : ""}${tab.dirty ? " dirty" : ""}`, title: tab.path ?? tab.name },
        h(
          "button",
          {
            class: "tab-name", type: "button", role: "tab", "aria-selected": String(on), tabindex: on ? "0" : "-1",
            "aria-label": tab.dirty ? `${tab.name}, ${t("niezapisany", "unsaved")}` : null,
            onclick: () => tab !== pane.tab && show(tab),
            onauxclick: (e: MouseEvent) => e.button === 1 && closeTab(tab),
            oncontextmenu: (e: MouseEvent) => {
              e.preventDefault();
              contextMenu(e.clientX, e.clientY, [
                ...(on ? [] : [{ label: t("Otwórz obok", "Open to the side"), run: () => void openBeside(tab).catch(fail) }]),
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
  ["tasks", "task", "Zadania", "Tasks"],
  ["meta", "meta", "Metadane", "Metadata"],
];
function openPanel(p: Panel) {
  panel = p;
  sidebar = true;
  drawAll(p === "search");
}

const sideBody = h("div", { class: "side-body" });
let sideTurn = 0;
async function drawSide(grab = false) {
  const turn = ++sideTurn;
  if (!sidebar || focus) return;
  side.setAttribute("aria-label", t("Panel boczny", "Sidebar"));
  const nav = h(
    "nav",
    { class: "side-nav" },
    ...PANELS.map(([id, ic, pl, en]) => {
      const b = iconButton(ic, t(pl, en), () => openPanel(id));
      b.setAttribute("aria-pressed", String(id === panel));
      return b;
    }),
  );
  // Panel zostaje na miejscu, bo odłączony choć na chwilę straciłby fokus.
  if (sideBody.parentElement === side) side.firstElementChild!.replaceWith(nav);
  else side.replaceChildren(nav, sideBody);
  const top = sideBody.scrollTop;
  const typed = (document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement) && sideBody.contains(document.activeElement) ? document.activeElement.ariaLabel : null;
  const kids = await { files: treePanel, outline: outlinePanel, search: searchPanel, tags: tagsPanel, links: linksPanel, tasks: tasksPanel, meta: propertiesPanel }[panel]();
  if (turn !== sideTurn) return;
  const row = panel === "outline" ? [...sideBody.children].indexOf(document.activeElement!) : -1;
  sideBody.replaceChildren(...kids);
  sideBody.scrollTop = top;
  const inputs = [...sideBody.querySelectorAll<HTMLElement>("input, textarea")];
  const to = grab ? inputs[0] : typed ? inputs.find((x) => x.ariaLabel === typed) : null;
  to?.focus();
  // Konspekt odświeża się po każdej zmianie tekstu i nie może zabierać fokusu klawiaturze.
  if (row >= 0) (sideBody.children[row] as HTMLElement | undefined)?.focus();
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

const titles = new Map<string, { modified: number; title: string }>();
/** Tytuły dokumentów z folderu. Plik czytamy ponownie dopiero po zmianie. */
async function loadTitles(list: Entry[]) {
  const ask = list.filter((e) => !e.dir && (!e.modified || titles.get(e.path)?.modified !== e.modified));
  if (!ask.length) return;
  const found = await api.titles(ask.map((e) => e.path)).catch((): Record<string, string> => ({}));
  for (const e of ask) titles.set(e.path, { modified: e.modified, title: found[e.path] ?? "" });
}

function treeMenu(b: DOMRect) {
  const set = (p: Partial<Settings>) => () => {
    change(p, true);
    void drawSide();
  };
  const { sort, sortDesc } = settings;
  contextMenu(b.left, b.bottom + 2, [
    { label: t("Według nazwy", "By name"), checked: sort === "name", run: set({ sort: "name", sortDesc: false }) },
    // Przy datach zwykle chodzi o najnowsze pliki.
    { label: t("Według daty zmiany", "By date modified"), checked: sort === "modified", run: set({ sort: "modified", sortDesc: true }) },
    { label: t("Według daty utworzenia", "By date created"), checked: sort === "created", run: set({ sort: "created", sortDesc: true }) },
    null,
    { label: t("Rosnąco", "Ascending"), checked: !sortDesc, run: set({ sortDesc: false }) },
    { label: t("Malejąco", "Descending"), checked: sortDesc, run: set({ sortDesc: true }) },
    null,
    { label: t("Tytuły zamiast nazw plików", "Titles instead of file names"), checked: settings.titles, run: set({ titles: !settings.titles }) },
    { label: t("Pokaż ukryte", "Show hidden"), checked: settings.hidden, run: set({ hidden: !settings.hidden }) },
  ]);
}

async function treePanel() {
  if (!root) return [h("p", { class: "empty" }, t("Otwórz folder z plikami Markdown, a zobaczysz go tutaj.", "Open a folder of Markdown files to see it here.")), openFolderButton()];
  const base = root;
  const level = async (dir: string, depth: number): Promise<Node[]> => {
    const all = await api.listDir(dir, settings.hidden).catch(() => [] as Entry[]);
    if (settings.titles) await loadTitles(all);
    const name = (e: Entry) => (e.dir ? e.name : (settings.titles && titles.get(e.path)?.title) || e.name.replace(/\.md(?:\.age)?$/i, ""));
    const list = sortEntries(all, settings.sort, settings.sortDesc, name);
    const rows = await Promise.all(
      list.map(async (e) => {
        const isOpen = expanded.has(e.path);
        const row = h(
          "button",
          {
            type: "button", class: `row${e.path === pane.tab?.path ? " on" : ""}`, title: e.name,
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
                ...(e.dir ? [] : [{ label: t("Otwórz obok", "Open to the side"), run: () => void openPathBeside(e.path).catch(fail) }]),
                ...(e.dir ? [] : [{ label: t("Otwórz w nowym oknie", "Open in new window"), run: () => void newWindow([e.path]) }]),
                ...(e.dir ? [] : [{ label: t("Ulubiony", "Favorite"), checked: favorites.includes(e.path), run: () => toggleFavorite(e.path) }]),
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
          icon(e.dir ? "chevron" : isSecret(e.path) ? "lock" : "doc"),
          h("span", {}, name(e)),
          gitBadge(e),
        );
        return [row, ...(e.dir && isOpen ? await level(e.path, depth + 1) : [])];
      }),
    );
    return rows.flat();
  };
  const rows = await level(base, 0);
  const liked = favorites.filter((p) => p.startsWith(base + sepOf(base)));
  return [
    ...liked.map((p) =>
      h("button", { type: "button", class: `row fav${p === pane.tab?.path ? " on" : ""}`, title: relPath(base, p), onclick: () => void openFile(p), oncontextmenu: (e: MouseEvent) => {
        e.preventDefault();
        contextMenu(e.clientX, e.clientY, [{ label: t("Usuń z ulubionych", "Remove from favorites"), run: () => toggleFavorite(p) }]);
      } }, icon("star"), h("span", {}, baseName(p).replace(/\.md(?:\.age)?$/i, ""))),
    ),
    h(
      "div",
      { class: "side-title" },
      h("strong", { title: base }, baseName(base), git?.branch ? h("small", { title: t("Gałąź git", "Git branch") }, git.branch) : null),
      git && Object.keys(git.files).length ? iconButton("check", label(byId.get("git.commit")!), () => run("git.commit")) : null,
      iconButton("plus", t("Nowy plik", "New file"), () => void createIn(base, false)),
      iconButton("folder", t("Nowy folder", "New folder"), () => void createIn(base, true)),
      iconButton("sort", t("Sortowanie i widok", "Sorting and view"), (e) => treeMenu((e.currentTarget as HTMLElement).getBoundingClientRect())),
    ),
    ...rows,
    ...(rows.length ? [] : [h("p", { class: "empty" }, t("W tym folderze nie ma plików Markdown.", "There are no Markdown files in this folder."))]),
  ];
}

async function outlinePanel() {
  const s = pane.tab?.state;
  const list = s ? heads(s) : [];
  if (!list.length) return [h("p", { class: "empty" }, t("Dodaj nagłówek, a pojawi się tutaj.", "Add a heading and it will appear here."))];
  const min = Math.min(...list.map((x) => x.level));
  const nums = settings.numbered ? headingNumbers(list.map((x) => x.level)) : [];
  const rows = list.slice(0, 3000).map((x, i) => {
    const b = h("button", { type: "button", class: "row outline-row", title: x.text, style: `padding-inline-start:${12 + (x.level - min) * 13}px` }, h("span", {}, [nums[i], x.text || "—"].filter(Boolean).join(" ")));
    b.onclick = () => b.dataset.moved || jump(x.line);
    b.oncontextmenu = (e) => {
      e.preventDefault();
      contextMenu(e.clientX, e.clientY, [{ label: t("Zmień nagłówek…", "Rename heading…"), run: () => void renameHeading(i).catch(fail) }]);
    };
    b.onkeydown = (e) => {
      if (e.key === "F2") {
        e.preventDefault();
        return void renameHeading(i).catch(fail);
      }
      if (!e.altKey || !/^Arrow(Up|Down)$/.test(e.key)) return;
      e.preventDefault();
      if (moveSibling(i, e.key === "ArrowUp"))
        void drawSide().then(() => {
          const at = heads(pane.view!.state).findIndex((y) => y.line === pane.view!.state.doc.lineAt(pane.view!.state.selection.main.head).number);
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
  if (down.button || pane.mode === "read" || pane.view?.state.readOnly) return;
  const doc = pane.view?.state.doc;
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
    if (moving && e.type === "pointerup" && pane.view?.state.doc === doc) moveTo(from, to);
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
    const menu = (e: MouseEvent) => {
      e.preventDefault();
      contextMenu(e.clientX, e.clientY, [
        { label: t("Zmień nazwę…", "Rename…"), run: () => void changeTag(x.name, false).catch(fail) },
        { label: t("Usuń tag…", "Remove tag…"), danger: true, run: () => void changeTag(x.name, true).catch(fail) },
      ]);
    };
    return h("button", { type: "button", class: "row", title: `#${x.name}`, style: `padding-inline-start:${10 + depth * 14}px`, onclick: () => showTag(x.name), oncontextmenu: menu }, h("span", {}, depth ? x.name.split("/").pop()! : `#${x.name}`), h("i", { class: "count" }, String(x.files)));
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

const query = { text: "", case: false, regex: false, replace: false, to: "" };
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

const replaceError = (e: unknown) => (query.regex ? toast(`${t("Niepoprawne wyrażenie regularne", "Invalid regular expression")}: ${e}`, true) : fail(e));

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
  const to = h("input", { type: "text", value: query.to, placeholder: t("Zamień na", "Replace with"), "aria-label": t("Zamień na", "Replace with"), spellcheck: "false" });
  to.oninput = () => (query.to = to.value);
  const go = async () => void (await replaceInFolder());
  to.onkeydown = (e) => e.key === "Enter" && void go().catch(replaceError);
  const row = h("div", { class: "search-row", hidden: !query.replace }, to, h("button", { type: "button", class: "small", onclick: () => void go().catch(replaceError) }, t("Podgląd…", "Preview…")));
  const more = iconButton("chevron", t("Zamień w folderze", "Replace in folder"), () => {
    query.replace = !query.replace;
    row.hidden = !query.replace;
    more.setAttribute("aria-expanded", String(query.replace));
    if (query.replace) to.focus();
  }, "more");
  more.setAttribute("aria-expanded", String(query.replace));
  void runSearch();
  return [h("div", { class: "search-row" }, more, input, flag("case", "Aa", t("Wielkość liter", "Match case")), flag("regex", ".*", t("Wyrażenie regularne", "Regular expression"))), row, results];
}

async function linksPanel() {
  if (!root || !pane.tab?.path) return [h("p", { class: "empty" }, t("Otwórz folder i dokument, aby zobaczyć, które pliki do niego linkują.", "Open a folder and a document to see which files link to it."))];
  const base = root;
  const { path } = pane.tab;
  const [hits, loose] = await Promise.all([api.backlinks(base, path).catch(() => []), api.mentions(base, path).catch(() => [])]);
  const title = t(`Linki do „${stem(path)}”`, `Links to “${stem(path)}”`);
  const link = () =>
    changeFiles({
      title,
      action: (n) => `${t("Zamień na linki", "Turn into links")} (${n})`,
      plan: () => api.mentionPlan(base, path),
      apply: (f) => api.mentionApply(base, path, f, settings.history),
    });
  const more = loose.length
    ? [
        h("div", { class: "side-title side-part" }, h("strong", {}, `${t("Wzmianki bez linku", "Unlinked mentions")} (${loose.length})`)),
        h("button", { type: "button", class: "wide", onclick: () => void link().catch(fail) }, t("Zamień na linki…", "Turn into links…")),
        ...hitList(loose),
      ]
    : [];
  return [...linked(hits, path), ...more];
}
function linked(hits: Hit[], path: string) {
  return hits.length ? hitList(hits) : [h("p", { class: "empty" }, t(`Żaden plik nie linkuje do „${stem(path)}”. Wpisz [[ w innym pliku, aby dodać link.`, `No file links to “${stem(path)}”. Type [[ in another file to add a link.`))];
}

function drawModes() {
  const all: [Mode, string][] = [["live", t("Na żywo", "Live")], ["source", t("Źródło", "Source")], ["split", t("Podział", "Split")], ["read", t("Czytanie", "Reading")]];
  modes.setAttribute("aria-label", t("Widok", "View"));
  modes.hidden = !pane.tab;
  modes.replaceChildren(...all.map(([m, l]) => h("button", { type: "button", "aria-pressed": String(m === pane.mode), title: showCombo(keyOf(byId.get(`view.${m}`)!)), onclick: () => setMode(m) }, l)));
}

const ENC = { utf8: "UTF-8", utf8bom: "UTF-8 BOM", utf16le: "UTF-16 LE", utf16be: "UTF-16 BE", windows1250: "Windows-1250" };
const drawStatus = debounce(120, () => {
  const s = pane.tab?.state;
  if (!s || !pane.tab) return statusLeft.replaceChildren();
  const r = s.selection.main;
  const l = s.doc.lineAt(r.head);
  const parts = [`${t("w.", "Ln")} ${l.number}, ${t("kol.", "Col")} ${r.head - l.from + 1}`];
  if (s.doc.length < 5_000_000) {
    const { words, chars } = countWords(r.empty ? s.doc.iterLines() : [s.sliceDoc(r.from, r.to)]);
    parts.push(plural(words, "słowo", "słowa", "słów", ["word", "words"]));
    if (r.empty) parts.push(`${Math.max(1, Math.round(words / 220))} min`);
    else parts.push(plural(chars, "znak", "znaki", "znaków", ["character", "characters"]));
  } else parts.push(`${(s.doc.length / 1e6).toFixed(1)} MB`);
  parts.push(ENC[pane.tab.format.encoding], { lf: "LF", crlf: "CRLF", mixed: t("mieszane końce linii", "mixed line endings") }[pane.tab.format.eol]);
  if (isSecret(pane.tab.path)) parts.push(t("zaszyfrowany", "encrypted"));
  if (pane.tab.readonly) parts.push(t("tylko do odczytu", "read-only"));
  const n = settings.goal ? wordsToday() : 0;
  const goal = settings.goal
    ? h("span", { class: n >= settings.goal ? "goal done" : "goal", title: t("Przyrost słów w tym dniu", "Words added today") }, `${t("dziś", "today")} ${n} / ${settings.goal}`)
    : "";
  statusLeft.replaceChildren(...parts.map((p) => h("span", {}, p)), goal);
});

function drawBubble(v: EditorView) {
  const r = v.state.selection.main;
  if (r.empty || pane.mode === "read" || !v.hasFocus || v.state.readOnly) {
    bubble.hidden = true;
    return;
  }
  v.requestMeasure({
    key: "bubble",
    // Pomiar przychodzi później: panel mógł już dostać inny, krótszy dokument.
    read: () => (v.state.selection.main.eq(r) && r.to <= v.state.doc.length ? { a: v.coordsAtPos(r.from), b: v.coordsAtPos(r.to), host: main.getBoundingClientRect() } : { a: null, b: null, host: main.getBoundingClientRect() }),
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
  welcome.hidden = !!pane.tab;
  if (pane.tab) return;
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

let title = "";
function drawAll(grab = false) {
  const now = pane.tab ? `${pane.tab.name} – mdCraft` : "mdCraft";
  if (now !== title) void getCurrentWindow().setTitle((title = now));
  for (const p of panes) {
    p.el.dataset.mode = p.tab ? p.mode : "none";
    p.el.classList.toggle("active", p === pane);
  }
  document.body.classList.toggle("two", panes.length > 1);
  document.body.classList.toggle("no-side", !sidebar || focus);
  document.body.classList.toggle("focused", focus);
  drawTabs();
  drawModes();
  drawStatus();
  drawWelcome();
  void drawSide(grab);
  drawPreviews();
}

const refreshSoon = debounce(220, () => {
  drawPreviews();
  for (const p of panes) void refreshBib(p);
  grammarSoon();
  // Pole, w którym ktoś właśnie pisze, nie może zniknąć mu spod kursora.
  if (panel === "outline" || (panel === "meta" && !sideBody.contains(document.activeElement))) void drawSide();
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
  for (const p of panes) p.drawn = null;
  d.dataset.theme = settings.theme === "system" ? (media.matches ? "dark" : "light") : settings.theme;
  d.dataset.font = settings.font;
  d.style.setProperty("--text-size", `${settings.size}px`);
  d.style.setProperty("--text-width", `${settings.width}ch`);
  void getCurrentWindow().setTheme(settings.theme === "system" ? null : settings.theme).catch(() => {});
  document.head.append(themeStyle); // po stylach wczytanych później
  await loadStyle();
  if (settings.vim) await loadVim();
  relook();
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
  if ("grammar" in p && pane.view) {
    if (p.grammar) void grammar(true);
    else for (const x of panes) if (x.view) clearGrammar(x.view);
  }
}

async function openSettings() {
  if (document.querySelector("dialog")) return;
  const [, themes, templates, styles] = await Promise.all([
    loadPlugins(),
    api.themes().catch(() => [] as string[]),
    api.userFolder("templates").then(async (d) => (await api.listFiles(d)).filter(isMarkdown).map((p) => relPath(d, p))).catch(() => [] as string[]),
    api.citationStyles().catch(() => [] as { id: string; name: string }[]),
  ]);
  // Wybrany plik mógł zniknąć z folderu. Lista ma pokazać prawdziwe ustawienie.
  if (settings.template && !templates.includes(settings.template)) templates.push(settings.template);
  if (settings.csl && !styles.some((x) => x.id === settings.csl)) styles.push({ id: settings.csl, name: settings.csl });
  void dialog<void>(
    (done) => {
      const body = h("div", { class: "settings-body" });
      const title = h("h2");
      const close = h("button", { type: "button", class: "primary", onclick: () => done(null) });
      const draw = () => {
        const y = body.scrollTop;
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
        const check = (k: "spellcheck" | "vim" | "autosave" | "remoteImages" | "autoUpdate" | "numbered" | "grammar" | "history" | "sortDesc" | "titles" | "hidden" | "smart") => {
          const c = h("input", { type: "checkbox", checked: settings[k] });
          c.onchange = () => change({ [k]: c.checked });
          return c;
        };
        const range = (k: "size" | "width", min: number, max: number) => {
          const c = h("input", { type: "range", min, max, value: settings[k] });
          c.oninput = () => change({ [k]: +c.value });
          return c;
        };
        const daily = () => {
          const c = h("input", { type: "text", value: settings.daily, placeholder: t("główny folder", "main folder"), spellcheck: "false" });
          c.oninput = () => change({ daily: c.value.trim().replace(/[\\/]+$/, "") }, true);
          return c;
        };
        const goal = () => {
          const c = h("input", { type: "number", min: 0, max: 100000, value: settings.goal });
          c.oninput = () => {
            if (!c.checkValidity()) return;
            change({ goal: +c.value }, true);
            drawStatus();
          };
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
              draw();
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
          h("h3", {}, t("Pisanie", "Writing")),
          field(t("Inteligentne cudzysłowy i myślniki", "Smart quotes and dashes"), check("smart")),
          field(t("Szablon nowego dokumentu", "New document template"), select("template", [["", t("Brak", "None")], ...templates.map((x): [string, string] => [x, x.replace(/\.md$/i, "")])])),
          field(t("Folder notatek dziennych", "Daily notes folder"), daily()),
          field(t("Cel słów na dziś (0 wyłącza)", "Daily word goal (0 turns it off)"), goal()),
          field(t("Styl cytowań", "Citation style"), select("csl", [["", t("Autor–rok (wbudowany)", "Author–year (built-in)")], ...styles.map((x): [string, string] => [x.id, x.name])])),
          h("h3", {}, t("Drzewo plików", "File tree")),
          field(t("Sortowanie", "Sort by"), select("sort", [["name", t("Nazwa", "Name")], ["modified", t("Data zmiany", "Date modified")], ["created", t("Data utworzenia", "Date created")]])),
          field(t("Kolejność malejąca", "Descending order"), check("sortDesc")),
          field(t("Tytuły zamiast nazw plików", "Titles instead of file names"), check("titles")),
          field(t("Pokazuj ukryte pliki", "Show hidden files"), check("hidden")),
          h("h3", {}, t("Wtyczki", "Plugins")),
          h("p", { class: "empty" }, t("Wtyczka to plik .js, który dostaje tekst i oddaje tekst. Nie widzi plików ani internetu. Uruchomisz ją z palety poleceń.", "A plugin is a .js file that takes text and returns text. It can’t see your files or the internet. Run it from the command palette.")),
          ...plugins.map((p) => field(p.name || p.file, h("small", { class: p.error ? "error" : "" }, p.error || plural(p.commands.length, "polecenie", "polecenia", "poleceń", ["command", "commands"])))),
          h("button", { type: "button", class: "wide", onclick: showPlugins }, t("Otwórz folder wtyczek", "Open plugins folder")),
          h("h3", {}, t("Motywy, szablony i historia", "Themes, templates and history")),
          h("button", { type: "button", class: "wide", onclick: showFolder("themes") }, t("Otwórz folder motywów", "Open themes folder")),
          h("button", { type: "button", class: "wide", onclick: showFolder("templates") }, t("Otwórz folder szablonów", "Open templates folder")),
          h("button", { type: "button", class: "wide", onclick: showFolder("export") }, t("Otwórz folder eksportu", "Open export folder")),
          h("button", { type: "button", class: "wide", onclick: () => void wipeHistory() }, t("Usuń całą historię wersji", "Delete all version history")),
          h("h3", {}, t("Skróty klawiszowe", "Keyboard shortcuts")),
          h("p", { class: "empty" }, t("Kliknij skrót i naciśnij nowy. Backspace go usuwa.", "Click a shortcut and press a new one. Backspace removes it.")),
          ...commands.map(keyRow),
          h("button", { type: "button", class: "wide", onclick: () => { change({ keys: {} }); draw(); } }, t("Przywróć domyślne skróty", "Restore default shortcuts")),
        );
        body.scrollTop = y;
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
  root, mode: pane.mode, panel, sidebar, expanded: [...expanded], active: pane.tab?.id,
  panes: panes.map((p) => ({ tab: p.tab?.id, mode: p.mode })),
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
  await api.saveShared({ settings, recent, favorites });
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
  favorites = b.shared?.favorites ?? [];
  if (s) {
    ({ root = null, panel = "files", sidebar = true } = s);
    for (const e of s.expanded ?? []) expanded.add(e);
    tabs = (s.tabs ?? []).map((x: Partial<Tab>) => makeTab({ ...x, dirty: !!x.drafted }));
  }
  await applySettings();
  const active = tabs.find((x) => x.id === s?.active) ?? tabs[0] ?? null;
  // Do wersji 1.2 sesja miała jeden panel, opisany przez `active` i `mode`.
  const saved: { tab: Tab; mode: Mode }[] = (s?.panes ?? []).flatMap((x: { tab?: string; mode: Mode }) => tabs.filter((y) => y.id === x.tab).map((tab) => ({ tab, mode: x.mode })));
  const [first, second] = saved.length ? saved : active ? [{ tab: active, mode: (s?.mode ?? "live") as Mode }] : [];
  pane.mode = first?.mode ?? s?.mode ?? "live";
  if (first) await show(first.tab);
  if (second && second.tab !== first.tab && pane.tab && tabs.includes(second.tab) && !paneOf(second.tab)) {
    const p = makePane(second.mode);
    panes.push(p);
    await show(second.tab, p, second.tab.id === s?.active);
  }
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
  on<{ settings: Settings; recent: string[]; favorites?: string[] }>("shared", (x) => {
    settings = { ...defaults(), ...x.settings };
    recent = x.recent;
    favorites = x.favorites ?? [];
    void applySettings();
  });
  on<[string, string]>("converted", ([from, to]) => void converted(from, to).catch(fail));
  on<string[]>("open-files", receive);
  on<string>("menu", (id) => (id === "quit" ? void quit() : run(id)));
  on("fs-changed", () => {
    forgetIndex();
    forgetImages();
    forgetBib();
    for (const p of panes) {
      p.drawn = null;
      void refreshBib(p);
    }
    drawPreviews();
    void refreshGit();
    void checkDisk();
    if (panel === "meta" ? !sideBody.contains(document.activeElement) : panel !== "outline" && panel !== "search") void drawSide();
  });
  void getCurrentWindow().onCloseRequested((e) => {
    e.preventDefault();
    void closeWindow().catch(fail);
  });
  void getCurrentWebview().onDragDropEvent(async ({ payload: p }) => {
    if (p.type !== "drop") return;
    const at = p.position.toLogical(devicePixelRatio);
    const under = document.elementFromPoint(at.x, at.y);
    activate(panes.find((x) => x.el.contains(under)) ?? pane);
    const pics = p.paths.filter(isImage);
    await receive(p.paths.filter((x) => !isImage(x)));
    if (!pics.length || !pane.view || !pane.tab) return;
    const v = pane.view;
    const pos = v.posAtCoords({ x: at.x, y: at.y }) ?? v.state.selection.main.head;
    const list = await Promise.all(pics.map(async (x) => new File([await api.readImage(x)], baseName(x))));
    await addImages(list, v, pos);
  });
  // Drugie okno dopisało słowa do wspólnego celu.
  addEventListener("storage", () => drawStatus());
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
