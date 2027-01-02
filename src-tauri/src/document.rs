//! Odczyt i zapis dokumentów z zachowaniem kodowania, BOM i końców linii.

use encoding_rs::WINDOWS_1250;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    hash::{DefaultHasher, Hasher},
    io::{self, Write},
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Encoding {
    Utf8,
    Utf8Bom,
    Utf16le,
    Utf16be,
    Windows1250,
}

/// `Mixed` oznacza, że edytor dostaje znaki `\r` bez zmian i tak samo je oddaje.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Eol {
    Lf,
    Crlf,
    Mixed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Format {
    pub encoding: Encoding,
    pub eol: Eol,
}

#[derive(Debug, Serialize)]
pub struct Loaded {
    pub path: PathBuf,
    pub format: Format,
    pub stamp: String,
    pub readonly: bool,
    #[serde(skip)]
    pub text: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum SaveError {
    /// Plik na dysku zmienił się od ostatniego odczytu.
    Conflict,
    /// Tekst zawiera znaki spoza kodowania pliku.
    Unencodable,
    ReadOnly,
    Io(String),
}

impl From<io::Error> for SaveError {
    fn from(e: io::Error) -> Self {
        SaveError::Io(e.to_string())
    }
}

impl SaveError {
    pub fn code(&self) -> String {
        match self {
            SaveError::Conflict => "conflict".into(),
            SaveError::Unencodable => "unencodable".into(),
            SaveError::ReadOnly => "readonly".into(),
            SaveError::Io(m) => m.clone(),
        }
    }
}

fn decode_raw(bytes: &[u8]) -> Option<(String, Encoding)> {
    let utf16 = |b: &[u8], conv: fn([u8; 2]) -> u16| {
        if !b.len().is_multiple_of(2) {
            return None;
        }
        let units: Vec<u16> = b.as_chunks::<2>().0.iter().map(|c| conv(*c)).collect();
        String::from_utf16(&units).ok()
    };
    if let Some(rest) = bytes.strip_prefix(b"\xEF\xBB\xBF") {
        return std::str::from_utf8(rest)
            .ok()
            .map(|s| (s.to_owned(), Encoding::Utf8Bom));
    }
    if let Some(rest) = bytes.strip_prefix(b"\xFF\xFE") {
        return utf16(rest, u16::from_le_bytes).map(|s| (s, Encoding::Utf16le));
    }
    if let Some(rest) = bytes.strip_prefix(b"\xFE\xFF") {
        return utf16(rest, u16::from_be_bytes).map(|s| (s, Encoding::Utf16be));
    }
    if let Ok(s) = std::str::from_utf8(bytes) {
        return Some((s.to_owned(), Encoding::Utf8));
    }
    if bytes.contains(&0) {
        return None;
    }
    // Stare polskie pliki z Windows. Przyjmujemy je tylko, gdy zapis odtworzy te same bajty.
    let (text, bad) = WINDOWS_1250.decode_without_bom_handling(bytes);
    if bad || WINDOWS_1250.encode(&text).0.as_ref() != bytes {
        return None;
    }
    Some((text.into_owned(), Encoding::Windows1250))
}

fn split_eol(text: String) -> (String, Eol) {
    let b = text.as_bytes();
    let (mut crlf, mut lf, mut cr) = (0usize, 0usize, 0usize);
    for (i, c) in b.iter().enumerate() {
        match c {
            b'\n' if i > 0 && b[i - 1] == b'\r' => crlf += 1,
            b'\n' => lf += 1,
            b'\r' if b.get(i + 1) != Some(&b'\n') => cr += 1,
            _ => {}
        }
    }
    match (crlf, lf, cr) {
        (0, _, 0) => (text, Eol::Lf),
        (_, 0, 0) => (text.replace("\r\n", "\n"), Eol::Crlf),
        _ => (text, Eol::Mixed),
    }
}

pub fn decode(bytes: &[u8]) -> Option<(String, Format)> {
    let (text, encoding) = decode_raw(bytes)?;
    let (text, eol) = split_eol(text);
    Some((text, Format { encoding, eol }))
}

pub fn encode(text: &str, format: Format) -> Result<Vec<u8>, SaveError> {
    let owned;
    let text = if format.eol == Eol::Crlf {
        owned = text.replace("\r\n", "\n").replace('\n', "\r\n");
        &owned
    } else {
        text
    };
    let with_bom = |bom: &[u8], body: &mut dyn Iterator<Item = u8>| {
        let mut v = bom.to_vec();
        v.extend(body);
        v
    };
    Ok(match format.encoding {
        Encoding::Utf8 => text.as_bytes().to_vec(),
        Encoding::Utf8Bom => with_bom(b"\xEF\xBB\xBF", &mut text.bytes()),
        Encoding::Utf16le => with_bom(
            b"\xFF\xFE",
            &mut text.encode_utf16().flat_map(u16::to_le_bytes),
        ),
        Encoding::Utf16be => with_bom(
            b"\xFE\xFF",
            &mut text.encode_utf16().flat_map(u16::to_be_bytes),
        ),
        Encoding::Windows1250 => {
            let (bytes, _, bad) = WINDOWS_1250.encode(text);
            if bad {
                return Err(SaveError::Unencodable);
            }
            bytes.into_owned()
        }
    })
}

fn quick_stamp(meta: &fs::Metadata) -> String {
    let nanos = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_nanos());
    format!("{nanos}-{}", meta.len())
}

