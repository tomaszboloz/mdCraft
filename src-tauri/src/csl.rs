//! Cytowania i bibliografia w stylach CSL.

use crate::{
    bib,
    limits::{Node, bounded},
};
use hayagriva::{
    BibliographyDriver, BibliographyRequest, CitationItem, CitationRequest, ElemChild,
    ElemChildren, ElemMeta, Entry, Formatting, LocatorPayload, SpecificLocator,
    archive::{ArchivedStyle, locales},
    citationberg::{
        Display, FontStyle, FontVariant, FontWeight, IndependentStyle, LayoutRenderingElement,
        Locale, LocaleCode, Name, NamesChild, Style, TextDecoration, VerticalAlign,
        taxonomy::Locator,
    },
};
use quick_xml::{Reader, XmlVersion, events::Event};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, fs, path::Path, sync::LazyLock};

static LOCALES: LazyLock<Vec<Locale>> = LazyLock::new(locales);

#[derive(Debug, Serialize)]
pub struct StyleName {
    pub id: String,
    pub name: String,
}

/// Prawdziwe style mają do 200 KB. Na większych spreparowanych plikach czytnik XML mógłby utknąć.
const MAX_STYLE: u64 = 1 << 20;

/// Zagnieżdżenia i makra, które przepełniłyby stos albo liczyły się bez końca, zamknęłyby program.
fn safe(xml: &str) -> bool {
    let mut reader = Reader::from_str(xml);
    let mut nodes: HashMap<String, Node> = HashMap::new();
    let mut open: Vec<bool> = Vec::new();
    let mut inside: Vec<String> = Vec::new();
    loop {
        let (tag, empty) = match reader.read_event() {
            Ok(Event::Start(e)) => (e, false),
            Ok(Event::Empty(e)) => (e, true),
            Ok(Event::End(_)) => {
                if open.pop() == Some(true) {
                    inside.pop();
                }
                continue;
            }
            Ok(Event::Eof) => return bounded(&nodes, 300, 50_000),
            Ok(_) => continue,
            Err(_) => return false,
        };
        let is_macro = tag.local_name().as_ref() == b"macro";
        for a in tag.attributes() {
            let Ok(a) = a else { return false };
            let name = a.key.local_name();
            let call = name.as_ref() == b"macro";
            if !call && !(is_macro && name.as_ref() == b"name") {
                continue;
            }
            let Ok(value) = a.normalized_value(XmlVersion::Implicit1_0) else {
                return false;
            };
            if call {
                if let Some(m) = inside.last() {
                    let n = nodes.entry(m.clone()).or_default();
                    n.calls.push((value.into_owned(), open.len()));
                }
            } else {
                nodes.entry(value.clone().into_owned()).or_default();
                if !empty {
                    inside.push(value.into_owned());
                }
            }
        }
        if !empty {
            // Makro bez nazwy nie ma czego zdejmować ze stosu.
            open.push(is_macro && tag.try_get_attribute("name").ok().flatten().is_some());
            if open.len() > 60 {
                return false;
            }
        }
    }
}

fn read_style(path: &Path) -> Result<Style, String> {
    if fs::metadata(path).map_err(|e| e.to_string())?.len() > MAX_STYLE {
        return Err("style".into());
    }
    let xml = fs::read_to_string(path).map_err(|e| e.to_string())?;
    let xml = xml.trim_start_matches('\u{feff}');
    if !safe(xml) {
        return Err("style".into());
    }
    Style::from_xml(xml).map_err(|e| e.to_string())
}

/// Style wbudowane i pliki `.csl` z folderu użytkownika, alfabetycznie.
pub fn styles(user: &Path) -> Vec<StyleName> {
    let mut v: Vec<StyleName> = ArchivedStyle::all()
        .iter()
        .filter_map(|s| {
            Some(StyleName {
                id: (*s.names().first()?).into(),
                name: s.display_name().into(),
            })
        })
        .collect();
    for e in fs::read_dir(user).into_iter().flatten().flatten() {
        let Ok(id) = e.file_name().into_string() else {
            continue;
        };
        if id.starts_with('.') || !id.ends_with(".csl") {
            continue;
        }
        // Zepsuty plik zostaje na liście, a błąd pokaże się po jego wybraniu.
        let name = read_style(&e.path())
            .map_or_else(|_| id.clone(), |s| s.info().title.value.trim().to_owned());
        v.push(StyleName { id, name });
    }
    v.sort_by_cached_key(|s| (s.name.to_lowercase(), s.id.clone()));
    v
}

