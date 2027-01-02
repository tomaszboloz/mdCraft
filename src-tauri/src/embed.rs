//! Treść notatki osadzanej przez `![[Notatka#Nagłówek]]`.

use crate::{
    notes, render,
    workspace::{is_text, list_files, normalize, read_text, split_meta, title},
};
use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
};

#[derive(Debug, Serialize)]
pub struct Embedded {
    pub path: PathBuf,
    pub title: String,
    pub text: String,
}

/// Nazwa pliku z rozszerzeniem i bez, małymi literami.
fn names(p: &Path) -> [String; 2] {
    [p.file_name(), p.file_stem()].map(|n| n.unwrap_or_default().to_string_lossy().to_lowercase())
}

/// Plik `name` względem folderu. Wielkość liter nie ma znaczenia, tak jak w wikilinkach.
fn inside(dir: &Path, name: &str) -> Option<PathBuf> {
    let want = normalize(&dir.join(name));
    let last = want.file_name()?.to_string_lossy().to_lowercase();
    let mut v: Vec<PathBuf> = fs::read_dir(want.parent()?)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| is_text(p) && p.is_file() && names(p).contains(&last))
        .collect();
    v.sort();
    let exact = v.iter().position(|p| *p == want).unwrap_or(0);
    (!v.is_empty()).then(|| v.swap_remove(exact))
}

fn anywhere(root: &Path, name: &str) -> Option<PathBuf> {
    let want = name.to_lowercase().replace('\\', "/");
    let last = want.rsplit('/').next()?.to_owned();
    let same: Vec<PathBuf> = list_files(root)
        .into_iter()
        .filter(|p| names(p).contains(&last))
        .collect();
    let ends = |p: &PathBuf| {
        let s = p.to_string_lossy().to_lowercase().replace('\\', "/");
        let bare = p.with_extension("").to_string_lossy().to_lowercase();
        s.ends_with(&want) || bare.replace('\\', "/").ends_with(&want)
    };
    same.iter().find(|p| ends(p)).or(same.first()).cloned()
}

fn by_alias(root: &Path, name: &str) -> Option<PathBuf> {
    let want = name.to_lowercase();
    notes::aliases(&list_files(root))
        .into_iter()
        .find(|(a, _)| a.to_lowercase() == want)
        .map(|(_, p)| p)
}

fn slug(s: &str) -> String {
    s.to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric() || "_- ".contains(*c))
        .map(|c| if c == ' ' { '-' } else { c })
        .collect()
}

/// Nagłówek razem z podrozdziałami.
fn section(text: &str, heading: &str) -> Option<String> {
    let all = render::headings(text);
    let want = slug(heading);
    let i = all.iter().position(|h| h.text == heading).or_else(|| {
        all.iter()
            .position(|h| !want.is_empty() && slug(&h.text) == want)
    })?;
    let end = all[i + 1..]
        .iter()
        .find(|h| h.level <= all[i].level)
        .map_or(usize::MAX, |h| h.line - 1);
    let first = all[i].line - 1;
    let lines = text.split_inclusive('\n').skip(first).take(end - first);
    Some(lines.collect())
}

/// Akapit, punkt listy albo tabela z oznaczeniem ` ^id` na końcu.
fn block(text: &str, id: &str) -> Option<String> {
    let mark = format!("^{}", id.to_lowercase());
    let code = render::code_lines(text);
    let line = text.lines().enumerate().position(|(i, l)| {
        let l = l.trim_end().to_lowercase();
        l.strip_suffix(&mark)
            .is_some_and(|b| b.is_empty() || b.ends_with([' ', '\t']))
            && !code.iter().any(|r| r.contains(&(i + 1)))
    })? + 1;
    let alone = text.lines().nth(line - 1)?.trim().len() == mark.len();
    // Oznaczenie w osobnej linii należy do bloku nad nim.
    let at = if alone {
        text.lines()
            .take(line - 1)
            .collect::<Vec<_>>()
            .iter()
            .rposition(|l| !l.trim().is_empty())?
            + 1
    } else {
        line
    };
    let r = render::block_at(text, at)?;
    Some(
        text.split_inclusive('\n')
            .skip(r.start() - 1)
            .take(r.end() + 1 - r.start())
            .collect(),
    )
}

