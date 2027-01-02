//! Markdown → HTML. Wynik zawiera surowy HTML autora, więc interfejs zawsze go czyści.

use comrak::{
    Anchorizer, Arena, Node, Options, markdown_to_html,
    nodes::{NodeValue, Sourcepos},
    parse_document,
};
use std::ops::RangeInclusive;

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
    e.description_lists = true;
    e.header_id_prefix = Some(String::new());
    o
}

pub fn to_html(text: &str) -> String {
    let mut o = options();
    o.render.r#unsafe = true;
    o.render.sourcepos = true;
    markdown_to_html(text, &o)
}

pub struct Heading {
    pub level: u8,
    pub text: String,
    /// Numer linii od 1.
    pub line: usize,
}

fn plain(node: Node<'_>, out: &mut String) {
    // Bez rekurencji: tysiące zagnieżdżonych znaczników przepełniłyby stos.
    for n in node.descendants() {
        match &n.data.borrow().value {
            NodeValue::Text(t) => out.push_str(t),
            NodeValue::Code(c) => out.push_str(&c.literal),
            NodeValue::Math(m) => out.push_str(&m.literal),
            NodeValue::SoftBreak | NodeValue::LineBreak => out.push(' '),
            _ => {}
        }
    }
}

/// Nagłówki najwyższego poziomu, bez cytatów i list.
pub fn headings(text: &str) -> Vec<Heading> {
    let arena = Arena::new();
    parse_document(&arena, text, &options())
        .children()
        .filter_map(|n| {
            let d = n.data.borrow();
            let NodeValue::Heading(h) = &d.value else {
                return None;
            };
            let Sourcepos { start, .. } = d.sourcepos;
            let mut text = String::new();
            plain(n, &mut text);
            Some(Heading {
                level: h.level,
                text: text.trim().to_owned(),
                line: start.line,
            })
        })
        .collect()
}

/// Tekst i kotwica każdego nagłówka, także w cytatach i listach. Kotwice są takie jak `id` w HTML.
pub fn anchors(text: &str) -> Vec<(String, String)> {
    let arena = Arena::new();
    let mut ids = Anchorizer::new();
    parse_document(&arena, text, &options())
        .descendants()
        .filter(|n| matches!(n.data.borrow().value, NodeValue::Heading(_)))
        .map(|n| {
            let mut text = String::new();
            plain(n, &mut text);
            let id = ids.anchorize(&text);
            (text.trim().to_owned(), id)
        })
        .collect()
}

pub fn slug(s: &str) -> String {
    Anchorizer::new().anchorize(s)
}

fn lines_of(text: &str, want: impl Fn(&NodeValue) -> bool) -> Vec<RangeInclusive<usize>> {
    let arena = Arena::new();
    parse_document(&arena, text, &options())
        .descendants()
        .filter_map(|n| {
            let d = n.data.borrow();
            want(&d.value).then_some(d.sourcepos.start.line..=d.sourcepos.end.line)
        })
        .collect()
}

/// Linie od 1 zajęte przez bloki kodu i HTML.
pub fn code_lines(text: &str) -> Vec<RangeInclusive<usize>> {
    lines_of(text, |v| {
        matches!(v, NodeValue::CodeBlock(_) | NodeValue::HtmlBlock(_))
    })
}

/// Sprawdza kolejne linie (rosnąco) w jednym przejściu, także gdy zakresów są tysiące.
pub fn inside(mut ranges: Vec<RangeInclusive<usize>>) -> impl FnMut(usize) -> bool {
    ranges.sort_by_key(|r| *r.start());
    let (mut next, mut end) = (0, 0);
    move |line| {
        while let Some(r) = ranges.get(next).filter(|r| *r.start() <= line) {
            end = end.max(*r.end());
            next += 1;
        }
        line <= end
    }
}

/// Wzory i linki rozciągnięte na kilka linii.
pub fn long_spans(text: &str) -> Vec<RangeInclusive<usize>> {
    let mut v = lines_of(text, |v| {
        matches!(
            v,
            NodeValue::Math(_)
                | NodeValue::Link(_)
                | NodeValue::Image(_)
                | NodeValue::HtmlInline(_)
        )
    });
    v.retain(|r| r.start() != r.end());
    v
}

pub fn heading_lines(text: &str) -> Vec<RangeInclusive<usize>> {
    lines_of(text, |v| matches!(v, NodeValue::Heading(_)))
}

pub fn table_lines(text: &str) -> Vec<RangeInclusive<usize>> {
    lines_of(text, |v| matches!(v, NodeValue::Table(_)))
}

/// Najmniejszy punkt listy albo akapit, który obejmuje linię.
pub fn block_at(text: &str, line: usize) -> Option<RangeInclusive<usize>> {
    lines_of(text, |v| {
        matches!(
            v,
            NodeValue::Item(_)
                | NodeValue::TaskItem(_)
                | NodeValue::Paragraph
                | NodeValue::Heading(_)
                | NodeValue::Table(_)
        )
    })
    .into_iter()
    .filter(|r| r.contains(&line))
    // Punkt listy i jego jedyny akapit mają te same linie; potrzebny jest cały punkt.
    .min_by_key(|r| r.end() - r.start())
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
    use super::{headings, to_html};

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

    #[test]
    fn definition_lists_keep_source_positions() {
        let h = to_html("# A\n\nTermin\n: opis **b**\n\nGodzina 12\n:30 nie\n\n- x: y\n");
        assert!(h.contains("<dl data-sourcepos=\"3:1-"), "{h}");
        assert!(h.contains("<dt") && h.contains("<strong"), "{h}");
        assert_eq!(h.matches("<dt").count(), 1, "{h}");
        assert!(h.contains("<ul data-sourcepos=\"9:1-"), "{h}");
    }

    #[test]
    fn deep_nesting_does_not_crash() {
        let n = 20_000;
        let t = format!("# {}x{}\n", "*a **b ".repeat(n), " b** a*".repeat(n));
        assert_eq!(headings(&t).len(), 1);
    }

    #[test]
    fn headings_have_levels_and_lines() {
        let v: Vec<_> = headings("a\n\n# *B* `c`\n```\n# nie\n```\nD\n---\n> # nie\n")
            .into_iter()
            .map(|h| (h.level, h.text, h.line))
            .collect();
        assert_eq!(v, [(1, "B c".into(), 3), (2, "D".into(), 7)]);
    }
}
