//! Tagi `#temat/podtemat` w tekście oraz `tags:` w metadanych.

use crate::{
    links::Edit,
    render::code_lines,
    workspace::{Hit, lines, list_files, make_hit, read_text},
};
use rayon::prelude::*;
use regex::Regex;
use serde::Serialize;
use std::{
    collections::{BTreeMap, HashSet},
    ops::Range,
    path::Path,
    sync::LazyLock,
};

static TAG: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?:^|[\s(\[{,;])#([\p{L}\p{N}_][\p{L}\p{N}_/-]*)").unwrap());
static CODE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"`[^`]*`|\]\([^)]*\)|\[\[[^\]]*\]\]|https?://\S+").unwrap());
static ITEM: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"[^\s,\[\]"'#][^,\[\]"'#]*"#).unwrap());

struct Found<'a> {
    /// Numer linii od zera.
    line: usize,
    name: &'a str,
    /// Położenie nazwy w linii, w bajtach.
    at: Range<usize>,
    /// Tag z pola `tags:` w metadanych.
    meta: bool,
}

fn find(text: &str) -> Vec<Found<'_>> {
    let mut out = Vec::new();
    let mut fence: Option<(char, usize)> = None;
    let mut doubt = false;
    let (mut meta, mut list) = (
        text.starts_with("---\n") || text.starts_with("---\r\n"),
        false,
    );
    for (n, line) in text.lines().enumerate() {
        if meta && n > 0 {
            if matches!(line.trim_end(), "---" | "...") {
                meta = false;
                continue;
            }
            let from = if let Some(r) = line.strip_prefix("tags:") {
                list = r.trim().is_empty();
                5
            } else if list && line.trim_start().starts_with("- ") {
                line.find("- ").unwrap() + 2
            } else {
                list = false;
                continue;
            };
            for m in ITEM.find_iter(&line[from..]) {
                let name = m.as_str().trim_end();
                let start = from + m.start();
                out.push(Found {
                    line: n,
                    name,
                    at: start..start + name.len(),
                    meta: true,
                });
            }
            continue;
        }
        if n == 0 && meta {
            continue;
        }
        let t = line.trim_start();
        let mark = t.chars().next().filter(|c| matches!(c, '`' | '~'));
        let run = mark.map_or(0, |c| t.chars().take_while(|x| *x == c).count());
        match fence {
            Some((c, len)) => {
                if mark == Some(c) && run >= len && t[run..].trim().is_empty() {
                    fence = None;
                }
                continue;
            }
            // Po otwarciu bloku ``` nie może być drugiego grawisa w tej samej linii.
            None if run >= 3 && !(mark == Some('`') && t[run..].contains('`')) => {
                fence = Some((mark.unwrap(), run));
                continue;
            }
            None => {}
        }
        doubt |= line.starts_with([' ', '\t', '>', '<']);
        if !line.contains('#') {
            continue;
        }
        let skip: Vec<Range<usize>> = CODE.find_iter(line).map(|m| m.range()).collect();
        for c in TAG.captures_iter(line) {
            let m = c.get(1).unwrap();
            let name = m.as_str().trim_end_matches(['/', '-']);
            // Same cyfry to numer zgłoszenia, a nie tag.
            if name.chars().any(char::is_alphabetic) && !skip.iter().any(|r| r.contains(&m.start()))
            {
                out.push(Found {
                    line: n,
                    name,
                    at: m.start()..m.start() + name.len(),
                    meta: false,
                });
            }
        }
    }
    // Kod wcięty, w cytacie, na liście i w HTML rozpozna dopiero parser Markdown.
    if doubt && out.iter().any(|f| !f.meta) {
        let code = code_lines(text);
        out.retain(|f| f.meta || !code.iter().any(|r| r.contains(&(f.line + 1))));
    }
    out
}

#[derive(Debug, Serialize)]
pub struct Tag {
    pub name: String,
    pub files: usize,
}