/// Biblioteka uznaje autorów za pustych, gdy `cs:names` ma inne elementy, ale nie ma `cs:name`.
/// Bez tej poprawki styl Vancouver gubi nazwiska.
fn name_all(v: &mut [LayoutRenderingElement]) {
    for e in v {
        match e {
            LayoutRenderingElement::Names(n) => {
                if !n.children.is_empty() && n.name().is_none() {
                    n.children.insert(0, NamesChild::Name(Name::default()));
                }
                for c in &mut n.children {
                    if let NamesChild::Substitute(s) = c {
                        name_all(&mut s.children);
                    }
                }
            }
            LayoutRenderingElement::Group(g) => name_all(&mut g.children),
            LayoutRenderingElement::Choose(c) => {
                name_all(&mut c.if_.children);
                for b in &mut c.else_if {
                    name_all(&mut b.children);
                }
                if let Some(o) = &mut c.otherwise {
                    name_all(&mut o.children);
                }
            }
            _ => {}
        }
    }
}

fn style(id: &str, user: &Path) -> Result<IndependentStyle, String> {
    let found = if id.ends_with(".csl") {
        if id.contains(['/', '\\', ':']) {
            return Err("style".into());
        }
        read_style(&user.join(id))?
    } else {
        ArchivedStyle::by_name(id).ok_or("style")?.get()
    };
    let mut s = match found {
        Style::Independent(s) => s,
        Style::Dependent(d) => match ArchivedStyle::by_id(&d.parent_link.href).map(|s| s.get()) {
            Some(Style::Independent(s)) => s,
            _ => return Err(format!("style: {}", d.parent_link.href)),
        },
    };
    name_all(&mut s.citation.layout.elements);
    if let Some(b) = &mut s.bibliography {
        name_all(&mut b.layout.elements);
    }
    for m in &mut s.macros {
        name_all(&mut m.children);
    }
    Ok(s)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Cite {
    key: String,
    locator: String,
    suppress_author: bool,
}

#[derive(Deserialize)]
pub struct Group {
    items: Vec<Cite>,
}

#[derive(Debug, Serialize)]
pub struct Reference {
    pub key: String,
    pub html: String,
}

#[derive(Debug, Serialize)]
pub struct Formatted {
    pub citations: Vec<String>,
    pub bibliography: Vec<Reference>,
}

/// Skróty, dla których polskie i angielskie style mają własną etykietę. Resztę wypisujemy dosłownie.
const LABELS: &[(&str, Locator)] = &[
    ("strony", Locator::Page),
    ("strona", Locator::Page),
    ("str.", Locator::Page),
    ("ss.", Locator::Page),
    ("s.", Locator::Page),
    ("pages", Locator::Page),
    ("page", Locator::Page),
    ("pp.", Locator::Page),
    ("p.", Locator::Page),
    ("rozdział", Locator::Chapter),
    ("rozdz.", Locator::Chapter),
    ("chapter", Locator::Chapter),
    ("chap.", Locator::Chapter),
    ("ch.", Locator::Chapter),
    ("tom", Locator::Volume),
    ("t.", Locator::Volume),
    ("vol.", Locator::Volume),
];

fn locator(s: &str) -> Option<SpecificLocator<'_>> {
    let s = s.trim_start_matches([',', ' ']).trim_end();
    let digit = |s: &str| s.starts_with(|c: char| c.is_ascii_digit());
    let labelled = LABELS.iter().find_map(|(label, kind)| {
        let rest = s.strip_prefix(label)?.trim_start();
        digit(rest).then_some((*kind, rest))
    });
    let (kind, value) = labelled.unwrap_or(if digit(s) {
        (Locator::Page, s)
    } else {
        (Locator::Custom, s)
    });
    (!s.is_empty()).then_some(SpecificLocator(kind, LocatorPayload::Str(value)))
}

fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            c => out.push(c),
        }
    }
    out
}

fn formatted(text: &str, f: &Formatting) -> String {
    let mut s = escape(text);
    let mut wrap = |on: bool, tag: &str| {
        if on {
            s = format!("<{tag}>{s}</{tag}>");
        }
    };
    wrap(f.font_style == FontStyle::Italic, "em");
    wrap(f.font_weight == FontWeight::Bold, "strong");
    wrap(f.text_decoration == TextDecoration::Underline, "u");
    wrap(f.vertical_align == VerticalAlign::Sup, "sup");
    wrap(f.vertical_align == VerticalAlign::Sub, "sub");
    if f.font_variant == FontVariant::SmallCaps {
        s = format!("<span style=\"font-variant:small-caps\">{s}</span>");
    }
    s
}

