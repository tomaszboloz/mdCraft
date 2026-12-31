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
}