/// Tag nadrzędny liczy też pliki z tagami zagnieżdżonymi.
pub fn all(root: &Path) -> Vec<Tag> {
    let per_file: Vec<HashSet<(String, String)>> = list_files(root)
        .par_iter()
        .filter_map(|p| {
            let text = read_text(p)?;
            let mut set = HashSet::new();
            for Found { name, .. } in find(&text) {
                let ends = name.match_indices('/').map(|(i, _)| i).chain([name.len()]);
                for end in ends {
                    set.insert((name[..end].to_lowercase(), name[..end].to_owned()));
                }
            }
            Some(set)
        })
        .collect();
    let mut count: BTreeMap<String, (String, usize)> = BTreeMap::new();
    for set in per_file {
        let mut seen = HashSet::new();
        for (key, name) in set {
            let e = count.entry(key.clone()).or_insert((name, 0));
            e.1 += usize::from(seen.insert(key));
        }
    }
    count
        .into_values()
        .map(|(name, files)| Tag { name, files })
        .collect()
}

pub fn hits(root: &Path, tag: &str) -> Vec<Hit> {
    let want = tag.to_lowercase();
    let nested = format!("{want}/");
    let mut v: Vec<Hit> = list_files(root)
        .par_iter()
        .flat_map_iter(|p| {
            let text = read_text(p).unwrap_or_default();
            let lines: Vec<&str> = text.lines().collect();
            find(&text)
                .into_iter()
                .filter(|f| {
                    let n = f.name.to_lowercase();
                    n == want || n.starts_with(&nested)
                })
                .map(|f| make_hit(p, lines[f.line], f.line + 1, f.at.start, f.at.end))
                .collect::<Vec<_>>()
        })
        .collect();
    v.truncate(2000);
    v
}

/// Nazwa, którą program sam rozpozna w tekście jako jeden tag.
pub fn check_name(name: &str) -> Result<(), String> {
    static NAME: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^[\p{L}\p{N}_][\p{L}\p{N}_/-]*$").unwrap());
    let ok = NAME.is_match(name)
        && name.chars().any(char::is_alphabetic)
        && !name.ends_with(['/', '-'])
        && !name.contains("//");
    ok.then_some(()).ok_or_else(|| "tag".into())
}

/// Długość początku nazwy równego `tag`, także w tagu zagnieżdżonym `tag/x`.
fn head(name: &str, tag: &str) -> Option<usize> {
    let depth = tag.matches('/').count();
    let end = name
        .match_indices('/')
        .nth(depth)
        .map_or(name.len(), |(i, _)| i);
    (name[..end].to_lowercase() == tag.to_lowercase()).then_some(end)
}

/// Usuwany fragment metadanych: pozycja z cudzysłowem i jednym przecinkiem.
fn meta_span(line: &str, at: &Range<usize>, kept_before: bool) -> Range<usize> {
    let before = line[..at.start].trim_end_matches(['"', '\'', '#']);
    let after = line[at.end..].trim_start_matches(['"', '\'']);
    let (left, right) = (before.trim_end(), after.trim_start());
    if kept_before && let Some(l) = left.strip_suffix(',') {
        return l.trim_end().len()..line.len() - after.len();
    }
    match right.strip_prefix(',') {
        Some(r) => before.len()..line.len() - r.trim_start().len(),
        None => left.len()..line.len() - after.len(),
    }
}

/// Usuwany fragment treści: tag i jedna spacja obok niego.
fn body_span(line: &str, at: &Range<usize>, first: bool) -> Range<usize> {
    let start = at.start - 1;
    let next = line[at.end..].chars().next();
    if first {
        return start..at.end + usize::from(matches!(next, Some(' ' | '\t')));
    }
    let free = next.is_none_or(|c| c.is_whitespace() || ".,;:!?)]}".contains(c));
    let space = free && line[..start].ends_with([' ', '\t']);
    start - usize::from(space)..at.end
}

