//! Import dokumentów z innych programów przez Pandoc zainstalowany przez użytkownika.

use crate::{document, tools};
use std::{
    fs,
    fs::OpenOptions,
    io::Write,
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
    time::Duration,
};

/// Zamienia rysunki i bloki HTML na zwykły Markdown.
const FILTER: &str = r"
function Image(e) return pandoc.Image(e.caption, e.src, e.title) end
function Figure(e)
  local images = {}
  e:walk({ Image = function(i) table.insert(images, i) end })
  if #images ~= 1 then return nil end
  local text = pandoc.utils.blocks_to_inlines(e.caption.long)
  local i = images[1]
  return pandoc.Para({ pandoc.Image(#text > 0 and text or i.caption, i.src, i.title) })
end
function Div(e) return e.content end
function Span(e) return e.content end
";

/// Pandoc czyta każdy wzór z ODT jako osobny blok, także w środku zdania.
const FILTER_ODT: &str = r"
function Para(e)
  if #e.content > 1 then
    return e:walk({ Math = function(m) return pandoc.Math('InlineMath', m.text) end })
  end
end
";

fn reader(from: &Path) -> Option<&'static str> {
    let ext = from.extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "docx" => "docx",
        "odt" => "odt",
        "epub" => "epub",
        "html" | "htm" | "xhtml" => "html",
        "rtf" => "rtf",
        "tex" | "latex" => "latex",
        _ => return None,
    })
}

/// Nazwa folderu z obrazami trafia do linków, więc zostają w niej tylko znaki bez kodowania.
fn slug(stem: &str) -> String {
    let s: String = stem
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let s = s.trim_matches('-');
    if s.is_empty() { "import" } else { s }.to_owned()
}

fn free(dir: &Path, stem: &str, ext: &str) -> Result<PathBuf, String> {
    (0..10_000)
        .map(|n| match n {
            0 => dir.join(format!("{stem}{ext}")),
            n => dir.join(format!("{stem}-{n}{ext}")),
        })
        .find(|p| fs::symlink_metadata(p).is_err())
        .ok_or_else(|| "exists".into())
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir(to)?;
    for e in fs::read_dir(from)? {
        let e = e?;
        let kind = e.file_type()?;
        if kind.is_dir() {
            copy_dir(&e.path(), &to.join(e.file_name()))?;
        } else if kind.is_file() {
            fs::copy(e.path(), to.join(e.file_name()))?;
        }
    }
    Ok(())
}