/// Własny zapis HTML, bo ten z biblioteki nie zabezpiecza znaków z pliku `.bib`.
fn html(children: &[ElemChild], out: &mut String) {
    for c in children {
        match c {
            ElemChild::Text(t) => out.push_str(&formatted(&t.text, &t.formatting)),
            ElemChild::Markup(m) => out.push_str(&escape(m)),
            ElemChild::Link { text, url } => {
                let inner = formatted(&text.text, &text.formatting);
                if url.starts_with("https://") || url.starts_with("http://") {
                    out.push_str(&format!("<a href=\"{}\">{inner}</a>", escape(url)));
                } else {
                    out.push_str(&inner);
                }
            }
            ElemChild::Elem(e) => {
                let block = matches!(e.display, Some(Display::Block | Display::Indent));
                if block && !out.is_empty() {
                    out.push_str("<br>");
                }
                html(&e.children.0, out);
                if e.display == Some(Display::LeftMargin) {
                    out.push(' ');
                }
            }
            ElemChild::Transparent { .. } => {}
        }
    }
}

/// Usuwa autora z początku cytowania. `None`, gdy przed nim stoi już inny tekst.
fn drop_names(v: &mut Vec<ElemChild>) -> Option<bool> {
    for i in 0..v.len() {
        match &mut v[i] {
            ElemChild::Elem(e) if matches!(e.meta, Some(ElemMeta::Names(_))) => {
                v.remove(i);
                return Some(true);
            }
            ElemChild::Elem(e) => {
                if drop_names(&mut e.children.0)? {
                    return Some(true);
                }
            }
            ElemChild::Text(t) if t.text.trim().is_empty() => {}
            _ => return None,
        }
    }
    Some(false)
}

/// Zdejmuje przecinek i spację, które stały po usuniętym autorze.
fn trim_lead(v: &mut [ElemChild]) -> bool {
    for c in v {
        let done = match c {
            ElemChild::Text(t) => {
                t.text = t
                    .text
                    .trim_start_matches(|c: char| c.is_whitespace() || ",.:;".contains(c))
                    .to_owned();
                !t.text.is_empty()
            }
            ElemChild::Elem(e) => trim_lead(&mut e.children.0),
            _ => true,
        };
        if done {
            return true;
        }
    }
    false
}

fn suppress(citation: &mut ElemChildren, hide: &[bool]) {
    for c in &mut citation.0 {
        if let ElemChild::Elem(e) = c
            && let Some(ElemMeta::Entry(i)) = e.meta
            && hide.get(i) == Some(&true)
        {
            let mut rest = e.children.clone();
            // Źródło bez daty nie może zniknąć z tekstu razem z autorem.
            if drop_names(&mut rest.0) == Some(true) && trim_lead(&mut rest.0) {
                e.children = rest;
            }
        }
    }
}

