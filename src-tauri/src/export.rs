//! Zapis eksportu: HTML wprost, pozostałe formaty przez Pandoc zainstalowany przez użytkownika.

use crate::tools;
use std::{fs, path::Path, sync::atomic::AtomicBool, time::Duration};

/// Pandoc dostaje HTML gotowy z podglądu, więc cytowania, numery i diagramy wyglądają tak samo.
pub fn write(
    path: &Path,
    format: &str,
    title: &str,
    lang: &str,
    html: &[u8],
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
        write(&p, "html", "", "pl", b"<p>x").unwrap();
        assert_eq!(fs::read(&p).unwrap(), b"<p>x");
        assert_eq!(write(&p, "../x", "", "pl", b"").unwrap_err(), "format");
    }
}
