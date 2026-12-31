//! Stan plików w repozytorium. libgit2 nie uruchamia programów z konfiguracji repo,
//! więc obcy folder nie wykona w ten sposób kodu, inaczej niż polecenie `git status`.

use git2::{Repository, Status, StatusOptions};
use serde::Serialize;
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
};

#[derive(Serialize)]
pub struct GitStatus {
    pub branch: String,
    pub files: HashMap<PathBuf, &'static str>,
}

pub fn status(root: &Path) -> Option<GitStatus> {
    let repo = Repository::discover(root).ok()?;
    let work = fs::canonicalize(repo.workdir()?).ok()?;
    let real = fs::canonicalize(root).ok()?;
    let inside = real.strip_prefix(&work).ok()?.to_path_buf();
    let mut o = StatusOptions::new();
    o.include_untracked(true)
        .recurse_untracked_dirs(true)
        .disable_pathspec_match(true);
    if !inside.as_os_str().is_empty() {
        o.pathspec(&inside).ok()?;
    }
    let mut files = HashMap::new();
    for e in repo.statuses(Some(&mut o)).ok()?.iter() {
        let s = e.status();
        let kind = if s.is_conflicted() {
            "conflict"
        } else if s.intersects(Status::WT_NEW | Status::INDEX_NEW) {
            "new"
        } else if s.is_ignored() || s.is_empty() {
            continue;
        } else {
            "modified"
        };
        if let Ok(p) = std::str::from_utf8(e.path_bytes())
            && let Ok(rel) = Path::new(p).strip_prefix(&inside)
        {
            files.insert(root.join(rel), kind);
        }
    }
    let branch = repo.find_reference("HEAD").ok().and_then(|h| {
        let name = h.symbolic_target_bytes()?;
        Some(String::from_utf8_lossy(name.strip_prefix(b"refs/heads/")?).into_owned())
    });
    Some(GitStatus {
        branch: branch.unwrap_or_default(),
        files,
    })
}

