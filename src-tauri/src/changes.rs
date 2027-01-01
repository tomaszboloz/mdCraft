//! Zmiany w wielu plikach naraz: podgląd i zapis z zachowaniem kodowania i końców linii.

use crate::{
    document, history,
    links::{Edit, apply as apply_edits},
    workspace::{is_text, lines, list_files, pattern, read_text},
};
use rayon::prelude::*;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};

const MAX_SAMPLES: usize = 20;
/// Interfejs sam przycina zwykłe akapity; ten limit chroni przed plikiem w jednej linii.
const MAX_PREVIEW: usize = 4000;

#[derive(Debug, Serialize, PartialEq)]
pub struct Sample {
    /// Numer linii od 1.
    pub line: usize,
    pub before: String,
    pub after: String,
}

#[derive(Debug, Serialize)]
pub struct Change {
    pub path: PathBuf,
    pub count: usize,
    pub samples: Vec<Sample>,
}

#[derive(Debug, Default, Serialize)]
pub struct Applied {
    pub files: usize,
    pub changes: usize,
    pub failed: Vec<PathBuf>,
}

/// Linie przed i po zmianie. W bardzo długiej linii podgląd zaczyna się blisko pierwszej zmiany.
fn samples(text: &str, edits: &[Edit]) -> Vec<Sample> {
    let mut out = Vec::new();
    let mut left = edits;
    for (n, (start, line)) in lines(text).enumerate() {
        if left.is_empty() || out.len() == MAX_SAMPLES {
            break;
        }
        let end = start + line.len();
        let (here, rest) = left.split_at(left.partition_point(|e| e.from <= end));
        left = rest;
        let Some(first) = here.first() else { continue };
        let own: Vec<Edit> = here
            .iter()
            .map(|e| Edit {
                from: e.from - start,
                to: e.to.min(end) - start,
                insert: e.insert.clone(),
            })
            .collect();
        let from = if line.len() <= MAX_PREVIEW {
            0
        } else {
            line[..first.from - start]
                .char_indices()
                .rev()
                .nth(59)
                .map_or(0, |(i, _)| i)
        };
        let cut = |s: &str| s[from..].chars().take(MAX_PREVIEW).collect();
        out.push(Sample {
            line: n + 1,
            before: cut(line),
            after: cut(&apply_edits(line, &own)),
        });
    }
    out
}

pub fn plan(root: &Path, edits: impl Fn(&str) -> Vec<Edit> + Sync) -> Vec<Change> {
    plan_at(root, |_, text| edits(text))
}

/// Jak `plan`, gdy zmiany zależą też od położenia pliku.
pub fn plan_at(root: &Path, edits: impl Fn(&Path, &str) -> Vec<Edit> + Sync) -> Vec<Change> {
    list_files(root)
        .into_par_iter()
        .filter_map(|path| {
            let text = read_text(&path)?;
            let e = edits(&path, &text);
            (!e.is_empty()).then(|| Change {
                samples: samples(&text, &e),
                count: e.len(),
                path,
            })
        })
        .collect()
}

fn change_file(
    path: &Path,
    history: Option<&Path>,
    edits: &impl Fn(&Path, &str) -> Vec<Edit>,
) -> Result<usize, String> {
    if !is_text(path) {
        return Err("format".into());
    }
    let doc = document::load(path)?;
    let e = edits(path, &doc.text);
    if e.is_empty() {
        return Ok(0);
    }
    let text = apply_edits(&doc.text, &e);
    document::save(path, &text, doc.format, Some(&doc.stamp)).map_err(|e| e.code())?;
    if let Some(base) = history
        && let (Ok(before), Ok(after)) = (
            document::encode(&doc.text, doc.format),
            document::encode(&text, doc.format),
        )
        && let Err(e) = history::record(base, path, Some(&before), &after)
    {
        // Plik jest już zapisany, więc brak miejsca na historię nie może zgłosić błędu.
        eprintln!("historia: {e}");
    }
    Ok(e.len())
}

pub fn apply(
    files: &[PathBuf],
    history: Option<&Path>,
    edits: impl Fn(&str) -> Vec<Edit> + Sync,
) -> Applied {
    apply_at(files, history, |_, text| edits(text))
}

