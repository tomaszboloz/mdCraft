//! Operacje na folderze roboczym: drzewo, indeks, wyszukiwanie, linki zwrotne.

use crate::document;
use ignore::WalkBuilder;
use rayon::prelude::*;
use regex::{Regex, RegexBuilder};
use serde::Serialize;
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Component, Path, PathBuf},
    sync::LazyLock,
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
}

pub fn list_dir(dir: &Path) -> Result<Vec<Entry>, String> {
    let mut out: Vec<Entry> = fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().into_string().ok()?;
            let path = e.path();
            let is_dir = path.is_dir();
            (!name.starts_with('.') && name != "node_modules" && (is_dir || is_text(&path)))
                .then_some(Entry {
                    name,
                    path,
                    dir: is_dir,
                })
        })
        .collect();
    out.sort_by_cached_key(|e| (!e.dir, e.name.to_lowercase()));
    Ok(out)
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

pub fn search(root: &Path, query: &str, case: bool, regex: bool) -> Result<SearchResult, String> {
    if query.is_empty() {
        return Ok(SearchResult::default());
    }
    let pattern = if regex {
        query.to_owned()
    } else {
        regex::escape(query)
    };
    let re = RegexBuilder::new(&pattern)
        .case_insensitive(!case)
        .build()
        .map_err(|e| e.to_string())?;
    let per_file: Vec<Option<Vec<Hit>>> = list_files(root)
        .par_iter()
        .map(|p| {
            let text = read_text(p)?;
            let mut hits = Vec::new();
            for (i, line) in text.split('\n').enumerate() {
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
                        last == stem || last.strip_suffix(".md") == Some(stem.as_str())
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
        let names: Vec<_> = list_dir(d.path())
            .unwrap()
            .into_iter()
            .map(|e| e.name)
            .collect();
        assert_eq!(names, ["notatki", "Plan.md"]);
        assert_eq!(list_files(d.path()).len(), 3);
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
