import { invoke } from "@tauri-apps/api/core";

export interface Format {
  encoding: "utf8" | "utf8bom" | "utf16le" | "utf16be" | "windows1250";
  eol: "lf" | "crlf" | "mixed";
}
export interface Entry {
  name: string;
  path: string;
  dir: boolean;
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

const enc = new TextEncoder();
// ignoreBOM: znak BOM w środku treści ma przetrwać odczyt i zapis.
const dec = new TextDecoder("utf-8", { ignoreBOM: true });

const send = <T>(cmd: string, meta: unknown, bytes: Uint8Array) =>
  invoke<T>(cmd, bytes, { headers: { "x-meta": encodeURIComponent(JSON.stringify(meta)) } });

export const api = {
  boot: () => invoke<{ session: any; files: string[]; os: string; version: string }>("boot"),
  async open(path: string): Promise<Loaded> {
    const b = new Uint8Array(await invoke<ArrayBuffer>("open_document", { path }));
    const nl = b.indexOf(10);
    return { ...JSON.parse(dec.decode(b.subarray(0, nl))), text: dec.decode(b.subarray(nl + 1)) };
  },
  save: (path: string, text: string, format: Format, known: string | null) =>
    send<string>("save_document", { path, format, known }, enc.encode(text)),
  diskState: (path: string, known: string) => invoke<"same" | "changed" | "missing">("disk_state", { path, known }),
  render: async (text: string) => dec.decode(await send<ArrayBuffer>("render_html", 0, enc.encode(text))),
  listDir: (path: string) => invoke<Entry[]>("list_dir", { path }),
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
  pluginFolder: () => invoke<string>("plugin_folder"),
  trash: (path: string) => invoke<void>("trash_path", { path }),
  saveImage: (doc: string, name: string, bytes: Uint8Array) => send<string>("save_image", { doc, name }, bytes),
  readImage: (path: string) => invoke<ArrayBuffer>("read_image", { path }),
  saveSession: (session: unknown) => invoke<void>("save_session", { session }),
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