pub fn load(root: Option<&Path>, doc: &Path, target: &str) -> Result<Embedded, String> {
    let missing = || "missing".to_owned();
    let target = target.split('|').next().unwrap_or("").trim();
    let (name, heading) = match target.split_once('#') {
        Some((n, h)) => (n.trim(), h.trim()),
        None => (target, ""),
    };
    // Na Windows samo sprawdzenie ścieżki sieciowej wysłałoby poświadczenia na obcy serwer.
    if name.starts_with(['/', '\\']) || (cfg!(windows) && name.contains(':')) {
        return Err(missing());
    }
    let near = doc.parent().filter(|d| d.is_absolute());
    let allowed: Vec<PathBuf> = [root, near]
        .into_iter()
        .flatten()
        .filter_map(|d| fs::canonicalize(d).ok())
        .collect();
    // Porównujemy prawdziwe ścieżki, bo z folderu można wyjść przez `..` i przez dowiązanie.
    let safe = |p: &PathBuf| {
        fs::canonicalize(p).is_ok_and(|p| is_text(&p) && allowed.iter().any(|d| p.starts_with(d)))
    };
    let path = if name.is_empty() {
        (!heading.is_empty()).then(|| doc.to_path_buf())
    } else {
        // Wyjście ponad folder odrzucamy przed odczytem katalogu.
        let find = |d: &Path| {
            let to = normalize(&d.join(name));
            [root, near]
                .into_iter()
                .flatten()
                .any(|a| to.starts_with(normalize(a)))
                .then(|| inside(d, name))
                .flatten()
        };
        near.and_then(find)
            .filter(safe)
            .or_else(|| root.and_then(find).filter(safe))
            .or_else(|| root.and_then(|r| anywhere(r, name)))
            .or_else(|| root.and_then(|r| by_alias(r, name)))
    }
    .filter(safe)
    .ok_or_else(missing)?;
    let full = read_text(&path).ok_or_else(missing)?;
    let body = split_meta(&full).1;
    let text = if heading.is_empty() {
        body.to_owned()
    } else if let Some(id) = heading.strip_prefix('^') {
        block(body, id).ok_or_else(missing)?
    } else {
        section(body, heading)
            // `Notatka#Rozdział#Podrozdział` wskazuje ostatni nagłówek.
            .or_else(|| section(body, heading.rsplit('#').next()?.trim()))
            .ok_or_else(missing)?
    };
    Ok(Embedded {
        title: title(&full).unwrap_or_else(|| {
            path.file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned()
        }),
        path,
        text,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        for (p, t) in [
            ("tajne.md", "sekret"),
            ("w/Plan.md", "z korzenia"),
            (
                "w/n/plan.md",
                "---\ntitle: Obok\n---\r\n# A\r\nż\r\n## Cel, *dwa*\r\nc\r\n```\r\n# nie\r\n```\r\n### pod\r\n## Koniec\r\n",
            ),
            ("w/n/doc.md", "# Ja\nx\n# Ty\n"),
            ("w/inne/Żółw.md", "żółw"),
            ("w/n/obraz.png", ""),
        ] {
            let p = d.path().join(p);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, t).unwrap();
        }
        d
    }

    #[test]
    fn resolves_like_wikilinks() {
        let d = fixture();
        let root = d.path().join("w");
        let doc = root.join("n/doc.md");
        let get = |t: &str| load(Some(&root), &doc, t).map(|e| (e.title, e.text));
        let ok = |a: &str, b: &str| Ok((a.to_owned(), b.to_owned()));
        assert_eq!(
            get("Plan#Cel, dwa"),
            ok(
                "Obok",
                "## Cel, *dwa*\r\nc\r\n```\r\n# nie\r\n```\r\n### pod\r\n"
            )
        );
        assert_eq!(get("plan.md#cel-dwa|opis"), get("Plan#Cel, dwa"));
        assert_eq!(get("plan#A#Koniec"), ok("Obok", "## Koniec\r\n"));
        assert!(get("Plan").unwrap().1.starts_with("# A"));
        assert_eq!(get("../Plan"), ok("Plan", "z korzenia"));
        assert_eq!(get("żółw"), ok("Żółw", "żółw"));
        assert_eq!(get("inne/Żółw"), ok("Żółw", "żółw"));
        assert_eq!(get("#Ja"), ok("Ja", "# Ja\nx\n"));
        assert!(load(None, &doc, "Plan").is_ok());
        assert!(load(None, &doc, "Żółw").is_err());
    }

    #[test]
    fn embeds_blocks_and_aliases() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.md");
        fs::write(
            &p,
            "---\naliases: [Skrót]\n---\nraz\ndwa ^ab1\n\n- x\n- y ^li\n  z\n\n| a |\n| - |\n| b |\n\n^tab\n\n```\nkod ^kod\n```\n",
        )
        .unwrap();
        let get = |t: &str| load(Some(d.path()), &p, t).map(|e| e.text);
        assert_eq!(get("a#^ab1").unwrap(), "raz\ndwa ^ab1\n");
        assert_eq!(get("#^LI").unwrap(), "- y ^li\n  z\n");
        assert_eq!(get("skrót#^tab").unwrap(), "| a |\n| - |\n| b |\n");
        assert!(get("a#^kod").is_err() && get("a#^b1").is_err());
    }

    #[test]
    fn never_leaves_the_folder() {
        let d = fixture();
        let root = d.path().join("w");
        let doc = root.join("n/doc.md");
        let abs = d.path().join("tajne.md");
        let mut bad = vec![
            "../../tajne",
            "../../tajne.md",
            "../../w/../tajne",
            "/etc/hosts",
            "//serwer/x",
            "\\\\serwer\\x",
            "obraz.png",
            "Plan#Brak",
            "brak",
            "",
            "#",
            "..",
        ];
        bad.push(abs.to_str().unwrap());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&abs, root.join("n/link.md")).unwrap();
            bad.push("link");
        }
        for t in bad {
            assert_eq!(load(Some(&root), &doc, t).unwrap_err(), "missing", "{t}");
        }
        assert!(load(None, &doc, "../Plan").is_err());
        assert!(load(None, Path::new(""), "Plan").is_err());
    }
}
