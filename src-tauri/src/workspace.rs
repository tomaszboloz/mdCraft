//! Operacje na folderze roboczym: drzewo, indeks, wyszukiwanie, linki zwrotne.

use crate::{document, meta, render, secret};
use ignore::WalkBuilder;
use rayon::prelude::*;
use regex::{Regex, RegexBuilder};
use serde::Serialize;
use std::{
    collections::HashMap,
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Component, Path, PathBuf},
    sync::LazyLock,
    time::{SystemTime, UNIX_EPOCH},
};

const TEXT_EXT: &[&str] = &["md", "markdown", "mdown", "mkd", "mdx", "qmd", "rmd", "txt"];
const MAX_HITS: usize = 2000;
const MAX_SEARCH_BYTES: u64 = 64 << 20;

pub fn is_text(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| TEXT_EXT.contains(&e.to_ascii_lowercase().as_str()))
}

#[derive(Serialize)]
pub struct Entry {
    pub name: String,
    pub path: PathBuf,
    pub dir: bool,
    /// Milisekundy od 1970; 0, gdy system plików nie podaje.
    pub modified: u64,
    pub created: u64,
}

fn millis(t: io::Result<SystemTime>) -> u64 {
    t.ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as u64)
}

pub fn list_dir(dir: &Path, hidden: bool) -> Result<Vec<Entry>, String> {
    let mut out: Vec<Entry> = fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().into_string().ok()?;
            if name == "node_modules"
                || name.eq_ignore_ascii_case(".git")
                || (!hidden && name.starts_with('.'))
            {
                return None;
            }
            let path = e.path();
            // Zerwane dowiązanie nie ma metadanych, ale na liście zostaje.
            let meta = fs::metadata(&path).or_else(|_| e.metadata()).ok()?;
            (meta.is_dir() || is_text(&path) || secret::is_secret(&path)).then(|| Entry {
                name,
                dir: meta.is_dir(),
                modified: millis(meta.modified()),
                created: millis(meta.created()),
                path,
            })
        })
        .collect();
    out.sort_by_cached_key(|e| (!e.dir, e.name.to_lowercase()));
    Ok(out)
}

const TITLE_BYTES: u64 = 16 << 10;

/// Początek pliku. Ucięcie w połowie znaku nie może zmienić rozpoznanego kodowania.
pub fn read_head(path: &Path) -> Option<String> {
    let mut b = Vec::new();
    File::open(path)
        .ok()?
        .take(TITLE_BYTES)
        .read_to_end(&mut b)
        .ok()?;
    if let Err(e) = std::str::from_utf8(&b)
        && e.error_len().is_none()
    {
        b.truncate(e.valid_up_to());
    }
    document::decode(&b)
        .or_else(|| document::decode(&b[..b.len().saturating_sub(2)]))
        .map(|(t, _)| t)
}

/// Metadane YAML i reszta dokumentu.
pub fn split_meta(text: &str) -> (&str, &str) {
    let mut lines = text.split_inclusive('\n');
    let Some(first) = lines.next().filter(|l| l.trim_end() == "---") else {
        return ("", text);
    };
    let mut at = first.len();
    for l in lines {
        let start = at;
        at += l.len();
        if l.trim_end() == "---" {
            return (&text[first.len()..start], &text[at..]);
        }
    }
    ("", text)
}

fn meta_title(meta: &str) -> Option<String> {
    let v = meta.lines().find_map(|l| l.strip_prefix("title:"))?.trim();
    let quoted = ['"', '\'']
        .iter()
        .find_map(|q| v.strip_prefix(*q)?.split_once(*q).map(|x| x.0));
    let v = quoted.unwrap_or_else(|| v.split(" #").next().unwrap_or("").trim_end());
    // `>` i `|` zapowiadają tekst w kolejnych liniach.
    (!v.is_empty() && (quoted.is_some() || !v.starts_with(['>', '|', '#']))).then(|| v.to_owned())
}

pub fn title(text: &str) -> Option<String> {
    let (meta, body) = split_meta(text);
    meta_title(meta).or_else(|| {
        render::headings(body)
            .into_iter()
            .find(|h| h.level == 1 && !h.text.is_empty())
            .map(|h| h.text)
    })
}

pub fn titles(paths: &[String]) -> HashMap<String, String> {
    paths
        .par_iter()
        .filter(|p| is_text(Path::new(p)))
        .filter_map(|p| Some((p.clone(), title(&read_head(Path::new(p))?)?)))
        .collect()
}

/// Pliki tekstowe w folderze. Pomija ukryte oraz wskazane w `.gitignore`.
pub fn list_files(root: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = WalkBuilder::new(root)
        .filter_entry(|e| e.file_name() != "node_modules")
        .build()
        .flatten()
        .filter(|e| e.file_type().is_some_and(|t| t.is_file()) && is_text(e.path()))
        .map(|e| e.into_path())
        .collect();
    v.sort();
    v
}