/// Zmiana nazwy tagu, a bez `to` jego usunięcie. Pozycje w bajtach.
pub fn edits(text: &str, from: &str, to: Option<&str>) -> Vec<Edit> {
    let found = find(text);
    let rows: Vec<(usize, &str)> = lines(text).collect();
    // Po połączeniu dwóch tagów nazwa ma zostać na liście metadanych tylko raz.
    let mut listed: HashSet<String> = found
        .iter()
        .filter(|f| f.meta && head(f.name, from).is_none())
        .map(|f| f.name.to_lowercase())
        .collect();
    let mut out: Vec<Edit> = Vec::new();
    for row in found.chunk_by(|a, b| a.line == b.line) {
        let (start, line) = rows[row[0].line];
        let first_edit = out.len();
        // Linia po zmianach: `rest` i to, co w oryginale następuje po `pos`.
        let (mut rest, mut pos) = (String::new(), 0);
        let (mut kept, mut removed) = (false, false);
        for f in row {
            let Some(len) = head(f.name, from) else {
                kept = true;
                continue;
            };
            let new = to.filter(|t| {
                !f.meta || listed.insert(format!("{t}{}", &f.name[len..]).to_lowercase())
            });
            let (span, insert) = match new {
                Some(t) => {
                    kept = true;
                    (f.at.start..f.at.start + len, t)
                }
                None => {
                    removed = true;
                    let span = if f.meta {
                        meta_span(line, &f.at, kept)
                    } else {
                        let lead = &line[pos..f.at.start - 1];
                        let first = rest.trim().is_empty() && lead.trim().is_empty();
                        body_span(line, &f.at, first)
                    };
                    (span, "")
                }
            };
            let a = span.start.max(pos);
            if line[a..span.end] == *insert {
                continue;
            }
            rest.push_str(&line[pos..a]);
            rest.push_str(insert);
            pos = span.end;
            out.push(Edit {
                from: start + a,
                to: start + pos,
                insert: insert.into(),
            });
        }
        rest.push_str(&line[pos..]);
        // Pusta linia rozcięłaby akapit, a pusty punkt zostałby na liście tagów.
        if removed && rest.trim() == if row[0].meta { "-" } else { "" } {
            let end = rows.get(row[0].line + 1).map_or(text.len(), |r| r.0);
            let mut at = start;
            for e in &mut out[first_edit..] {
                (e.from, at) = (at, e.to);
            }
            if let Some(e) = out.last_mut() {
                e.to = end;
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_tags_but_not_code_links_or_numbers() {
        let text = "---\ntags: [praca, \"dom i ogród\"]\ntitle: \"#nie\"\n---\n# Nagłówek #żółw\n#start `#kod` (#a/b-c) x#nie #12 [l](#kotwica) https://a.pl/#x\n```\n#blok\n```\n#koniec.\n";
        let names: Vec<_> = find(text).into_iter().map(|x| x.name).collect();
        assert_eq!(
            names,
            ["praca", "dom i ogród", "żółw", "start", "a/b-c", "koniec"]
        );
        let list: Vec<_> = find("---\ntags:\n  - a\n  - b\nx: 1\n---\n")
            .into_iter()
            .map(|x| x.name)
            .collect();
        assert_eq!(list, ["a", "b"]);
    }

    fn change(text: &str, from: &str, to: Option<&str>) -> String {
        crate::links::apply(text, &edits(text, from, to))
    }

    #[test]
    fn renames_body_and_metadata() {
        let text = "---\r\ntags: [Praca, 'praca/pilne', pracownia]\r\ntitle: praca\r\n---\r\n# Żółw #praca\r\n(#PRACA/x) #pracownia `#praca` [a](#praca) [[b#praca]] https://a.pl/#praca x#praca\r\n```\r\n#praca\r\n```\r\n#praca.\r\n";
        assert_eq!(
            change(text, "praca", Some("dom/źródło")),
            "---\r\ntags: [dom/źródło, 'dom/źródło/pilne', pracownia]\r\ntitle: praca\r\n---\r\n# Żółw #dom/źródło\r\n(#dom/źródło/x) #pracownia `#praca` [a](#praca) [[b#praca]] https://a.pl/#praca x#praca\r\n```\r\n#praca\r\n```\r\n#dom/źródło.\r\n"
        );
        assert_eq!(
            change("#a/b #a/b/c #a #a/bc", "a/b", Some("x")),
            "#x #x/c #a #a/bc"
        );
        assert!(edits("#a", "a", Some("a")).is_empty());
    }

    #[test]
    fn removes_tags_without_leftovers() {
        for (text, want) in [
            ("#a tekst #a/b, dalej #a.", "tekst, dalej."),
            ("- #a zadanie #a #c", "- zadanie #c"),
            ("raz\n#a #a/b\ndwa\n#a", "raz\ndwa\n"),
            ("  #a x (#a)", "  x ()"),
            (
                "---\ntags: [a, x, \"a/b\", y, a]\n---\n",
                "---\ntags: [x, y]\n---\n",
            ),
            ("---\ntags: [a, 'a/b']\n---\n", "---\ntags: []\n---\n"),
            ("---\ntags: a, x\n---\n", "---\ntags: x\n---\n"),
            ("---\ntags: a\n---\n", "---\ntags:\n---\n"),
            (
                "---\ntags:\n  - a\n  - x\n  - \"a/b\"\nk: 1\n---\n",
                "---\ntags:\n  - x\nk: 1\n---\n",
            ),
        ] {
            assert_eq!(change(text, "a", None), want, "{text}");
        }
    }

    #[test]
    fn merging_tags_leaves_one_entry_in_metadata() {
        assert_eq!(
            change("---\ntags: [a, b]\n---\n#a #b", "a", Some("B")),
            "---\ntags: [b]\n---\n#B #b"
        );
        assert_eq!(
            change("---\ntags:\n- a\n- b\n---\n", "a", Some("b")),
            "---\ntags:\n- b\n---\n"
        );
    }

    #[test]
    fn new_name_must_be_a_tag() {
        for ok in ["żółw", "a/b-c", "2026_plan"] {
            assert!(check_name(ok).is_ok(), "{ok}");
        }
        for bad in [
            "", "a b", "12", "#a", "a/", "a-", "a//b", "/a", "a,b", "a\nb",
        ] {
            assert!(check_name(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn counts_files_and_nested_tags() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("a.md"), "ż #Praca/pilne #praca #dom\r\n").unwrap();
        std::fs::write(d.path().join("b.md"), "#praca/później\n").unwrap();
        let t: Vec<_> = all(d.path())
            .into_iter()
            .map(|t| (t.name.to_lowercase(), t.files))
            .collect();
        let want = [
            ("dom", 1),
            ("praca", 2),
            ("praca/pilne", 1),
            ("praca/później", 1),
        ];
        assert_eq!(t, want.map(|(n, c)| (n.to_owned(), c)));
        let h = hits(d.path(), "praca");
        assert_eq!(h.len(), 3);
        assert_eq!((h[0].line, h[0].col, h[0].len), (1, 3, 11));
        assert_eq!(hits(d.path(), "pra").len(), 0);
    }

    #[test]
    fn code_is_left_alone() {
        for t in [
            "kod:\n\n    #define a 1\n",
            "> ```c\n> #define a 1\n> ```\n",
            "- x\n\n  ```c\n  #define a 1\n  ```\n",
            "<pre>\n#define a\n</pre>\n",
        ] {
            assert!(edits(t, "define", None).is_empty(), "{t}");
        }
        assert_eq!(
            edits("```js``` x\n#define\n- a\n  #define\n", "define", None).len(),
            2
        );
    }
}
