/** Tyle DOM, ile PlantUML potrzebuje do złożenia SVG. W wątku roboczym prawdziwego nie ma. */
const esc = (s: string) =>
  s.replace(/[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export class Node {
  parent: Node | null = null;
  kids: Node[] = [];
  attrs = new Map<string, string>();
  /** Ustawiany tylko na elementach do mierzenia tekstu, więc nie trafia do wyniku. */
  style: Record<string, string> = {};
  /** `raw` to gotowy fragment SVG, na przykład z układu Graphviz. */
  constructor(readonly tagName: string, private text = "", private raw = false) {}
  get ownerDocument() {
    return fakeDocument;
  }
  get firstChild() {
    return this.kids[0] ?? null;
  }
  get textContent(): string {
    return this.tagName ? this.kids.map((k) => k.textContent).join("") : this.text;
  }
  set textContent(s: string) {
    this.kids = [];
    if (s) this.appendChild(new Node("", String(s)));
  }
  setAttribute(name: string, value: unknown) {
    this.attrs.set(name, String(value));
  }
  setAttributeNS(_: string | null, name: string, value: unknown) {
    this.setAttribute(name, value);
  }
  removeChild(n: Node) {
    this.kids = this.kids.filter((k) => k !== n);
    n.parent = null;
    return n;
  }
  appendChild(n: Node) {
    n.parent?.removeChild(n);
    n.parent = this;
    this.kids.push(n);
    return n;
  }
  getBBox() {
    const size = parseFloat(this.attrs.get("font-size") ?? "") || 14;
    const ctx = new OffscreenCanvas(1, 1).getContext("2d")!;
    ctx.font = `${this.attrs.get("font-weight") ?? ""} ${size}px ${this.attrs.get("font-family") ?? "sans-serif"}`;
    const m = ctx.measureText(this.textContent);
    return { x: 0, y: -m.fontBoundingBoxAscent, width: m.width, height: m.fontBoundingBoxAscent + m.fontBoundingBoxDescent };
  }
  xml(): string {
    if (this.raw) return this.text;
    if (!this.tagName) return esc(this.text);
    const a = [...this.attrs].map(([k, v]) => ` ${k}="${esc(v)}"`).join("");
    return this.kids.length ? `<${this.tagName}${a}>${this.kids.map((k) => k.xml()).join("")}</${this.tagName}>` : `<${this.tagName}${a}/>`;
  }
}

const fakeDocument = {
  createElementNS: (ns: string, name: string) => {
    const n = new Node(name);
    if (name === "svg") n.setAttribute("xmlns", ns);
    return n;
  },
  createElement: (name: string) => (name === "canvas" ? canvas() : new Node(name)),
  createProcessingInstruction: () => new Node("", ""),
  importNode: (n: Node) => n,
  getElementById: () => null,
  body: new Node("body"),
  head: new Node("head"),
};

/** PNG bez kompresji, bo `OffscreenCanvas` nie zwraca obrazu od razu. */
export function png(rgba: Uint8ClampedArray, width: number, height: number) {
  const row = width * 4 + 1;
  const data = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) data.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * row + 1);
  const be = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const z = [0x78, 1];
  let a = 1;
  let b = 0;
  for (const x of data) b = (b + (a = (a + x) % 65521)) % 65521;
  for (let i = 0; i < data.length; i += 65535) {
    const part = data.subarray(i, i + 65535);
    z.push(i + 65535 >= data.length ? 1 : 0, part.length & 255, part.length >> 8, ~part.length & 255, (~part.length >> 8) & 255);
    for (const x of part) z.push(x);
  }
  z.push(...be(((b << 16) | a) >>> 0));
  const chunk = (type: string, body: number[]) => {
    const all = [...new TextEncoder().encode(type), ...body];
    let c = -1;
    for (const x of all) {
      c ^= x;
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    }
    return [...be(body.length), ...all, ...be(~c >>> 0)];
  };
  const out = [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, ...chunk("IHDR", [...be(width), ...be(height), 8, 6, 0, 0, 0]), ...chunk("IDAT", z), ...chunk("IEND", [])];
  let s = "";
  for (const x of out) s += String.fromCharCode(x);
  return `data:image/png;base64,${btoa(s)}`;
}

function canvas() {
  const c = new OffscreenCanvas(1, 1);
  const toDataURL = () => png(c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
  return Object.assign(c, { toDataURL });
}

export function installDom() {
  const g = globalThis as Record<string, unknown>;
  if (g.document) return;
  g.document = fakeDocument;
  g.window = { document: fakeDocument };
  g.XMLSerializer = class {
    serializeToString = (n: Node) => {
      const s = n.xml();
      return s.includes(" xlink:") && !n.attrs.has("xmlns:xlink") ? s.replace("<svg", '<svg xmlns:xlink="http://www.w3.org/1999/xlink"') : s;
    };
  };
  g.DOMParser = class {
    parseFromString = (s: string) => {
      const at = s.search(/<svg[\s>]/);
      return { documentElement: at < 0 ? null : new Node("svg", s.slice(at), true) };
    };
  };
}
