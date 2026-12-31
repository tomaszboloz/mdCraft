mod bib;
mod cli;
mod document;
mod git;
mod grammar;
mod links;
mod plugins;
mod render;
mod workspace;

use document::{DiskState, Format};
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, mpsc},
    time::Duration,
};
use tauri::{
    AppHandle, Emitter, Manager, State,
    ipc::{InvokeBody, Request, Response},
};

type Res<T> = Result<T, String>;

#[derive(Default)]
struct App {
    /// Pliki przekazane przez system, zanim interfejs był gotowy.
    pending: Mutex<Option<Vec<PathBuf>>>,
    watcher: Mutex<Option<RecommendedWatcher>>,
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
}

#[tauri::command]
async fn save_document(request: Request<'_>) -> Res<String> {
    let m: SaveMeta = meta(&request)?;
    let text = String::from_utf8(body(&request)?).map_err(|e| e.to_string())?;
    document::save(&m.path, &text, m.format, m.known.as_deref()).map_err(|e| e.code())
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
fn list_dir(path: PathBuf) -> Res<Vec<workspace::Entry>> {
    workspace::list_dir(&path)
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
    root: Option<PathBuf>,
    from: PathBuf,
    to: PathBuf,
    skip: Vec<PathBuf>,
) -> Res<links::Summary> {
    match root {
        Some(r) => links::rename(&r, &from, &to, &skip),
        None => workspace::rename(&from, &to).map(|_| Default::default()),
    }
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
    tauri::async_runtime::spawn_blocking(move || grammar::check(port, &lang, &data))
        .await
        .map_err(|e| e.to_string())?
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
    tauri::async_runtime::spawn_blocking(move || plugins::run(&dir, &file, &id, &input))
        .await
        .map_err(|e| e.to_string())?
        .map(|s| Response::new(s.into_bytes()))
}

/// Tworzy folder wtyczek z przykładem i zwraca plik do pokazania.
#[tauri::command(async)]
fn plugin_folder(app: AppHandle) -> Res<PathBuf> {
    let dir = plugin_dir(&app)?;
    let example = dir.join("przyklad.js");
    if !dir.exists() {
        fs::create_dir(&dir).map_err(|e| e.to_string())?;
        fs::write(&example, plugins::EXAMPLE).map_err(|e| e.to_string())?;
    }
    Ok(if example.exists() { example } else { dir })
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
    files: Vec<PathBuf>,
    os: &'static str,
    version: String,
}

#[tauri::command(async)]
fn boot(app: AppHandle, state: State<'_, App>) -> Res<Boot> {
    let session = fs::read(data_dir(&app)?.join("session.json"))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok());
    let files = state.pending.lock().unwrap().take().unwrap_or_default();
    Ok(Boot {
        session,
        files,
        os: std::env::consts::OS,
        version: app.package_info().version.to_string(),
    })
}

#[tauri::command(async)]
fn save_session(app: AppHandle, session: serde_json::Value) -> Res<()> {
    write_atomic(
        &data_dir(&app)?.join("session.json"),
        session.to_string().as_bytes(),
    )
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
fn watch(app: AppHandle, state: State<'_, App>, root: Option<PathBuf>) -> Res<()> {
    let mut slot = state.watcher.lock().unwrap();
    *slot = None;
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
    *slot = Some(w);
    // Wątek kończy się sam, gdy watcher zostanie zwolniony.
    std::thread::spawn(move || {
        while rx.recv().is_ok() {
            std::thread::sleep(Duration::from_millis(200));
            while rx.try_recv().is_ok() {}
            let _ = app.emit("fs-changed", ());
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
        .item(&item("file.open", t("Otwórz plik…", "Open File…"))?)
        .item(&item("folder.open", t("Otwórz folder…", "Open Folder…"))?)
        .separator()
        .item(&item("file.save", t("Zapisz", "Save"))?)
        .item(&item("file.saveAs", t("Zapisz jako…", "Save As…"))?)
        .separator()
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

fn hand_over(app: &AppHandle, files: Vec<PathBuf>) {
    if files.is_empty() {
        return;
    }
    if let Some(waiting) = app.state::<App>().pending.lock().unwrap().as_mut() {
        waiting.extend(files);
        return;
    }
    let _ = app.emit("open-files", files);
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
        pending: Mutex::new(Some(paths_from_args(std::env::args(), &cwd))),
        ..Default::default()
    };
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            hand_over(app, paths_from_args(args, Path::new(&cwd)));
            if let Some(w) = app.get_webview_window("main") {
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
            let _ = app.emit("menu", e.id().0.as_str());
        })
        .invoke_handler(tauri::generate_handler![
            boot,
            open_document,
            save_document,
            disk_state,
            render_html,
            list_dir,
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
            plugin_folder,
            trash_path,
            save_image,
            read_image,
            save_session,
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
