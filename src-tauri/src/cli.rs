//! Wiersz poleceń: `mdcraft html`, `mdcraft search`, `--help`, `--version`.

use crate::{document, render, workspace};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

const HELP: &str = "mdCraft – edytor Markdown / Markdown editor

mdcraft [plik lub folder…]                      otwiera w oknie / opens in the window
mdcraft html <plik.md> [-o plik.html]           zamienia na HTML / converts to HTML
mdcraft search <folder> <tekst> [--regex] [--case]
                                                szuka w plikach / searches files
mdcraft --version

HTML z wiersza poleceń pomija surowe znaczniki HTML, a wzory i diagramy zostawia jako kod.
Command-line HTML drops raw HTML tags and leaves formulas and diagrams as code.
";

/// Kod wyjścia albo `None`, gdy trzeba otworzyć okno.
pub fn run(args: &[String]) -> Option<i32> {
    let a: Vec<&str> = args.iter().skip(1).map(String::as_str).collect();
    let result = match a.as_slice() {
        ["--help" | "-h"] => Ok((HELP.to_owned(), 0)),
        ["--version" | "-V"] => Ok((format!("mdCraft {}\n", env!("CARGO_PKG_VERSION")), 0)),
        ["html", rest @ ..] if !rest.is_empty() => html(rest),
        ["search", rest @ ..] if rest.len() > 1 => search(rest),
        _ => return None,
    };
    attach_console();
    Some(match result {
        Ok((out, code)) => {
            // Zamknięty potok (np. `| head`) nie jest błędem.
            let _ = std::io::stdout().write_all(out.as_bytes());
            code
        }
        Err(e) => {
            let _ = writeln!(std::io::stderr(), "mdcraft: {e}");
            2
        }
    })
}

type Out = Result<(String, i32), String>;

fn html(a: &[&str]) -> Out {
    let (input, output) = match a {
        [i] => (*i, None),
        [i, "-o", o] | ["-o", o, i] => (*i, Some(PathBuf::from(o))),
        _ => return Err("mdcraft html <plik.md> [-o plik.html]".into()),
    };
    let path = Path::new(input);
    let doc = document::load(path).map_err(|e| format!("{input}: {e}"))?;
    let title = path.file_stem().unwrap_or_default().to_string_lossy();
    let page = render::page(&doc.text, &title);
    match output {
        None => Ok((page, 0)),
        Some(o) => fs::write(&o, page)
            .map(|_| (String::new(), 0))
            .map_err(|e| format!("{}: {e}", o.display())),
    }
}

fn search(a: &[&str]) -> Out {
    let (flags, rest): (Vec<&str>, Vec<&str>) =
        a.iter().partition(|x| matches!(**x, "--regex" | "--case"));
    let [root, query] = rest[..] else {
        return Err("mdcraft search <folder> <tekst> [--regex] [--case]".into());
    };
    if !Path::new(root).is_dir() {
        return Err(format!("{root}: to nie jest folder / not a folder"));
    }
    let r = workspace::search(
        Path::new(root),
        query,
        flags.contains(&"--case"),
        flags.contains(&"--regex"),
    )?;
    let out: String = r
        .hits
        .iter()
        .map(|h| {
            format!(
                "{}:{}: {}\n",
                h.path.display(),
                h.line,
                h.preview.trim_end()
            )
        })
        .collect();
    Ok((out, i32::from(r.hits.is_empty())))
}

/// Program okienkowy w Windows nie ma konsoli, dopóki nie dołączy do tej, z której go uruchomiono.
fn attach_console() {
    #[cfg(windows)]
    {
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn AttachConsole(pid: u32) -> i32;
        }
        unsafe { AttachConsole(u32::MAX) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_and_searches() {
        let d = tempfile::tempdir().unwrap();
        let p = |n: &str| d.path().join(n).to_string_lossy().into_owned();
        fs::write(
            p("a.md"),
            "# Żółw <b>\n\n<script>x</script>\n\n[z](javascript:x)",
        )
        .unwrap();
        let go = |a: &[&str]| {
            run(&std::iter::once("mdcraft")
                .chain(a.iter().copied())
                .map(String::from)
                .collect::<Vec<_>>())
        };
        assert_eq!(go(&["html", &p("a.md"), "-o", &p("a.html")]), Some(0));
        let h = fs::read_to_string(p("a.html")).unwrap();
        assert!(
            h.contains("Żółw") && !h.contains("<script") && !h.contains("javascript:"),
            "{h}"
        );
        assert_eq!(go(&["search", &p(""), "żółw"]), Some(0));
        assert_eq!(go(&["search", &p(""), "żółw", "--case"]), Some(1));
        assert_eq!(go(&["html", &p("brak.md")]), Some(2));
        assert_eq!(go(&[&p("a.md")]), None);
        assert_eq!(go(&["html"]), None);
    }
}
