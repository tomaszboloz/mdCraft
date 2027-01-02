//! Poprawianie linków do nagłówka po zmianie jego treści.

use crate::{
    links::{Edit, prose},
    render::{anchors, slug},
    workspace::{normalize, percent_decode},
};
use regex::Regex;
use std::{
    collections::HashMap,
    fmt::Write,
    path::{Path, PathBuf},
    sync::LazyLock,
};

/// Grupy: notatka i nagłówek wikilinku, plik i kotwica zwykłego linku, plik i kotwica definicji `[a]: b.md#c`.
static ANCHOR: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"\[\[([^\]|#\n]*)#([^\]|\n]+)[^\]\n]*\]\]|\]\(<?([^)#>\n]*)#([^)>\s]+)|^ {0,3}\[[^\]\n]+\]:[ \t]*<?([^#>\s]*)#([^>\s]+)",
    )
    .unwrap()
});

pub struct Renamed {
    doc: PathBuf,
    files: Vec<PathBuf>,
    /// Stara i nowa kotwica. Zmiana jednego z powtórzonych nagłówków przesuwa też numery pozostałych.
    ids: HashMap<String, String>,
    /// Kotwica i nowa treść dla wikilinków, które wskazują pierwszy nagłówek o danej nazwie.
    wiki: Option<(String, String)>,
}

fn name(p: &Path) -> [String; 2] {
    [p.file_name(), p.file_stem()].map(|n| n.unwrap_or_default().to_string_lossy().to_lowercase())
}

fn encode(s: &str) -> String {
    s.bytes().fold(String::new(), |mut out, b| {
        if b.is_ascii_alphanumeric() || b"-_".contains(&b) {
            out.push(b as char);
        } else {
            let _ = write!(out, "%{b:02X}");
        }
        out
    })
}

impl Renamed {
    /// Błąd `heading`: po zmianie to już nie jest ten sam układ nagłówków. Błąd `exists`: taki nagłówek już jest.
    pub fn new(files: Vec<PathBuf>, doc: &Path, before: &str, after: &str) -> Result<Self, String> {
        let (old, new) = (anchors(before), anchors(after));
        let changed: Vec<usize> = (0..old.len().min(new.len()))
            .filter(|&i| old[i].0 != new[i].0)
            .collect();
        if old.len() != new.len() || changed.len() > 1 {
            return Err("heading".into());
        }
        let mut wiki = None;
        if let Some(&i) = changed.first() {
            let (was, now) = (slug(&old[i].0), slug(&new[i].0));
            // Nagłówek z samych znaków nie ma kotwicy, do której można prowadzić.
            if !new[i].0.chars().any(char::is_alphanumeric) {
                return Err("heading".into());
            }
            let twin = |s: &str, l: &[(String, String)]| l.iter().any(|h| slug(&h.0) == s);
            if was != now && twin(&now, &old) {
                return Err("exists".into());
            }
            if !twin(&was, &old[..i]) {
                // Te znaki kończą wikilink, a przy szukaniu nagłówka i tak się nie liczą.
                let text = new[i].0.replace(['[', ']', '|', '#'], "");
                wiki = Some((was, text.trim().to_owned()));
            }
        }
        let ids = old
            .into_iter()
            .zip(new)
            .filter(|(a, b)| a.1 != b.1)
            .map(|(a, b)| (a.1, b.1))
            .collect();
        Ok(Self {
            doc: normalize(doc),
            files,
            ids,
            wiki,
        })
    }

    /// Czy `[[name]]` z pliku `from` prowadzi do zmienianego dokumentu. Niejednoznaczne nazwy pomija.
    fn is_note(&self, from: &Path, note: &str) -> bool {
        let want = note.trim().to_lowercase().replace('\\', "/");
        if want.is_empty() {
            return normalize(from) == self.doc;
        }
        let last = want.rsplit('/').next().unwrap_or("");
        if !name(&self.doc).iter().any(|n| n == last) {
            return false;
        }
        let same: Vec<&PathBuf> = self
            .files
            .iter()
            .filter(|f| name(f).iter().any(|n| n == last))
            .collect();
        let tail = format!("/{want}");
        let ends = |f: &Path| {
            [f.to_path_buf(), f.with_extension("")].iter().any(|p| {
                let p = p.to_string_lossy().to_lowercase().replace('\\', "/");
                p.ends_with(&tail)
            })
        };
        match same[..] {
            [] => false,
            [one] => *one == self.doc,
            _ => {
                want.contains('/')
                    && ends(&self.doc)
                    && same.iter().filter(|f| ends(f)).count() == 1
            }
        }
    }

    fn is_file(&self, from: &Path, href: &str) -> bool {
        if href.is_empty() {
            return normalize(from) == self.doc;
        }
        !href.contains(':')
            && !href.starts_with(['/', '\\', '?'])
            && normalize(&from.parent().unwrap_or(from).join(percent_decode(href))) == self.doc
    }