pub fn apply_at(
    files: &[PathBuf],
    history: Option<&Path>,
    edits: impl Fn(&Path, &str) -> Vec<Edit> + Sync,
) -> Applied {
    let unique: Vec<&PathBuf> = files.iter().collect::<HashSet<_>>().into_iter().collect();
    let mut done: Vec<_> = unique
        .into_par_iter()
        .map(|p| (p, change_file(p, history, &edits)))
        .collect();
    done.sort_by_key(|d| d.0);
    let mut out = Applied::default();
    for (path, r) in done {
        match r {
            Ok(n) => {
                out.files += usize::from(n > 0);
                out.changes += n;
            }
            Err(_) => out.failed.push(path.clone()),
        }
    }
    out
}

#[derive(Deserialize)]
pub struct ReplaceOptions {
    query: String,
    replacement: String,
    case: bool,
    regex: bool,
}

/// `$1abc` ma znaczyć grupę 1 i tekst „abc”, a nie grupę o nazwie „1abc”.
/// Grupa, której nie ma we wzorcu, zostaje zwykłym tekstem, na przykład `$cena`.
fn template(s: &str, re: &Regex) -> String {
    Regex::new(r"\$\$|\$\{(\w+)\}|\$(\d+)|\$(\w+)")
        .unwrap()
        .replace_all(s, |c: &regex::Captures| {
            let Some(name) = c.iter().skip(1).flatten().next().map(|m| m.as_str()) else {
                return "$$".to_owned();
            };
            let known = name.parse::<usize>().map_or_else(
                |_| re.capture_names().flatten().any(|n| n == name),
                |n| n < re.captures_len(),
            );
            if known {
                format!("${{{name}}}")
            } else {
                format!("${}", &c[0])
            }
        })
        .into_owned()
}

