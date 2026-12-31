//! Odczyt bibliografii BibTeX i BibLaTeX.

use biblatex::{Bibliography, ChunksExt, Entry};
use serde::Serialize;
use std::{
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

/// `names` pochodzą z metadanych dokumentu; bez nich czytamy pliki `.bib` z jego folderu.
pub fn load(doc: &Path, names: &[String]) -> Result<Vec<Source>, String> {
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
        let text = String::from_utf8_lossy(&bytes);
        let b = Bibliography::parse(&text).map_err(|e| format!("{name}: {e}"))?;
        out.extend(b.iter().map(source));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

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