/// Zaszyfrowane notatki z nazwą, pod którą prowadzą do nich linki.
pub fn secrets(root: &Path) -> Vec<(String, PathBuf)> {
    let mut v: Vec<(String, PathBuf)> = WalkBuilder::new(root)
        .filter_entry(|e| e.file_name() != "node_modules")
        .build()
        .flatten()
        .filter(|e| e.file_type().is_some_and(|t| t.is_file()))
        .filter_map(|e| {
            let p = e.into_path();
            let inner = p.with_extension("");
            (crate::secret::is_secret(&p) && is_text(&inner))
                .then(|| Some((inner.file_stem()?.to_string_lossy().into_owned(), p)))?
        })
        .collect();
    v.sort();
    v
}

#[derive(Serialize, Debug)]
pub struct Hit {
    pub path: PathBuf,
    /// Numer linii od 1.
    pub line: usize,
    /// Pozycja i długość w jednostkach UTF-16, jak w edytorze.
    pub col: usize,
    pub len: usize,
    pub preview: String,
    pub preview_at: usize,
}

#[derive(Serialize, Debug, Default)]
pub struct SearchResult {
    pub hits: Vec<Hit>,
    pub truncated: bool,
    pub skipped: usize,
}

pub fn u16len(s: &str) -> usize {
    s.chars().map(char::len_utf16).sum()
}

pub fn make_hit(path: &Path, line: &str, no: usize, start: usize, end: usize) -> Hit {
    // Podgląd zaczyna się blisko trafienia, żeby długie akapity nie ukrywały wyniku.
    let from = line[..start]
        .char_indices()
        .rev()
        .nth(39)
        .map_or(0, |(i, _)| i);
    Hit {
        path: path.to_path_buf(),
        line: no,
        col: u16len(&line[..start]),
        len: u16len(&line[start..end]),
        preview: line[from..].chars().take(180).collect(),
        preview_at: u16len(&line[from..start]),
    }
}

pub fn read_text(path: &Path) -> Option<String> {
    if fs::metadata(path).ok()?.len() > MAX_SEARCH_BYTES {
        return None;
    }
    document::decode(&fs::read(path).ok()?).map(|(t, _)| t)
}

pub fn pattern(query: &str, case: bool, regex: bool) -> Result<Regex, String> {
    let escaped = regex::escape(query);
    RegexBuilder::new(if regex { query } else { &escaped })
        .case_insensitive(!case)
        .build()
        .map_err(|e| e.to_string())
}

/// Linie z położeniem w bajtach. Znak `\r` z plików o mieszanych końcach linii do nich nie należy.
pub fn lines(text: &str) -> impl Iterator<Item = (usize, &str)> {
    let mut at = 0;
    text.split('\n').map(move |l| {
        let start = at;
        at += l.len() + 1;
        (start, l.strip_suffix('\r').unwrap_or(l))
    })
}

pub fn search(root: &Path, query: &str, case: bool, regex: bool) -> Result<SearchResult, String> {
    if query.is_empty() {
        return Ok(SearchResult::default());
    }
    let re = pattern(query, case, regex)?;
    let per_file: Vec<Option<Vec<Hit>>> = list_files(root)
        .par_iter()
        .map(|p| {
            let text = read_text(p)?;
            let mut hits = Vec::new();
            for (i, (_, line)) in lines(&text).enumerate() {
                for m in re.find_iter(line).filter(|m| !m.is_empty()) {
                    hits.push(make_hit(p, line, i + 1, m.start(), m.end()));
                    if hits.len() >= MAX_HITS {
                        return Some(hits);
                    }
                }
            }
            Some(hits)
        })
        .collect();
    let skipped = per_file.iter().filter(|f| f.is_none()).count();
    let mut hits: Vec<Hit> = per_file
        .into_iter()
        .flatten()
        .flatten()
        .take(MAX_HITS + 1)
        .collect();
    let truncated = hits.len() > MAX_HITS;
    hits.truncate(MAX_HITS);
    Ok(SearchResult {
        hits,
        truncated,
        skipped,
    })
}

pub fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = |c: u8| (c as char).to_digit(16);
        if b[i] == b'%'
            && let (Some(h), Some(l)) = (
                b.get(i + 1).copied().and_then(hex),
                b.get(i + 2).copied().and_then(hex),
            )
        {
            out.push((h * 16 + l) as u8);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn normalize(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            c => out.push(c),
        }
    }
    out
}

