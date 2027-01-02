/** Metadane YAML: odczyt pól, zmiana jednego pola bez ruszania reszty i panel boczny. */
import { t } from "./i18n";
import { frontmatterEnd } from "./text";
import { h, iconButton } from "./ui";

export interface Field {
  name: string;
  /** Całe pole razem z liniami wartości. */
  from: number;
  to: number;
  /** Koniec dwukropka. */
  colon: number;
  kind: "text" | "bool" | "date" | "list" | "other";
  value: string;
  items: string[];
  flow: boolean;
  /** Położenie pojedynczej wartości. */
  at: [number, number];
}
export interface Change {
  from: number;
  to: number;
  insert: string;
}

const KEY = /^([^\s#\-:"'[\]{},&*!|>%@`][^:#\n]*?)[ \t]*:(?=\s|$)/;
const LISTS = new Set(["tags", "aliases", "keywords", "authors", "categories", "bibliography"]);
export const validKey = (s: string) => s === s.trim() && KEY.exec(`${s}:`)?.[1] === s;

const unquote = (s: string) => {
  const x = s.trim();
  if (/^".*"$/.test(x))
    try {
      return JSON.parse(x) as string;
    } catch {
      return x.slice(1, -1);
    }
  return /^'.*'$/.test(x) ? x.slice(1, -1).replaceAll("''", "'") : x;
};
/** Cudzysłów tylko tam, gdzie YAML odczytałby wartość inaczej. */
export const yamlText = (s: string, inFlow = false) =>
  /^(?:[>|&*!%@`"'#[\]{},]|[-?:](?:\s|$))|:(?:\s|$)|\s#|^\s|\s$/.test(s) || (inFlow && /[,[\]{}]/.test(s)) ? JSON.stringify(s) : s;

/** Miejsce na metadane: początek i koniec linii między `---`, albo null. */
export function metaRange(text: string): [number, number] | null {
  const lines = text.slice(0, 50_000).split("\n");
  const end = frontmatterEnd(lines);
  if (!end) return null;
  const from = lines[0].length + 1;
  return [from, from + lines.slice(1, end - 1).reduce((n, l) => n + l.length + 1, 0)];
}

export function readFields(text: string): Field[] {
  const r = metaRange(text);
  if (!r) return [];
  const out: Field[] = [];
  let at = r[0];
  let open = false;
  for (const line of text.slice(...r).split("\n").slice(0, -1)) {
    const to = at + line.length + 1;
    // Nazwa pola jest krótka, a na bardzo długiej linii to wyrażenie działa wolno.
    const m = KEY.exec(line.slice(0, 500));
    if (m) out.push({ name: m[1], from: at, to, colon: at + m[0].length, kind: "text", value: "", items: [], flow: false, at: [0, 0] });
    if (m) open = true;
    else if (line.trim() && !line.startsWith("#")) {
      // Nierozpoznany klucz, na przykład w cudzysłowie, kończy poprzednie pole.
      open &&= /^(?:[ \t]|-(?: |$))/.test(line);
      if (open) out.at(-1)!.to = to;
    }
    at = to;
  }
  for (const f of out) {
    const body = text.slice(f.colon, f.to - 1);
    const [first, ...rest] = body.split("\n");
    const quoted = /^\s*("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')/.exec(first);
    const plain = quoted ? quoted[0] : first.replace(/(^|\s)#.*$/, "");
    const lead = plain.length - plain.trimStart().length;
    f.at = [f.colon + lead, f.colon + Math.max(lead, plain.trimEnd().length)];
    const raw = plain.trim();
    f.value = unquote(raw);
    const flow = /^\[(.*)\]$/.exec(raw);
    if (flow && !rest.length && !/[[\]{}]/.test(flow[1])) {
      f.kind = "list";
      f.flow = true;
      f.items = (flow[1].match(/\s*"(?:[^"\\]|\\.)*"|\s*'[^']*'|[^,]+/g) ?? []).map(unquote).filter(Boolean);
    } else if (!raw && rest.length && rest.every((l) => /^\s*-(?:\s|$)/.test(l) && !/^\s*-\s+(?:-\s|[^"'\s][^"']*:\s)/.test(l))) {
      f.kind = "list";
      f.items = rest.map((l) => unquote(l.replace(/^\s*-\s*/, ""))).filter(Boolean);
    } else if (rest.length || /^[[{|>&*!]/.test(raw)) f.kind = "other";
    else if (/^(true|false)$/.test(raw)) f.kind = "bool";
    else if (/^\d{4}-\d\d-\d\d$/.test(raw)) f.kind = "date";
    else if (!raw && LISTS.has(f.name)) {
      f.kind = "list";
      f.flow = true;
    }
  }
  return out;
}

/** Zmiana wartości pola. Zostają komentarz, styl listy i wszystkie inne pola. */
export function setField(text: string, name: string, value: string | string[]): Change | null {
  const f = readFields(text).find((x) => x.name === name);
  if (!f || f.kind === "other") return null;
  if (!Array.isArray(value)) {
    const was = text.slice(...f.at);
    const one = value.replace(/\s*\n\s*/g, " ");
    const insert = /^".*"$/.test(was) ? JSON.stringify(one) : /^'.*'$/.test(was) ? `'${one.replaceAll("'", "''")}'` : yamlText(one);
    return { from: f.at[0], to: f.at[1], insert: f.at[0] === f.colon && insert ? ` ${insert}` : insert };
  }
  if (f.flow || (f.kind !== "list" && value.length < 2)) {
    const insert = `[${value.map((x) => yamlText(x, true)).join(", ")}]`;
    return { from: f.at[0], to: f.at[1], insert: f.at[0] === f.colon ? ` ${insert}` : insert };
  }
  const indent = /\n([ \t]*)-/.exec(text.slice(f.from, f.to))?.[1] ?? "  ";
  return { from: f.colon, to: f.to - 1, insert: value.length ? value.map((x) => `\n${indent}- ${yamlText(x)}`).join("") : " []" };
}

export function addField(text: string, name: string): Change {
  const line = `${name}:${LISTS.has(name) ? " []" : " "}\n`;
  const r = metaRange(text);
  return r ? { from: r[1], to: r[1], insert: line } : { from: 0, to: 0, insert: `---\n${line}---\n${text && !text.startsWith("\n") ? "\n" : ""}` };
}
export function dropField(text: string, name: string): Change | null {
  const f = readFields(text).find((x) => x.name === name);
  return f ? { from: f.from, to: f.to, insert: "" } : null;
}

export interface MetaHost {
  text: () => string;
  /** Zmiana w edytorze, którą da się cofnąć. */
  apply: (c: Change | null) => void;
  readonly: boolean;
  names: { name: string; files: number }[];
  redraw: () => void;
  menu: (e: MouseEvent, name: string) => void;
  addMany: () => void;
}

export function metaPanel(o: MetaHost): Node[] {
  const row = (f: Field) => {
    let input: HTMLElement;
    const label = { "aria-label": f.name, disabled: o.readonly };
    if (f.kind === "other") input = h("small", {}, t("złożona wartość, edytuj w tekście", "complex value, edit it in the text"));
    else if (f.kind === "list") {
      const a = h("textarea", { ...label, rows: Math.min(8, Math.max(2, f.items.length + 1)), spellcheck: "false", title: t("Jedna wartość w linii", "One value per line") }, f.items.join("\n"));
      a.onchange = () => o.apply(setField(o.text(), f.name, a.value.split("\n").map((x) => x.trim()).filter(Boolean)));
      input = a;
    } else if (f.kind === "bool") {
      const c = h("input", { ...label, type: "checkbox", checked: f.value === "true" });
      c.onchange = () => o.apply(setField(o.text(), f.name, String(c.checked)));
      input = c;
    } else {
      const i = h("input", { ...label, type: f.kind === "date" ? "date" : "text", value: f.value });
      i.onchange = () => o.apply(setField(o.text(), f.name, i.value));
      i.onkeydown = (e) => e.key === "Enter" && i.blur();
      input = i;
    }
    return h(
      "div",
      { class: "meta-row" },
      h("span", { class: "meta-name" }, f.name),
      o.readonly ? null : iconButton("close", `${t("Usuń pole", "Remove field")} ${f.name}`, () => {
        o.apply(dropField(o.text(), f.name));
        o.redraw();
      }),
      input,
    );
  };
  const fields = readFields(o.text());
  const name = h("input", { type: "text", list: "meta-names", placeholder: t("Nowe pole", "New field"), "aria-label": t("Nowe pole", "New field"), spellcheck: "false" });
  const add = h(
    "form",
    {
      class: "search-row",
      onsubmit: (e: Event) => {
        e.preventDefault();
        const n = name.value.trim();
        if (!validKey(n) || readFields(o.text()).some((f) => f.name === n)) return name.select();
        o.apply(addField(o.text(), n));
        o.redraw();
      },
    },
    name,
    h("datalist", { id: "meta-names" }, ...o.names.map((x) => h("option", { value: x.name }))),
    h("button", { type: "submit", class: "small" }, t("Dodaj", "Add")),
  );
  return [
    ...(fields.length ? fields.map(row) : [h("p", { class: "empty" }, t("Ten dokument nie ma metadanych. Dodaj pierwsze pole, na przykład tags albo aliases.", "This document has no metadata. Add a first field, such as tags or aliases."))]),
    ...(o.readonly ? [] : [add]),
    ...(o.names.length
      ? [
          h("div", { class: "side-title side-part" }, h("strong", {}, t("Pola w folderze", "Fields in folder")), iconButton("plus", t("Dopisz pole do wielu plików…", "Add a field to many files…"), o.addMany)),
          ...o.names.map((x) => h("button", { type: "button", class: "row", title: x.name, onclick: (e: MouseEvent) => o.menu(e, x.name), oncontextmenu: (e: MouseEvent) => o.menu(e, x.name) }, h("span", {}, x.name), h("i", { class: "count" }, String(x.files)))),
        ]
      : []),
  ];
}