pub fn run(from: &Path, dir: &Path) -> Result<PathBuf, String> {
    let format = reader(from).ok_or("format")?;
    if !from.is_file() || !dir.is_dir() {
        return Err("folder".into());
    }
    let exe = tools::find("pandoc").ok_or("missing")?;
    let from = std::path::absolute(from).map_err(|e| e.to_string())?;
    let stem = from.file_stem().unwrap_or_default().to_string_lossy();
    let media = free(&dir.join("assets"), &slug(&stem), "")?;
    let links = Path::new("assets").join(media.file_name().unwrap_or_default());
    let tmp = tempfile::tempdir().map_err(|e| e.to_string())?;
    let mut filter = FILTER.to_owned();
    if format == "odt" {
        filter.push_str(FILTER_ODT);
    }
    fs::write(tmp.path().join("filtr.lua"), filter).map_err(|e| e.to_string())?;
    let mut c = tools::command(&exe);
    // `--sandbox` odcina dokument od dysku i sieci, a obrazy z jego wnętrza nadal działają.
    c.current_dir(tmp.path())
        .args(["--sandbox", "-f", format])
        .args(["-t", "gfm+tex_math_dollars-tex_math_gfm", "--wrap=none"])
        .args(["--lua-filter", "filtr.lua"])
        // Ukośnik także na Windows, bo ta ścieżka trafia do linków.
        .arg(format!(
            "--extract-media={}",
            links.to_string_lossy().replace('\\', "/")
        ));
    let mut input = Vec::new();
    if ["html", "latex"].contains(&format) {
        // Pandoc zna tylko UTF-8, a starsze polskie pliki bywają w Windows-1250.
        let bytes = fs::read(&from).map_err(|e| e.to_string())?;
        input = document::decode(&bytes).ok_or("binary")?.0.into_bytes();
    } else {
        c.arg(&from);
    }
    let o = tools::run(c, input, Duration::from_secs(120), &AtomicBool::new(false))?;
    if !o.ok {
        return Err(o.err.trim().chars().take(300).collect());
    }
    let extracted = tmp.path().join(&links);
    let has_media = extracted.is_dir();
    let save = || -> std::io::Result<PathBuf> {
        if has_media {
            fs::create_dir_all(dir.join("assets"))?;
            copy_dir(&extracted, &media)?;
        }
        let to = free(dir, &stem, ".md").map_err(std::io::Error::other)?;
        OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&to)?
            .write_all(o.out.as_bytes())?;
        Ok(to)
    };
    save().map_err(|e| {
        // `create_dir` udał się tylko nam, więc usuwamy wyłącznie własne pliki.
        if has_media && e.kind() != std::io::ErrorKind::AlreadyExists {
            let _ = fs::remove_dir_all(&media);
        }
        e.to_string()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_free_and_safe_in_links() {
        assert_eq!(slug("Raport (żółty) 2"), "Raport-----ty--2");
        assert_eq!(slug("żółć"), "import");
        let d = tempfile::tempdir().unwrap();
        assert_eq!(free(d.path(), "a", ".md").unwrap(), d.path().join("a.md"));
        fs::write(d.path().join("a.md"), "").unwrap();
        fs::write(d.path().join("a-1.md"), "").unwrap();
        assert_eq!(free(d.path(), "a", ".md").unwrap(), d.path().join("a-2.md"));
        assert_eq!(run(&d.path().join("a.md"), d.path()).unwrap_err(), "format");
        assert_eq!(
            run(&d.path().join("x.docx"), d.path()).unwrap_err(),
            "folder"
        );
    }

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\x01\0\0\0\x01\x08\x02\0\0\0\x90wS\xde\0\0\0\x0cIDATx\x9cc\xf8\xcf\xc0\0\0\x03\x01\x01\0\xc9\xfe\x92\xef\0\0\0\0IEND\xaeB`\x82";

    fn pandoc(dir: &Path, args: &[&str]) {
        let mut c = tools::command(&tools::find("pandoc").unwrap());
        c.current_dir(dir).args(args);
        assert!(c.status().unwrap().success());
    }

    #[test]
    #[ignore = "wymaga Pandoca w PATH"]
    fn imports_with_images_and_never_overwrites() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("źródło");
        let out = d.path().join("notatki");
        fs::create_dir(&src).unwrap();
        fs::create_dir(&out).unwrap();
        fs::write(src.join("o.png"), PNG).unwrap();
        fs::write(
            src.join("a.md"),
            "# Tytuł\n\nWzór $x^2$ w zdaniu.\n\n![opis](o.png){width=50px}\n\n| a |\n|---|\n| ż |\n",
        )
        .unwrap();
        for ext in ["docx", "odt", "epub"] {
            let file = format!("Mój plik.{ext}");
            pandoc(&src, &["a.md", "-s", "-o", &file]);
            let to = run(&src.join(&file), &out).unwrap();
            let text = fs::read_to_string(&to).unwrap();
            assert!(
                text.contains("# Tytuł") && text.contains("| ż"),
                "{ext}: {text}"
            );
            assert!(
                text.contains(" $x^") && !text.contains("$$"),
                "{ext}: {text}"
            );
            assert!(!text.contains("<img"), "{ext}: {text}");
            let link = text.split("](").nth(1).unwrap().split(')').next().unwrap();
            assert!(link.starts_with("assets/M-j-plik"), "{ext}: {link}");
            assert_eq!(fs::read(out.join(link)).unwrap(), PNG, "{ext}");
        }
        assert!(out.join("Mój plik.md").exists() && out.join("Mój plik-2.md").exists());
        assert!(out.join("assets/M-j-plik-2").exists());
    }

    #[test]
    #[ignore = "wymaga Pandoca w PATH"]
    fn document_cannot_read_local_files() {
        let d = tempfile::tempdir().unwrap();
        let p = |n: &str| d.path().join(n);
        fs::write(p("tajne.tex"), "SEKRET").unwrap();
        fs::write(p("o.png"), PNG).unwrap();
        let abs = d.path().to_string_lossy().into_owned();
        fs::write(
            p("z.tex"),
            format!("Ok \\input{{tajne}} \\input{{{abs}/tajne.tex}} \\lstinputlisting{{{abs}/tajne.tex}} \\includegraphics{{{abs}/o.png}}"),
        )
        .unwrap();
        fs::write(
            p("z.html"),
            format!("<p>Ok</p><iframe src=\"file://{abs}/tajne.tex\"></iframe><img src=\"{abs}/o.png\"><object data=\"tajne.tex\"></object>"),
        )
        .unwrap();
        let out = p("wynik");
        fs::create_dir(&out).unwrap();
        for f in ["z.tex", "z.html"] {
            let text = fs::read_to_string(run(&p(f), &out).unwrap()).unwrap();
            assert!(
                text.contains("Ok") && !text.contains("SEKRET"),
                "{f}: {text}"
            );
        }
        assert!(!out.join("assets").exists());
        // Windows-1250
        fs::write(p("pl.html"), b"<p>\xBF\xF3\xB3w</p>").unwrap();
        let to = run(&p("pl.html"), &out).unwrap();
        assert_eq!(fs::read_to_string(to).unwrap().trim(), "żółw");
    }
}