pub static LINK: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\[\[([^\]|#\n]+)[^\]\n]*\]\]|\]\(<?([^)#>\n]+)[^)\n]*\)").unwrap()
});

/// Miejsca w folderze, które linkują do `target` przez `[[wikilink]]` lub `[tekst](plik.md)`.
pub fn backlinks(root: &Path, target: &Path) -> Vec<Hit> {
    let stem = target
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase();
    let aliases: Vec<String> = read_head(target)
        .map(|t| meta::aliases(&t))
        .unwrap_or_default()
        .into_iter()
        .map(|a| a.to_lowercase())
        .collect();
    let target = normalize(target);
    list_files(root)
        .par_iter()
        .filter(|p| **p != target)
        .flat_map_iter(|p| {
            let text = read_text(p).unwrap_or_default();
            let mut hits = Vec::new();
            for (i, line) in text.split('\n').enumerate() {
                for c in LINK.captures_iter(line) {
                    let linked = if let Some(w) = c.get(1) {
                        let last = w
                            .as_str()
                            .trim()
                            .rsplit('/')
                            .next()
                            .unwrap_or("")
                            .to_lowercase();
                        last == stem
                            || last.strip_suffix(".md") == Some(stem.as_str())
                            || aliases.contains(&w.as_str().trim().to_lowercase())
                    } else {
                        let href = percent_decode(c[2].split(" \"").next().unwrap_or("").trim());
                        !href.contains("://")
                            && normalize(&p.parent().unwrap_or(p).join(href)) == target
                    };
                    if linked {
                        let m = c.get(0).unwrap();
                        hits.push(make_hit(p, line, i + 1, m.start(), m.end()));
                    }
                }
            }
            hits
        })
        .collect()
}

pub fn create_file(path: &Path) -> Result<(), String> {
    if let Some(d) = path.parent() {
        fs::create_dir_all(d).map_err(|e| e.to_string())?;
    }
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map(drop)
        .map_err(|e| e.to_string())
}

pub fn rename(from: &Path, to: &Path) -> Result<(), String> {
    // Zmiana samej wielkości liter wskazuje na ten sam plik na macOS i Windows.
    let same = fs::canonicalize(from).ok() == fs::canonicalize(to).ok();
    if to.exists() && !same {
        return Err("exists".into());
    }
    fs::rename(from, to).map_err(|e| e.to_string())
}

/// Zapisuje wklejony obraz w `assets/` obok dokumentu i zwraca względną ścieżkę.
pub fn save_image(doc: &Path, name: &str, bytes: &[u8]) -> Result<String, String> {
    let dir = doc.parent().ok_or("brak katalogu")?.join("assets");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let clean: String = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || "._-".contains(c) {
                c
            } else {
                '-'
            }
        })
        .collect();
    let clean = clean.trim_start_matches('.');
    let (stem, ext) = clean.rsplit_once('.').unwrap_or((clean, "png"));
    let stem = if stem.is_empty() { "obraz" } else { stem };
    for n in 0..10_000 {
        let file = if n == 0 {
            format!("{stem}.{ext}")
        } else {
            format!("{stem}-{n}.{ext}")
        };
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(dir.join(&file))
        {
            Ok(mut f) => {
                f.write_all(bytes).map_err(|e| e.to_string())?;
                return Ok(format!("assets/{file}"));
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("exists".into())
}

/// Nadpisuje tylko rysunek z mdCraft, rozpoznany po znaczniku na początku pliku.
pub fn save_drawing(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let ours = |b: &[u8]| {
        let head = String::from_utf8_lossy(&b[..b.len().min(200)]).into_owned();
        head.starts_with("<svg ") && head.contains(" data-mdcraft=")
    };
    let svg = path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("svg"));
    if !svg || !ours(bytes) || !ours(&fs::read(path).map_err(|e| e.to_string())?) {
        return Err("drawing".into());
    }
    document::save_bytes(path, bytes, None)
        .map(|_| ())
        .map_err(|e| e.code())
}

const IMAGE_EXT: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp", "ico",
];