fn digest(bytes: &[u8]) -> u64 {
    let mut h = DefaultHasher::new();
    h.write(bytes);
    h.finish()
}

pub fn stamp(meta: &fs::Metadata, bytes: &[u8]) -> String {
    format!("{}-{:x}", quick_stamp(meta), digest(bytes))
}

pub fn load(path: &Path) -> Result<Loaded, String> {
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    let meta = fs::metadata(path).map_err(|e| e.to_string())?;
    let (text, format) = decode(&bytes).ok_or("binary")?;
    Ok(Loaded {
        path: path.to_path_buf(),
        format,
        stamp: stamp(&meta, &bytes),
        readonly: meta.permissions().readonly(),
        text,
    })
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum DiskState {
    Same,
    Changed,
    Missing,
}

pub fn disk_state(path: &Path, known: &str) -> DiskState {
    let Ok(meta) = fs::metadata(path) else {
        return DiskState::Missing;
    };
    let Some((quick, hash)) = known.rsplit_once('-') else {
        return DiskState::Changed;
    };
    if quick == quick_stamp(&meta) {
        return DiskState::Same;
    }
    // Sam czas modyfikacji to za mało: synchronizacja często dotyka pliku bez zmiany treści.
    match fs::read(path) {
        Ok(b) if format!("{:x}", digest(&b)) == hash => DiskState::Same,
        Ok(_) => DiskState::Changed,
        Err(_) => DiskState::Missing,
    }
}

/// Zapisuje przez plik tymczasowy i podmianę, więc przerwany zapis nie uszkodzi oryginału.
pub fn save(
    path: &Path,
    text: &str,
    format: Format,
    known: Option<&str>,
) -> Result<String, SaveError> {
    // Konflikt jest ważniejszy niż kodowanie, więc o nim program pyta najpierw.
    refuse_changed(path, known)?;
    save_bytes(path, &encode(text, format)?, known)
}

fn refuse_changed(path: &Path, known: Option<&str>) -> Result<(), SaveError> {
    match known {
        Some(k) if disk_state(path, k) == DiskState::Changed => Err(SaveError::Conflict),
        _ => Ok(()),
    }
}

pub fn save_bytes(path: &Path, bytes: &[u8], known: Option<&str>) -> Result<String, SaveError> {
    refuse_changed(path, known)?;
    // Dowiązanie symboliczne ma pozostać dowiązaniem.
    let target = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let old = fs::metadata(&target).ok();
    if old.as_ref().is_some_and(|m| m.permissions().readonly()) {
        return Err(SaveError::ReadOnly);
    }
    let dir = target
        .parent()
        .ok_or_else(|| SaveError::Io("brak katalogu".into()))?;
    match tempfile::Builder::new()
        .prefix(".mdcraft-")
        .tempfile_in(dir)
    {
        Ok(mut tmp) => {
            tmp.write_all(bytes)?;
            match &old {
                Some(m) => tmp.as_file().set_permissions(m.permissions())?,
                None => default_permissions(tmp.as_file())?,
            }
            tmp.as_file().sync_all()?;
            tmp.persist(&target).map_err(|e| SaveError::from(e.error))?;
        }
        // Katalog bez prawa zapisu, ale sam plik może być zapisywalny.
        Err(_) if old.is_some() => fs::write(&target, bytes)?,
        Err(e) => return Err(e.into()),
    }
    Ok(stamp(&fs::metadata(&target)?, bytes))
}

#[cfg(unix)]
fn default_permissions(f: &fs::File) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    f.set_permissions(fs::Permissions::from_mode(0o644))
}

