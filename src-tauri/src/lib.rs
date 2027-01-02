mod ai;
mod bib;
mod changes;
mod cli;
mod csl;
mod document;
mod embed;
mod export;
mod git;
mod grammar;
mod headings;
mod history;
mod import;
mod limits;
mod links;
mod meta;
mod notes;
mod plugins;
mod render;
mod secret;
mod tags;
mod tasks;
mod tools;
mod unused;
mod workspace;

use document::{DiskState, Format};
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    time::{Duration, Instant, SystemTime},
};
use tauri::{
    AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    WindowEvent,
    ipc::{InvokeBody, Request, Response},
};

type Res<T> = Result<T, String>;

#[derive(Default)]
struct App {
    /// Pliki dla okien, które jeszcze się wczytują. Klucz to etykieta okna.
    pending: Mutex<HashMap<String, Vec<PathBuf>>>,
    ready: Mutex<HashSet<String>>,
    /// Ostatnio używane okno. Tam trafiają pliki z systemu i polecenia z menu.
    last: Mutex<String>,
    watchers: Mutex<HashMap<String, RecommendedWatcher>>,
    /// Okna, które potwierdziły zapis szkiców, z ewentualnym błędem.
    saved: Mutex<HashMap<String, Option<String>>>,
    ai: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

// Teksty wędrują jako surowe bajty, bo JSON spowalnia duże dokumenty.

fn body(req: &Request<'_>) -> Res<Vec<u8>> {
    match req.body() {
        InvokeBody::Raw(b) => Ok(b.clone()),
        InvokeBody::Json(v) => serde_json::from_value(v.clone()).map_err(|e| e.to_string()),
    }
}

fn meta<T: DeserializeOwned>(req: &Request<'_>) -> Res<T> {
    let h = req
        .headers()
        .get("x-meta")
        .and_then(|h| h.to_str().ok())
        .ok_or("brak nagłówka")?;
    serde_json::from_str(&workspace::percent_decode(h)).map_err(|e| e.to_string())
}

/// Odpowiedź: jedna linia JSON z opisem, a po niej treść.
fn framed(head: &impl Serialize, text: &str) -> Res<Response> {
    let mut v = serde_json::to_vec(head).map_err(|e| e.to_string())?;
    v.push(b'\n');
    v.extend_from_slice(text.as_bytes());
    Ok(Response::new(v))
}

#[tauri::command(async)]
fn open_document(path: PathBuf) -> Res<Response> {
    let doc = document::load(&path)?;
    framed(&doc, &doc.text)
}

#[derive(Deserialize)]
struct SaveMeta {
    path: PathBuf,
    format: Format,
    known: Option<String>,
    #[serde(default)]
    history: bool,
}

#[tauri::command]
async fn save_document(app: AppHandle, request: Request<'_>) -> Res<String> {
    let m: SaveMeta = meta(&request)?;
    let text = String::from_utf8(body(&request)?).map_err(|e| e.to_string())?;
    let before = m.history.then(|| fs::read(&m.path).ok()).flatten();
    let stamp =
        document::save(&m.path, &text, m.format, m.known.as_deref()).map_err(|e| e.code())?;
    if m.history
        && let Ok(after) = document::encode(&text, m.format)
    {
        // Dokument jest już zapisany, więc brak miejsca na historię nie może zgłosić błędu zapisu.
        if let Err(e) = history::record(&history_dir(&app)?, &m.path, before.as_deref(), &after) {
            eprintln!("historia: {e}");
        }
    }
    Ok(stamp)
}

fn history_dir(app: &AppHandle) -> Res<PathBuf> {
    Ok(data_dir(app)?.join("history"))
}

#[tauri::command(async)]
fn list_versions(app: AppHandle, path: PathBuf) -> Res<Vec<history::Version>> {
    Ok(history::list(&history_dir(&app)?, &path))
}

#[tauri::command(async)]
fn load_version(app: AppHandle, path: PathBuf, id: String) -> Res<Response> {
    let bytes = history::load(&history_dir(&app)?, &path, &id)?;
    let (text, _) = document::decode(&bytes).ok_or("binary")?;
    Ok(Response::new(text.into_bytes()))
}

#[tauri::command(async)]
fn clear_history(app: AppHandle) -> Res<()> {
    let dir = history_dir(&app)?;
    if dir.exists() {
        fs::remove_dir_all(dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[derive(Deserialize)]
struct ExportMeta {
    path: PathBuf,
    format: String,
    title: String,
    lang: String,
}

#[tauri::command]
async fn export_file(app: AppHandle, request: Request<'_>) -> Res<()> {
    let m: ExportMeta = meta(&request)?;
    let html = body(&request)?;
    let user = export_dir(&app)?;
    blocking(move || export::write(&m.path, &m.format, &m.title, &m.lang, &html, &user)).await
}

/// Folder użytkownika ze wzorami `reference.docx` i `reference.odt` oraz stylami `.csl`.
fn export_dir(app: &AppHandle) -> Res<PathBuf> {
    Ok(data_dir(app)?.join("export"))
}

#[tauri::command]
async fn import_document(from: PathBuf, dir: PathBuf) -> Res<PathBuf> {
    blocking(move || import::run(&from, &dir)).await
}

#[tauri::command]
async fn citation_styles(app: AppHandle) -> Res<Vec<csl::StyleName>> {
    let user = export_dir(&app)?;
    blocking(move || Ok(csl::styles(&user))).await
}

/// `blocking` zamienia też panikę biblioteki przy nietypowym stylu na zwykły błąd.
#[tauri::command]
async fn format_citations(
    app: AppHandle,
    doc: PathBuf,
    names: Vec<String>,
    style: String,
    lang: String,
    groups: Vec<csl::Group>,
) -> Res<csl::Formatted> {
    let user = export_dir(&app)?;
    blocking(move || csl::format(&doc, &names, &style, &lang, &groups, &user)).await
}

#[tauri::command(async)]
fn has_pandoc() -> bool {
    tools::find("pandoc").is_some()
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Res<T> + Send + 'static) -> Res<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn ai_models(agent: String) -> Res<Vec<ai::Model>> {
    blocking(move || ai::models(&agent)).await
}

#[tauri::command]
async fn ai_ask(
    window: WebviewWindow,
    state: State<'_, App>,
    request: Request<'_>,
) -> Res<Response> {
    let (agent, model, task): (String, String, String) = meta(&request)?;
    let text = String::from_utf8(body(&request)?).map_err(|e| e.to_string())?;
    let stop = Arc::new(AtomicBool::new(false));
    let old = state
        .ai
        .lock()
        .unwrap()
        .insert(window.label().into(), stop.clone());
    if let Some(o) = old {
        o.store(true, Ordering::Relaxed);
    }
    blocking(move || ai::ask(&agent, &model, &task, &text, &stop))
        .await
        .map(|s| Response::new(s.into_bytes()))
}

#[tauri::command]
fn ai_cancel(window: WebviewWindow, state: State<'_, App>) {
    if let Some(s) = state.ai.lock().unwrap().remove(window.label()) {
        s.store(true, Ordering::Relaxed);
    }
}

#[tauri::command(async)]
fn tags(root: PathBuf) -> Vec<tags::Tag> {
    tags::all(&root)
}

#[tauri::command(async)]
fn tag_hits(root: PathBuf, tag: String) -> Vec<workspace::Hit> {
    tags::hits(&root, &tag)
}

#[tauri::command(async)]
fn tag_plan(root: PathBuf, from: String, to: Option<String>) -> Res<Vec<changes::Change>> {
    if let Some(t) = &to {
        tags::check_name(t)?;
    }
    Ok(changes::plan(&root, |t| {
        tags::edits(t, &from, to.as_deref())
    }))
}

#[tauri::command(async)]
fn tag_apply(
    app: AppHandle,
    files: Vec<PathBuf>,
    from: String,
    to: Option<String>,
    history: bool,
) -> Res<changes::Applied> {
    if let Some(t) = &to {
        tags::check_name(t)?;
    }
    let base = history.then(|| history_dir(&app)).transpose()?;
    Ok(changes::apply(&files, base.as_deref(), |t| {
        tags::edits(t, &from, to.as_deref())
    }))
}

#[derive(Deserialize)]
struct HeadingMeta {
    root: Option<PathBuf>,
    doc: PathBuf,
    history: bool,
}

#[derive(Deserialize)]
struct HeadingBody {
    /// Dokument przed zmianą nagłówka i po niej.
    before: String,
    after: String,
    /// Pliki do zmiany; w podglądzie pusta lista. W nagłówku żądania długa lista by się nie zmieściła.
    files: Vec<PathBuf>,
}

fn heading_request(request: &Request<'_>) -> Res<(HeadingMeta, HeadingBody, headings::Renamed)> {
    let m: HeadingMeta = meta(request)?;
    let b: HeadingBody = serde_json::from_slice(&body(request)?).map_err(|e| e.to_string())?;
    let files = m.root.as_deref().map(workspace::list_files);
    let r = headings::Renamed::new(files.unwrap_or_default(), &m.doc, &b.before, &b.after)?;
    Ok((m, b, r))
}

#[derive(Serialize)]
struct HeadingPlan {
    /// Linki w samym dokumencie. Poprawia je edytor, więc działa cofanie.
    own: Vec<links::Edit>,
    others: Vec<changes::Change>,
}

#[tauri::command]
async fn heading_plan(request: Request<'_>) -> Res<HeadingPlan> {
    let (m, b, r) = heading_request(&request)?;
    blocking(move || {
        Ok(HeadingPlan {
            own: links::utf16(&b.before, r.edits(&m.doc, &b.before)),
            others: m.root.map_or_else(Vec::new, |root| {
                changes::plan_at(
                    &root,
                    |p, t| {
                        if p == m.doc { vec![] } else { r.edits(p, t) }
                    },
                )
            }),
        })
    })
    .await
}

#[tauri::command]
async fn heading_apply(app: AppHandle, request: Request<'_>) -> Res<changes::Applied> {
    let (m, b, r) = heading_request(&request)?;
    let base = m.history.then(|| history_dir(&app)).transpose()?;
    blocking(move || {
        Ok(changes::apply_at(&b.files, base.as_deref(), |p, t| {
            r.edits(p, t)
        }))
    })
    .await
}

#[tauri::command(async)]
fn meta_names(root: PathBuf) -> Vec<meta::Name> {
    meta::all(&root)
}

#[tauri::command(async)]
fn meta_plan(root: PathBuf, op: meta::Op) -> Res<Vec<changes::Change>> {
    op.check()?;
    Ok(changes::plan(&root, |t| meta::edits(t, &op)))
}

#[tauri::command(async)]
fn meta_apply(
    app: AppHandle,
    files: Vec<PathBuf>,
    op: meta::Op,
    history: bool,
) -> Res<changes::Applied> {
    op.check()?;
    let base = history.then(|| history_dir(&app)).transpose()?;
    Ok(changes::apply(&files, base.as_deref(), |t| {
        meta::edits(t, &op)
    }))
}

#[tauri::command(async)]
fn aliases(root: PathBuf) -> Vec<(String, PathBuf)> {
    let mut v = notes::aliases(&workspace::list_files(&root));
    v.extend(workspace::secrets(&root));
    v
}

#[tauri::command(async)]
fn graph(root: PathBuf) -> notes::Graph {
    notes::graph(&root)
}

#[tauri::command(async)]
fn mentions(root: PathBuf, target: PathBuf) -> Vec<workspace::Hit> {
    notes::Mentions::new(&root, &target).hits(&root)
}

#[tauri::command(async)]
fn mention_plan(root: PathBuf, target: PathBuf) -> Vec<changes::Change> {
    let m = notes::Mentions::new(&root, &target);
    changes::plan_at(&root, |p, t| m.edits(p, t))
}

#[tauri::command(async)]
fn mention_apply(
    app: AppHandle,
    root: PathBuf,
    target: PathBuf,
    files: Vec<PathBuf>,
    history: bool,
) -> Res<changes::Applied> {
    let base = history.then(|| history_dir(&app)).transpose()?;
    let m = notes::Mentions::new(&root, &target);
    Ok(changes::apply_at(&files, base.as_deref(), |p, t| {
        m.edits(p, t)
    }))
}

#[tauri::command(async)]
fn tasks(root: PathBuf) -> Vec<tasks::Task> {
    tasks::all(&root)
}

/// Zwraca `false`, gdy zadania nie ma już w tej linii.
#[tauri::command(async)]
fn task_toggle(
    app: AppHandle,
    path: PathBuf,
    line: usize,
    text: String,
    done: bool,
    history: bool,
) -> Res<bool> {
    let base = history.then(|| history_dir(&app)).transpose()?;
    let r = changes::apply(std::slice::from_ref(&path), base.as_deref(), |t| {
        tasks::toggle(t, line, &text, done)
    });
    Ok(r.changes == 1)
}

#[tauri::command(async)]
fn unused_files(app: AppHandle, root: PathBuf) -> Res<unused::Unused> {
    unused::find(&root, Some(&data_dir(&app)?.join("drafts")))
}

// Zaszyfrowane notatki. Hasło wędruje w treści żądania, bo nagłówki bywają zapisywane w dziennikach.

#[derive(Deserialize)]
struct Secret {
    password: String,
    #[serde(default)]
    text: String,
}

fn secret_body(request: &Request<'_>) -> Res<Secret> {
    serde_json::from_slice(&body(request)?).map_err(|e| e.to_string())
}

#[tauri::command]
async fn open_secret(request: Request<'_>) -> Res<Response> {
    let path: PathBuf = meta(&request)?;
    let s = secret_body(&request)?;
    blocking(move || {
        let doc = secret::load(&path, &s.password)?;
        framed(&doc, &doc.text)
    })
    .await
}

#[tauri::command]
async fn save_secret(request: Request<'_>) -> Res<String> {
    let m: SaveMeta = meta(&request)?;
    let s = secret_body(&request)?;
    blocking(move || {
        secret::save(&m.path, &s.text, m.format, m.known.as_deref(), &s.password)
            .map_err(|e| e.code())
    })
    .await
}

/// Szyfruje plik albo zdejmuje szyfrowanie. Oryginał trafia do kosza, a jego jawna historia znika.
#[tauri::command]
async fn convert_secret(
    app: AppHandle,
    window: WebviewWindow,
    request: Request<'_>,
) -> Res<PathBuf> {
    let path: PathBuf = meta(&request)?;
    let s = secret_body(&request)?;
    let base = history_dir(&app)?;
    blocking(move || {
        let to = secret::convert(&path, &s.password)?;
        // Inne okna muszą puścić plik, zanim zniknie. Inaczej uznałyby go za utracony i odtworzyły.
        for l in others(&app, window.label()) {
            let _ = app.emit_to(l, "converted", (&path, &to));
        }
        if let Err(e) = trash::delete(&path) {
            let _ = fs::remove_file(&to);
            return Err(e.to_string());
        }
        history::forget(&base, &path).map_err(|e| e.to_string())?;
        Ok(to)
    })
    .await
}

#[tauri::command]
async fn save_secret_draft(app: AppHandle, request: Request<'_>) -> Res<()> {
    let id: String = meta(&request)?;
    let s = secret_body(&request)?;
    let path = draft_path(&app, &id)?;
    blocking(move || write_atomic(&path, &secret::encrypt(s.text.as_bytes(), &s.password)?)).await
}

#[tauri::command]
async fn load_secret_draft(app: AppHandle, request: Request<'_>) -> Res<Response> {
    let id: String = meta(&request)?;
    let s = secret_body(&request)?;
    let path = draft_path(&app, &id)?;
    blocking(move || {
        let bytes = fs::read(path).map_err(|e| e.to_string())?;
        secret::decrypt(&bytes, &s.password).map(Response::new)
    })
    .await
}

#[tauri::command(async)]
fn replace_plan(root: PathBuf, options: changes::ReplaceOptions) -> Res<Vec<changes::Change>> {
    Ok(changes::plan(&root, changes::replacer(&options)?))
}

#[tauri::command(async)]
fn replace_apply(
    app: AppHandle,
    files: Vec<PathBuf>,
    options: changes::ReplaceOptions,
    history: bool,
) -> Res<changes::Applied> {
    let base = history.then(|| history_dir(&app)).transpose()?;
    let edits = changes::replacer(&options)?;
    Ok(changes::apply(&files, base.as_deref(), edits))
}

#[tauri::command(async)]
fn embed(root: Option<PathBuf>, doc: PathBuf, target: String) -> Res<embed::Embedded> {
    embed::load(root.as_deref(), &doc, &target)
}

#[tauri::command(async)]
fn git_commit(root: PathBuf, files: Vec<PathBuf>, message: String) -> Res<String> {
    git::commit(&root, &files, &message)
}

#[tauri::command(async)]
fn disk_state(path: PathBuf, known: String) -> DiskState {
    document::disk_state(&path, &known)
}

#[tauri::command]
async fn render_html(request: Request<'_>) -> Res<Response> {
    let text = String::from_utf8(body(&request)?).map_err(|e| e.to_string())?;
    Ok(Response::new(render::to_html(&text).into_bytes()))
}

#[tauri::command(async)]
fn list_dir(path: PathBuf, hidden: bool) -> Res<Vec<workspace::Entry>> {
    workspace::list_dir(&path, hidden)
}

#[tauri::command(async)]
fn titles(paths: Vec<String>) -> HashMap<String, String> {
    workspace::titles(&paths)
}

#[tauri::command(async)]
fn list_files(root: PathBuf) -> Vec<PathBuf> {
    workspace::list_files(&root)
}

#[tauri::command(async)]
fn search(root: PathBuf, query: String, case: bool, regex: bool) -> Res<workspace::SearchResult> {
    workspace::search(&root, &query, case, regex)
}

#[tauri::command(async)]
fn backlinks(root: PathBuf, target: PathBuf) -> Vec<workspace::Hit> {
    workspace::backlinks(&root, &target)
}

#[tauri::command(async)]
fn create_file(path: PathBuf) -> Res<()> {
    workspace::create_file(&path)
}

#[tauri::command(async)]
fn create_folder(path: PathBuf) -> Res<()> {
    fs::create_dir(&path).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn rename_plan(root: PathBuf, from: PathBuf, to: PathBuf) -> links::Summary {
    links::plan(&root, &from, &to)
}

/// Bez `root` zmienia samą nazwę i nie dotyka innych plików.
#[tauri::command(async)]
fn rename_path(
    app: AppHandle,
    root: Option<PathBuf>,
    from: PathBuf,
    to: PathBuf,
    skip: Vec<PathBuf>,
) -> Res<links::Summary> {
    let done = match root {
        Some(r) => links::rename(&r, &from, &to, &skip),
        None => workspace::rename(&from, &to).map(|_| Default::default()),
    }?;
    history::moved(&history_dir(&app)?, &from, &to);
    Ok(done)
}

#[derive(Deserialize)]
struct RelinkMeta {
    root: PathBuf,
    from: PathBuf,
    to: PathBuf,
    doc: PathBuf,
}

#[tauri::command]
async fn relink(request: Request<'_>) -> Res<Vec<links::Edit>> {
    let m: RelinkMeta = meta(&request)?;
    let text = String::from_utf8(body(&request)?).map_err(|e| e.to_string())?;
    let files = workspace::list_files(&m.root);
    Ok(links::Move::new(&files, &m.from, &m.to).editor_edits(&text, &m.doc))
}

#[tauri::command(async)]
fn git_status(root: PathBuf) -> Option<git::GitStatus> {
    git::status(&root)
}

#[tauri::command(async)]
fn bibliography(doc: PathBuf, names: Vec<String>) -> Res<Vec<bib::Source>> {
    bib::load(&doc, &names)
}

#[tauri::command]
async fn check_grammar(request: Request<'_>) -> Res<Vec<grammar::Problem>> {
    let (port, lang): (u16, String) = meta(&request)?;
    let data = String::from_utf8(body(&request)?).map_err(|e| e.to_string())?;
    blocking(move || grammar::check(port, &lang, &data)).await
}

fn plugin_dir(app: &AppHandle) -> Res<PathBuf> {
    Ok(data_dir(app)?.join("plugins"))
}

#[tauri::command(async)]
fn list_plugins(app: AppHandle, lang: String) -> Res<Vec<plugins::Plugin>> {
    Ok(plugins::list(&plugin_dir(&app)?, &lang))
}

#[tauri::command]
async fn run_plugin(app: AppHandle, request: Request<'_>) -> Res<Response> {
    let (file, id): (String, String) = meta(&request)?;
    let input = String::from_utf8(body(&request)?).map_err(|e| e.to_string())?;
    let dir = plugin_dir(&app)?;
    blocking(move || plugins::run(&dir, &file, &id, &input))
        .await
        .map(|s| Response::new(s.into_bytes()))
}

/// Folder użytkownika na wtyczki, szablony, motywy albo wzory eksportu. Pierwsze otwarcie dodaje przykłady.
#[tauri::command(async)]
fn user_folder(app: AppHandle, kind: String) -> Res<PathBuf> {
    let examples: &[(&str, &str)] = match kind.as_str() {
        "plugins" => &[("przyklad.js", plugins::EXAMPLE)],
        "templates" => &[
            (
                "Spotkanie.md",
                include_str!("../../docs/szablony/spotkanie.md"),
            ),
            ("Artykuł.md", include_str!("../../docs/szablony/artykul.md")),
        ],
        "themes" => &[("Papier.css", include_str!("../../docs/motywy/papier.css"))],
        "export" => &[],
        _ => return Err("folder".into()),
    };
    let dir = data_dir(&app)?.join(&kind);
    if !dir.exists() {
        fs::create_dir(&dir).map_err(|e| e.to_string())?;
        for (name, text) in examples {
            fs::write(dir.join(name), text).map_err(|e| e.to_string())?;
        }
    }
    Ok(dir)
}

#[tauri::command(async)]
fn list_themes(app: AppHandle) -> Res<Vec<String>> {
    let dir = user_folder(app, "themes".into())?;
    let mut v: Vec<String> = fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| n.ends_with(".css") && !n.starts_with('.'))
        .collect();
    v.sort();
    Ok(v)
}

#[tauri::command(async)]
fn load_theme(app: AppHandle, name: String) -> Res<String> {
    if name.contains(['/', '\\']) || !name.ends_with(".css") {
        return Err("folder".into());
    }
    fs::read_to_string(user_folder(app, "themes".into())?.join(name)).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn trash_path(path: PathBuf) -> Res<()> {
    trash::delete(&path).map_err(|e| e.to_string())
}

#[derive(Deserialize)]
struct ImageMeta {
    doc: PathBuf,
    name: String,
}

#[tauri::command]
async fn save_image(request: Request<'_>) -> Res<String> {
    let m: ImageMeta = meta(&request)?;
    workspace::save_image(&m.doc, &m.name, &body(&request)?)
}

#[tauri::command]
async fn save_drawing(request: Request<'_>) -> Res<()> {
    let path: PathBuf = meta(&request)?;
    workspace::save_drawing(&path, &body(&request)?)
}

#[tauri::command(async)]
fn read_image(path: PathBuf) -> Res<Response> {
    workspace::read_image(&path).map(Response::new)
}

// Sesja i szkice

fn data_dir(app: &AppHandle) -> Res<PathBuf> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(d.join("drafts")).map_err(|e| e.to_string())?;
    Ok(d)
}

fn draft_path(app: &AppHandle, id: &str) -> Res<PathBuf> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("zły identyfikator".into());
    }
    Ok(data_dir(app)?.join("drafts").join(format!("{id}.md")))
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Res<()> {
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, bytes)
        .and_then(|_| fs::rename(&tmp, path))
        .map_err(|e| e.to_string())
}

#[derive(Serialize)]
struct Boot {
    session: Option<serde_json::Value>,
    /// Ustawienia i ostatnie pliki, wspólne dla wszystkich okien.
    shared: Option<serde_json::Value>,
    files: Vec<PathBuf>,
    os: &'static str,
    version: String,
    /// Flatpak aktualizuje programy sam i nie pozwala na własny instalator.
    updates: bool,
}

const MAIN: &str = "main";

fn session_file(app: &AppHandle, label: &str) -> Res<PathBuf> {
    let name = match label {
        MAIN => "session.json".into(),
        l => format!("session-{l}.json"),
    };
    Ok(data_dir(app)?.join(name))
}

fn read_json(path: PathBuf) -> Option<serde_json::Value> {
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

#[tauri::command(async)]
fn boot(app: AppHandle, window: WebviewWindow, state: State<'_, App>) -> Res<Boot> {
    let label = window.label();
    let files = {
        let mut waiting = state.pending.lock().unwrap();
        state.ready.lock().unwrap().insert(label.into());
        waiting.remove(label).unwrap_or_default()
    };
    Ok(Boot {
        session: read_json(session_file(&app, label)?),
        shared: read_json(data_dir(&app)?.join("shared.json")),
        files,
        os: std::env::consts::OS,
        version: app.package_info().version.to_string(),
        updates: std::env::var_os("FLATPAK_ID").is_none(),
    })
}

#[tauri::command(async)]
fn save_session(app: AppHandle, window: WebviewWindow, session: serde_json::Value) -> Res<()> {
    write_atomic(
        &session_file(&app, window.label())?,
        session.to_string().as_bytes(),
    )
}

#[tauri::command(async)]
fn save_shared(app: AppHandle, window: WebviewWindow, shared: serde_json::Value) -> Res<()> {
    write_atomic(
        &data_dir(&app)?.join("shared.json"),
        shared.to_string().as_bytes(),
    )?;
    for label in others(&app, window.label()) {
        let _ = app.emit_to(&label, "shared", &shared);
    }
    Ok(())
}

// Okna

fn others(app: &AppHandle, label: &str) -> Vec<String> {
    app.webview_windows()
        .into_keys()
        .filter(|l| l != label)
        .collect()
}

fn build_window(app: &AppHandle, label: &str) -> tauri::Result<WebviewWindow> {
    WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title("mdCraft")
        .inner_size(1240.0, 820.0)
        .min_inner_size(560.0, 420.0)
        .build()
}

/// Musi być `async`, bo na Windows tworzenie okna w zwykłym poleceniu zawiesza program.
#[tauri::command]
async fn open_window(app: AppHandle, files: Vec<PathBuf>) -> Res<()> {
    let id = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis());
    let label = format!("w-{id}");
    let state = app.state::<App>();
    state.pending.lock().unwrap().insert(label.clone(), files);
    build_window(&app, &label)
        .map(drop)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn window_count(app: AppHandle) -> usize {
    app.webview_windows().len()
}

/// Zamyka jedno z kilku okien i zapomina jego sesję.
#[tauri::command]
fn close_window(app: AppHandle, window: WebviewWindow) -> Res<()> {
    let _ = fs::remove_file(session_file(&app, window.label())?);
    window.destroy().map_err(|e| e.to_string())
}

/// Prosi pozostałe okna o zapis szkiców i czeka, aż wszystkie potwierdzą.
#[tauri::command(async)]
fn persist_others(app: AppHandle, window: WebviewWindow, state: State<'_, App>) -> Res<()> {
    let ready = state.ready.lock().unwrap().clone();
    let labels: Vec<String> = others(&app, window.label())
        .into_iter()
        .filter(|l| ready.contains(l))
        .collect();
    state.saved.lock().unwrap().clear();
    for l in &labels {
        app.emit_to(l, "persist", ()).map_err(|e| e.to_string())?;
    }
    let start = Instant::now();
    loop {
        {
            let saved = state.saved.lock().unwrap();
            if let Some(e) = saved.values().flatten().next() {
                return Err(e.clone());
            }
            if labels.iter().all(|l| saved.contains_key(l)) {
                return Ok(());
            }
        }
        if start.elapsed() > Duration::from_secs(10) {
            return Err("timeout".into());
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[tauri::command]
fn persisted(window: WebviewWindow, state: State<'_, App>, error: Option<String>) {
    state
        .saved
        .lock()
        .unwrap()
        .insert(window.label().into(), error);
}

/// Odtwarza okna z poprzedniego uruchomienia.
fn restore_windows(app: &AppHandle) -> Res<()> {
    let dir = data_dir(app)?;
    let mut labels: Vec<String> = fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().into_string().ok()?;
            let label = name.strip_prefix("session-")?.strip_suffix(".json")?;
            label.starts_with("w-").then(|| label.to_owned())
        })
        .collect();
    labels.sort();
    // Główne okno zamknięto wcześniej niż pozostałe, więc przejmuje sesję pierwszego z nich.
    if !dir.join("session.json").exists() && !labels.is_empty() {
        let first = session_file(app, &labels.remove(0))?;
        fs::rename(first, dir.join("session.json")).map_err(|e| e.to_string())?;
    }
    for l in labels {
        build_window(app, &l).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn save_draft(app: AppHandle, request: Request<'_>) -> Res<()> {
    let id: String = meta(&request)?;
    write_atomic(&draft_path(&app, &id)?, &body(&request)?)
}

#[tauri::command(async)]
fn load_draft(app: AppHandle, id: String) -> Res<Response> {
    fs::read(draft_path(&app, &id)?)
        .map(Response::new)
        .map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn drop_draft(app: AppHandle, id: String) -> Res<()> {
    match fs::remove_file(draft_path(&app, &id)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

#[tauri::command(async)]
fn watch(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, App>,
    root: Option<PathBuf>,
) -> Res<()> {
    let label = window.label().to_owned();
    let mut all = state.watchers.lock().unwrap();
    all.remove(&label);
    let Some(root) = root else { return Ok(()) };
    let (tx, rx) = mpsc::channel::<()>();
    let mut w = notify::recommended_watcher(move |e: notify::Result<notify::Event>| {
        if e.is_ok_and(|e| !matches!(e.kind, EventKind::Access(_))) {
            let _ = tx.send(());
        }
    })
    .map_err(|e| e.to_string())?;
    w.watch(&root, RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;
    all.insert(label.clone(), w);
    // Wątek kończy się sam, gdy watcher zostanie zwolniony.
    std::thread::spawn(move || {
        while rx.recv().is_ok() {
            std::thread::sleep(Duration::from_millis(200));
            while rx.try_recv().is_ok() {}
            let _ = app.emit_to(&label, "fs-changed", ());
        }
    });
    Ok(())
}

/// WebKit na macOS nie zna numerów stron z CSS, więc włączamy systemową stopkę wydruku.
#[cfg(target_os = "macos")]
fn number_pages() {
    use objc2_app_kit::{NSPrintHeaderAndFooter, NSPrintInfo};
    use objc2_foundation::NSNumber;
    let info = NSPrintInfo::sharedPrintInfo();
    unsafe {
        info.dictionary()
            .insert(NSPrintHeaderAndFooter, &NSNumber::new_bool(true));
    }
}

/// Polecenia bez `async` działają w głównym wątku, czego wymaga druk na macOS.
#[tauri::command]
fn print_page(window: tauri::WebviewWindow) -> Res<()> {
    #[cfg(target_os = "macos")]
    number_pages();
    window.print().map_err(|e| e.to_string())
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

/// Menu istnieje tylko na macOS. Skróty obsługuje interfejs, wspólnie dla trzech systemów.
#[tauri::command]
fn set_menu(app: AppHandle, lang: String) -> Res<()> {
    #[cfg(target_os = "macos")]
    build_menu(&app, lang == "pl").map_err(|e| e.to_string())?;
    #[cfg(not(target_os = "macos"))]
    let _ = (app, lang);
    Ok(())
}

#[cfg(target_os = "macos")]
fn build_menu(app: &AppHandle, pl: bool) -> tauri::Result<()> {
    use tauri::menu::{MenuBuilder, MenuItem, PredefinedMenuItem as P, SubmenuBuilder};
    let t = |p: &'static str, e: &'static str| if pl { p } else { e };
    let item = |id: &str, label: &str| MenuItem::with_id(app, id, label, true, None::<&str>);
    let main = SubmenuBuilder::new(app, "mdCraft")
        .item(&item("about", t("O programie mdCraft", "About mdCraft"))?)
        .item(&item(
            "update",
            t("Sprawdź aktualizacje…", "Check for Updates…"),
        )?)
        .item(&item("settings", t("Ustawienia…", "Settings…"))?)
        .separator()
        .item(&P::hide(app, Some(t("Ukryj mdCraft", "Hide mdCraft")))?)
        .item(&P::hide_others(app, Some(t("Ukryj inne", "Hide Others")))?)
        .separator()
        .item(&MenuItem::with_id(
            app,
            "quit",
            t("Zakończ mdCraft", "Quit mdCraft"),
            true,
            Some("Cmd+Q"),
        )?)
        .build()?;
    let file = SubmenuBuilder::new(app, t("Plik", "File"))
        .item(&item("file.new", t("Nowy dokument", "New Document"))?)
        .item(&item("window.new", t("Nowe okno", "New Window"))?)
        .item(&item(
            "template.new",
            t("Nowy z szablonu…", "New from Template…"),
        )?)
        .item(&item("file.open", t("Otwórz plik…", "Open File…"))?)
        .item(&item("folder.open", t("Otwórz folder…", "Open Folder…"))?)
        .separator()
        .item(&item("file.save", t("Zapisz", "Save"))?)
        .item(&item("file.saveAs", t("Zapisz jako…", "Save As…"))?)
        .item(&item("history", t("Historia wersji…", "Version History…"))?)
        .separator()
        .item(&item(
            "export.docx",
            t("Eksportuj do Worda…", "Export to Word…"),
        )?)
        .item(&item(
            "export.html",
            t("Eksportuj do HTML…", "Export to HTML…"),
        )?)
        .item(&item(
            "export.pdf",
            t("Drukuj lub zapisz PDF…", "Print or Save PDF…"),
        )?)
        .build()?;
    let edit = SubmenuBuilder::new(app, t("Edycja", "Edit"))
        .item(&P::cut(app, Some(t("Wytnij", "Cut")))?)
        .item(&P::copy(app, Some(t("Kopiuj", "Copy")))?)
        .item(&P::paste(app, Some(t("Wklej", "Paste")))?)
        .item(&P::select_all(
            app,
            Some(t("Zaznacz wszystko", "Select All")),
        )?)
        .build()?;
    let window = SubmenuBuilder::new(app, t("Okno", "Window"))
        .item(&item("palette", t("Paleta poleceń…", "Command Palette…"))?)
        .item(&P::minimize(app, Some(t("Minimalizuj", "Minimize")))?)
        .item(&P::fullscreen(app, Some(t("Pełny ekran", "Full Screen")))?)
        .build()?;
    app.set_menu(
        MenuBuilder::new(app)
            .items(&[&main, &file, &edit, &window])
            .build()?,
    )?;
    Ok(())
}

/// Okno ma dostęp do plików, więc nigdy nie opuszcza stron wbudowanych w aplikację.
fn stay_home() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("stay-home")
        .on_navigation(|_, url| is_home(url))
        .build()
}

fn is_home(url: &tauri::Url) -> bool {
    let host = url.host_str().unwrap_or("");
    match url.scheme() {
        "tauri" => host == "localhost",
        "http" | "https" => {
            host == "tauri.localhost"
                || (cfg!(debug_assertions) && host == "localhost" && url.port() == Some(5183))
        }
        "about" => url.as_str() == "about:blank",
        _ => false,
    }
}

/// Ostatnio używane okno, a gdy go już nie ma, dowolne inne.
fn target(app: &AppHandle) -> String {
    let last = app.state::<App>().last.lock().unwrap().clone();
    let all = app.webview_windows();
    if all.contains_key(&last) {
        return last;
    }
    all.into_keys().next().unwrap_or_else(|| MAIN.into())
}

fn hand_over(app: &AppHandle, files: Vec<PathBuf>) {
    if files.is_empty() {
        return;
    }
    let to = target(app);
    let state = app.state::<App>();
    let mut waiting = state.pending.lock().unwrap();
    if state.ready.lock().unwrap().contains(&to) {
        let _ = app.emit_to(&to, "open-files", files);
    } else {
        waiting.entry(to).or_default().extend(files);
    }
}

fn paths_from_args(args: impl IntoIterator<Item = String>, cwd: &Path) -> Vec<PathBuf> {
    args.into_iter()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .map(|a| cwd.join(a))
        .filter(|p| p.exists())
        .collect()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if let Some(code) = cli::run(&std::env::args().collect::<Vec<_>>()) {
        std::process::exit(code);
    }
    let cwd = std::env::current_dir().unwrap_or_default();
    let state = App {
        pending: Mutex::new(HashMap::from([(
            MAIN.into(),
            paths_from_args(std::env::args(), &cwd),
        )])),
        last: Mutex::new(MAIN.into()),
        ..Default::default()
    };
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            hand_over(app, paths_from_args(args, Path::new(&cwd)));
            if let Some(w) = app.get_webview_window(&target(app)) {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(stay_home())
        .manage(state)
        .on_menu_event(|app, e| {
            let _ = app.emit_to(target(app), "menu", e.id().0.as_str());
        })
        .on_window_event(|window, e| {
            let state = window.state::<App>();
            match e {
                WindowEvent::Focused(true) => *state.last.lock().unwrap() = window.label().into(),
                WindowEvent::Destroyed => {
                    state.watchers.lock().unwrap().remove(window.label());
                    state.ready.lock().unwrap().remove(window.label());
                }
                _ => {}
            }
        })
        .setup(|app| {
            // Uszkodzona sesja dodatkowego okna nie może zablokować startu.
            if let Err(e) = restore_windows(app.handle()) {
                eprintln!("okna: {e}");
            }
            if let Ok(dir) = history_dir(app.handle()) {
                std::thread::spawn(move || history::clean(&dir));
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            boot,
            open_document,
            save_document,
            disk_state,
            render_html,
            list_dir,
            titles,
            meta_names,
            meta_plan,
            meta_apply,
            aliases,
            graph,
            mentions,
            mention_plan,
            mention_apply,
            tasks,
            task_toggle,
            unused_files,
            open_secret,
            save_secret,
            convert_secret,
            save_secret_draft,
            load_secret_draft,
            replace_plan,
            replace_apply,
            tag_plan,
            heading_plan,
            heading_apply,
            tag_apply,
            embed,
            import_document,
            citation_styles,
            format_citations,
            list_files,
            search,
            backlinks,
            create_file,
            create_folder,
            rename_plan,
            rename_path,
            relink,
            git_status,
            bibliography,
            check_grammar,
            list_plugins,
            run_plugin,
            user_folder,
            list_themes,
            load_theme,
            list_versions,
            load_version,
            clear_history,
            export_file,
            has_pandoc,
            ai_models,
            ai_ask,
            ai_cancel,
            tags,
            tag_hits,
            git_commit,
            trash_path,
            save_image,
            read_image,
            save_drawing,
            save_session,
            save_shared,
            open_window,
            window_count,
            close_window,
            persist_others,
            persisted,
            save_draft,
            load_draft,
            drop_draft,
            watch,
            print_page,
            quit,
            set_menu
        ])
        .build(tauri::generate_context!())
        .expect("nie udało się uruchomić mdCraft")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                hand_over(
                    _app,
                    urls.iter().filter_map(|u| u.to_file_path().ok()).collect(),
                );
            }
        });
}

#[cfg(test)]
mod tests {
    use super::is_home;

    #[test]
    fn window_never_leaves_the_app() {
        for (url, ok) in [
            ("tauri://localhost/index.html", true),
            ("http://tauri.localhost/", true),
            ("https://tauri.localhost.zly.pl/", false),
            ("https://example.com/", false),
            ("file:///etc/passwd", false),
            ("data:text/html,x", false),
        ] {
            assert_eq!(is_home(&url.parse().unwrap()), ok, "{url}");
        }
    }
}
