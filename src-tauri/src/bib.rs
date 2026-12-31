//! Odczyt bibliografii BibTeX i BibLaTeX.

use crate::limits::{Node, bounded};
use biblatex::{Bibliography, ChunksExt, Entry, RawBibliography, RawChunk};
use serde::Serialize;
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
};

#[derive(Debug, Serialize)]
pub struct Source {
    pub key: String,
    /// Nazwisko i imiona.
    pub authors: Vec<(String, String)>,
    pub year: String,
    pub title: String,
    pub container: String,
    pub volume: String,
    pub number: String,
    pub pages: String,
    pub publisher: String,
    pub url: String,
}

fn field(e: &Entry, names: &[&str]) -> String {
    names
        .iter()
        .find_map(|n| e.get(n))
        .map(|c| c.format_verbatim())
        .unwrap_or_default()
}

fn source(e: &Entry) -> Source {
    let people = e.author().unwrap_or_default();
    let mut authors: Vec<_> = people
        .into_iter()
        .map(|p| {
            (
                format!("{} {}", p.prefix, p.name).trim().to_owned(),
                p.given_name,
            )
        })
        .collect();
    if authors.is_empty() {
        let org = field(e, &["organization", "institution", "editor"]);
        if !org.is_empty() {
            authors.push((org, String::new()));
        }
    }
    let doi = field(e, &["doi"]);
    Source {
        key: e.key.clone(),
        authors,
        year: field(e, &["date", "year"])
            .chars()
            .take_while(char::is_ascii_digit)
            .collect(),
        title: field(e, &["title"]),
        container: field(e, &["journaltitle", "journal", "booktitle"]),
        volume: field(e, &["volume"]),
        number: field(e, &["number", "issue"]),
        pages: field(e, &["pages"]).replace("--", "–"),
        publisher: field(e, &["publisher", "school"]),
        url: if doi.is_empty() {
            field(e, &["url"])
        } else {
            format!(
                "https://doi.org/{}",
                doi.trim_start_matches("https://doi.org/")
            )
        },
    }
}

const MAX_BIB: usize = 64 << 20;

/// Biblioteka rozwija skróty i odwołania bez limitu, więc pętla w pliku zamknęłaby program.
fn parse(text: &str) -> Result<Bibliography, String> {
    let mut depth = 0usize;
    for b in text.bytes() {
        match b {
            b'{' => depth += 1,
            b'}' => depth = depth.saturating_sub(1),
            _ => {}
        }
        if depth > 1000 {
            return Err("{{{…".into());
        }
    }
    let mut raw = RawBibliography::parse(text).map_err(|e| e.to_string())?;
    let mut strings: HashMap<String, Node> = HashMap::new();
    for p in &raw.abbreviations {
        let n = strings.entry(p.key.v.to_owned()).or_default();
        for c in &p.value.v {
            match c.v {
                RawChunk::Normal(s) => n.cost += s.len(),
                RawChunk::Abbreviation(s) => n.calls.push((s.to_owned(), 1)),
            }
        }
    }
    if !bounded(&strings, 20, 100_000) {
        return Err("@string".into());
    }
    let mut linked = false;
    for p in raw.entries.iter_mut().flat_map(|e| &mut e.v.fields) {
        for (name, hidden) in LINKS {
            if p.key.v.eq_ignore_ascii_case(name) {
                p.key.v = hidden;
                linked = true;
            }
        }
    }
    let plain = Bibliography::from_raw(raw).map_err(|e| e.to_string())?;
    if !linked {
        return Ok(plain);
    }
    // Odwołanie może użyć też drugiej nazwy wpisu (`ids`), dlatego pyta o nią biblioteka.
    let links = plain
        .iter()
        .map(|e| {
            let calls = LINKS
                .iter()
                .filter_map(|(_, hidden)| e.get(hidden))
                .flat_map(|c| {
                    let all = c.format_verbatim();
                    let mut keys: Vec<String> =
                        all.split(',').map(|k| k.trim().to_owned()).collect();
                    keys.push(all);
                    keys
                })
                .filter_map(|k| plain.get(&k))
                .map(|to| (to.key.clone(), 1))
                .collect();
            (e.key.clone(), Node { cost: 0, calls })
        })
        .collect();
    if !bounded(&links, 20, 1000) {
        return Err("crossref".into());
    }
    Bibliography::parse(text).map_err(|e| e.to_string())
}
const LINKS: [(&str, &str); 2] = [("crossref", "x-crossref"), ("xdata", "x-xdata")];

