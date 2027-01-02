/** Tablica do rysowania. Rysunek to zwykły plik SVG, a jego kształty leżą w atrybucie, więc można do niego wrócić. */
import { t } from "./i18n";
import { ask, dialog, h } from "./ui";

const NS = "http://www.w3.org/2000/svg";
const TOOLS = ["pen", "line", "arrow", "rect", "ellipse", "text", "move", "erase"] as const;
type Tool = (typeof TOOLS)[number];
const COLORS = ["#17211f", "#a92c2c", "#1c5a9c", "#2f6b2a", "#9a4a00", "#8b3b8f"];
const WIDTHS = [2, 4, 8];

export interface Shape {
  kind: "pen" | "line" | "arrow" | "rect" | "ellipse" | "text";
  /** Kolejne współrzędne x, y. Poza piórem i tekstem zawsze dwa punkty. */
  at: number[];
  color: string;
  width: number;
  text?: string;
}

const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && Math.abs(x) < 1e5;
/** Kształty z pliku SVG albo null, gdy to nie jest rysunek z mdCraft. Plik może być od kogoś obcego. */
export function readDrawing(svg: string): Shape[] | null {
  // Ten sam warunek co przy zapisie (`save_drawing`), aby poprawki nie przepadły po zamknięciu tablicy.
  if (!svg.startsWith("<svg ") || !svg.slice(0, 200).includes(" data-mdcraft=")) return null;
  const raw = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement.getAttribute("data-mdcraft");
  if (raw === null) return null;
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(list)) return null;
  return list.slice(0, 20_000).filter((s): s is Shape => {
    if (!s || typeof s !== "object" || !Array.isArray(s.at) || !s.at.every(num) || s.at.length % 2 || !num(s.width)) return false;
    if (!/^#[\da-f]{6}$/i.test(s.color)) return false;
    return s.kind === "text" ? typeof s.text === "string" && s.at.length === 2 : s.kind === "pen" ? s.at.length >= 2 : ["line", "arrow", "rect", "ellipse"].includes(s.kind) && s.at.length === 4;
  });
}

const r1 = (n: number) => Math.round(n * 10) / 10;
function node(s: Shape): SVGElement {
  const make = (tag: string, a: Record<string, string | number>) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v));
    return e;
  };
  const [x, y, x2 = x, y2 = y] = s.at;
  if (s.kind === "text") {
    const size = 12 + s.width * 3;
    const e = make("text", { x, y, fill: s.color, "font-size": size, "font-family": "system-ui, sans-serif" });
    (s.text ?? "").split("\n").forEach((l, i) => {
      const row = make("tspan", { x, dy: i ? size * 1.3 : 0 });
      row.textContent = l || " ";
      e.append(row);
    });
    return e;
  }
  const line = { fill: "none", stroke: s.color, "stroke-width": s.width, "stroke-linecap": "round", "stroke-linejoin": "round" };
  if (s.kind === "rect") return make("rect", { x: Math.min(x, x2), y: Math.min(y, y2), width: Math.abs(x2 - x), height: Math.abs(y2 - y), rx: 4, ...line });
  if (s.kind === "ellipse") return make("ellipse", { cx: (x + x2) / 2, cy: (y + y2) / 2, rx: Math.abs(x2 - x) / 2, ry: Math.abs(y2 - y) / 2, ...line });
  let d = `M${x} ${y}`;
  if (s.kind === "pen") {
    for (let i = 2; i < s.at.length; i += 2) d += `L${s.at[i]} ${s.at[i + 1]}`;
    if (s.at.length === 2) d += "h0";
  } else d += `L${x2} ${y2}`;
  if (s.kind === "arrow") {
    const a = Math.atan2(y2 - y, x2 - x);
    const n = 8 + s.width * 2;
    for (const k of [a - 2.6, a + 2.6]) d += `M${x2} ${y2}L${r1(x2 + n * Math.cos(k))} ${r1(y2 + n * Math.sin(k))}`;
  }
  return make("path", { d, ...line });
}

function bounds(list: Shape[]) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of list) {
    const size = 12 + s.width * 3;
    const rows = s.kind === "text" ? (s.text ?? "").split("\n") : [];
    const pad = s.kind === "arrow" ? 8 + s.width * 3 : s.width;
    for (let i = 0; i < s.at.length; i += 2) {
      const [x, y] = [s.at[i], s.at[i + 1]];
      box[0] = Math.min(box[0], x - pad);
      box[1] = Math.min(box[1], y - (rows.length ? size : pad));
      box[2] = Math.max(box[2], x + (rows.length ? Math.max(...rows.map((l) => l.length)) * size * 0.62 : pad));
      box[3] = Math.max(box[3], y + (rows.length ? (rows.length - 1) * size * 1.3 + size * 0.4 : pad));
    }
  }
  return box;
}