    /// Zmiany w pliku `file`. Pozycje w bajtach.
    pub fn edits(&self, file: &Path, text: &str) -> Vec<Edit> {
        let mut out = Vec::new();
        for (start, line) in prose(text) {
            for c in ANCHOR.captures_iter(line) {
                let whole = c.get(0).unwrap().start();
                if line[..whole].matches('`').count() % 2 == 1 {
                    continue;
                }
                if let (Some(note), Some(h)) = (c.get(1), c.get(2)) {
                    let Some((old, new)) = &self.wiki else {
                        continue;
                    };
                    // `[[Notatka#^id]]` prowadzi do akapitu, a nie do nagłówka.
                    if h.as_str().starts_with('^') {
                        continue;
                    }
                    // W tabeli kreska przed opisem jest zapisana jako `\|`.
                    let all = h.as_str().trim_end_matches('\\');
                    let mut at = start + h.start();
                    let parts: Vec<&str> = if slug(all.trim()) == *old {
                        vec![all]
                    } else {
                        all.split('#').collect()
                    };
                    for p in parts {
                        let own = p.trim();
                        let from = at + p.len() - p.trim_start().len();
                        at += p.len() + 1;
                        if slug(own) == *old && own != new && self.is_note(file, note.as_str()) {
                            out.push(Edit {
                                from,
                                to: from + own.len(),
                                insert: new.clone(),
                            });
                        }
                    }
                    continue;
                }
                let (Some(href), Some(h)) = (c.get(3).or(c.get(5)), c.get(4).or(c.get(6))) else {
                    continue;
                };
                let plain = percent_decode(h.as_str());
                let Some(new) = self.ids.get(&plain).or_else(|| self.ids.get(&slug(&plain))) else {
                    continue;
                };
                if self.is_file(file, href.as_str()) {
                    out.push(Edit {
                        from: start + h.start(),
                        to: start + h.end(),
                        insert: if h.as_str().contains('%') {
                            encode(new)
                        } else {
                            new.clone()
                        },
                    });
                }
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::links::apply;

    fn change(before: &str, after: &str, file: &str, text: &str) -> String {
        let files = ["/w/Plan.md", "/w/n/a.md", "/w/x/b.md", "/w/y/b.md"];
        let files = files.map(PathBuf::from).to_vec();
        let r = Renamed::new(files, Path::new("/w/Plan.md"), before, after).unwrap();
        apply(text, &r.edits(Path::new(file), text))
    }

    #[test]
    fn fixes_every_kind_of_link() {
        let (a, b) = (
            "---\nt: 1\n---\n# T\n## Cel, *dwa*\n",
            "---\nt: 1\n---\n# T\n## Żółty [plan] #1\n",
        );
        assert_eq!(
            change(
                a,
                b,
                "/w/n/a.md",
                "ż [[plan#Cel, dwa|c]] ![[Plan.md#cel-dwa]] [[Plan#T#Cel, dwa]] |[[Plan#Cel, dwa\\|x]]|\r\n[a](../Plan.md#cel-dwa \"T\") [b](<../Plan.md#cel-dwa>) [[Plan]] [[Plan#T]] [[a#Cel, dwa]] [[#Cel, dwa]] [c](#cel-dwa)\n[w](https://x.pl/Plan.md#cel-dwa) `[[Plan#Cel, dwa]]`\n```\n[[Plan#Cel, dwa]]\n```\n[r]: ../Plan.md#cel-dwa\n"
            ),
            "ż [[plan#Żółty plan 1|c]] ![[Plan.md#Żółty plan 1]] [[Plan#T#Żółty plan 1]] |[[Plan#Żółty plan 1\\|x]]|\r\n[a](../Plan.md#żółty-plan-1 \"T\") [b](<../Plan.md#żółty-plan-1>) [[Plan]] [[Plan#T]] [[a#Cel, dwa]] [[#Cel, dwa]] [c](#cel-dwa)\n[w](https://x.pl/Plan.md#cel-dwa) `[[Plan#Cel, dwa]]`\n```\n[[Plan#Cel, dwa]]\n```\n[r]: ../Plan.md#żółty-plan-1\n"
        );
        assert_eq!(
            change(
                a,
                b,
                "/w/Plan.md",
                "[[#Cel, dwa]] [c](#cel-dwa) [[Plan#cel-dwa]]"
            ),
            "[[#Żółty plan 1]] [c](#żółty-plan-1) [[Plan#Żółty plan 1]]"
        );
    }

    #[test]
    fn keeps_percent_encoding() {
        assert_eq!(
            change(
                "# Żół\n",
                "# Łąka 2\n",
                "/w/Plan.md",
                "[a](#%C5%BC%C3%B3%C5%82) [b](#żół)"
            ),
            "[a](#%C5%82%C4%85ka-2) [b](#łąka-2)"
        );
    }

    #[test]
    fn repeated_headings_keep_their_links() {
        let links = "[1](#cel) [2](#cel-1) [[#Cel]]";
        assert_eq!(
            change("# Cel\n# Cel\n", "# Plan\n# Cel\n", "/w/Plan.md", links),
            "[1](#plan) [2](#cel) [[#Plan]]"
        );
        assert_eq!(
            change("# Cel\n# Cel\n", "# Cel\n# Plan\n", "/w/Plan.md", links),
            "[1](#cel) [2](#plan) [[#Cel]]"
        );
    }

    #[test]
    fn ambiguous_names_need_a_path() {
        let files = ["/w/x/b.md", "/w/y/b.md"].map(PathBuf::from).to_vec();
        let r = Renamed::new(files, Path::new("/w/x/b.md"), "# A\n", "# B\n").unwrap();
        let t = "[[b#A]] [[x/b#A]] [[y/b#A]] [l](x/b.md#a)";
        assert_eq!(
            apply(t, &r.edits(Path::new("/w/c.md"), t)),
            "[[b#A]] [[x/b#B]] [[y/b#A]] [l](x/b.md#b)"
        );
    }

    #[test]
    fn refuses_unclear_changes() {
        let err = |a: &str, b: &str| {
            Renamed::new(vec![], Path::new("/w/a.md"), a, b)
                .err()
                .unwrap_or_default()
        };
        assert_eq!(err("# A\n# B\n", "# B\n# B\n"), "exists");
        assert_eq!(err("# A\n", "A\n"), "heading");
        assert_eq!(err("# A\n", "# ***\n"), "heading");
        assert_eq!(err("# A\n# B\n", "# C\n# D\n"), "heading");
        assert_eq!(err("# cel\n", "# Cel\n"), "");
    }
}
