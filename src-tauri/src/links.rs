//! Poprawianie linków po zmianie nazwy pliku lub folderu.

use crate::{
    document,
    workspace::{self, LINK, normalize, percent_decode, u16len},
};
use serde::Serialize;
use std::path::{Path, PathBuf};

/// Linie z położeniem w bajtach, bez bloków kodu.
pub fn prose(text: &str) -> impl Iterator<Item = (usize, &str)> {
    let mut fence: Option<(char, usize)> = None;
    let mut at = 0;
    text.split_inclusive('\n').filter_map(move |line| {
        let start = at;
        at += line.len();
        let t = line.trim_start();
        let mark = t.chars().next().unwrap_or(' ');
        let run = t.chars().take_while(|c| *c == mark).count();
        if (mark == '`' || mark == '~') && run >= 3 {
            match fence {
                None => fence = Some((mark, run)),
                Some((m, n)) if m == mark && run >= n && t[run..].trim().is_empty() => fence = None,
                _ => {}
            }
            return None;
        }
        fence.is_none().then_some((start, line))
    })
}

/// Pozycje w bajtach zamienia na UTF-16, jak w edytorze.
pub fn utf16(text: &str, mut edits: Vec<Edit>) -> Vec<Edit> {
    for x in &mut edits {
        x.from = u16len(&text[..x.from]);
        x.to = u16len(&text[..x.to]);
    }
    edits
}

pub struct Move<'a> {
    pub from: &'a Path,
    pub to: &'a Path,
    /// Stara i nowa nazwa notatki, jeśli `[[wikilinki]]` wskazywały na nią jednoznacznie.
    wiki: Option<(String, String)>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Edit {
    pub from: usize,
    pub to: usize,
    pub insert: String,
}

#[derive(Debug, Default, Serialize)]
pub struct Summary {
    pub files: usize,
    pub links: usize,
    pub failed: Vec<PathBuf>,
}

fn stem(p: &Path) -> String {
    p.file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}

impl<'a> Move<'a> {
    pub fn new(files: &[PathBuf], from: &'a Path, to: &'a Path) -> Self {
        let (old, new) = (stem(from), stem(to));
        let same = files
            .iter()
            .filter(|f| stem(f).to_lowercase() == old.to_lowercase())
            .count();
        let note = workspace::is_text(from) && !from.is_dir();
        let wiki = (note && same == 1 && old != new).then_some((old, new));
        Self { from, to, wiki }
    }

    fn map(&self, p: &Path) -> PathBuf {
        match p.strip_prefix(self.from) {
            Ok(rest) if rest.as_os_str().is_empty() => self.to.to_path_buf(),
            Ok(rest) => self.to.join(rest),
            Err(_) => p.to_path_buf(),
        }
    }

    /// Zmiany w pliku `file` (ścieżka sprzed zmiany nazwy). Pozycje w bajtach.
    fn edits(&self, text: &str, file: &Path) -> Vec<Edit> {
        let old_dir = file.parent().unwrap_or(file);
        let new_file = self.map(file);
        let new_dir = new_file.parent().unwrap_or(&new_file);
        let mut out = Vec::new();
        for (start, line) in prose(text) {
            for c in LINK.captures_iter(line) {
                let whole = c.get(0).unwrap().start();
                if line[..whole].matches('`').count() % 2 == 1 {
                    continue;
                }
                if let Some(w) = c.get(1) {
                    let Some((old, new)) = &self.wiki else {
                        continue;
                    };
                    let name = w.as_str().trim_end();
                    let from = name
                        .rfind('/')
                        .map_or(name.len() - name.trim_start().len(), |i| i + 1);
                    let last = &name[from..];
                    let base = last.strip_suffix(".md").unwrap_or(last);
                    if base.to_lowercase() == old.to_lowercase() {
                        let a = start + w.start() + from;
                        out.push(Edit {
                            from: a,
                            to: a + base.len(),
                            insert: new.clone(),
                        });
                    }
                } else if let Some(h) = c.get(2) {
                    let href = h.as_str().split(" \"").next().unwrap_or("").trim_end();
                    if href.contains(':') || href.starts_with(['/', '\\', '?']) || href.is_empty() {
                        continue;
                    }
                    let plain = percent_decode(href);
                    let want = self.map(&normalize(&old_dir.join(&plain)));
                    if normalize(&new_dir.join(&plain)) == want {
                        continue;
                    }
                    let mut rel = relative(new_dir, &want);
                    if !line[..h.start()].ends_with('<') {
                        rel = rel
                            .replace('%', "%25")
                            .replace(' ', "%20")
                            .replace('(', "%28")
                            .replace(')', "%29");
                    }
                    let a = start + h.start();
                    out.push(Edit {
                        from: a,
                        to: a + href.len(),
                        insert: rel,
                    });
                }
            }
        }
        out
    }

    /// Zmiany dla otwartego, niezapisanego dokumentu. Pozycje w UTF-16, jak w edytorze.
    pub fn editor_edits(&self, text: &str, file: &Path) -> Vec<Edit> {
        utf16(text, self.edits(text, file))
    }
}

