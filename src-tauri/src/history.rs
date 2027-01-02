//! Historia wersji: kopie zapisanych plików w folderze danych programu.

use serde::Serialize;
use std::{
    fs, io,
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const MAX_FILE: usize = 5_000_000;
const MAX_VERSIONS: usize = 100;
const MAX_AGE: Duration = Duration::from_secs(90 * 24 * 3600);
/// Częste zapisy automatyczne w tym czasie tworzą jedną wersję.
const MERGE: u64 = 5 * 60_000;

#[derive(Serialize)]
pub struct Version {
    pub id: String,
    pub time: u64,
    pub size: u64,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// FNV-1a: nazwa folderu musi być taka sama w każdej wersji programu.
fn folder(base: &Path, file: &Path) -> PathBuf {
    let name = file.to_string_lossy();
    // Na Windows `C:/a` i `C:\a` to ten sam plik.
    let name = if cfg!(windows) {
        name.replace('/', "\\").into()
    } else {
        name
    };
    let hash = name.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |h, b| {
        (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)
    });
    base.join(format!("{hash:016x}"))
}

/// Nazwa: `<czas>-<rodzaj>`, gdzie `d` to stan zastany na dysku, a `s` to własny zapis.
fn versions(dir: &Path) -> Vec<(u64, char, PathBuf)> {
    let mut v: Vec<_> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().into_string().ok()?;
            let (time, kind) = name.split_once('-')?;
            Some((time.parse().ok()?, kind.chars().next()?, e.path()))
        })
        .collect();
    v.sort();
    v
}

pub fn record(base: &Path, file: &Path, before: Option<&[u8]>, after: &[u8]) -> io::Result<()> {
    record_at(base, file, before, after, now())
}

fn record_at(
    base: &Path,
    file: &Path,
    before: Option<&[u8]>,
    after: &[u8],
    time: u64,
) -> io::Result<()> {
    if after.len() > MAX_FILE || before.is_some_and(|b| b.len() > MAX_FILE) {
        return Ok(());
    }
    let dir = folder(base, file);
    fs::create_dir_all(&dir)?;
    fs::write(dir.join("path"), file.to_string_lossy().as_bytes())?;
    let old = versions(&dir);
    let mut last = old.last().cloned();
    let known = last.as_ref().and_then(|l| fs::read(&l.2).ok());
    // Pierwszy zapis albo zmiana w innym programie: zachowaj to, co było na dysku.
    if let Some(b) = before
        && known.as_deref() != Some(b)
        && !b.is_empty()
    {
        let at = time.max(last.as_ref().map_or(0, |l| l.0 + 1));
        let p = dir.join(format!("{at}-d"));
        fs::write(&p, b)?;
        last = Some((at, 'd', p));
    }
    if before != Some(after) || last.is_none() {
        match &last {
            Some((t, 's', p)) if time.saturating_sub(*t) < MERGE => fs::write(p, after)?,
            _ => {
                let at = time.max(last.as_ref().map_or(0, |l| l.0 + 1));
                fs::write(dir.join(format!("{at}-s")), after)?;
            }
        }
    }
    let all = versions(&dir);
    let limit = time.saturating_sub(MAX_AGE.as_millis() as u64);
    let extra = all.len().saturating_sub(MAX_VERSIONS);
    for (i, (t, _, p)) in all.iter().enumerate() {
        if i < extra || (*t < limit && i + 1 < all.len()) {
            let _ = fs::remove_file(p);
        }
    }
    Ok(())
}

pub fn list(base: &Path, file: &Path) -> Vec<Version> {
    versions(&folder(base, file))
        .into_iter()
        .rev()
        .map(|(time, _, p)| Version {
            id: p.file_name().unwrap_or_default().to_string_lossy().into(),
            time,
            size: fs::metadata(&p).map_or(0, |m| m.len()),
        })
        .collect()
}

pub fn load(base: &Path, file: &Path, id: &str) -> Result<Vec<u8>, String> {
    if !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("id".into());
    }
    fs::read(folder(base, file).join(id)).map_err(|e| e.to_string())
}

/// Historia idzie za plikiem, także gdy zmienia się nazwa folderu nad nim.
pub fn moved(base: &Path, from: &Path, to: &Path) {
    for e in fs::read_dir(base).into_iter().flatten().flatten() {
        let Ok(old) = fs::read_to_string(e.path().join("path")) else {
            continue;
        };
        let Ok(rest) = Path::new(&old).strip_prefix(from) else {
            continue;
        };
        let new = if rest.as_os_str().is_empty() {
            to.to_path_buf()
        } else {
            to.join(rest)
        };
        let dir = folder(base, &new);
        if !dir.exists() && fs::rename(e.path(), &dir).is_ok() {
            let _ = fs::write(dir.join("path"), new.to_string_lossy().as_bytes());
        }
    }
}

/// Usuwa historię jednego pliku: po zaszyfrowaniu nie może zostać jego jawna kopia.
pub fn forget(base: &Path, file: &Path) -> io::Result<()> {
    match fs::remove_dir_all(folder(base, file)) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// Usuwa historię plików, do których nikt nie zaglądał od 90 dni.
pub fn clean(base: &Path) {
    let limit = now().saturating_sub(MAX_AGE.as_millis() as u64);
    for e in fs::read_dir(base).into_iter().flatten().flatten() {
        if versions(&e.path()).last().is_some_and(|v| v.0 < limit) {
            let _ = fs::remove_dir_all(e.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_versions_merges_autosave_and_follows_renames() {
        let d = tempfile::tempdir().unwrap();
        let (base, f) = (d.path(), Path::new("/w/n/a.md"));
        let save = |b: Option<&str>, a: &str, t| {
            record_at(base, f, b.map(str::as_bytes), a.as_bytes(), t).unwrap()
        };
        let texts = |p: &Path| -> Vec<String> {
            list(base, p)
                .iter()
                .map(|v| String::from_utf8(load(base, p, &v.id).unwrap()).unwrap())
                .collect()
        };
        let t = 1_000_000_000_000;
        save(Some("stary"), "a", t);
        save(Some("a"), "ab", t + 1000);
        assert_eq!(texts(f), ["ab", "stary"]);
        save(Some("ab"), "abc", t + MERGE + 5);
        save(Some("obcy"), "moje", t + MERGE + 10);
        assert_eq!(texts(f), ["moje", "obcy", "abc", "ab", "stary"]);
        moved(base, Path::new("/w/n"), Path::new("/w/m"));
        assert_eq!(texts(Path::new("/w/m/a.md")).len(), 5);
        assert!(texts(f).is_empty());
        assert!(load(base, f, "../x").is_err());
        for i in 1..150 {
            save(None, &i.to_string(), t + i * 2 * MERGE);
        }
        assert_eq!(texts(f).len(), MAX_VERSIONS);
        clean(base);
        assert!(texts(f).is_empty());
    }
}
