import { invoke } from "@tauri-apps/api/core";

export interface Format {
  encoding: "utf8" | "utf8bom" | "utf16le" | "utf16be" | "windows1250";
  eol: "lf" | "crlf" | "mixed";
}
export interface Entry {
  name: string;
  path: string;
  dir: boolean;
  /** Milisekundy od 1970; 0, gdy system plików nie podaje. */
  modified: number;
  created: number;
}
export interface ReplaceOptions {
  query: string;
  replacement: string;
  case: boolean;
  regex: boolean;
}
export interface Change {
  path: string;
  count: number;
  /** Do 20 pierwszych zmian w pliku: linia przed i po. */
  samples: { line: number; before: string; after: string }[];
}
export interface ChangeResult {
  files: number;
  changes: number;
  failed: string[];
}
export interface CiteGroup {
  items: { key: string; locator: string; suppressAuthor: boolean }[];
}
export interface Hit {
  path: string;
  line: number;
  col: number;
  len: number;
  preview: string;
  preview_at: number;
}
export interface Loaded {
  path: string;
  format: Format;
  stamp: string;
  readonly: boolean;
  text: string;
}

export interface Source {
  key: string;
  authors: [string, string][];
  year: string;
  title: string;
  container: string;
  volume: string;
  number: string;
  pages: string;
  publisher: string;
  url: string;
}
export interface Plugin {
  file: string;
  name: string;
  commands: { id: string; name: string }[];
  error: string;
}
export interface Edit {
  from: number;
  to: number;
  insert: string;
}
export interface HeadingChange {
  root: string | null;
  doc: string;
  before: string;
  after: string;
}
export interface LinkSummary {
  files: number;
  links: number;
  failed: string[];
}
export interface Problem {
  message: string;
  offset: number;
  length: number;
  replacements: { value: string }[];
}

export interface Model {
  id: string;
  name: string;
}
export interface Task {
  path: string;
  line: number;
  text: string;
  done: boolean;
  due: string | null;
}
/** Bez `from` dopisuje pole `to` z wartością `value`, bez `to` usuwa pole `from`. */
export interface MetaOp {
  from?: string;
  to?: string;
  value?: string;
}
export interface Version {
  id: string;
  time: number;
  size: number;
}
export interface Tag {
  name: string;
  files: number;
}

const enc = new TextEncoder();
// ignoreBOM: znak BOM w środku treści ma przetrwać odczyt i zapis.
const dec = new TextDecoder("utf-8", { ignoreBOM: true });

const send = <T>(cmd: string, meta: unknown, bytes: Uint8Array) =>
  invoke<T>(cmd, bytes, { headers: { "x-meta": encodeURIComponent(JSON.stringify(meta)) } });

const unframe = (buf: ArrayBuffer): Loaded => {
  const b = new Uint8Array(buf);
  const nl = b.indexOf(10);
  return { ...JSON.parse(dec.decode(b.subarray(0, nl))), text: dec.decode(b.subarray(nl + 1)) };
};
const secret = (password: string, text = "") => enc.encode(JSON.stringify({ password, text }));

