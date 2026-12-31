// Udaje stronę Rust w zwykłej przeglądarce. Służy tylko testom interfejsu.
(() => {
  const enc = new TextEncoder(), dec = new TextDecoder("utf-8", { ignoreBOM: true });
  const fs = (window.__fs = window.__seed ?? {});
  const drafts = (window.__drafts = JSON.parse(localStorage.drafts ?? "{}"));
  const calls = (window.__calls = []);
  const cbs = {}; let id = 0; const listeners = {};
  const stamp = (s) => { let h = 7; for (let i = 0; i < s.length; i += Math.max(1, s.length >> 10)) h = (h * 31 + s.charCodeAt(i)) | 0; return `1-${s.length}-${h}`; };
  const buf = (s) => enc.encode(s).buffer;
  window.__emit = (e, payload) => (listeners[e] ?? []).forEach((h) => cbs[h]?.({ event: e, id: 0, payload }));
  const cmd = {
    boot: () => ({ session: JSON.parse(localStorage.session ?? "null"), files: window.__files ?? [], os: "test", version: "1.0.0" }),
    open_document: ({ path }) => { if (!(path in fs)) throw "brak pliku"; const s = fs[path]; return buf(JSON.stringify({ path, format: { encoding: "utf8", eol: "lf" }, stamp: stamp(s), readonly: false }) + "\n" + s); },
    save_document: (b, m) => { if (m.known && fs[m.path] !== undefined && stamp(fs[m.path]) !== m.known) throw "conflict"; fs[m.path] = dec.decode(b); return stamp(fs[m.path]); },
    disk_state: ({ path, known }) => (path in fs ? (stamp(fs[path]) === known ? "same" : "changed") : "missing"),
    render_html: (b) => buf(window.__html ?? `<h1 data-sourcepos="1:1-1:2">P</h1><p>${dec.decode(b).length}</p>`),
    list_dir: ({ path }) => { const o = new Map(); for (const p of Object.keys(fs)) if (p.startsWith(path + "/")) { const r = p.slice(path.length + 1).split("/"); o.set(r[0], { name: r[0], path: `${path}/${r[0]}`, dir: r.length > 1 }); } return [...o.values()].sort((a, b) => b.dir - a.dir || a.name.localeCompare(b.name)); },
    list_files: ({ root }) => Object.keys(fs).filter((p) => p.startsWith(root + "/")),
    search: ({ query }) => ({ hits: Object.entries(fs).flatMap(([path, s]) => s.split("\n").flatMap((l, i) => { const c = l.indexOf(query); return c < 0 ? [] : [{ path, line: i + 1, col: c, len: query.length, preview: l, preview_at: c }]; })), truncated: false, skipped: 0 }),
    backlinks: () => [], create_file: ({ path }) => { if (path in fs) throw "exists"; fs[path] = ""; }, create_folder: () => {},
    rename_plan: ({ from }) => { const s = from.split("/").pop().replace(".md", ""); const f = Object.values(fs).filter((t) => t.includes(`[[${s}]]`)); return { files: f.length, links: f.length, failed: [] }; },
    rename_path: ({ root, from, to, skip }) => {
      fs[to] = fs[from]; delete fs[from];
      const n = (p) => p.split("/").pop().replace(".md", "");
      if (root) for (const p of Object.keys(fs)) if (!skip.includes(p)) fs[p] = fs[p].replaceAll(`[[${n(from)}]]`, `[[${n(to)}]]`);
      return { files: 0, links: 0, failed: [] };
    },
    relink: (b, m) => { const s = dec.decode(b), n = (p) => p.split("/").pop().replace(".md", ""), i = s.indexOf(`[[${n(m.from)}]]`); return i < 0 ? [] : [{ from: i + 2, to: i + 2 + n(m.from).length, insert: n(m.to) }]; },
    git_status: () => window.__git ?? null,
    bibliography: () => window.__bib ?? [],
    check_grammar: (b, m) => { if (!window.__lt) throw "offline"; const s = JSON.parse(dec.decode(b)).annotation.map((x) => x.text ?? x.markup).join(""); const i = s.indexOf("Wziąść"); return i < 0 ? [] : [{ message: "Błąd", offset: i, length: 6, replacements: [{ value: "Wziąć" }] }]; },
    list_plugins: () => [{ file: "a.js", name: "Tekst", commands: [{ id: "up", name: "Wielkie litery" }], error: "" }],
    run_plugin: (b) => buf(JSON.parse(dec.decode(b)).text.toUpperCase()),
    plugin_folder: () => "/p/a.js", trash_path: ({ path }) => { delete fs[path]; },
    save_image: (_, m) => `assets/${m.name}`, read_image: () => { throw "brak"; },
    save_session: ({ session }) => { localStorage.session = JSON.stringify(session); },
    save_draft: (b, m) => { drafts[m] = dec.decode(b); localStorage.drafts = JSON.stringify(drafts); },
    load_draft: ({ id }) => buf(drafts[id]), drop_draft: ({ id }) => { delete drafts[id]; localStorage.drafts = JSON.stringify(drafts); },
    "plugin:event|listen": ({ event, handler }) => { (listeners[event] ??= []).push(handler); return handler; },
    "plugin:dialog|save": () => window.__savePath ?? null, "plugin:dialog|open": () => window.__openPath ?? null,
  };
  cmd["plugin:updater|check"] = () => window.__update ?? null;
  cmd["plugin:updater|download"] = ({ onEvent }) => { const f = cbs[onEvent.id]; f({ index: 0, message: { event: "Started", data: { contentLength: 100 } } }); f({ index: 1, message: { event: "Progress", data: { chunkLength: 100 } } }); f({ index: 2, message: { event: "Finished" } }); return 9; };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    transformCallback: (f) => { cbs[++id] = f; return id; }, unregisterCallback: (i) => delete cbs[i],
    invoke: async (c, a, o) => { calls.push(c); const h = o?.headers?.["x-meta"]; return cmd[c]?.(a ?? {}, h && JSON.parse(decodeURIComponent(h))) ?? null; },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
})();
