//! Pola metadanych YAML: odczyt, zmiana nazwy i usuwanie w wielu plikach.

use crate::{
    links::Edit,
    workspace::{list_files, read_text, split_meta},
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

static KEY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"^([^\s#\-:"'\[\]{},&*!|>%@`][^:#\n]*?)[ \t]*:(?:\s|$)"#).unwrap()
});

struct Field {
    /// Położenie nazwy w pliku, w bajtach.
    key: Range<usize>,
    /// Całe pole razem z liniami wartości.
    all: Range<usize>,
}

/// Pola najwyższego poziomu. Zagnieżdżone są częścią wartości.
fn fields(text: &str) -> Vec<Field> {
    let (meta, _) = split_meta(text);
    // Bez metadanych to pusty napis spoza `text`, więc nie ma w nim pozycji.
    if meta.is_empty() {
        return vec![];
    }
    let mut at = meta.as_ptr() as usize - text.as_ptr() as usize;
    let mut out: Vec<Field> = Vec::new();
    // Nierozpoznany klucz, na przykład w cudzysłowie, kończy poprzednie pole.
    let mut open = false;
    for line in meta.split_inclusive('\n') {
        let end = at + line.len();
        if let Some(c) = KEY.captures(line) {
            let k = c.get(1).unwrap();
            out.push(Field {
                key: at + k.start()..at + k.end(),
                all: at..end,
            });
            open = true;
        } else if line.trim().is_empty() || line.starts_with('#') {
            // Puste linie i komentarze niczego nie kończą.
        } else if (line.starts_with([' ', '\t'])
            || line.starts_with("- ")
            || line.trim_end() == "-")
            && open
        {
            if let Some(f) = out.last_mut() {
                f.all.end = end;
            }
        } else {
            open = false;
        }
        at = end;
    }
    out
}

#[derive(Debug, Serialize)]
pub struct Name {
    pub name: String,
    pub files: usize,
}

pub fn all(root: &Path) -> Vec<Name> {
    let found: Vec<HashSet<String>> = list_files(root)
        .par_iter()
        .filter_map(|p| {
            let t = read_text(p)?;
            Some(
                fields(&t)
                    .iter()
                    .map(|f| t[f.key.clone()].to_owned())
                    .collect(),
            )
        })
        .collect();
    let mut count: BTreeMap<String, usize> = BTreeMap::new();
    for n in found.into_iter().flatten() {
        *count.entry(n).or_default() += 1;
    }
    count
        .into_iter()
        .map(|(name, files)| Name { name, files })
        .collect()
}

pub fn check_name(name: &str) -> Result<(), String> {
    let ok = name.trim() == name
        && KEY
            .captures(&format!("{name}:"))
            .is_some_and(|c| &c[1] == name);
    ok.then_some(()).ok_or_else(|| "field".into())
}

/// Zmiana jednego pola: nowa nazwa, usunięcie (bez `to`) albo dopisanie (bez `from`) z wartością `value`.
#[derive(serde::Deserialize)]
pub struct Op {
    from: Option<String>,
    to: Option<String>,
    #[serde(default)]
    value: String,
}

impl Op {
    pub fn check(&self) -> Result<(), String> {
        if self.value.contains(['\n', '\r']) || (self.from.is_none() && self.to.is_none()) {
            return Err("field".into());
        }
        self.to.as_deref().map_or(Ok(()), check_name)
    }
}

/// Gdy plik ma już pole o nowej nazwie, zostaje bez zmian.
pub fn edits(text: &str, op: &Op) -> Vec<Edit> {
    let list = fields(text);
    let has = |n: &str| list.iter().any(|f| &text[f.key.clone()] == n);
    if op.to.as_deref().is_some_and(has) {
        return vec![];
    }
    let Some(from) = &op.from else {
        return insert(text, op.to.as_deref().unwrap_or(""), &op.value);
    };
    list.into_iter()
        .filter(|f| text[f.key.clone()] == **from)
        .map(|f| {
            let at = if op.to.is_some() { f.key } else { f.all };
            Edit {
                from: at.start,
                to: at.end,
                insert: op.to.clone().unwrap_or_default(),
            }
        })
        .collect()
}

fn insert(text: &str, name: &str, value: &str) -> Vec<Edit> {
    let nl = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let line = format!("{}{nl}", format!("{name}: {value}").trim_end());
    let (meta, body) = split_meta(text);
    let (at, insert) = if body.len() == text.len() {
        // Niedomknięte `---` na początku to linia, a nie metadane.
        (0, format!("---{nl}{line}---{nl}"))
    } else {
        let first = text.split_inclusive('\n').next().map_or(0, str::len);
        (first + meta.len(), line)
    };
    vec![Edit {
        from: at,
        to: at,
        insert,
    }]
}

fn unquote(s: &str) -> String {
    let s = s.trim();
    for q in ['"', '\''] {
        if let Some(x) = s.strip_prefix(q).and_then(|x| x.strip_suffix(q)) {
            return x.to_owned();
        }
    }
    s.to_owned()
}

