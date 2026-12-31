//! Markdown → HTML. Wynik zawiera surowy HTML autora, więc interfejs zawsze go czyści.

use comrak::{Options, markdown_to_html};

pub fn to_html(text: &str) -> String {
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
    o.render.r#unsafe = true;
    o.render.sourcepos = true;
    markdown_to_html(text, &o)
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