/// `names` pochodzą z metadanych dokumentu; bez nich czytamy pliki `.bib` z jego folderu.
fn read(doc: &Path, names: &[String]) -> Result<Vec<Bibliography>, String> {
    let dir = doc.parent().ok_or("brak katalogu")?;
    let is_bib = |p: &PathBuf| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("bib"));
    let mut files: Vec<PathBuf> = if names.is_empty() {
        fs::read_dir(dir)
            .map_err(|e| e.to_string())?
            .flatten()
            .map(|e| e.path())
            .collect()
    } else {
        // Ścieżka sieciowa z obcego dokumentu ujawniłaby dane logowania Windows.
        names
            .iter()
            .filter(|n| !n.starts_with(['/', '\\']))
            .map(|n| dir.join(n))
            .collect()
    };
    files.retain(is_bib);
    files.sort();
    let mut out = Vec::new();
    for f in files {
        let name = f
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        let bytes = fs::read(&f).map_err(|e| format!("{name}: {e}"))?;
        if bytes.len() > MAX_BIB {
            return Err(format!("{name}: > 64 MB"));
        }
        let text = String::from_utf8_lossy(&bytes);
        out.push(parse(&text).map_err(|e| format!("{name}: {e}"))?);
    }
    Ok(out)
}

pub fn load(doc: &Path, names: &[String]) -> Result<Vec<Source>, String> {
    let all = read(doc, names)?;
    Ok(all.iter().flat_map(|b| b.iter().map(source)).collect())
}

/// Jedno błędne pole nie może usunąć źródła z bibliografii, więc w razie potrzeby je pomijamy.
fn convert(e: &Entry) -> Option<hayagriva::Entry> {
    let without = |keep: &dyn Fn(&str) -> bool| {
        let mut e = e.clone();
        e.fields.retain(|k, _| keep(k));
        hayagriva::Entry::try_from(&e).ok()
    };
    without(&|_| true)
        .or_else(|| e.fields.keys().find_map(|bad| without(&|k| k != bad)))
        .or_else(|| without(&|k| ["author", "title", "date", "year"].contains(&k)))
}

/// Te same źródła w postaci dla stylów CSL.
pub fn entries(doc: &Path, names: &[String]) -> Result<HashMap<String, hayagriva::Entry>, String> {
    let mut out = HashMap::new();
    for e in read(doc, names)?.iter().flat_map(Bibliography::iter) {
        if let Some(x) = convert(e) {
            out.entry(e.key.clone()).or_insert(x);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dangerous_files_are_refused() {
        for bad in [
            "@book{a, title={x}, crossref={b}}\n@book{b, title={y}, crossref={a}}".to_owned(),
            "@book{a, title={x}, crossref={a}}".into(),
            "@book{a, title={x}, xdata={c, a}}".into(),
            "@book{a, ids={z}, title={x}, CrossRef={z}}".into(),
            "@string{k = \"a\"}\n@book{a, title={x}, crossref=k}".into(),
            "@string{a = b}\n@string{b = a}\n@book{x, title=a}".into(),
            format!(
                "@book{{b, title={{{}x{}}}}}",
                "{".repeat(200_000),
                "}".repeat(200_000)
            ),
            (1..40).fold("@string{s0 = \"aaaa\"}\n".into(), |s, i| {
                format!("{s}@string{{s{i} = s{0} # s{0}}}\n", i - 1)
            }) + "@book{b, title = s39}",
        ] {
            assert!(parse(&bad).is_err(), "{}", &bad[..40.min(bad.len())]);
        }
        let ok = parse("@string{w = \"PWN\"}\n@collection{b, title={Tom}, publisher=w}\n@incollection{a, title={x}, crossref={b}}").unwrap();
        assert_eq!(field(ok.get("a").unwrap(), &["booktitle"]), "Tom");
    }

    #[test]
    fn reads_bibtex() {
        let d = tempfile::tempdir().unwrap();
        let doc = d.path().join("a.md");
        fs::write(
            d.path().join("r.bib"),
            "@article{kow20, author={Kowalski, Jan and Anna Nowak}, title={O {Żółwiach}}, journal={Przegląd}, year=2020, volume=3, pages={1--9}, doi={10.1/x}}\n@book{b, title={T}, author={{Zespół}}, date={2021-05}, publisher={PWN}}",
        )
        .unwrap();
        let s = load(&doc, &[]).unwrap();
        assert_eq!(
            s[0].authors,
            [
                ("Kowalski".into(), "Jan".into()),
                ("Nowak".into(), "Anna".into())
            ]
        );
        assert_eq!(
            (s[0].title.as_str(), s[0].year.as_str(), s[0].pages.as_str()),
            ("O Żółwiach", "2020", "1–9")
        );
        assert_eq!(s[0].url, "https://doi.org/10.1/x");
        assert_eq!(
            (s[1].year.as_str(), s[1].publisher.as_str()),
            ("2021", "PWN")
        );
        assert!(load(&doc, &["//zly/x.bib".into()]).unwrap().is_empty());
        assert!(load(&doc, &["brak.bib".into()]).is_err());
    }
}