/** Plik SVG. Białe tło sprawia, że rysunek jest czytelny także w ciemnym motywie. */
export function drawingSvg(list: Shape[]) {
  const [x0, y0, x1, y1] = bounds(list).map((v, i) => (i < 2 ? Math.floor(v) - 12 : Math.ceil(v) + 12));
  const svg = document.createElementNS(NS, "svg");
  const back = document.createElementNS(NS, "rect");
  for (const [k, v] of Object.entries({ x: x0, y: y0, width: x1 - x0, height: y1 - y0, fill: "#ffffff" })) back.setAttribute(k, String(v));
  svg.append(back, ...list.map(node));
  const inner = new XMLSerializer().serializeToString(svg).replace(/^<svg[^>]*>/, "");
  const data = JSON.stringify(list).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<svg xmlns="${NS}" width="${x1 - x0}" height="${y1 - y0}" viewBox="${x0} ${y0} ${x1 - x0} ${y1 - y0}" data-mdcraft="${data}">${inner}`;
}

const distance = (px: number, py: number, x: number, y: number, x2: number, y2: number) => {
  const len = (x2 - x) ** 2 + (y2 - y) ** 2;
  const k = len ? Math.max(0, Math.min(1, ((px - x) * (x2 - x) + (py - y) * (y2 - y)) / len)) : 0;
  return Math.hypot(px - x - k * (x2 - x), py - y - k * (y2 - y));
};
/** Czy punkt leży na kształcie. Prostokąt i elipsę łapie się także za środek. */
export function touches(s: Shape, x: number, y: number) {
  if (s.kind === "text" || s.kind === "rect" || s.kind === "ellipse") {
    const [a, b, c, d] = bounds([s]);
    return x >= a && x <= c && y >= b && y <= d;
  }
  const near = s.width / 2 + 6;
  if (s.at.length === 2) return Math.hypot(x - s.at[0], y - s.at[1]) < near;
  for (let i = 0; i + 3 < s.at.length; i += 2) if (distance(x, y, s.at[i], s.at[i + 1], s.at[i + 2], s.at[i + 3]) < near) return true;
  return false;
}

/** Zwraca treść pliku SVG albo null. */
export function openDrawing(start: Shape[] = []) {
  const title = t("Rysunek", "Drawing");
  const names: Record<Tool, [string, string]> = {
    pen: ["✎", t("Pióro", "Pen")], line: ["╱", t("Linia", "Line")], arrow: ["→", t("Strzałka", "Arrow")], rect: ["▭", t("Prostokąt", "Rectangle")],
    ellipse: ["◯", t("Elipsa", "Ellipse")], text: ["T", t("Tekst", "Text")], move: ["✥", t("Przesuń", "Move")], erase: ["⌫", t("Gumka", "Eraser")],
  };
  return dialog<string>(
    (done) => {
      let list = [...start];
      let past: Shape[][] = [];
      let next: Shape[][] = [];
      let tool: Tool = "pen";
      let color = COLORS[0];
      let width = WIDTHS[0];
      const board = document.createElementNS(NS, "svg");
      board.setAttribute("class", "board");
      board.setAttribute("aria-label", title);
      const layer = board.appendChild(document.createElementNS(NS, "g"));
      const box = h("div", { class: "board-box" });
      box.append(board);
      const undo = h("button", { type: "button", class: "small", onclick: () => step(past, next) }, t("Cofnij", "Undo"));
      const redo = h("button", { type: "button", class: "small", onclick: () => step(next, past) }, t("Ponów", "Redo"));
      const save = h("button", { type: "button", class: "primary", onclick: () => done(drawingSvg(list)) }, t("Wstaw", "Insert"));
      const draw = (extra?: Shape) => {
        layer.replaceChildren(...list.map(node), ...(extra ? [node(extra)] : []));
        undo.disabled = !past.length;
        redo.disabled = !next.length;
        save.disabled = !list.length;
      };
      const change = (to: Shape[]) => {
        past.push(list);
        next = [];
        list = to;
        draw();
      };
      const step = (from: Shape[][], to: Shape[][]) => {
        const s = from.pop();
        if (!s) return;
        to.push(list);
        list = s;
        draw();
      };
      if (start.length) {
        // Stary rysunek mógł wyjść poza lewą lub górną krawędź tablicy.
        const [x, y] = bounds(start);
        const [dx, dy] = [Math.max(0, 16 - x), Math.max(0, 16 - y)].map(r1);
        if (dx || dy) list = start.map((s) => ({ ...s, at: s.at.map((v, i) => r1(v + (i % 2 ? dy : dx))) }));
      }
      const [, , right, bottom] = list.length ? bounds(list) : [0, 0, 0, 0];
      board.style.minWidth = `${Math.ceil(right) + 40}px`;
      board.style.minHeight = `${Math.ceil(bottom) + 40}px`;
      const point = (e: PointerEvent) => {
        const b = board.getBoundingClientRect();
        return [r1(e.clientX - b.left), r1(e.clientY - b.top)];
      };
      const write = (x: number, y: number) => {
        const a = h("textarea", { class: "board-text", rows: 2, "aria-label": t("Tekst na rysunku", "Text on the drawing") });
        a.style.left = `${x}px`;
        a.style.top = `${y - 18}px`;
        a.style.color = color;
        let over = false;
        const end = (keep: boolean) => {
          if (over) return;
          over = true;
          const text = a.value.trimEnd();
          a.remove();
          if (keep && text) change([...list, { kind: "text", at: [x, y], color, width, text }]);
        };
        a.onblur = () => end(true);
        a.onkeydown = (e) => {
          e.stopPropagation();
          if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey)) {
            e.preventDefault();
            end(e.key === "Enter");
          }
        };
        box.append(a);
        a.focus();
      };
      board.onpointerdown = (e) => {
        if (e.button) return;
        const [x, y] = point(e);
        if (tool === "text") {
          e.preventDefault();
          // Kliknięcie poza polem najpierw kończy poprzedni napis.
          (document.activeElement as HTMLElement | null)?.blur();
          return write(x, y);
        }
        board.setPointerCapture(e.pointerId);
        const hit = list.findLastIndex((s) => touches(s, x, y));
        let now: Shape | undefined;
        const before = list;
        if (tool === "erase" || tool === "move") {
          if (hit < 0) return;
          if (tool === "erase") return change(list.filter((_, i) => i !== hit));
        } else now = { kind: tool, at: tool === "pen" ? [x, y] : [x, y, x, y], color, width };
        draw(now);
        board.onpointermove = (ev) => {
          const [a, b] = point(ev);
          if (!now) list = before.map((s, i) => (i === hit ? { ...s, at: s.at.map((v, j) => r1(v + (j % 2 ? b - y : a - x))) } : s));
          else if (now.kind === "pen") {
            const n = now.at.length;
            if (Math.hypot(a - now.at[n - 2], b - now.at[n - 1]) < 1.5) return;
            now.at.push(a, b);
          } else now.at = [x, y, a, b];
          draw(now);
        };
        const stop = () => {
          board.onpointermove = board.onpointerup = board.onpointercancel = null;
          const moved = list;
          list = before;
          if (!now) {
            if (moved !== before) change(moved);
          } else if (now.kind === "pen" || Math.hypot(now.at[2] - x, now.at[3] - y) > 3) change([...list, now]);
          else draw();
        };
        board.onpointerup = board.onpointercancel = stop;
      };
      const pressed = (group: HTMLElement[], on: HTMLElement) => group.forEach((b) => b.setAttribute("aria-pressed", String(b === on)));
      const choose = <T>(items: readonly T[], make: (x: T) => HTMLButtonElement, pick: (x: T) => void) => {
        const all = items.map((x) => {
          const b = make(x);
          b.type = "button";
          b.onclick = () => {
            pick(x);
            pressed(all, b);
          };
          return b;
        });
        pressed(all, all[0]);
        return all;
      };
      const label = (s: string) => ({ title: s, "aria-label": s });
      const colors = [t("Czarny", "Black"), t("Czerwony", "Red"), t("Niebieski", "Blue"), t("Zielony", "Green"), t("Pomarańczowy", "Orange"), t("Fioletowy", "Purple")];
      const bar = h(
        "div",
        { class: "board-bar", role: "toolbar", "aria-label": t("Narzędzia", "Tools") },
        ...choose(TOOLS, (x) => h("button", { class: "flag", ...label(names[x][1]) }, names[x][0]), (x) => {
          tool = x;
          board.dataset.tool = x;
        }),
        h("span", { class: "gap" }),
        ...choose(COLORS, (x) => h("button", { class: "swatch", style: `--c:${x}`, ...label(colors[COLORS.indexOf(x)]) }), (x) => (color = x)),
        h("span", { class: "gap" }),
        ...choose(WIDTHS, (x) => h("button", { class: "flag", ...label(`${t("Grubość", "Thickness")} ${x}`) }, h("i", { class: "thick", style: `height:${x}px` })), (x) => (width = x)),
        h("span", { class: "grow" }),
        undo,
        redo,
      );
      const body = h("div", { class: "draw-in" }, h("h2", {}, title), bar, box, h("div", { class: "actions" }, h("button", { type: "button", onclick: () => done(null) }, t("Anuluj", "Cancel")), save));
      body.onkeydown = (e) => {
        if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z") return;
        e.preventDefault();
        if (e.shiftKey) step(next, past);
        else step(past, next);
      };
      queueMicrotask(() => {
        const d = body.closest("dialog")!;
        // Przypadkowy Escape albo kliknięcie obok nie mogą skasować rysunku.
        d.onmousedown = null;
        d.oncancel = (e) => {
          if (!past.length) return;
          e.preventDefault();
          void ask(t("Porzucić rysunek?", "Discard the drawing?"), t("Zmian nie da się odzyskać.", "The changes can’t be recovered."), [{ id: "yes", label: t("Porzuć", "Discard"), kind: "danger" }]).then((a) => a && done(null));
        };
      });
      draw();
      return [body];
    },
    "modal draw",
    title,
  );
}