#[cfg(not(unix))]
fn default_permissions(_: &fs::File) -> io::Result<()> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn roundtrip(bytes: &[u8]) -> Format {
        let (text, format) = decode(bytes).expect("decode");
        assert_eq!(encode(&text, format).unwrap(), bytes);
        format
    }

    #[test]
    fn bytes_survive_open_and_save() {
        assert_eq!(roundtrip("# Zażółć\n\n\n- a\n".as_bytes()).eol, Eol::Lf);
        assert_eq!(roundtrip(b"a\r\nb\r\n").eol, Eol::Crlf);
        assert_eq!(roundtrip(b"a\r\nb\nc\rd").eol, Eol::Mixed);
        assert_eq!(roundtrip(b"\xEF\xBB\xBFa\n").encoding, Encoding::Utf8Bom);
        assert_eq!(
            roundtrip(b"\xFF\xFEa\0\r\0\n\0").encoding,
            Encoding::Utf16le
        );
        assert_eq!(roundtrip(b"\xFE\xFF\0a\0\n").encoding, Encoding::Utf16be);
        assert_eq!(
            roundtrip(b"za\xBF\xF3\xB3\xE6").encoding,
            Encoding::Windows1250
        );
        roundtrip(b"");
    }

    /// Losowe bajty: cokolwiek uda się otworzyć, musi zapisać się identycznie.
    #[test]
    fn random_bytes_never_change() {
        let mut x = 0x9E37_79B9_7F4A_7C15u64;
        let mut next = || {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            x
        };
        let alphabet = b"\r\n\r\nab#\xEF\xBB\xBF\xFF\xFE\0\xC5\xBC\xB3\x81";
        let mut opened = 0;
        for _ in 0..200_000 {
            let n = (next() % 12) as usize;
            let bytes: Vec<u8> = (0..n)
                .map(|_| alphabet[next() as usize % alphabet.len()])
                .collect();
            if let Some((text, format)) = decode(&bytes) {
                opened += 1;
                assert_eq!(encode(&text, format).unwrap(), bytes, "{bytes:?}");
            }
        }
        assert!(opened > 10_000);
    }

    #[test]
    fn rejects_binary_and_unencodable() {
        assert!(decode(b"\x89PNG\0\0\xFF").is_none());
        let f = Format {
            encoding: Encoding::Windows1250,
            eol: Eol::Lf,
        };
        assert_eq!(encode("日本", f), Err(SaveError::Unencodable));
    }

    #[test]
    fn detects_external_change_but_not_touch() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.md");
        fs::write(&p, "raz").unwrap();
        let doc = load(&p).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(15));
        fs::write(&p, "raz").unwrap();
        assert_eq!(disk_state(&p, &doc.stamp), DiskState::Same);
        fs::write(&p, "dwa").unwrap();
        assert_eq!(
            save(&p, "x", doc.format, Some(&doc.stamp)),
            Err(SaveError::Conflict)
        );
        assert_eq!(fs::read_to_string(&p).unwrap(), "dwa");
        save(&p, "x", doc.format, None).unwrap();
        assert_eq!(fs::read_to_string(&p).unwrap(), "x");
        fs::remove_file(&p).unwrap();
        assert_eq!(disk_state(&p, &doc.stamp), DiskState::Missing);
    }

    #[cfg(unix)]
    #[test]
    fn keeps_symlink_mode_and_readonly() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let d = tempfile::tempdir().unwrap();
        let (p, l) = (d.path().join("a.md"), d.path().join("l.md"));
        fs::write(&p, "1").unwrap();
        fs::set_permissions(&p, fs::Permissions::from_mode(0o640)).unwrap();
        symlink(&p, &l).unwrap();
        let doc = load(&l).unwrap();
        save(&l, "2", doc.format, Some(&doc.stamp)).unwrap();
        assert!(fs::symlink_metadata(&l).unwrap().is_symlink());
        assert_eq!(fs::read_to_string(&p).unwrap(), "2");
        assert_eq!(
            fs::metadata(&p).unwrap().permissions().mode() & 0o777,
            0o640
        );
        fs::set_permissions(&p, fs::Permissions::from_mode(0o440)).unwrap();
        assert_eq!(save(&p, "3", doc.format, None), Err(SaveError::ReadOnly));
        assert_eq!(
            fs::read_dir(d.path()).unwrap().count(),
            2,
            "brak plików tymczasowych"
        );
    }
}
