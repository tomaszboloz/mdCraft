//! Zadania `- [ ]` ze wszystkich plików w folderze.

use crate::{
    links::Edit,
    render::{code_lines, inside},
    workspace::{lines, list_files, read_text},
};
use rayon::prelude::*;
use regex::Regex;
use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    sync::LazyLock,
};

static TASK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[\s>]*(?:[-*+]|\d{1,9}[.)])\s+\[([ xX])\]\s+(\S.*)$").unwrap());
/// Termin w zapisie wtyczki Tasks z Obsidian albo jako `termin:`, `due:`.
static DUE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)(?:📅\s*|\b(?:due|termin)::?\s*)(\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))\b",
    )
    .unwrap()
});
const MAX: usize = 5000;

#[derive(Debug, Serialize, PartialEq)]
pub struct Task {
    pub path: PathBuf,
    /// Numer linii od 1.
    pub line: usize,
    pub text: String,
    pub done: bool,
    pub due: Option<String>,
}

pub fn all(root: &Path) -> Vec<Task> {
    let mut v: Vec<Task> = list_files(root)
        .par_iter()
        .flat_map_iter(|p| {
            let text = read_text(p).unwrap_or_default();
            let mut out: Vec<Task> = lines(&text)
                .enumerate()
                .filter_map(|(n, (_, line))| {
                    let c = TASK.captures(line)?;
                    Some(Task {
                        path: p.clone(),
                        line: n + 1,
                        text: c[2].trim_end().to_owned(),
                        done: &c[1] != " ",
                        due: DUE.captures(&c[2]).map(|d| d[1].to_owned()),
                    })
                })
                .collect();
            if !out.is_empty() {
                let mut code = inside(code_lines(&text));
                out.retain(|t| !code(t.line));
            }
            out
        })
        .collect();
    v.truncate(MAX);
    v
}

/// Zaznacza lub odznacza zadanie. Brak zmian oznacza, że w tej linii jest już coś innego.
pub fn toggle(text: &str, line: usize, said: &str, done: bool) -> Vec<Edit> {
    let Some((start, l)) = line.checked_sub(1).and_then(|n| lines(text).nth(n)) else {
        return vec![];
    };
    TASK.captures(l)
        .filter(|c| c[2].trim_end() == said && (&c[1] != " ") != done)
        .map(|c| {
            let m = c.get(1).unwrap();
            Edit {
                from: start + m.start(),
                to: start + m.end(),
                insert: if done { "x" } else { " " }.into(),
            }
        })
        .into_iter()
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_tasks_with_dates_outside_code() {
        let d = tempfile::tempdir().unwrap();
        let text = "- [ ] żółw 📅 2026-02-03\r\n  1. [X] b termin: 2026-13-01\r\n> * [ ] c due:2026-01-09\r\n- [ ]\r\n- [x](a)\r\n```\r\n- [ ] nie\r\n```\r\n";
        std::fs::write(d.path().join("a.md"), text).unwrap();
        let v = all(d.path());
        let short: Vec<_> = v
            .iter()
            .map(|t| (t.line, t.done, t.due.as_deref()))
            .collect();
        assert_eq!(
            short,
            [
                (1, false, Some("2026-02-03")),
                (2, true, None),
                (3, false, Some("2026-01-09"))
            ]
        );
        let out = crate::links::apply(text, &toggle(text, 1, &v[0].text, true));
        assert_eq!(out, text.replacen("[ ]", "[x]", 1));
        assert!(toggle(&out, 1, &v[0].text, true).is_empty());
        assert!(toggle(text, 1, "inne", true).is_empty());
        assert!(toggle(text, 0, "a", true).is_empty() && toggle(text, 99, "a", true).is_empty());
    }
}