/// Wartości listy `[a, "b"]`, listy z myślnikami albo pojedyncza wartość.
pub fn values(text: &str, key: &str) -> Vec<String> {
    let Some(f) = fields(text)
        .into_iter()
        .find(|f| &text[f.key.clone()] == key)
    else {
        return vec![];
    };
    let all = &text[f.key.end..f.all.end];
    let (_, rest) = all.split_once(':').unwrap_or(("", all));
    let first = rest.lines().next().unwrap_or("").trim();
    let list: Vec<String> = if let Some(inner) = first.strip_prefix('[') {
        static ITEM: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r#"\s*"[^"]*"|\s*'[^']*'|[^,]+"#).unwrap());
        let inner = inner.rsplit_once(']').map_or(inner, |x| x.0);
        ITEM.find_iter(inner).map(|m| unquote(m.as_str())).collect()
    } else if first.is_empty() {
        rest.lines()
            .filter_map(|l| l.trim().strip_prefix("- "))
            .map(unquote)
            .collect()
    } else {
        vec![unquote(first)]
    };
    list.into_iter().filter(|s| !s.is_empty()).collect()
}

pub fn aliases(text: &str) -> Vec<String> {
    let mut v = values(text, "aliases");
    v.extend(values(text, "alias"));
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_key_is_not_part_of_the_previous_field() {
        let text = "---\ntags: [a]\n\"my key\":\n  - x\n---\n";
        let op = Op {
            from: Some("tags".into()),
            to: None,
            value: String::new(),
        };
        let out = crate::links::apply(text, &edits(text, &op));
        assert_eq!(out, "---\n\"my key\":\n  - x\n---\n");
    }

    const DOC: &str = "---\r\ntitle: \"A: b\"\r\n# uwaga\r\ndata wpisu: 2026\r\naliases:\r\n- Ż\r\n  - 'x, y'\r\nmapa:\r\n  title: w środku\r\n\r\nkoniec: 1\r\n---\r\ntitle: treść\r\n";

    fn op(from: Option<&str>, to: Option<&str>, value: &str) -> Op {
        Op {
            from: from.map(Into::into),
            to: to.map(Into::into),
            value: value.into(),
        }
    }

    fn change(from: &str, to: Option<&str>) -> String {
        crate::links::apply(DOC, &edits(DOC, &op(Some(from), to, "")))
    }

    #[test]
    fn inserts_missing_field() {
        let add = |t: &str| crate::links::apply(t, &edits(t, &op(None, Some("status"), "nowy")));
        assert_eq!(
            add(DOC),
            DOC.replace("koniec: 1\r\n", "koniec: 1\r\nstatus: nowy\r\n")
        );
        assert_eq!(add("---\n---\nx"), "---\nstatus: nowy\n---\nx");
        assert_eq!(add("# A\n"), "---\nstatus: nowy\n---\n# A\n");
        assert_eq!(add("---\nstatus: x\n---\n"), "---\nstatus: x\n---\n");
        assert!(op(None, None, "").check().is_err());
        assert!(op(None, Some("a"), "b\nc: d").check().is_err());
    }

    #[test]
    fn renames_and_removes_only_top_level_fields() {
        assert_eq!(
            change("title", Some("tytuł")),
            DOC.replacen("title", "tytuł", 1)
        );
        assert_eq!(
            change("aliases", None),
            DOC.replace("aliases:\r\n- Ż\r\n  - 'x, y'\r\n", "")
        );
        assert_eq!(
            change("mapa", None),
            DOC.replace("mapa:\r\n  title: w środku\r\n", "")
        );
        // Dwa pola o tej samej nazwie to niepoprawny YAML.
        assert_eq!(change("title", Some("koniec")), DOC);
        assert_eq!(change("brak", None), DOC);
        assert!(edits("title: x\n", &op(Some("title"), None, "")).is_empty());
    }

    #[test]
    fn reads_lists_and_checks_names() {
        assert_eq!(aliases(DOC), ["Ż", "x, y"]);
        assert_eq!(
            aliases("---\naliases: [a, \"b, c\", 'd']\nalias: e\n---\n"),
            ["a", "b, c", "d", "e"]
        );
        for ok in ["tytuł", "data wpisu", "a-b"] {
            assert!(check_name(ok).is_ok(), "{ok}");
        }
        for bad in ["", "a:b", "- a", "a\nb", " a", "#a", "\"a\""] {
            assert!(check_name(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn counts_files() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("a.md"), DOC).unwrap();
        std::fs::write(d.path().join("b.md"), "---\ntitle: x\n---\n").unwrap();
        let v: Vec<_> = all(d.path())
            .into_iter()
            .map(|n| (n.name, n.files))
            .collect();
        assert!(v.contains(&("title".into(), 2)) && v.contains(&("data wpisu".into(), 1)));
        assert_eq!(v.len(), 5);
    }
}