export const api = {
  boot: () => invoke<{ session: any; shared: any; files: string[]; os: string; version: string; updates: boolean }>("boot"),
  open: async (path: string) => unframe(await invoke<ArrayBuffer>("open_document", { path })),
  /** Zaszyfrowane notatki. Hasło jest w treści żądania, nigdy w nagłówku. Błąd `password` oznacza złe hasło. */
  openSecret: async (path: string, password: string) => unframe(await send<ArrayBuffer>("open_secret", path, secret(password))),
  saveSecret: (path: string, text: string, format: Format, known: string | null, password: string) =>
    send<string>("save_secret", { path, format, known, history: false }, secret(password, text)),
  /** Szyfruje plik albo zdejmuje szyfrowanie. Oryginał trafia do kosza. Zwraca nową ścieżkę. */
  convertSecret: (path: string, password: string) => send<string>("convert_secret", path, secret(password)),
  saveSecretDraft: (id: string, text: string, password: string) => send<void>("save_secret_draft", id, secret(password, text)),
  loadSecretDraft: async (id: string, password: string) => dec.decode(await send<ArrayBuffer>("load_secret_draft", id, secret(password))),
  save: (path: string, text: string, format: Format, known: string | null, history = false) =>
    send<string>("save_document", { path, format, known, history }, enc.encode(text)),
  versions: (path: string) => invoke<Version[]>("list_versions", { path }),
  loadVersion: async (path: string, id: string) => dec.decode(await invoke<ArrayBuffer>("load_version", { path, id })),
  clearHistory: () => invoke<void>("clear_history"),
  exportFile: (path: string, format: string, title: string, lang: string, html: string) =>
    send<void>("export_file", { path, format, title, lang }, enc.encode(html)),
  hasPandoc: () => invoke<boolean>("has_pandoc"),
  aiModels: (agent: string) => invoke<Model[]>("ai_models", { agent }),
  aiAsk: async (agent: string, model: string, task: string, text: string) =>
    dec.decode(await send<ArrayBuffer>("ai_ask", [agent, model, task], enc.encode(text))),
  aiCancel: () => invoke<void>("ai_cancel"),
  metaNames: (root: string) => invoke<Tag[]>("meta_names", { root }),
  metaPlan: (root: string, op: MetaOp) => invoke<Change[]>("meta_plan", { root, op }),
  metaApply: (files: string[], op: MetaOp, history: boolean) => invoke<ChangeResult>("meta_apply", { files, op, history }),
  /** Pary: alias i plik, który podaje go w polu `aliases`. */
  aliases: (root: string) => invoke<[string, string][]>("aliases", { root }),
  graph: (root: string) => invoke<{ files: string[]; links: [number, number][] }>("graph", { root }),
  /** Miejsca, w których nazwa notatki stoi jako zwykły tekst, bez linku. */
  mentions: (root: string, target: string) => invoke<Hit[]>("mentions", { root, target }),
  mentionPlan: (root: string, target: string) => invoke<Change[]>("mention_plan", { root, target }),
  mentionApply: (root: string, target: string, files: string[], history: boolean) => invoke<ChangeResult>("mention_apply", { root, target, files, history }),
  tasks: (root: string) => invoke<Task[]>("tasks", { root }),
  /** `false`, gdy w tej linii jest już coś innego. */
  taskToggle: (x: Task, done: boolean, history: boolean) => invoke<boolean>("task_toggle", { path: x.path, line: x.line, text: x.text, done, history }),
  unusedFiles: (root: string) => invoke<{ files: { path: string; size: number }[]; unread: string[] }>("unused_files", { root }),
  tags: (root: string) => invoke<Tag[]>("tags", { root }),
  tagHits: (root: string, tag: string) => invoke<Hit[]>("tag_hits", { root, tag }),
  gitCommit: (root: string, files: string[], message: string) => invoke<string>("git_commit", { root, files, message }),
  diskState: (path: string, known: string) => invoke<"same" | "changed" | "missing">("disk_state", { path, known }),
  render: async (text: string) => dec.decode(await send<ArrayBuffer>("render_html", 0, enc.encode(text))),
  listDir: (path: string, hidden = false) => invoke<Entry[]>("list_dir", { path, hidden }),
  /** Tytuły z pola `title` metadanych albo pierwszego H1; brak wpisu, gdy plik nie ma tytułu. */
  titles: (paths: string[]) => invoke<Record<string, string>>("titles", { paths }),
  /** Podgląd zamiany w folderze. Niczego nie zapisuje. */
  replacePlan: (root: string, options: ReplaceOptions) => invoke<Change[]>("replace_plan", { root, options }),
  /** Zamienia tylko w plikach z listy; przed zapisem dokłada wersję do historii, gdy `history`. */
  replaceApply: (files: string[], options: ReplaceOptions, history: boolean) =>
    invoke<ChangeResult>("replace_apply", { files, options, history }),
  /** Nowa nazwa `null` usuwa tag. Obejmuje tagi zagnieżdżone i pole `tags` w metadanych. */
  tagPlan: (root: string, from: string, to: string | null) => invoke<Change[]>("tag_plan", { root, from, to }),
  tagApply: (files: string[], from: string, to: string | null, history: boolean) =>
    invoke<ChangeResult>("tag_apply", { files, from, to, history }),
  /** Linki do zmienionego nagłówka: w samym dokumencie i w innych plikach. Niczego nie zapisuje. */
  headingPlan: ({ root, doc, before, after }: HeadingChange) =>
    send<{ own: Edit[]; others: Change[] }>("heading_plan", { root, doc, history: false }, enc.encode(JSON.stringify({ before, after, files: [] }))),
  headingApply: (files: string[], { root, doc, before, after }: HeadingChange, history: boolean) =>
    send<ChangeResult>("heading_apply", { root, doc, history }, enc.encode(JSON.stringify({ before, after, files }))),
  /** Treść osadzanej notatki, także `Notatka#Nagłówek`. Błąd `missing`, gdy jej nie ma. */
  embed: (root: string | null, doc: string, target: string) =>
    invoke<{ path: string; title: string; text: string }>("embed", { root, doc, target }),
  /** Word, ODT, EPUB, HTML, RTF, LaTeX → nowy plik `.md` w folderze `dir`. Zwraca jego ścieżkę. */
  importDocument: (from: string, dir: string) => invoke<string>("import_document", { from, dir }),
  citationStyles: () => invoke<{ id: string; name: string }[]>("citation_styles"),
  /** HTML każdej grupy cytowań i bibliografii w wybranym stylu CSL. */
  formatCitations: (doc: string, names: string[], style: string, lang: string, groups: CiteGroup[]) =>
    invoke<{ citations: string[]; bibliography: { key: string; html: string }[] }>("format_citations", { doc, names, style, lang, groups }),
  listFiles: (root: string) => invoke<string[]>("list_files", { root }),
  search: (root: string, query: string, caseSensitive: boolean, regex: boolean) =>
    invoke<{ hits: Hit[]; truncated: boolean; skipped: number }>("search", { root, query, case: caseSensitive, regex }),
  backlinks: (root: string, target: string) => invoke<Hit[]>("backlinks", { root, target }),
  createFile: (path: string) => invoke<void>("create_file", { path }),
  createFolder: (path: string) => invoke<void>("create_folder", { path }),
  renamePlan: (root: string, from: string, to: string) => invoke<LinkSummary>("rename_plan", { root, from, to }),
  /** Z `root` poprawia też linki w innych plikach, poza wymienionymi w `skip`. */
  rename: (root: string | null, from: string, to: string, skip: string[]) =>
    invoke<LinkSummary>("rename_path", { root, from, to, skip }),
  relink: (root: string, from: string, to: string, doc: string, text: string) =>
    send<Edit[]>("relink", { root, from, to, doc }, enc.encode(text)),
  gitStatus: (root: string) =>
    invoke<{ branch: string; files: Record<string, "new" | "modified" | "conflict"> } | null>("git_status", { root }),
  bibliography: (doc: string, names: string[]) => invoke<Source[]>("bibliography", { doc, names }),
  checkGrammar: (port: number, lang: string, data: string) =>
    send<Problem[]>("check_grammar", [port, lang], enc.encode(data)),
  listPlugins: (lang: string) => invoke<Plugin[]>("list_plugins", { lang }),
  runPlugin: async (file: string, id: string, input: unknown) =>
    dec.decode(await send<ArrayBuffer>("run_plugin", [file, id], enc.encode(JSON.stringify(input)))),
  userFolder: (kind: "plugins" | "templates" | "themes" | "export") => invoke<string>("user_folder", { kind }),
  themes: () => invoke<string[]>("list_themes"),
  loadTheme: (name: string) => invoke<string>("load_theme", { name }),
  trash: (path: string) => invoke<void>("trash_path", { path }),
  saveImage: (doc: string, name: string, bytes: Uint8Array) => send<string>("save_image", { doc, name }, bytes),
  saveDrawing: (path: string, svg: string) => send<void>("save_drawing", path, enc.encode(svg)),
  readImage: (path: string) => invoke<ArrayBuffer>("read_image", { path }),
  saveSession: (session: unknown) => invoke<void>("save_session", { session }),
  saveShared: (shared: unknown) => invoke<void>("save_shared", { shared }),
  openWindow: (files: string[]) => invoke<void>("open_window", { files }),
  windowCount: () => invoke<number>("window_count"),
  closeWindow: () => invoke<void>("close_window"),
  persistOthers: () => invoke<void>("persist_others"),
  persisted: (error: string | null) => invoke<void>("persisted", { error }),
  saveDraft: (id: string, text: string) => send<void>("save_draft", id, enc.encode(text)),
  loadDraft: async (id: string) => dec.decode(await invoke<ArrayBuffer>("load_draft", { id })),
  dropDraft: (id: string) => invoke<void>("drop_draft", { id }),
  watch: (root: string | null) => invoke<void>("watch", { root }),
  print: () => invoke<void>("print_page"),
  quit: () => invoke<void>("quit"),
  setMenu: (lang: string) => invoke<void>("set_menu", { lang }),
};

const urls = new Map<string, Promise<string>>();
const mime = (p: string) => {
  const e = p.split(".").pop()!.toLowerCase();
  return `image/${{ jpg: "jpeg", svg: "svg+xml", ico: "x-icon" }[e] ?? e}`;
};
export const imageBlob = async (path: string) => new Blob([await api.readImage(path)], { type: mime(path) });
/** Adres lokalnego obrazu. Wynik zostaje w pamięci do zmiany plików na dysku. */
export function imageUrl(path: string) {
  let u = urls.get(path);
  if (!u) {
    u = imageBlob(path).then((b) => URL.createObjectURL(b));
    u.catch(() => urls.delete(path));
    urls.set(path, u);
  }
  return u;
}
export const forgetImages = () => urls.clear();
