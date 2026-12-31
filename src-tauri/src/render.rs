//! Markdown → HTML. Wynik zawiera surowy HTML autora, więc interfejs zawsze go czyści.

use comrak::{Options, markdown_to_html};

fn options() -> Options<'static> {
    let mut o = Options::default();
    let e = &mut o.extension;
    e.strikethrough = true;
    e.table = true;
    e.autolink = true;
    e.tasklist = true;
    e.footnotes = true;
    e.front_matter_delimiter = Some("---".into());
    e.alerts = true;
    e.math_dollars = true;
    e.wikilinks_title_after_pipe = true;
    e.highlight = true;
    e.header_id_prefix = Some(String::new());
    o
}

pub fn to_html(text: &str) -> String {
    let mut o = options();
    o.render.r#unsafe = true;
    o.render.sourcepos = true;
    markdown_to_html(text, &o)
}

/// Samodzielna strona dla wiersza poleceń. Bez DOMPurify, więc surowy HTML jest pomijany.
pub fn page(text: &str, title: &str) -> String {
    let title = title.replace('&', "&amp;").replace('<', "&lt;");
    let css = include_str!("../../src/export.css");
    let body = markdown_to_html(text, &options());
    format!(
        "<!doctype html>\n<html>\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>{title}</title>\n<style>{css}</style>\n</head>\n<body>\n<main>\n{body}</main>\n</body>\n</html>\n"
    )
}

#[cfg(test)]
mod tests {
    use super::to_html;

    #[test]
    fn renders_supported_extensions() {
        let h = to_html(
            "---\nt: 1\n---\n# Tytuł\n\n- [x] a\n\n$x^2$ ==b== [[Plan|c]] [^1]\n\n> [!NOTE]\n> d\n\n|a|\n|-|\n|b|\n\n[^1]: e\n",
        );
        for part in [
            "<h1",
            "checkbox",
            "data-math-style=\"inline\"",
            "<mark",
            "href=\"Plan\"",
            "markdown-alert",
            "<table",
            "footnote",
        ] {
            assert!(h.contains(part), "brak {part} w {h}");
        }
        assert!(!h.contains("t: 1"));
    }
}
