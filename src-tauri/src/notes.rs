//! Nazwy notatek: wikilinki, aliasy, wzmianki bez linku i graf powiązań.

use crate::{
    links::{Edit, prose},
    meta,
    render::{code_lines, heading_lines, inside, long_spans, table_lines},
    workspace::{
        Hit, LINK, lines, list_files, make_hit, normalize, percent_decode, read_head, read_text,
    },
};
use rayon::prelude::*;
use regex::{Regex, RegexBuilder};
use serde::Serialize;
use std::{
    collections::{BTreeSet, HashMap},
    path::{Path, PathBuf},
    sync::LazyLock,
};

fn stem(p: &Path) -> String {
    p.file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}

/// Alias i plik, który go podaje. Przy powtórzeniach pierwszy plik w kolejności nazw.
pub fn aliases(files: &[PathBuf]) -> Vec<(String, PathBuf)> {
    files
        .par_iter()
        .flat_map_iter(|p| {
            let list = read_head(p).map(|t| meta::aliases(&t)).unwrap_or_default();
            list.into_iter().map(|a| (a, p.clone()))
        })
        .collect()
}

pub struct Notes {
    pub files: Vec<PathBuf>,
    /// Nazwa małymi literami → numery plików.
    names: HashMap<String, Vec<usize>>,
    aliases: HashMap<String, usize>,
}

impl Notes {
    pub fn new(files: Vec<PathBuf>) -> Self {
        let mut names: HashMap<String, Vec<usize>> = HashMap::new();
        let mut at = HashMap::new();
        for (i, f) in files.iter().enumerate() {
            names.entry(stem(f).to_lowercase()).or_default().push(i);
            at.insert(f.clone(), i);
        }
        let mut alias = HashMap::new();
        for (a, p) in aliases(&files) {
            alias.entry(a.to_lowercase()).or_insert(at[&p]);
        }
        Self {
            files,
            names,
            aliases: alias,
        }
    }

    /// Plik, na który wskazuje `[[nazwa]]`, `[[folder/nazwa]]` albo `[[alias]]`.
    pub fn resolve(&self, name: &str) -> Option<usize> {
        let want = name.trim().to_lowercase().replace('\\', "/");
        let want = want.strip_suffix(".md").unwrap_or(&want);
        let last = want.rsplit('/').next()?;
        if let Some(same) = self.names.get(last) {
            let ends = |i: &&usize| {
                let p = self.files[**i].with_extension("");
                let p = p.to_string_lossy().to_lowercase().replace('\\', "/");
                p.ends_with(&format!("/{want}"))
            };
            return same.iter().find(ends).or(same.first()).copied();
        }
        self.aliases.get(want).copied()
    }
}

#[derive(Debug, Serialize)]
pub struct Graph {
    pub files: Vec<PathBuf>,
    /// Pary numerów plików: skąd i dokąd prowadzi link. Bez powtórzeń.
    pub links: Vec<(usize, usize)>,
}

pub fn graph(root: &Path) -> Graph {
    let notes = Notes::new(list_files(root));
    let at: HashMap<&PathBuf, usize> = notes.files.iter().zip(0..).collect();
    let links: BTreeSet<(usize, usize)> = notes
        .files
        .par_iter()
        .enumerate()
        .flat_map_iter(|(i, p)| {
            let text = read_text(p).unwrap_or_default();
            let dir = p.parent().unwrap_or(p);
            let mut out = Vec::new();
            for (_, line) in prose(&text) {
                let (mut ticks, mut seen) = (0, 0);
                for c in LINK.captures_iter(line) {
                    let start = c.get(0).unwrap().start();
                    ticks += line[seen..start].matches('`').count();
                    seen = start;
                    if ticks % 2 == 1 {
                        continue;
                    }
                    let to = if let Some(w) = c.get(1) {
                        notes.resolve(w.as_str().trim_end_matches('\\'))
                    } else {
                        let href = percent_decode(c[2].split(" \"").next().unwrap_or("").trim());
                        (!href.contains(':'))
                            .then(|| at.get(&normalize(&dir.join(href))).copied())
                            .flatten()
                    };
                    out.extend(to.filter(|t| *t != i).map(|t| (i, t)));
                }
            }
            out
        })
        .collect();
    Graph {
        links: links.into_iter().collect(),
        files: notes.files,
    }
}