fn relative(dir: &Path, target: &Path) -> String {
    let (a, b): (Vec<_>, Vec<_>) = (dir.components().collect(), target.components().collect());
    let same = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let up = std::iter::repeat_n("..".to_owned(), a.len() - same);
    let down = b[same..]
        .iter()
        .map(|c| c.as_os_str().to_string_lossy().into_owned());
    up.chain(down).collect::<Vec<_>>().join("/")
}

pub fn apply(text: &str, edits: &[Edit]) -> String {
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    for e in edits {
        out.push_str(&text[at..e.from]);
        out.push_str(&e.insert);
        at = e.to;
    }
    out + &text[at..]
}

/// Ile linków trzeba poprawić. Niczego nie zapisuje.
pub fn plan(root: &Path, from: &Path, to: &Path) -> Summary {
    let files = workspace::list_files(root);
    let mv = Move::new(&files, from, to);
    let mut s = Summary::default();
    for f in &files {
        let n = document::load(f).map_or(0, |d| mv.edits(&d.text, f).len());
        s.links += n;
        s.files += usize::from(n > 0);
    }
    s
}

/// Zmienia nazwę, a potem poprawia linki. Pliki z `skip` mają otwarte niezapisane zmiany.
pub fn rename(root: &Path, from: &Path, to: &Path, skip: &[PathBuf]) -> Result<Summary, String> {
    let files = workspace::list_files(root);
    let mv = Move::new(&files, from, to);
    let jobs: Vec<_> = files
        .iter()
        .filter(|f| !skip.contains(f))
        .filter_map(|f| {
            let d = document::load(f).ok()?;
            let e = mv.edits(&d.text, f);
            (!e.is_empty()).then(|| (mv.map(f), apply(&d.text, &e), d.format, d.stamp, e.len()))
        })
        .collect();
    workspace::rename(from, to)?;
    let mut s = Summary::default();
    for (path, text, format, stamp, n) in jobs {
        match document::save(&path, &text, format, Some(&stamp)) {
            Ok(_) => {
                s.files += 1;
                s.links += n;
            }
            Err(_) => s.failed.push(path),
        }
    }
    Ok(s)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn rename_fixes_links_and_nothing_else() {
        let d = tempfile::tempdir().unwrap();
        let r = d.path();
        let w = |p: &str, t: &str| {
            fs::create_dir_all(r.join(p).parent().unwrap()).unwrap();
            fs::write(r.join(p), t).unwrap();
        };
        let read = |p: &str| fs::read_to_string(r.join(p)).unwrap();
        w("Plan.md", "# Plan [ja](Plan.md#x)\r\n");
        w(
            "n/a.md",
            "ż [[plan|p]] [[Plan#c]] [t](../Plan.md \"T\") `[[Plan]]` [w](https://x.pl/Plan.md)\n```\n[[Plan]]\n```\n[[Planowanie]]",
        );
        w("n/img/o.png", "");
        w("n/b.md", "![](img/o.png) [a](a.md)");
        w("c.md", "![](n/img/o.png) [a](<n/a.md>)");
        assert_eq!(plan(r, &r.join("Plan.md"), &r.join("Nowy (1).md")).links, 4);
        let s = rename(r, &r.join("Plan.md"), &r.join("Nowy (1).md"), &[]).unwrap();
        assert_eq!((s.files, s.links, s.failed.len()), (2, 4, 0));
        assert_eq!(read("Nowy (1).md"), "# Plan [ja](Nowy%20%281%29.md#x)\r\n");
        assert_eq!(
            read("n/a.md"),
            "ż [[Nowy (1)|p]] [[Nowy (1)#c]] [t](../Nowy%20%281%29.md \"T\") `[[Plan]]` [w](https://x.pl/Plan.md)\n```\n[[Plan]]\n```\n[[Planowanie]]"
        );
        // Folder: linki wewnątrz zostają, linki z zewnątrz się zmieniają.
        let s = rename(r, &r.join("n"), &r.join("m m"), &[]).unwrap();
        assert_eq!((s.files, s.links), (1, 2));
        assert_eq!(read("c.md"), "![](m%20m/img/o.png) [a](<m m/a.md>)");
        assert_eq!(read("m m/b.md"), "![](img/o.png) [a](a.md)");
    }

    #[test]
    fn ambiguous_wikilinks_and_unsaved_files_are_left_alone() {
        let d = tempfile::tempdir().unwrap();
        let r = d.path();
        fs::create_dir(r.join("x")).unwrap();
        for (p, t) in [("a.md", "[[b]] [b](b.md)"), ("b.md", ""), ("x/b.md", "")] {
            fs::write(r.join(p), t).unwrap();
        }
        let files = workspace::list_files(r);
        let (from, to) = (r.join("b.md"), r.join("c.md"));
        let e = Move::new(&files, &from, &to).editor_edits("🐢 [[b]] [b](b.md)", &r.join("a.md"));
        assert_eq!(
            e,
            [Edit {
                from: 13,
                to: 17,
                insert: "c.md".into()
            }]
        );
        rename(r, &from, &to, &[r.join("a.md")]).unwrap();
        assert_eq!(
            fs::read_to_string(r.join("a.md")).unwrap(),
            "[[b]] [b](b.md)"
        );
    }
}
