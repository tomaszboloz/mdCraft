//! Załączniki, o których nie wspomina żaden plik w folderze.

use crate::{
    secret::is_secret,
    workspace::{is_text, percent_decode, read_text},
};
use aho_corasick::AhoCorasick;
use ignore::WalkBuilder;
use rayon::prelude::*;
use serde::Serialize;
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};
use unicode_normalization::UnicodeNormalization;

const ATTACHMENT: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp", "ico", "heic", "tif", "tiff", "pdf",
    "mp3", "wav", "ogg", "m4a", "flac", "mp4", "mov", "webm", "mkv",
];
/// Poza Markdown do pliku mogą odwoływać się też strony, style, tablice i bibliografie.
const SOURCE: &[&str] = &[
    "html",
    "htm",
    "css",
    "tex",
    "bib",
    "json",
    "yaml",
    "yml",
    "toml",
    "csv",
    "xml",
    "canvas",
    "excalidraw",
    "js",
    "ts",
    "org",
    "rst",
    "adoc",
    "ipynb",
];

#[derive(Debug, Serialize)]
pub struct File {
    pub path: PathBuf,
    pub size: u64,
}

#[derive(Debug, Serialize)]
pub struct Unused {
    pub files: Vec<File>,
    /// Pliki, których nie udało się przeczytać: mogą wspominać o załączniku.
    pub unread: Vec<PathBuf>,
}

fn has(p: &Path, list: &[&str]) -> bool {
    p.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| list.contains(&e.to_ascii_lowercase().as_str()))
}

/// macOS zapisuje „ż” w nazwach plików czasem jako dwa znaki, a tekst zwykle ma jeden.
fn plain(s: &str) -> String {
    s.nfc().collect::<String>().to_lowercase()
}

/// Pliki oraz miejsca, których nie dało się sprawdzić: bez uprawnień i za dowiązaniami.
fn walk(root: &Path, everything: bool) -> (Vec<PathBuf>, Vec<PathBuf>) {
    let mut b = WalkBuilder::new(root);
    if everything {
        b.standard_filters(false);
    }
    let (mut files, mut missed) = (vec![], vec![]);
    for e in b
        .filter_entry(|e| e.file_name() != "node_modules" && e.file_name() != ".git")
        .build()
    {
        match e {
            Ok(e) => match e.file_type() {
                Some(t) if t.is_file() => files.push(e.into_path()),
                Some(t) if t.is_symlink() => {
                    let p = e.into_path();
                    if p.is_dir() || is_text(&p) || has(&p, SOURCE) {
                        missed.push(p);
                    }
                }
                _ => {}
            },
            Err(e) => missed.extend(error_path(&e)),
        }
    }
    (files, missed)
}

fn error_path(e: &ignore::Error) -> Option<PathBuf> {
    match e {
        ignore::Error::WithPath { path, .. } => Some(path.clone()),
        ignore::Error::WithDepth { err, .. } | ignore::Error::WithLineNumber { err, .. } => {
            error_path(err)
        }
        _ => None,
    }
}

/// Inne zapisy tej samej nazwy: `&amp;` w HTML, `%20` w adresie i `\(` w Markdown.
fn spellings(t: &str) -> [String; 2] {
    let html = t
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&amp;", "&");
    let mut bare = String::with_capacity(html.len());
    let mut c = html.chars().peekable();
    while let Some(x) = c.next() {
        if x != '\\' || !c.peek().is_some_and(char::is_ascii_punctuation) {
            bare.push(x);
        }
    }
    [plain(&percent_decode(&html)), plain(&percent_decode(&bare))]
}