/// Fragmenty, w których nazwa nie jest zwykłym tekstem: kod, linki, wzory, HTML, adresy, tagi i cytowania.
static SKIP: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"`[^`]*`|!?\[\[[^\]]*\]\]|!?\[[^\]]*\](?:\([^)]*\)|\[[^\]]*\])|\$[^$]+\$|</?[a-zA-Z][^>]*>|<[^>\s]+>|https?://\S+|#[\p{L}\p{N}_/-]+|\[[^\]]*@[^\]]*\]|^\s*\[[^\]]+\]:.*|\{#[^}]*\}",
    )
    .unwrap()
});

/// Wzmianki o notatce `target` zapisane zwykłym tekstem, bez linku.
pub struct Mentions {
    target: PathBuf,
    /// To, co stanie w `[[…]]`. Gdy nazwa się powtarza, zawiera też folder.
    link: String,
    re: Option<Regex>,
}

impl Mentions {
    pub fn new(root: &Path, target: &Path) -> Self {
        let name = stem(target);
        let twins = list_files(root)
            .iter()
            .filter(|p| stem(p).to_lowercase() == name.to_lowercase())
            .count();
        let link = match target.with_extension("").strip_prefix(root) {
            Ok(p) if twins > 1 => p.to_string_lossy().replace('\\', "/"),
            _ => name.clone(),
        };
        let mut names = read_head(target)
            .map(|t| meta::aliases(&t))
            .unwrap_or_default();
        names.push(name);
        // Nazwa z dwóch liter trafiałaby w przypadkowe słowa.
        names.retain(|n| n.chars().count() > 2 && !n.contains(['[', ']', '|']));
        // Takiej nazwy nie da się zapisać w `[[…]]`.
        if link.contains(['#', '|', '[', ']', '^']) {
            names.clear();
        }
        names.sort_by_key(|n| std::cmp::Reverse(n.len()));
        let any: Vec<String> = names.iter().map(|n| regex::escape(n)).collect();
        let re = (!any.is_empty())
            .then(|| {
                RegexBuilder::new(&any.join("|"))
                    .case_insensitive(true)
                    .build()
                    .ok()
            })
            .flatten();
        Self {
            target: normalize(target),
            link,
            re,
        }
    }