pub fn read_image(path: &Path) -> Result<Vec<u8>, String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !IMAGE_EXT.contains(&ext.as_str()) {
        return Err("not an image".into());
    }
    fs::read(path).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        let w = |p: &str, t: &str| {
            let p = d.path().join(p);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, t).unwrap();
        };
        w("Plan.md", "# Plan\nŻółw i 🐢 żółw\n");
        w(
            "notatki/a.md",
            "Patrz [[plan|mój plan]] oraz [tu](../Plan.md#x).\n[www](https://x.pl/Plan.md)",
        );
        w("notatki/b.md", "[[Planowanie]] [[notatki/Plan#cel]]");
        w(".ukryty/c.md", "żółw");
        w("node_modules/d.md", "żółw");
        w("obraz.png", "żółw");
        d
    }

    #[test]
    fn tree_and_index_show_only_documents() {
        let d = fixture();
        let names: Vec<_> = list_dir(d.path(), false)
            .unwrap()
            .into_iter()
            .map(|e| e.name)
            .collect();
        assert_eq!(names, ["notatki", "Plan.md"]);
        assert_eq!(list_files(d.path()).len(), 3);
    }

    #[test]
    fn hidden_entries_and_times() {
        let d = fixture();
        fs::create_dir(d.path().join(".git")).unwrap();
        fs::write(d.path().join(".szkic.md"), "").unwrap();
        let v = list_dir(d.path(), true).unwrap();
        let names: Vec<_> = v.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, [".ukryty", "notatki", ".szkic.md", "Plan.md"]);
        assert!(v.iter().all(|e| e.modified > 1_600_000_000_000));
        assert!(list_dir(&d.path().join("brak"), true).is_err());
    }

    #[test]
    fn titles_come_from_metadata_or_first_h1() {
        let d = tempfile::tempdir().unwrap();
        let long = format!("# Długi\n{}", "ż".repeat(20_000));
        let utf16: Vec<u8> = std::iter::once(0xFEFF)
            .chain("# Szesnaście\r\n".encode_utf16())
            .flat_map(u16::to_le_bytes)
            .collect();
        let files: &[(&str, &[u8], Option<&str>)] = &[
            (
                "a.md",
                "---\r\ntitle: \"Żółw: #1\" # uwaga\r\n---\r\n# Inny\r\n".as_bytes(),
                Some("Żółw: #1"),
            ),
            (
                "b.md",
                b"---\ntitle:\ntags: [x]\n---\n## H2\n\n# *Po* `kod`\n",
                Some("Po kod"),
            ),
            ("c.md", b"```\n# nie\n```\ntekst\n\nTak\n===\n", Some("Tak")),
            ("d.md", b"## tylko h2\n#tag", None),
            ("e.md", b"# \xAF\xF3\xB3w\n", Some("Żółw")),
            ("f.md", long.as_bytes(), Some("Długi")),
            ("g.md", &utf16, Some("Szesnaście")),
            ("h.md", b"---\ntitle: >\n  x\n---\n", None),
            ("i.md", b"\0\xFF", None),
        ];
        let path = |n: &str| d.path().join(n).to_string_lossy().into_owned();
        for (n, b, _) in files {
            fs::write(path(n), b).unwrap();
        }
        let mut all: Vec<_> = files.iter().map(|f| path(f.0)).collect();
        all.push(path("brak.md"));
        let t = titles(&all);
        for (n, _, want) in files {
            assert_eq!(t.get(&path(n)).map(String::as_str), *want, "{n}");
        }
    }

    #[test]
    fn search_reports_utf16_positions() {
        let d = fixture();
        let r = search(d.path(), "żółw", false, false).unwrap();
        let pos: Vec<_> = r.hits.iter().map(|h| (h.line, h.col, h.len)).collect();
        assert_eq!(pos, [(2, 0, 4), (2, 10, 4)]);
        assert_eq!(search(d.path(), "żółw", true, false).unwrap().hits.len(), 1);
        assert!(search(d.path(), "(", false, true).is_err());
        assert_eq!(search(d.path(), "(", false, false).unwrap().hits.len(), 2);
    }

    #[test]
    fn overwrites_only_own_drawings() {
        let d = tempfile::tempdir().unwrap();
        let (a, b) = (d.path().join("a.svg"), d.path().join("b.svg"));
        fs::write(&a, "<svg xmlns=\"x\" data-mdcraft=\"[]\"/>").unwrap();
        fs::write(&b, "<svg xmlns=\"x\"/>").unwrap();
        let new = b"<svg xmlns=\"x\" data-mdcraft=\"[1]\"/>";
        save_drawing(&a, new).unwrap();
        assert_eq!(fs::read(&a).unwrap(), new);
        assert!(save_drawing(&b, new).is_err() && save_drawing(&a, b"<svg/>").is_err());
        assert!(save_drawing(&d.path().join("c.svg"), new).is_err());
    }

    #[test]
    fn backlinks_match_wiki_and_relative_links() {
        let d = fixture();
        let hits = backlinks(d.path(), &d.path().join("Plan.md"));
        assert_eq!(hits.len(), 3, "{hits:?}");
    }

    #[test]
    fn file_operations_never_overwrite() {
        let d = fixture();
        let plan = d.path().join("Plan.md");
        assert!(create_file(&plan).is_err());
        assert!(rename(&plan, &d.path().join("notatki/a.md")).is_err());
        rename(&plan, &d.path().join("plan.md")).unwrap();
        let doc = d.path().join("plan.md");
        assert_eq!(
            save_image(&doc, "../zrzut ekranu.png", b"1").unwrap(),
            "assets/-zrzut-ekranu.png"
        );
        assert_eq!(save_image(&doc, "x.png", b"1").unwrap(), "assets/x.png");
        assert_eq!(save_image(&doc, "x.png", b"2").unwrap(), "assets/x-1.png");
        assert!(read_image(&doc).is_err());
    }
}
