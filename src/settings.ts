import type { Lang } from "./i18n";

export interface Settings {
  lang: Lang;
  theme: "system" | "light" | "dark";
  font: "sans" | "serif" | "mono";
  size: number;
  width: number;
  spellcheck: boolean;
  vim: boolean;
  autosave: boolean;
  remoteImages: boolean;
  autoUpdate: boolean;
  numbered: boolean;
  grammar: boolean;
  grammarPort: number;
  history: boolean;
  /** Plik z folderu motywów, pusty napis oznacza motyw wbudowany. */
  style: string;
  ai: { agent: string; models: Record<string, string> };
  /** Drzewo plików. */
  sort: "name" | "modified" | "created";
  sortDesc: boolean;
  titles: boolean;
  hidden: boolean;
  /** Szablon nowego dokumentu: nazwa pliku z folderu szablonów albo pusty napis. */
  template: string;
  /** Folder notatek dziennych względem otwartego folderu. */
  daily: string;
  /** Dzienny cel słów, 0 wyłącza. */
  goal: number;
  /** Zamiana cudzysłowów i myślników podczas pisania. */
  smart: boolean;
  /** Identyfikator stylu CSL; pusty napis to wbudowany autor–rok. */
  csl: string;
  /** Własne skróty: identyfikator polecenia → skrót, pusty napis wyłącza. */
  keys: Record<string, string>;
}

export const defaults = (): Settings => ({
  lang: navigator.language.toLowerCase().startsWith("pl") ? "pl" : "en",
  theme: "system",
  font: "sans",
  size: 16,
  width: 74,
  spellcheck: true,
  vim: false,
  autosave: false,
  remoteImages: true,
  autoUpdate: true,
  numbered: false,
  grammar: false,
  grammarPort: 8081,
  history: true,
  style: "",
  ai: { agent: "", models: {} },
  sort: "name",
  sortDesc: false,
  titles: false,
  hidden: false,
  template: "",
  daily: "",
  goal: 0,
  smart: false,
  csl: "",
  keys: {},
});

export const mac = /Mac/.test(navigator.platform);
export const linux = /Linux/.test(navigator.platform);

/** Zdarzenie klawiatury jako napis, na przykład „Mod-Shift-P”. */
export function comboOf(e: KeyboardEvent) {
  if (["Control", "Shift", "Alt", "Meta", "Dead", "AltGraph"].includes(e.key)) return "";
  // Prawy Alt wpisuje polskie znaki, więc nie może uruchamiać poleceń.
  if (e.getModifierState("AltGraph")) return "";
  const digit = /^Digit(\d)$/.exec(e.code)?.[1];
  const letter = /^Key([A-Z])$/.exec(e.code)?.[1];
  const key = digit ?? (e.key.length === 1 ? (letter && !/^[a-z]$/i.test(e.key) ? letter : e.key.toUpperCase()) : e.key);
  const mod = mac ? e.metaKey : e.ctrlKey;
  const ctrl = mac && e.ctrlKey;
  return [mod && "Mod", ctrl && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", key].filter(Boolean).join("-");
}

const ARROWS: Record<string, string> = { ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓" };
export const showCombo = (combo: string) => {
  const c = combo.replace(/Arrow\w+$/, (a) => ARROWS[a] ?? a);
  return mac
    ? c.replace("Mod-", "⌘").replace("Ctrl-", "⌃").replace("Alt-", "⌥").replace("Shift-", "⇧")
    : c.replace("Mod-", "Ctrl+").replace("Alt-", "Alt+").replace("Shift-", "Shift+");
};