pub fn format(
    doc: &Path,
    names: &[String],
    style_id: &str,
    lang: &str,
    groups: &[Group],
    user: &Path,
) -> Result<Formatted, String> {
    let style = style(style_id, user)?;
    let bib = bib::entries(doc, names)?;
    let locale = Some(LocaleCode(lang.to_owned())).filter(|l| !l.0.is_empty());
    let mut driver: BibliographyDriver<'_, Entry> = BibliographyDriver::new();
    // Grupa z samymi nieznanymi kluczami nie trafia do biblioteki.
    let mut used = Vec::new();
    for g in groups {
        let known: Vec<(&Cite, &Entry)> = g
            .items
            .iter()
            .filter_map(|c| Some((c, bib.get(&c.key)?)))
            .collect();
        used.push(!known.is_empty());
        if known.is_empty() {
            continue;
        }
        let items = known
            .iter()
            .map(|(c, e)| CitationItem::with_locator(*e, locator(&c.locator)))
            .collect();
        driver.citation(CitationRequest::new(
            items,
            &style,
            locale.clone(),
            &LOCALES,
            Some(used.len()),
        ));
    }
    let done = driver.finish(BibliographyRequest::new(&style, locale, &LOCALES));
    let mut rendered = done.citations.into_iter();
    let citations = groups
        .iter()
        .zip(used)
        .map(|(g, used)| {
            let mut parts = Vec::new();
            if let Some(mut c) = used.then(|| rendered.next()).flatten() {
                let hide: Vec<bool> = g
                    .items
                    .iter()
                    .filter(|c| bib.contains_key(&c.key))
                    .map(|c| c.suppress_author)
                    .collect();
                suppress(&mut c.citation, &hide);
                let mut s = String::new();
                html(&c.citation.0, &mut s);
                parts.push(s);
            }
            for c in g.items.iter().filter(|c| !bib.contains_key(&c.key)) {
                parts.push(format!("[?{}]", escape(&c.key)));
            }
            parts.join(" ")
        })
        .collect();
    let bibliography = done
        .bibliography
        .into_iter()
        .flat_map(|b| b.items)
        .map(|i| {
            let mut s = String::new();
            if let Some(f) = i.first_field {
                html(&[f], &mut s);
                s.truncate(s.trim_end().len());
                s.push(' ');
            }
            html(&i.content.0, &mut s);
            Reference {
                key: i.key,
                html: s.trim().to_owned(),
            }
        })
        .collect();
    Ok(Formatted {
        citations,
        bibliography,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const BIB: &str = "@article{kow20, author={Kowalski, Jan and Nowak, Anna}, title={O {Żółwiach} <script>alert(1)</script>}, journal={Przegląd & Co}, year=2020, volume=3, number=2, pages={1--9}, doi={10.1/x}}
@book{b, title={Tytuł \"T\"}, author={Żak, Ewa}, date={2021-05}, publisher={PWN}, location={Warszawa}}
@misc{zly, title={Zły link}, author={X, Y}, date={kiedyś}, url={javascript:alert(1)}}";

    fn cite(key: &str, locator: &str, suppress_author: bool) -> Cite {
        Cite {
            key: key.into(),
            locator: locator.into(),
            suppress_author,
        }
    }

    fn run(style: &str, lang: &str, groups: Vec<Vec<Cite>>) -> Formatted {
        let d = tempfile::tempdir().unwrap();
        fs::write(d.path().join("r.bib"), BIB).unwrap();
        let groups: Vec<Group> = groups.into_iter().map(|items| Group { items }).collect();
        format(&d.path().join("a.md"), &[], style, lang, &groups, d.path()).unwrap()
    }

    #[test]
    fn formats_author_date_and_numeric_styles() {
        let groups = || {
            vec![
                vec![cite("b", "s. 12", false)],
                vec![cite("kow20", "", true), cite("brak<", "", false)],
                vec![cite("nic", "", false)],
                vec![cite("b", "art. 5", false)],
            ]
        };
        let f = run("apa", "pl", groups());
        assert_eq!(
            f.citations,
            [
                "(Żak, 2021, s. 12)",
                "(2020) [?brak&lt;]",
                "[?nic]",
                "(Żak, 2021, art. 5)"
            ]
        );
        let keys: Vec<_> = f.bibliography.iter().map(|r| r.key.as_str()).collect();
        assert_eq!(keys, ["kow20", "b"]);
        assert!(
            f.bibliography[0]
                .html
                .contains("<em>Przegląd &amp; Co</em>"),
            "{f:?}"
        );
        assert!(
            f.bibliography[0]
                .html
                .contains("href=\"https://doi.org/10.1/x\""),
            "{f:?}"
        );
        let f = run("ieee", "en", groups());
        assert_eq!(f.citations[0], "[1, p. 12]");
        assert!(f.citations[1].starts_with("[2]"), "{f:?}");
        assert!(f.bibliography[0].html.starts_with("[1] "), "{f:?}");
    }

    #[test]
    fn output_is_escaped_in_every_style() {
        for s in ArchivedStyle::all() {
            let id = s.names()[0];
            let all = vec![vec![
                cite("kow20", "<b>1</b>", false),
                cite("b", "", true),
                cite("zly", "3", false),
            ]];
            let f = run(id, "pl", all);
            let text = f.citations.concat()
                + &f.bibliography
                    .iter()
                    .map(|r| r.html.as_str())
                    .collect::<String>();
            assert!(!f.citations[0].is_empty(), "{id}");
            // Styl alfanumeryczny z archiwum nie opisuje bibliografii.
            assert_eq!(f.bibliography.is_empty(), id == "alphanumeric", "{id}");
            for (r, name) in f.bibliography.iter().filter_map(|r| match r.key.as_str() {
                "b" => Some((r, "ŻAK")),
                "kow20" => Some((r, "KOWALSKI")),
                _ => None,
            }) {
                assert!(r.html.to_uppercase().contains(name), "{id}: {}", r.html);
            }
            let low = text.to_lowercase();
            for bad in ["<script", "<b>", "href=\"javascript"] {
                assert!(!low.contains(bad), "{id}: {text}");
            }
        }
    }

    #[test]
    fn lists_built_in_and_user_styles() {
        let d = tempfile::tempdir().unwrap();
        let csl = |title: &str, rest: &str| {
            format!("<style xmlns=\"http://purl.org/net/xbiblio/csl\" version=\"1.0\" {rest}</info></style>")
                .replace("TYT", title)
        };
        fs::write(
            d.path().join("moj.csl"),
            csl("Aaa mój", "class=\"in-text\"><citation><layout prefix=\"{\" suffix=\"}\"><text variable=\"title\"/></layout></citation><info><title>TYT</title><id>x</id>"),
        )
        .unwrap();
        fs::write(
            d.path().join("zalezny.csl"),
            csl("Zależny", "><info><title>TYT</title><id>y</id><link href=\"http://www.zotero.org/styles/apa\" rel=\"independent-parent\"/>"),
        )
        .unwrap();
        fs::write(d.path().join("zepsuty.csl"), "<style").unwrap();
        fs::write(d.path().join("wielki.csl"), " ".repeat(2 << 20)).unwrap();
        fs::write(d.path().join("r.bib"), BIB).unwrap();
        let v = styles(d.path());
        assert!(v.len() > 80);
        assert_eq!(
            (v[0].id.as_str(), v[0].name.as_str()),
            ("moj.csl", "Aaa mój")
        );
        assert!(
            v.iter()
                .any(|s| s.id == "american-psychological-association")
                && v.iter().any(|s| s.name == "zepsuty.csl")
        );
        assert!(v.is_sorted_by_key(|s| s.name.to_lowercase()));
        let go = |id: &str| {
            let g = [Group {
                items: vec![cite("b", "", false)],
            }];
            format(&d.path().join("a.md"), &[], id, "pl", &g, d.path())
        };
        let f = go("moj.csl").unwrap();
        assert_eq!(f.citations, ["{Tytuł &quot;T&quot;}"]);
        assert!(f.bibliography.is_empty());
        assert_eq!(go("zalezny.csl").unwrap().citations, ["(Żak, 2021)"]);
        for bad in ["zepsuty.csl", "wielki.csl", "../moj.csl", "nie-ma"] {
            assert!(go(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn locator_labels() {
        for (s, kind, value) in [
            (", s. 3–5", Locator::Page, "3–5"),
            ("12", Locator::Page, "12"),
            ("rozdz. 2", Locator::Chapter, "2"),
            ("passim", Locator::Custom, "passim"),
            ("s. tytułowa", Locator::Custom, "s. tytułowa"),
        ] {
            assert_eq!(
                locator(s),
                Some(SpecificLocator(kind, LocatorPayload::Str(value))),
                "{s}"
            );
        }
        assert_eq!(locator(" "), None);
    }

    #[test]
    fn dangerous_styles_are_refused() {
        let ok = r#"<style><macro name="a"><text macro="b"/></macro><macro name="b"><text value="x"/></macro><citation><text macro="a"/></citation></style>"#;
        assert!(safe(ok));
        for loop_ in [
            ok.replace(r#"<text value="x"/>"#, r#"<text macro='a'/>"#),
            r#"<macro name="a"><!-- macro> --><text macro="a"/></macro>"#.into(),
            r#"<macro name="a"><text macro="&#97;"/></macro>"#.into(),
            format!("{}{}", "<group>".repeat(60_000), "</group>".repeat(60_000)),
            (0..20)
                .map(|i| {
                    format!(
                        r#"<macro name="m{i}"><text macro="m{0}"/><text macro="m{0}"/></macro>"#,
                        i + 1
                    )
                })
                .collect(),
            (0..5000)
                .map(|i| format!(r#"<macro name="m{i}"><text macro="m{}"/></macro>"#, i + 1))
                .collect(),
        ] {
            assert!(!safe(&loop_), "{}", &loop_[..80]);
        }
    }
}
