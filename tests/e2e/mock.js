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
  // Uproszczona zamiana: zwykły tekst, bez wyrażeń regularnych.
  const plan = (root, f, count) => Object.entries(fs).filter(([p, s]) => p.startsWith(root + "/") && f(s) !== s).map(([path, s]) => { const b = f(s).split("\n"); return { path, count: count(s), samples: s.split("\n").flatMap((l, i) => (l === b[i] ? [] : [{ line: i + 1, before: l, after: b[i] }])).slice(0, 20) }; });
  const apply = (files, f, count) => { const r = { files: 0, changes: 0, failed: [] }; for (const p of files) { if (window.__locked?.includes(p)) { r.failed.push(p); continue; } r.files++; r.changes += count(fs[p]); fs[p] = f(fs[p]); } return r; };
  const loose = (p) => new RegExp(`(?<!\\[\\[)\\b${p.split("/").pop().replace(".md", "")}\\b(?!\\]\\])`);
  const metaFix = ({ from, to, value }) => (s) => (from ? s.replace(new RegExp(`^${from}:.*\n`, "m"), (l) => (to ? l.replace(from, to) : "")) : s.includes(`\n${to}:`) ? s : s.replace(/^---\n/, `---\n${to}: ${value}\n`));
  const seal = (b) => { const [p, text] = Object.values(JSON.parse(dec.decode(b))); return `AGE|${p.length}|${text}`; };
  const unseal = (s, b) => { const [p] = Object.values(JSON.parse(dec.decode(b))), head = `AGE|${p.length}|`; if (!s.startsWith(head)) throw "password"; return s.slice(head.length); };
  window.__images ??= {};
  const cmd = {
    boot: () => ({ session: JSON.parse(localStorage.session ?? "null"), shared: JSON.parse(localStorage.shared ?? "null"), updates: window.__updates ?? true, files: window.__files ?? [], os: "test", version: "1.0.0" }),
    open_document: ({ path }) => { if (!(path in fs)) throw "brak pliku"; const s = fs[path]; return buf(JSON.stringify({ path, format: { encoding: "utf8", eol: "lf" }, stamp: stamp(s), readonly: false }) + "\n" + s); },
    save_document: (b, m) => { if (m.known && fs[m.path] !== undefined && stamp(fs[m.path]) !== m.known) throw "conflict"; fs[m.path] = dec.decode(b); return stamp(fs[m.path]); },
    disk_state: ({ path, known }) => (path in fs ? (stamp(fs[path]) === known ? "same" : "changed") : "missing"),
    render_html: (b) => buf(window.__html ?? `<h1 data-sourcepos="1:1-1:2">P</h1><p>${dec.decode(b).length}</p>`),
    list_dir: ({ path, hidden }) => { const o = new Map(); for (const p of Object.keys(fs)) if (p.startsWith(path + "/")) { const r = p.slice(path.length + 1).split("/"); if (hidden || r[0][0] !== ".") o.set(r[0], { name: r[0], path: `${path}/${r[0]}`, dir: r.length > 1, modified: window.__times?.[p]?.[0] ?? 0, created: window.__times?.[p]?.[1] ?? 0 }); } return [...o.values()].sort((a, b) => b.dir - a.dir || a.name.localeCompare(b.name)); },
    list_files: ({ root }) => Object.keys(fs).filter((p) => p.startsWith(root + "/")),
    search: ({ query }) => ({ hits: Object.entries(fs).flatMap(([path, s]) => s.split("\n").flatMap((l, i) => { const c = l.indexOf(query); return c < 0 ? [] : [{ path, line: i + 1, col: c, len: query.length, preview: l, preview_at: c }]; })), truncated: false, skipped: 0 }),
    titles: ({ paths }) => Object.fromEntries(paths.flatMap((p) => { const m = /^# (.+)$/m.exec(fs[p] ?? ""); return m ? [[p, m[1]]] : []; })),
    replace_plan: ({ root, options: o }) => { if (o.query === "(") throw "regex"; return plan(root, (s) => s.replaceAll(o.query, () => o.replacement), (s) => s.split(o.query).length - 1); },
    replace_apply: ({ files, options: o, history }) => { window.__applied = { files, history }; return apply(files, (s) => s.replaceAll(o.query, () => o.replacement), (s) => s.split(o.query).length - 1); },
    tag_plan: ({ root, from, to }) => plan(root, (s) => s.replaceAll(`#${from}`, () => (to ? `#${to}` : "")), (s) => s.split(`#${from}`).length - 1),
    tag_apply: ({ files, from, to, history }) => { window.__applied = { files, from, to, history }; return apply(files, (s) => s.replaceAll(`#${from}`, () => (to ? `#${to}` : "")), (s) => s.split(`#${from}`).length - 1); },
    // Uproszczenie: tylko [[#Nagłówek]] w dokumencie i [[Plan#Nagłówek]] w innych plikach.
    heading_plan: (b, m) => {
      const d = JSON.parse(dec.decode(b)), [x, y] = [d.before, d.after].map((s) => s.split("\n")), i = x.findIndex((l, n) => l !== y[n]), [from, to] = [x[i], y[i]].map((l) => l.replace(/^#+ /, ""));
      if (x.includes(y[i])) throw "exists";
      window.__heading = [from, to];
      const s = x.join("\n"), at = s.indexOf(`[[#${from}]]`);
      return { own: at < 0 ? [] : [{ from: at + 3, to: at + 3 + from.length, insert: to }], others: m.root ? plan(m.root, (s) => s.replaceAll(`[[Plan#${from}]]`, `[[Plan#${to}]]`), (s) => s.split(`[[Plan#${from}]]`).length - 1).filter((c) => c.path !== m.doc) : [] };
    },
    heading_apply: (b) => { const [from, to] = window.__heading; return apply(JSON.parse(dec.decode(b)).files, (s) => s.replaceAll(`[[Plan#${from}]]`, `[[Plan#${to}]]`), (s) => s.split(`[[Plan#${from}]]`).length - 1); },
    // Uproszczenia: pola metadanych to linie przed „---”, wzmianka to nazwa pliku bez nawiasów.
    meta_names: () => window.__meta ?? [{ name: "status", files: 2 }],
    meta_plan: ({ root, op }) => plan(root, metaFix(op), () => 1),
    meta_apply: ({ files, op, history }) => { window.__applied = { files, op, history }; return apply(files, metaFix(op), () => 1); },
    aliases: () => window.__aliases ?? [],
    graph: () => { const files = Object.keys(fs), links = []; files.forEach((f, i) => { for (const m of fs[f].matchAll(/\[\[([^\]|#]+)/g)) { const j = files.findIndex((x) => x.endsWith(`/${m[1]}.md`)); if (j >= 0) links.push([i, j]); } }); return { files, links }; },
    mentions: ({ target }) => Object.entries(fs).flatMap(([path, s]) => s.split("\n").flatMap((l, i) => { const m = loose(target).exec(l); return m && path !== target ? [{ path, line: i + 1, col: m.index, len: m[0].length, preview: l, preview_at: m.index }] : []; })),
    mention_plan: ({ root, target }) => plan(root, (s) => s.replace(loose(target), (x) => `[[${x}]]`), () => 1).filter((c) => c.path !== target),
    mention_apply: ({ files, target }) => apply(files, (s) => s.replace(loose(target), (x) => `[[${x}]]`), () => 1),
    tasks: () => Object.entries(fs).flatMap(([path, s]) => s.split("\n").flatMap((l, i) => { const m = /^- \[([ x])\] (.+)$/.exec(l); return m ? [{ path, line: i + 1, text: m[2], done: m[1] === "x", due: /termin:(\S+)/.exec(l)?.[1] ?? null }] : []; })),
    task_toggle: ({ path, line, text, done }) => { const l = fs[path].split("\n"); if (!l[line - 1]?.endsWith(text)) return false; l[line - 1] = l[line - 1].replace(/\[.\]/, done ? "[x]" : "[ ]"); fs[path] = l.join("\n"); return true; },
    unused_files: () => window.__unused ?? { files: [], unread: [] },
    // „Szyfrowanie” w atrapie: długość hasła i treść za znacznikiem.
    open_secret: (b, path) => { const s = unseal(fs[path], b); return buf(JSON.stringify({ path, format: { encoding: "utf8", eol: "lf" }, stamp: stamp(fs[path]), readonly: false }) + "\n" + s); },
    save_secret: (b, m) => { if (m.known && stamp(fs[m.path]) !== m.known) throw "conflict"; fs[m.path] = seal(b); return stamp(fs[m.path]); },
    convert_secret: (b, path) => { const on = !path.endsWith(".age"), to = on ? `${path}.age` : path.slice(0, -4), [p] = Object.values(JSON.parse(dec.decode(b))); fs[to] = on ? `AGE|${p.length}|${fs[path]}` : unseal(fs[path], b); delete fs[path]; return to; },
    save_secret_draft: (b, m) => { drafts[m] = seal(b); localStorage.drafts = JSON.stringify(drafts); },
    load_secret_draft: (b, m) => buf(unseal(drafts[m], b)),
    save_drawing: (b, path) => { window.__images[path] = dec.decode(b); },
    embed: ({ target }) => { const e = window.__embeds?.[target]; if (!e) throw "missing"; return e; },
    import_document: ({ from, dir }) => { if (window.__importError) throw window.__importError; const p = `${dir}/${from.split("/").pop().replace(/\.[^.]+$/, "")}.md`; fs[p] = window.__imported ?? "# Import\n"; return p; },
    citation_styles: () => window.__styles ?? [{ id: "apa", name: "APA" }, { id: "ieee", name: "IEEE" }],
    format_citations: ({ style, groups }) => window.__cited ?? { citations: groups.map((g) => `(${style}: ${g.items.map((i) => i.key).join("; ")})`), bibliography: [...new Set(groups.flatMap((g) => g.items.map((i) => i.key)))].map((key) => ({ key, html: `<i>${key}</i>` })) },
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
    user_folder: ({ kind }) => `/data/${kind}`, list_themes: () => ["Papier.css"], load_theme: () => ":root { --bg: rgb(251, 246, 234); }",
    list_versions: ({ path }) => (window.__history?.[path] ?? []).map((_, i) => ({ id: `${i}-s`, time: 1.7e12 + i * 6e5, size: 1 })).reverse(),
    load_version: ({ path, id }) => buf(window.__history[path][parseInt(id)]), clear_history: () => {},
    export_file: (b, m) => { (window.__exports ??= []).push({ ...m, html: dec.decode(b) }); }, has_pandoc: () => window.__pandoc ?? true,
    ai_models: ({ agent }) => { if (agent === "chatgpt") throw "missing"; return [{ id: `${agent}-1`, name: `${agent} 1` }, { id: `${agent}-2`, name: `${agent} 2` }]; },
    ai_ask: (b, m) => { window.__asked = [...m, dec.decode(b)]; if (window.__slow) return new Promise((_, no) => (window.__stop = () => no("cancelled"))); return buf("poprawione"); },
    ai_cancel: () => window.__stop?.(),
    tags: () => [{ name: "praca", files: 2 }, { name: "praca/pilne", files: 1 }],
    tag_hits: ({ tag }) => [{ path: "/w/Drugi.md", line: 1, col: 0, len: tag.length, preview: tag, preview_at: 0 }],
    git_commit: ({ files, message }) => { window.__commit = { files, message }; window.__git = { branch: "main", files: {} }; return "abc1234"; },
    save_shared: ({ shared }) => { localStorage.shared = JSON.stringify(shared); }, open_window: ({ files }) => { (window.__opened ??= []).push(files); },
    window_count: () => window.__windows ?? 1, close_window: () => { window.__closed = true; }, persist_others: () => {}, persisted: () => {}, quit: () => { window.__quit = true; },
    trash_path: ({ path }) => { delete fs[path]; },
    save_image: (b, m) => { window.__images[`${m.doc.replace(/\/[^/]*$/, "")}/assets/${m.name}`] = dec.decode(b); return `assets/${m.name}`; }, read_image: ({ path }) => { if (!(path in window.__images)) throw "brak"; return buf(window.__images[path]); },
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