    /// Numer linii od zera, początek linii i położenie wzmianki w tej linii.
    fn find<'a>(&self, path: &Path, text: &'a str) -> Vec<(usize, usize, &'a str, usize, usize)> {
        let Some(re) = self
            .re
            .as_ref()
            .filter(|re| normalize(path) != self.target && re.is_match(text))
        else {
            return vec![];
        };
        // Link w nagłówku zmieniłby jego kotwicę, więc nagłówki zostają.
        let mut closed = code_lines(text);
        closed.extend(heading_lines(text));
        closed.extend(long_spans(text));
        let mut closed = inside(closed);
        let body = text.len() - crate::workspace::split_meta(text).1.len();
        let word = |c: Option<char>| c.is_some_and(|c| c.is_alphanumeric() || c == '_');
        let mut out = Vec::new();
        for (n, (start, line)) in lines(text).enumerate() {
            if closed(n + 1) || start < body || !re.is_match(line) {
                continue;
            }
            let mut skip = SKIP.find_iter(line).map(|m| m.range()).peekable();
            for m in re.find_iter(line) {
                while skip.next_if(|r| r.end <= m.start()).is_some() {}
                let free = !word(line[..m.start()].chars().next_back())
                    && !word(line[m.end()..].chars().next())
                    && skip.peek().is_none_or(|r| r.start >= m.end());
                if free {
                    out.push((n, start, line, m.start(), m.end()));
                }
            }
        }
        out
    }

    pub fn hits(&self, root: &Path) -> Vec<Hit> {
        let mut v: Vec<Hit> = list_files(root)
            .par_iter()
            .flat_map_iter(|p| {
                let text = read_text(p).unwrap_or_default();
                self.find(p, &text)
                    .into_iter()
                    .map(|(n, _, line, a, b)| make_hit(p, line, n + 1, a, b))
                    .collect::<Vec<_>>()
            })
            .collect();
        v.truncate(2000);
        v
    }

    pub fn edits(&self, path: &Path, text: &str) -> Vec<Edit> {
        let found = self.find(path, text);
        let mut table = inside(if found.is_empty() {
            vec![]
        } else {
            table_lines(text)
        });
        found
            .into_iter()
            .map(|(n, start, line, a, b)| {
                let said = &line[a..b];
                // W tabeli zwykła kreska zaczęłaby nową komórkę.
                let bar = if table(n + 1) { "\\|" } else { "|" };
                Edit {
                    from: start + a,
                    to: start + b,
                    insert: if said == self.link {
                        format!("[[{said}]]")
                    } else {
                        format!("[[{}{bar}{said}]]", self.link)
                    },
                }
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn folder(files: &[(&str, &str)]) -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        for (p, t) in files {
            let p = d.path().join(p);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, t).unwrap();
        }
        d
    }

    #[test]
    fn graph_follows_wikilinks_aliases_and_paths() {
        let d = folder(&[
            (
                "Plan.md",
                "---\naliases: [Mapa drogowa]\n---\n[[Plan]] [[Brak]]",
            ),
            (
                "a.md",
                "[[plan|p]] [[Mapa drogowa]] [x](n/b%20c.md#k) `[[n/b c]]`",
            ),
            (
                "n/b c.md",
                "[[a]] [[a#x]] [w](https://x.pl/a.md)\n```\n[[Plan]]\n```\n",
            ),
        ]);
        let g = graph(d.path());
        let name = |i: usize| stem(&g.files[i]);
        let mut v: Vec<_> = g.links.iter().map(|(a, b)| (name(*a), name(*b))).collect();
        v.sort();
        let want = [("a", "Plan"), ("a", "b c"), ("b c", "a")];
        assert_eq!(v, want.map(|(a, b)| (a.to_owned(), b.to_owned())));
    }

    #[test]
    fn mentions_become_links_outside_code_and_headings() {
        let text = "---\ntitle: Plan\n---\n# Plan\nPlan i plan, Planowanie, x_plan. 🐢 Mapa Drogowa\n`Plan` [Plan](a.md) [[Plan]] #plan $Plan$ <b title=Plan>\n\n    Plan\n\n| a |\n| - |\n| plan |\n";
        let d = folder(&[
            ("Plan.md", "---\naliases:\n  - mapa drogowa\n---\nPlan"),
            ("a.md", text),
        ]);
        let m = Mentions::new(d.path(), &d.path().join("Plan.md"));
        let h = m.hits(d.path());
        assert_eq!(
            h.iter().map(|x| (x.line, x.col, x.len)).collect::<Vec<_>>(),
            [(5, 0, 4), (5, 7, 4), (5, 36, 12), (12, 2, 4)]
        );
        let out = crate::links::apply(text, &m.edits(&d.path().join("a.md"), text));
        assert_eq!(
            out,
            text.replace("\nPlan i plan,", "\n[[Plan]] i [[Plan|plan]],")
                .replace("Mapa Drogowa", "[[Plan|Mapa Drogowa]]")
                .replace("| plan |", "| [[Plan\\|plan]] |")
        );
        assert!(m.edits(&d.path().join("a.md"), &out).is_empty());
    }

    #[test]
    fn multiline_math_and_links_stay_intact() {
        let d = folder(&[("Plan.md", ""), ("C# basics.md", "")]);
        let m = Mentions::new(d.path(), &d.path().join("Plan.md"));
        let text = "$$\nx = Plan\n$$\n\n[opis\nPlan](a.md)\n\nPlan\n";
        let e = m.edits(&d.path().join("a.md"), text);
        assert_eq!(e.len(), 1, "{e:?}");
        assert_eq!(e[0].from, text.rfind("Plan").unwrap());
        let m = Mentions::new(d.path(), &d.path().join("C# basics.md"));
        assert!(
            m.edits(&d.path().join("a.md"), "C# basics i C# basics")
                .is_empty()
        );
    }

    #[test]
    fn huge_files_take_one_pass() {
        let n = 60_000;
        let text = "```\n```\n- [ ] Plan\n".repeat(n) + &"[[a]]".repeat(n);
        let d = folder(&[("Plan.md", ""), ("a.md", &text)]);
        let start = std::time::Instant::now();
        assert_eq!(crate::tasks::all(d.path()).len(), 5000);
        let m = Mentions::new(d.path(), &d.path().join("Plan.md"));
        assert_eq!(m.edits(&d.path().join("a.md"), &text).len(), n);
        graph(d.path());
        assert!(start.elapsed().as_secs() < 20, "{:?}", start.elapsed());
    }

    #[test]
    fn repeated_names_get_a_folder() {
        let d = folder(&[("x/Plan.md", ""), ("y/Plan.md", ""), ("a.md", "Plan")]);
        let m = Mentions::new(d.path(), &d.path().join("y/Plan.md"));
        assert_eq!(
            m.edits(&d.path().join("a.md"), "Plan")[0].insert,
            "[[y/Plan|Plan]]"
        );
    }
}