/// Zamiana według tych samych zasad co wyszukiwanie: linia po linii, bez pustych dopasowań.
pub fn replacer(o: &ReplaceOptions) -> Result<impl Fn(&str) -> Vec<Edit> + Sync + use<>, String> {
    let re = pattern(&o.query, o.case, o.regex)?;
    let empty = o.query.is_empty();
    let literal = !o.regex;
    let with = if literal {
        o.replacement.clone()
    } else {
        template(&o.replacement, &re)
    };
    Ok(move |text: &str| {
        let mut out = Vec::new();
        if empty {
            return out;
        }
        for (start, line) in lines(text) {
            for c in re.captures_iter(line) {
                let m = c.get(0).unwrap();
                let mut insert = String::new();
                if literal {
                    insert.push_str(&with);
                } else {
                    c.expand(&with, &mut insert);
                }
                if !m.is_empty() && m.as_str() != insert {
                    out.push(Edit {
                        from: start + m.start(),
                        to: start + m.end(),
                        insert,
                    });
                }
            }
        }
        out
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn swap(text: &str, query: &str, replacement: &str, case: bool, regex: bool) -> String {
        let f = replacer(&ReplaceOptions {
            query: query.into(),
            replacement: replacement.into(),
            case,
            regex,
        })
        .unwrap();
        apply_edits(text, &f(text))
    }

    #[test]
    fn replaces_like_search_finds() {
        assert_eq!(
            swap("Żółw żółw 1.5 115", "żółw", "$1 $$", false, false),
            "$1 $$ $1 $$ 1.5 115"
        );
        assert_eq!(swap("Żółw żółw", "żółw", "kot", true, false), "Żółw kot");
        assert_eq!(swap("1.5 115", "1.5", "x", false, false), "x 115");
        assert_eq!(
            swap("ala kot", r"(\w+) (\w+)", "$2x-${1} $$1", false, true),
            "kotx-ala $1"
        );
        assert_eq!(swap("baab\n\nc", "a*", "x", false, true), "bxb\n\nc");
        assert_eq!(swap("a \r\nb \nc ", r"\s+$", "", false, true), "a\r\nb\nc");
        assert_eq!(swap("a\nb", r"a\nb", "x", false, true), "a\nb");
        assert_eq!(swap("a", "", "x", false, false), "a");
        assert!(pattern("(", false, true).is_err());
    }

    #[test]
    fn plan_shows_lines_and_apply_keeps_format() {
        let d = tempfile::tempdir().unwrap();
        let p = |n: &str| d.path().join(n);
        fs::write(p("a.md"), "\u{feff}raz żaba\r\nżaba żaba\r\n").unwrap();
        fs::write(p("b.md"), b"\xBFaba\r\n").unwrap();
        fs::write(p("c.md"), "nic").unwrap();
        fs::write(p("d.md"), format!("{} żaba", "ą".repeat(5000))).unwrap();
        let o = ReplaceOptions {
            query: "żaba".into(),
            replacement: "日本".into(),
            case: false,
            regex: false,
        };
        let f = replacer(&o).unwrap();
        let v = plan(d.path(), &f);
        assert_eq!(v.iter().map(|c| c.count).collect::<Vec<_>>(), [3, 1, 1]);
        assert_eq!(
            v[0].samples[1],
            Sample {
                line: 2,
                before: "żaba żaba".into(),
                after: "日本 日本".into()
            }
        );
        assert!(v[2].samples[0].after.ends_with(" 日本") && v[2].samples[0].after.len() < 200);
        let hist = tempfile::tempdir().unwrap();
        // Windows-1250 nie zna tych znaków, więc plik zostaje bez zmian.
        let files = [
            p("a.md"),
            p("a.md"),
            p("b.md"),
            p("c.md"),
            p("brak.md"),
            p("x.png"),
        ];
        let r = apply(&files, Some(hist.path()), &f);
        assert_eq!((r.files, r.changes), (1, 3));
        assert_eq!(r.failed, [p("b.md"), p("brak.md"), p("x.png")]);
        assert_eq!(
            fs::read_to_string(p("a.md")).unwrap(),
            "\u{feff}raz 日本\r\n日本 日本\r\n"
        );
        assert_eq!(fs::read(p("b.md")).unwrap(), b"\xBFaba\r\n");
        assert_eq!(history::list(hist.path(), &p("a.md")).len(), 2);
        assert!(history::list(hist.path(), &p("c.md")).is_empty());
        let o = ReplaceOptions {
            replacement: "żółw".into(),
            ..o
        };
        apply(&[p("b.md")], None, replacer(&o).unwrap());
        assert_eq!(fs::read(p("b.md")).unwrap(), b"\xBF\xF3\xB3w\r\n");
    }

    #[test]
    fn refuses_readonly_and_changed_files() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.md");
        fs::write(&p, "a").unwrap();
        let edit = |_: &str| {
            vec![Edit {
                from: 0,
                to: 1,
                insert: "b".into(),
            }]
        };
        // Inny program zapisuje plik między odczytem a zapisem.
        let r = apply(std::slice::from_ref(&p), None, |t: &str| {
            fs::write(&p, "obcy zapis").unwrap();
            edit(t)
        });
        assert_eq!(r.failed, std::slice::from_ref(&p));
        assert_eq!(fs::read_to_string(&p).unwrap(), "obcy zapis");
        let mut mode = fs::metadata(&p).unwrap().permissions();
        mode.set_readonly(true);
        fs::set_permissions(&p, mode).unwrap();
        assert_eq!(apply(std::slice::from_ref(&p), None, edit).failed.len(), 1);
    }

    #[test]
    fn removed_line_has_empty_preview() {
        let text = "a\n#x\nb";
        let e = crate::tags::edits(text, "x", None);
        let s = samples(text, &e);
        assert_eq!(
            (s[0].line, s[0].before.as_str(), s[0].after.as_str()),
            (2, "#x", "")
        );
        assert_eq!(s.len(), 1);
    }

    #[test]
    fn unknown_groups_stay_literal() {
        let t = "cena 100 zł";
        assert_eq!(swap(t, r"\d+", "$cena", true, true), "cena $cena zł");
        assert_eq!(swap(t, r"\d+", "$5", true, true), "cena $5 zł");
        assert_eq!(swap(t, r"(\d+) zł", "US$1", true, true), "cena US100");
        assert_eq!(
            swap(t, r"(\d+) zł", "$1_netto", true, true),
            "cena 100_netto"
        );
        assert_eq!(
            swap(t, r"(?P<k>\d+)", "${k}/$k/$$", true, true),
            "cena 100/100/$ zł"
        );
    }
}
