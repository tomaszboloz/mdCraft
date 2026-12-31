//! Tagi `#temat/podtemat` w tekście oraz `tags:` w metadanych.

use crate::workspace::{Hit, list_files, make_hit, read_text};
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

/// Wszystkie tagi: numer linii od zera i położenie nazwy w bajtach.
fn find(text: &str) -> Vec<(usize, &str, Range<usize>)> {
    let mut out = Vec::new();
    let mut fence: Option<(char, usize)> = None;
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
                out.push((n, name, from + m.start()..from + m.start() + name.len()));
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
            None if run >= 3 => {
                fence = Some((mark.unwrap(), run));
                continue;
            }
            None => {}
        }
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
                out.push((n, name, m.start()..m.start() + name.len()));
            }
        }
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
            for (_, name, _) in find(&text) {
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
                .filter(|(_, name, _)| {
                    let n = name.to_lowercase();
                    n == want || n.starts_with(&nested)
                })
                .map(|(n, _, r)| make_hit(p, lines[n], n + 1, r.start, r.end))
                .collect::<Vec<_>>()
        })
        .collect();
    v.truncate(2000);
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_tags_but_not_code_links_or_numbers() {
        let text = "---\ntags: [praca, \"dom i ogród\"]\ntitle: \"#nie\"\n---\n# Nagłówek #żółw\n#start `#kod` (#a/b-c) x#nie #12 [l](#kotwica) https://a.pl/#x\n```\n#blok\n```\n#koniec.\n";
        let names: Vec<_> = find(text).into_iter().map(|x| x.1).collect();
        assert_eq!(
            names,
            ["praca", "dom i ogród", "żółw", "start", "a/b-c", "koniec"]
        );
        let list: Vec<_> = find("---\ntags:\n  - a\n  - b\nx: 1\n---\n")
            .into_iter()
            .map(|x| x.1)
            .collect();
        assert_eq!(list, ["a", "b"]);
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
}