/// Szuka samej nazwy pliku, więc w razie wątpliwości uznaje go za używany.
/// `drafts`: folder z niezapisanym tekstem ze wszystkich okien.
pub fn find(root: &Path, drafts: Option<&Path>) -> Result<Unused, String> {
    let mut files: Vec<(PathBuf, String)> = walk(root, false)
        .0
        .into_iter()
        .filter(|p| has(p, ATTACHMENT))
        .filter_map(|p| Some((p.clone(), plain(p.file_name()?.to_str()?))))
        .collect();
    let names = AhoCorasick::new(files.iter().map(|f| &f.1)).map_err(|e| e.to_string())?;
    // LaTeX zwykle podaje obraz bez rozszerzenia.
    let stems = AhoCorasick::new(
        files
            .iter()
            .map(|f| f.1.rsplit_once('.').map_or("", |x| x.0)),
    )
    .map_err(|e| e.to_string())?;
    let (mut sources, mut unread) = walk(root, true);
    if let Some(d) = drafts {
        sources.extend(walk(d, true).0);
    }
    let read: Vec<(PathBuf, Option<HashSet<usize>>)> = sources
        .into_par_iter()
        .filter(|p| is_text(p) || has(p, SOURCE) || is_secret(p))
        .map(|p| {
            // Krótki zaszyfrowany plik mógłby przypadkiem wyglądać jak tekst.
            let text = (!is_secret(&p)).then(|| read_text(&p)).flatten();
            let found = text.map(|t| {
                let [a, b] = spellings(&t);
                let t = [plain(&t), a, b];
                let hits = |ac: &AhoCorasick| -> Vec<usize> {
                    t.iter()
                        .flat_map(|t| ac.find_overlapping_iter(t).map(|m| m.pattern().as_usize()))
                        .collect()
                };
                let mut found: HashSet<usize> = hits(&names).into_iter().collect();
                if has(&p, &["tex"]) {
                    found.extend(hits(&stems));
                }
                found
            });
            (p, found)
        })
        .collect();
    let mut used = HashSet::new();
    for (p, found) in read {
        match found {
            Some(f) => used.extend(f),
            None => unread.push(p),
        }
    }
    let keep: HashSet<String> = used.iter().map(|i| files[*i].1.clone()).collect();
    files.retain(|f| !keep.contains(&f.1));
    files.sort();
    unread.sort();
    Ok(Unused {
        files: files
            .into_iter()
            .map(|(path, _)| File {
                size: path.metadata().map_or(0, |m| m.len()),
                path,
            })
            .collect(),
        unread,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn lists_only_files_nobody_mentions() {
        let d = tempfile::tempdir().unwrap();
        let w = |p: &str, t: &[u8]| {
            let p = d.path().join(p);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, t).unwrap();
        };
        // Druga nazwa jest zapisana jako „z” i osobna kropka, tak jak robi to macOS.
        for n in [
            "a b.png",
            "z\u{307}.jpg",
            "c&d.pdf",
            "wiki.PNG",
            "ukryty.png",
            "zbędny.png",
            "b.png",
            "img(1).png",
            "wykres.png",
            "szkic.png",
        ] {
            w(&format!("assets/{n}"), b"123");
        }
        w(
            "x.md",
            "![](assets/a%20b.png) ![](assets/ż.jpg) ![[Wiki.png]] ![](assets/img\\(1\\).png)"
                .as_bytes(),
        );
        w("s.html", b"<a href=\"assets/c&amp;d.pdf\">");
        w(".szkice/y.md", b"ukryty.png");
        w("zly.md", b"\0\xFF");
        w("dane.zip", b"1");
        w("tajne.md.age", b"age-encryption.org/v1\n\xFF\0");
        w("krotkie.md.age", b"age");
        w("praca.tex", b"\\includegraphics{assets/wykres}");
        let drafts = tempfile::tempdir().unwrap();
        fs::write(drafts.path().join("a1.md"), "![](assets/szkic.png)").unwrap();
        let u = find(d.path(), Some(drafts.path())).unwrap();
        let names: Vec<_> = u
            .files
            .iter()
            .map(|f| f.path.file_name().unwrap().to_str().unwrap())
            .collect();
        // `b.png` jest też końcem nazwy `a%20b.png`, więc zostaje uznany za używany.
        assert_eq!(names, ["zbędny.png"]);
        assert_eq!(u.files[0].size, 3);
        assert_eq!(
            u.unread,
            ["krotkie.md.age", "tajne.md.age", "zly.md"].map(|n| d.path().join(n))
        );
    }
}
