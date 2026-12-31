//! Zapis eksportu: HTML wprost, pozostałe formaty przez Pandoc zainstalowany przez użytkownika.

use crate::tools;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
    time::Duration,
};

/// Wzór stylów użytkownika. Pandoc przyjmuje go tylko dla Worda i ODT.
fn reference(user: &Path, format: &str) -> Option<PathBuf> {
    let p = user.join(format!("reference.{format}"));
    (["docx", "odt"].contains(&format) && p.is_file()).then_some(p)
}

/// Pandoc dostaje HTML gotowy z podglądu, więc cytowania, numery i diagramy wyglądają tak samo.
pub fn write(
    path: &Path,
    format: &str,
    title: &str,
    lang: &str,
    html: &[u8],
    user: &Path,
) -> Result<(), String> {
    if let Some(d) = path.parent() {
        fs::create_dir_all(d).map_err(|e| e.to_string())?;
    }
    if format == "html" {
        return fs::write(path, html).map_err(|e| e.to_string());
    }
    if !["docx", "epub", "odt", "latex"].contains(&format) {
        return Err("format".into());
    }
    let exe = tools::find("pandoc").ok_or("missing")?;
    let dir = tempfile::tempdir().map_err(|e| e.to_string())?;
    let mut c = tools::command(&exe);
    c.current_dir(dir.path())
        .args(["-f", "html", "-t", format, "-s", "-M"])
        .arg(format!("pagetitle={title}"))
        .args(["-M", &format!("lang={lang}"), "-o"])
        .arg(path);
    if format == "epub" {
        c.arg("-M").arg(format!("title={title}"));
    }
    if let Some(r) = reference(user, format) {
        c.arg("--reference-doc").arg(r);
    }
    let o = tools::run(
        c,
        html.to_vec(),
        Duration::from_secs(120),
        &AtomicBool::new(false),
    )?;
    if o.ok {
        Ok(())
    } else {
        Err(o.err.trim().chars().take(300).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_html_and_refuses_unknown_formats() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a/b.html");
        write(&p, "html", "", "pl", b"<p>x", d.path()).unwrap();
        assert_eq!(fs::read(&p).unwrap(), b"<p>x");
        assert_eq!(
            write(&p, "../x", "", "pl", b"", d.path()).unwrap_err(),
            "format"
        );
    }

    #[test]
    fn reference_file_only_for_its_format() {
        let d = tempfile::tempdir().unwrap();
        assert!(reference(d.path(), "docx").is_none());
        for f in ["docx", "epub"] {
            fs::write(d.path().join(format!("reference.{f}")), "").unwrap();
        }
        assert!(reference(d.path(), "docx").is_some());
        assert!(reference(d.path(), "odt").is_none() && reference(d.path(), "epub").is_none());
    }

    #[test]
    #[ignore = "wymaga Pandoca w PATH"]
    fn pandoc_uses_reference_document() {
        let d = tempfile::tempdir().unwrap();
        let out = d.path().join("a.docx");
        write(&out, "docx", "T", "pl", b"<p>x</p>", d.path()).unwrap();
        // Zepsuty wzór musi dać błąd, co dowodzi, że Pandoc go czyta.
        fs::write(d.path().join("reference.docx"), "zepsuty").unwrap();
        assert!(write(&out, "docx", "T", "pl", b"<p>x</p>", d.path()).is_err());
    }
}
