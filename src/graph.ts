/** Graf powiązań między notatkami na elemencie canvas. */
import { plural, t } from "./i18n";
import { stem } from "./text";
import { dialog, h } from "./ui";

export interface Graph {
  files: string[];
  links: [number, number][];
}
interface Point {
  x: number;
  y: number;
  vx: number;
  vy: number;
}
const REACH = 160;

/** Układ sił. Odpychają się tylko bliskie punkty, więc czas nie rośnie z kwadratem liczby notatek. */
export class Layout {
  readonly points: Point[];
  heat = 1;
  constructor(
    readonly links: [number, number][],
    n: number,
  ) {
    // Spirala zamiast losowych miejsc: ten sam folder daje zawsze ten sam obraz.
    this.points = Array.from({ length: n }, (_, i) => ({ x: Math.cos(i * 2.4) * 14 * Math.sqrt(i + 1), y: Math.sin(i * 2.4) * 14 * Math.sqrt(i + 1), vx: 0, vy: 0 }));
  }
  step() {
    const { points, links } = this;
    const cells = new Map<string, number[]>();
    const cell = (v: number) => Math.floor(v / REACH);
    points.forEach((p, i) => {
      const k = `${cell(p.x)},${cell(p.y)}`;
      const c = cells.get(k);
      if (c) c.push(i);
      else cells.set(k, [i]);
    });
    points.forEach((p, i) => {
      for (let a = -1; a <= 1; a++)
        for (let b = -1; b <= 1; b++)
          for (const j of (cells.get(`${cell(p.x) + a},${cell(p.y) + b}`) ?? []).slice(0, 60)) {
            if (i === j) continue;
            const dx = p.x - points[j].x || (i - j) * 0.01;
            const dy = p.y - points[j].y || 0.01;
            const d2 = Math.max(dx * dx + dy * dy, 25);
            if (d2 > REACH * REACH) continue;
            p.vx += (dx / d2) * 120;
            p.vy += (dy / d2) * 120;
          }
      p.vx -= p.x * 0.006;
      p.vy -= p.y * 0.006;
    });
    for (const [a, b] of links) {
      const [p, q] = [points[a], points[b]];
      const d = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      const f = ((d - 70) / d) * 0.04;
      p.vx += (q.x - p.x) * f;
      p.vy += (q.y - p.y) * f;
      q.vx -= (q.x - p.x) * f;
      q.vy -= (q.y - p.y) * f;
    }
    for (const p of points) {
      const v = Math.hypot(p.vx, p.vy);
      const k = (v > 30 ? 30 / v : 1) * this.heat;
      p.x += p.vx * k;
      p.y += p.vy * k;
      p.vx *= 0.6;
      p.vy *= 0.6;
    }
    this.heat *= 0.985;
  }
}

/** Zostawia notatki połączone z `at` najwyżej dwoma linkami. */
export function around(g: Graph, at: number, depth = 2): Graph {
  let edge = new Set([at]);
  const keep = new Set(edge);
  for (let d = 0; d < depth; d++) {
    const next = new Set<number>();
    for (const [a, b] of g.links) {
      if (edge.has(a) && !keep.has(b)) next.add(b);
      if (edge.has(b) && !keep.has(a)) next.add(a);
    }
    for (const x of next) keep.add(x);
    edge = next;
  }
  const ids = [...keep].sort((a, b) => a - b);
  const at2 = new Map(ids.map((x, i) => [x, i]));
  return { files: ids.map((i) => g.files[i]), links: g.links.filter(([a, b]) => at2.has(a) && at2.has(b)).map(([a, b]) => [at2.get(a)!, at2.get(b)!]) };
}