/// Zapisuje w repozytorium wskazane pliki i nic poza nimi, nawet gdy coś innego czeka w poczekalni.
/// Błędy: `identity`, `signing`, `state`, `filter`, `empty` albo opis z libgit2.
pub fn commit(root: &Path, files: &[PathBuf], message: &str) -> Result<String, String> {
    let e = |e: git2::Error| e.message().to_owned();
    let repo = Repository::discover(root).map_err(e)?;
    if repo.state() != git2::RepositoryState::Clean {
        return Err("state".into());
    }
    let me = repo.signature().map_err(|_| "identity")?;
    // Nie umiemy podpisywać, a po cichu pominięty podpis byłby niespodzianką.
    if repo
        .config()
        .and_then(|c| c.get_bool("commit.gpgsign"))
        .unwrap_or(false)
    {
        return Err("signing".into());
    }
    let work = fs::canonicalize(repo.workdir().ok_or("state")?).map_err(|e| e.to_string())?;
    let real = fs::canonicalize(root).map_err(|e| e.to_string())?;
    let head = match repo.head() {
        Ok(h) => Some(h.peel_to_commit().map_err(e)?),
        Err(x) if x.code() == git2::ErrorCode::UnbornBranch => None,
        Err(x) => return Err(e(x)),
    };
    let mut index = repo.index().map_err(e)?;
    let mut only = git2::Index::new().map_err(e)?;
    if let Some(h) = &head {
        only.read_tree(&h.tree().map_err(e)?).map_err(e)?;
    }
    for f in files {
        let inside = f.strip_prefix(root).map_err(|_| "poza folderem")?;
        let full = real.join(inside);
        let rel = full.strip_prefix(&work).map_err(|_| "poza folderem")?;
        // Filtry takie jak Git LFS uruchamia tylko program git.
        let filter = repo.get_attr(rel, "filter", git2::AttrCheckFlags::default());
        if filter.ok().flatten().is_some() {
            return Err("filter".into());
        }
        if fs::symlink_metadata(&full).is_ok() {
            index.add_path(rel).map_err(e)?;
            let entry = index.get_path(rel, 0).ok_or("index")?;
            only.add(&entry).map_err(e)?;
        } else {
            index.remove_path(rel).map_err(e)?;
            only.remove_path(rel).map_err(e)?;
        }
    }
    let tree = only.write_tree_to(&repo).map_err(e)?;
    if head.as_ref().is_some_and(|h| h.tree_id() == tree) {
        return Err("empty".into());
    }
    let tree = repo.find_tree(tree).map_err(e)?;
    let parents: Vec<_> = head.iter().collect();
    let id = repo
        .commit(Some("HEAD"), &me, &me, message, &tree, &parents)
        .map_err(e)?;
    index.write().map_err(e)?;
    Ok(id.to_string()[..7].to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_new_and_modified_files() {
        let d = tempfile::tempdir().unwrap();
        assert!(status(d.path()).is_none());
        let repo = Repository::init(d.path()).unwrap();
        fs::create_dir(d.path().join("n")).unwrap();
        for f in ["n/a.md", "n/b.md", "c.md"] {
            fs::write(d.path().join(f), "x").unwrap();
        }
        let mut ix = repo.index().unwrap();
        ix.add_path(Path::new("n/a.md")).unwrap();
        ix.add_path(Path::new("n/b.md")).unwrap();
        let tree = repo.find_tree(ix.write_tree().unwrap()).unwrap();
        ix.write().unwrap();
        let me = git2::Signature::now("t", "t@example.com").unwrap();
        repo.commit(Some("HEAD"), &me, &me, "x", &tree, &[])
            .unwrap();
        fs::write(d.path().join("n/a.md"), "zmiana").unwrap();
        fs::write(d.path().join("n/ż.md"), "").unwrap();
        let s = status(&d.path().join("n")).unwrap();
        let want =
            [("a.md", "modified"), ("ż.md", "new")].map(|(f, k)| (d.path().join("n").join(f), k));
        assert_eq!(s.files, HashMap::from(want));
        assert!(!s.branch.is_empty());
    }

    #[test]
    fn commits_only_chosen_files() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        let repo = Repository::init(root).unwrap();
        let write = |f: &str, t: &str| fs::write(root.join(f), t).unwrap();
        fs::create_dir(root.join("n")).unwrap();
        write("n/a.md", "1");
        write("b.md", "1");
        let mut c = repo.config().unwrap();
        c.set_str("user.name", "").unwrap();
        assert_eq!(
            commit(root, &[root.join("b.md")], "x").unwrap_err(),
            "identity"
        );
        c.set_str("user.name", "T").unwrap();
        c.set_str("user.email", "t@example.com").unwrap();
        commit(&root.join("n"), &[root.join("n/a.md")], "pierwszy").unwrap();
        // b.md czeka w poczekalni, ale nikt go nie wybrał.
        let mut ix = repo.index().unwrap();
        ix.read(true).unwrap();
        ix.add_path(Path::new("b.md")).unwrap();
        ix.write().unwrap();
        fs::remove_file(root.join("n/a.md")).unwrap();
        write("ż.md", "2");
        commit(root, &[root.join("n/a.md"), root.join("ż.md")], "drugi").unwrap();
        let tree = repo.head().unwrap().peel_to_tree().unwrap();
        assert!(tree.get_path(Path::new("ż.md")).is_ok());
        assert_eq!(tree.len(), 1);
        let left = status(root).unwrap().files;
        assert_eq!(left, HashMap::from([(root.join("b.md"), "new")]));
        assert_eq!(
            commit(root, &[root.join("ż.md")], "x").unwrap_err(),
            "empty"
        );
        write(".gitattributes", "*.md filter=lfs\n");
        assert_eq!(
            commit(root, &[root.join("b.md")], "x").unwrap_err(),
            "filter"
        );
        c.set_bool("commit.gpgsign", true).unwrap();
        assert_eq!(
            commit(root, &[root.join("b.md")], "x").unwrap_err(),
            "signing"
        );
    }
}
