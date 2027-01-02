/** Drobne elementy interfejsu: DOM, ikony, okna dialogowe, menu, komunikaty. */
import { t } from "./i18n";

type Kid = Node | string | null | false | undefined;
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...kids: Kid[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) (e as any)[k] = v;
    else if (k === "class") e.className = v as string;
    else e.setAttribute(k, v === true ? "" : String(v));
  }
  e.append(...kids.filter((k): k is Node | string => k != null && k !== false));
  return e;
}

const paths = {
  files: "M3 5.5h5l2 2h7v9H3z",
  outline: "M4 5h12M7 10h9M7 15h6",
  search: "M9 4a5 5 0 1 0 0 10A5 5 0 0 0 9 4zM13 13l4 4",
  links: "M8 12l4-4M9 6l2-2a3.5 3.5 0 0 1 5 5l-2 2M11 14l-2 2a3.5 3.5 0 0 1-5-5l2-2",
  tag: "M3 10.5V4h6.5l7 7-6.5 6.5zM6.5 7.5h.01",
  spark: "M10 3l1.8 5.2L17 10l-5.2 1.8L10 17l-1.8-5.2L3 10l5.2-1.8z",
  check: "M4 10.5l4 4 8-9",
  plus: "M10 4v12M4 10h12",
  close: "M5.5 5.5l9 9M14.5 5.5l-9 9",
  chevron: "M8 5l5 5-5 5",
  doc: "M5 3h7l3 3v11H5zM12 3v3h3",
  gear: "M4 6h7M15 6h1M4 14h1M9 14h7M13 4v4M7 12v4",
  sidebar: "M3 4h14v12H3zM8 4v12",
  folder: "M3 5.5h5l2 2h7v9H3zM10 10v4M8 12h4",
  quote: "M4 5v10M8 7h8M8 12h6",
  sort: "M4 6h12M4 10h8M4 14h4",
  meta: "M3 4h14v12H3zM6 8h3M12 8h2M6 12h3M12 12h2",
  task: "M4 4h12v12H4zM7 10l2.5 2.5L13.5 8",
  star: "M10 3l2.2 4.6 5 .7-3.6 3.5.9 5L10 14.4 5.500 16.8l.9-5L2.8 8.300l5-.7z",
  lock: "M5 9h10v8H5zM7 9V6.5a3 3 0 0 1 6 0V9",
  graph: "M5 6.500a1.500 1.500 0 1 0 0-.01zM15 5.500a1.500 1.500 0 1 0 0-.01zM10 15a1.500 1.500 0 1 0 0-.01zM7 6.300l5-.5M6 7.500l3 5.200M14 7l-3 5.500",
  image: "M3 4h14v12H3zM3 14l4-4 3 3 3-3 4 4",
};
export type IconName = keyof typeof paths;
export function icon(name: IconName) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 20 20");
  s.setAttribute("aria-hidden", "true");
  s.classList.add("icon");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", paths[name]);
  s.append(p);
  return s;
}

export const iconButton = (name: IconName, label: string, onclick: (e: MouseEvent) => void, cls = "") =>
  h("button", { class: `icon-btn ${cls}`, type: "button", title: label, "aria-label": label, onclick }, icon(name));

/** Okno modalne na natywnym <dialog>: przeglądarka pilnuje fokusu i klawisza Escape. */
export function dialog<T>(build: (done: (v: T | null) => void) => Kid[], cls = "", label = ""): Promise<T | null> {
  return new Promise((resolve) => {
    let result: T | null = null;
    const d = h("dialog", { class: cls, "aria-label": label || null });
    const done = (v: T | null) => {
      result = v;
      d.close();
    };
    d.append(...(build(done).filter(Boolean) as Node[]));
    d.onclose = () => {
      d.remove();
      resolve(result);
    };
    d.onmousedown = (e) => {
      if (e.target === d) d.close();
    };
    document.body.append(d);
    d.showModal();
  });
}

export function ask<T extends string>(title: string, text: string, actions: { id: T; label: string; kind?: "primary" | "danger" }[]) {
  return dialog<T>(
    (done) => [
      h("h2", {}, title),
      h("p", {}, text),
      h(
        "div",
        { class: "actions" },
        h("button", { type: "button", onclick: () => done(null) }, t("Anuluj", "Cancel")),
        ...actions.map((a) =>
          h(
            "button",
            { type: "button", class: a.kind ?? "", autofocus: a.kind === "primary", onclick: () => done(a.id) },
            a.label,
          ),
        ),
      ),
    ],
    "modal",
    title,
  );
}

export function askName(title: string, value: string, action: string, file = true) {
  return dialog<string>(
    (done) => {
      const input = h("input", { type: "text", value, "aria-label": title, spellcheck: "false" });
      queueMicrotask(() => {
        input.focus();
        input.setSelectionRange(0, (file ? value.replace(/\.[^.]+$/, "") : value).length);
      });
      const error = h("p", { class: "error", role: "alert" });
      return [
        h(
          "form",
          {
            onsubmit: (e: Event) => {
              e.preventDefault();
              const v = input.value.trim();
              if (!v || (file && (v === "." || v === ".." || /[\\/:*?"<>|]/.test(v))))
                error.textContent = t('Nazwa nie może być pusta ani zawierać \\ / : * ? " < > |', 'A name can’t be empty or contain \\ / : * ? " < > |');
              else done(v);
            },
          },
          h("h2", {}, title),
          input,
          error,
          h(
            "div",
            { class: "actions" },
            h("button", { type: "button", onclick: () => done(null) }, t("Anuluj", "Cancel")),
            h("button", { type: "submit", class: "primary" }, action),
          ),
        ),
      ];
    },
    "modal",
    title,
  );
}

// Elementy trzymamy w zmiennych: nagłówek „# Toast” w podglądzie ma ten sam identyfikator.
let toastBox: HTMLElement | null = null;
let menuBox: HTMLElement | null = null;
let toastTimer = 0;
export function toast(text: string, error = false) {
  if (!toastBox) document.body.append((toastBox = h("div", { id: "toast", role: "status", "aria-live": "polite" })));
  const e = toastBox;
  e.textContent = text;
  e.className = error ? "show error" : "show";
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (e.className = ""), error ? 7000 : 2600);
}

export function contextMenu(x: number, y: number, items: ({ label: string; run: () => void; danger?: boolean; checked?: boolean } | null)[]) {
  menuBox?.remove();
  const back = document.activeElement as HTMLElement | null;
  const menu = (menuBox = h("div", { id: "ctx", role: "menu" }));
  const close = () => {
    menu.remove();
    removeEventListener("mousedown", outside, true);
    removeEventListener("blur", close);
  };
  const outside = (e: Event) => {
    if (!menu.contains(e.target as Node)) close();
  };
  for (const i of items)
    menu.append(
      i
        ? h(
            "button",
            {
              type: "button",
              role: i.checked === undefined ? "menuitem" : "menuitemcheckbox",
              "aria-checked": i.checked === undefined ? null : String(i.checked),
              class: i.danger ? "danger" : "",
              onclick: () => {
                close();
                i.run();
              },
            },
            i.label,
          )
        : h("hr"),
    );
  menu.onkeydown = (e) => {
    const all = [...menu.querySelectorAll("button")];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape") {
      close();
      back?.focus();
    } else if (e.key === "ArrowDown") all[(at + 1) % all.length].focus();
    else if (e.key === "ArrowUp") all[(at - 1 + all.length) % all.length].focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 6))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 6))}px`;
  menu.querySelector("button")?.focus();
  addEventListener("mousedown", outside, true);
  addEventListener("blur", close);
}