/** Zwraca wybraną notatkę albo null. */
export function openGraph(all: Graph, current: string | null) {
  const label = t("Graf powiązań", "Link graph");
  let frame = 0;
  let observer: ResizeObserver | undefined;
  return dialog<string>(
    (done) => {
      const canvas = h("canvas", { class: "graph", role: "img" });
      const find = h("input", { type: "search", placeholder: t("Znajdź notatkę", "Find a note"), "aria-label": t("Znajdź notatkę", "Find a note"), spellcheck: "false" });
      const near = h("input", { type: "checkbox" });
      const info = h("span", { class: "graph-info", "aria-live": "polite" });
      const here = current ? all.files.indexOf(current) : -1;
      let g = all;
      let lay = new Layout([], 0);
      let view = { x: 0, y: 0, k: 1 };
      let hover = -1;
      let touched = false;
      const css = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
      const degree = () => {
        const d = new Array<number>(g.files.length).fill(0);
        for (const [a, b] of g.links) {
          d[a]++;
          d[b]++;
        }
        return d;
      };
      let deg: number[] = [];
      let names: string[] = [];
      const radius = (i: number) => 4 + Math.min(10, Math.sqrt(deg[i]) * 1.8);
      const hits = () => {
        const q = find.value.trim().toLowerCase();
        return q ? names.flatMap((n, i) => (n.toLowerCase().includes(q) ? [i] : [])) : [];
      };
      const fit = () => {
        const xs = lay.points.map((p) => p.x);
        const ys = lay.points.map((p) => p.y);
        if (!xs.length) return;
        const [x0, x1, y0, y1] = [xs.reduce((a, b) => Math.min(a, b)), xs.reduce((a, b) => Math.max(a, b)), ys.reduce((a, b) => Math.min(a, b)), ys.reduce((a, b) => Math.max(a, b))];
        view = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, k: Math.min(2, canvas.clientWidth / (x1 - x0 + 160), canvas.clientHeight / (y1 - y0 + 90)) };
      };
      const draw = () => {
        const c = canvas.getContext("2d")!;
        const { clientWidth: w, clientHeight: ht } = canvas;
        const r = devicePixelRatio;
        c.setTransform(r, 0, 0, r, 0, 0);
        c.clearRect(0, 0, w, ht);
        const at = (i: number) => [(lay.points[i].x - view.x) * view.k + w / 2, (lay.points[i].y - view.y) * view.k + ht / 2] as const;
        const [line, text, soft, accent] = ["--line", "--text", "--soft", "--accent"].map(css);
        const found = new Set(hits());
        const linked = new Set<number>();
        for (const [a, b] of g.links) {
          const on = hover === a || hover === b;
          if (on) linked.add(a).add(b);
          c.strokeStyle = on ? accent : line;
          c.beginPath();
          c.moveTo(...at(a));
          c.lineTo(...at(b));
          c.stroke();
        }
        c.textAlign = "center";
        c.font = `12px ${css("--ui")}`;
        lay.points.forEach((_, i) => {
          const [x, y] = at(i);
          const mark = g.files[i] === current || found.has(i) || linked.has(i) || i === hover;
          c.fillStyle = mark ? accent : soft;
          c.beginPath();
          c.arc(x, y, radius(i), 0, 7);
          c.fill();
          // Przy wielu notatkach podpisy zlałyby się w jedną plamę.
          if (!mark && (g.files.length > 60 || view.k < 0.5) && view.k < 1.4) return;
          c.fillStyle = text;
          c.fillText(names[i].length > 32 ? `${names[i].slice(0, 32)}…` : names[i], x, y + radius(i) + 13);
        });
      };
      const loop = () => {
        cancelAnimationFrame(frame);
        const tick = () => {
          lay.step();
          if (!touched) fit();
          draw();
          if (lay.heat > 0.02) frame = requestAnimationFrame(tick);
        };
        // Ktoś, kto ogranicza animacje, widzi od razu gotowy układ.
        if (matchMedia("(prefers-reduced-motion: reduce)").matches) while (lay.heat > 0.02) lay.step();
        else for (let i = 0; i < 60; i++) lay.step();
        tick();
      };
      const load = () => {
        g = near.checked && here >= 0 ? around(all, here) : all;
        lay = new Layout(g.links, g.files.length);
        deg = degree();
        names = g.files.map(stem);
        touched = false;
        info.textContent = `${plural(g.files.length, "notatka", "notatki", "notatek", ["note", "notes"])}, ${plural(g.links.length, "link", "linki", "linków", ["link", "links"])}`;
        canvas.setAttribute("aria-label", `${label}: ${info.textContent}`);
        loop();
      };
      const pick = (e: MouseEvent) => {
        const b = canvas.getBoundingClientRect();
        const x = (e.clientX - b.left - b.width / 2) / view.k + view.x;
        const y = (e.clientY - b.top - b.height / 2) / view.k + view.y;
        let best = -1;
        let near = Infinity;
        lay.points.forEach((p, i) => {
          const d = Math.hypot(p.x - x, p.y - y) * view.k;
          if (d < radius(i) + 6 && d < near) [best, near] = [i, d];
        });
        return best;
      };
      let drag: { x: number; y: number; moved: boolean } | null = null;
      canvas.onpointerdown = (e) => {
        drag = { x: e.clientX, y: e.clientY, moved: false };
        canvas.setPointerCapture(e.pointerId);
      };
      canvas.onpointermove = (e) => {
        if (drag) {
          const [dx, dy] = [e.clientX - drag.x, e.clientY - drag.y];
          if (!drag.moved && Math.hypot(dx, dy) < 4) return;
          drag = { x: e.clientX, y: e.clientY, moved: true };
          touched = true;
          view.x -= dx / view.k;
          view.y -= dy / view.k;
          return draw();
        }
        const i = pick(e);
        if (i === hover) return;
        hover = i;
        canvas.style.cursor = i < 0 ? "grab" : "pointer";
        draw();
      };
      canvas.onpointerup = (e) => {
        const click = drag && !drag.moved;
        drag = null;
        const i = click ? pick(e) : -1;
        if (i >= 0) done(g.files[i]);
      };
      canvas.onwheel = (e) => {
        e.preventDefault();
        touched = true;
        view.k = Math.max(0.05, Math.min(6, view.k * Math.exp(-e.deltaY * 0.002)));
        draw();
      };
      find.oninput = draw;
      find.onkeydown = (e) => {
        const i = hits()[0];
        if (e.key === "Enter" && i !== undefined) done(g.files[i]);
      };
      near.onchange = load;
      observer = new ResizeObserver(() => {
        canvas.width = canvas.clientWidth * devicePixelRatio;
        canvas.height = canvas.clientHeight * devicePixelRatio;
        if (!touched) fit();
        draw();
      });
      observer.observe(canvas);
      queueMicrotask(() => {
        load();
        find.focus();
      });
      return [
        h("div", { class: "graph-top" }, h("h2", {}, label), info, h("span", { class: "grow" }), here >= 0 ? h("label", { class: "merge-all" }, near, t("Tylko wokół tej notatki", "Only around this note")) : null, find, h("button", { type: "button", class: "small", onclick: () => done(null) }, t("Zamknij", "Close"))),
        canvas,
      ];
    },
    "modal graph-box",
    label,
  ).finally(() => {
    cancelAnimationFrame(frame);
    observer?.disconnect();
  });
}
