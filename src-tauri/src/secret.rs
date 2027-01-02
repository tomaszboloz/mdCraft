//! Notatki zaszyfrowane hasłem: `Notatka.md.age` w otwartym formacie age, który odczytają też inne programy.

use crate::document::{self, Format, Loaded, SaveError};
use age::{DecryptError, scrypt, secrecy::SecretString};
use std::{
    fs,
    path::{Path, PathBuf},
};

/// Koszt zgadywania hasła, taki jak w programie `age`: około sekundy na jedną próbę.
const WORK: u8 = if cfg!(test) { 4 } else { 18 };
/// Plik od obcej osoby nie może zająć całej pamięci.
const MAX_WORK: u8 = 20;
const MIN_PASSWORD: usize = 8;

pub fn is_secret(p: &Path) -> bool {
    p.extension().is_some_and(|e| e.eq_ignore_ascii_case("age"))
}

pub fn encrypt(bytes: &[u8], password: &str) -> Result<Vec<u8>, String> {
    // Krótkie hasło z innego programu musi dalej działać, a puste nie może trafić tu przez pomyłkę.
    if password.is_empty() {
        return Err("weak".into());
    }
    let mut r = scrypt::Recipient::new(SecretString::from(password.to_owned()));
    r.set_work_factor(WORK);
    age::encrypt(&r, bytes).map_err(|e| e.to_string())
}

pub fn decrypt(bytes: &[u8], password: &str) -> Result<Vec<u8>, String> {
    let mut id = scrypt::Identity::new(SecretString::from(password.to_owned()));
    id.set_max_work_factor(MAX_WORK);
    age::decrypt(&id, bytes).map_err(|e| match e {
        DecryptError::DecryptionFailed
        | DecryptError::KeyDecryptionFailed
        | DecryptError::NoMatchingKeys => "password".into(),
        e => e.to_string(),
    })
}

pub fn load(path: &Path, password: &str) -> Result<Loaded, String> {
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    let meta = fs::metadata(path).map_err(|e| e.to_string())?;
    let (text, format) = document::decode(&decrypt(&bytes, password)?).ok_or("binary")?;
    Ok(Loaded {
        path: path.to_path_buf(),
        format,
        stamp: document::stamp(&meta, &bytes),
        readonly: meta.permissions().readonly(),
        text,
    })
}

pub fn save(
    path: &Path,
    text: &str,
    format: Format,
    known: Option<&str>,
    password: &str,
) -> Result<String, SaveError> {
    let bytes = encrypt(&document::encode(text, format)?, password).map_err(SaveError::Io)?;
    document::save_bytes(path, &bytes, known)
}

/// Zapisuje obok pliku jego zaszyfrowaną albo odszyfrowaną kopię. Oryginału nie rusza.
pub fn convert(path: &Path, password: &str) -> Result<PathBuf, String> {
    let meta = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    // Do kosza trafiłoby samo dowiązanie, a jawny plik by został.
    if meta.is_symlink() {
        return Err("symlink".into());
    }
    if meta.permissions().readonly() {
        return Err("readonly".into());
    }
    if !is_secret(path) && password.chars().count() < MIN_PASSWORD {
        return Err("weak".into());
    }
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    let (to, out) = if is_secret(path) {
        (path.with_extension(""), decrypt(&bytes, password)?)
    } else {
        let mut name = path.as_os_str().to_owned();
        name.push(".age");
        let out = encrypt(&bytes, password)?;
        // Oryginał trafi potem do kosza, więc kopia musi dać się otworzyć.
        if decrypt(&out, password)? != bytes {
            return Err("verify".into());
        }
        (PathBuf::from(name), out)
    };
    // Pusty plik z prawami oryginału: treść od początku widzi tylko ten, kto widział ją wcześniej.
    let f = fs::File::create_new(&to).map_err(|e| match e.kind() {
        std::io::ErrorKind::AlreadyExists => "exists".to_owned(),
        _ => e.to_string(),
    })?;
    let allowed = f.set_permissions(meta.permissions());
    // Windows nie podmieni pliku, który wciąż jest otwarty.
    drop(f);
    let done = allowed
        .map_err(|e| e.to_string())
        .and_then(|_| document::save_bytes(&to, &out, None).map_err(|e| e.code()))
        .and_then(|_| match fs::read(&to) {
            Ok(b) if b == out => Ok(()),
            _ => Err("verify".into()),
        });
    if let Err(e) = done {
        let _ = fs::remove_file(&to);
        return Err(e);
    }
    Ok(to)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::{DiskState, disk_state};

    /// Hasło o podanej długości, inne przy każdej długości.
    fn pass(n: usize) -> String {
        (0..n).map(|i| char::from(b'a' + (i + n) as u8)).collect()
    }

    #[test]
    fn note_survives_encryption_byte_for_byte() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("Żółw.md");
        fs::write(&p, b"\xEF\xBB\xBF# Tajne\r\n").unwrap();
        let s = convert(&p, &pass(12)).unwrap();
        assert_eq!(s, d.path().join("Żółw.md.age"));
        assert!(is_secret(&s) && !is_secret(&p));
        let raw = fs::read(&s).unwrap();
        assert!(raw.starts_with(b"age-encryption.org/v1"));
        assert!(!raw.windows(5).any(|w| w == b"Tajne"));
        assert_eq!(convert(&p, &pass(12)).unwrap_err(), "exists");
        assert_eq!(load(&s, &pass(10)).unwrap_err(), "password");
        let doc = load(&s, &pass(12)).unwrap();
        assert_eq!(doc.text, "# Tajne\n");
        let stamp = save(&s, "# Nowe\n", doc.format, Some(&doc.stamp), &pass(12)).unwrap();
        assert_eq!(disk_state(&s, &stamp), DiskState::Same);
        assert_eq!(
            save(&s, "x", doc.format, Some(&doc.stamp), &pass(12)),
            Err(SaveError::Conflict)
        );
        fs::remove_file(&p).unwrap();
        convert(&s, &pass(12)).unwrap();
        assert_eq!(fs::read(&p).unwrap(), b"\xEF\xBB\xBF# Nowe\r\n");
    }

    #[cfg(unix)]
    #[test]
    fn keeps_permissions_and_refuses_links() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.md");
        fs::write(&p, "a").unwrap();
        fs::set_permissions(&p, fs::Permissions::from_mode(0o600)).unwrap();
        let s = convert(&p, &pass(12)).unwrap();
        assert_eq!(
            fs::metadata(&s).unwrap().permissions().mode() & 0o777,
            0o600
        );
        let link = d.path().join("l.md");
        symlink(&p, &link).unwrap();
        assert_eq!(convert(&link, &pass(12)).unwrap_err(), "symlink");
    }

    #[test]
    fn refuses_short_passwords_and_broken_files() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.md");
        fs::write(&p, "a").unwrap();
        assert_eq!(convert(&p, &pass(7)).unwrap_err(), "weak");
        // Notatka z innego programu może mieć krótkie hasło i nadal daje się zapisać.
        assert!(encrypt(b"a", &pass(3)).is_ok() && encrypt(b"a", &pass(0)).is_err());
        let mut v = encrypt(b"abc", &pass(12)).unwrap();
        *v.last_mut().unwrap() ^= 1;
        assert!(decrypt(&v, &pass(12)).is_err());
        assert!(decrypt(b"# zwykly tekst", &pass(12)).is_err());
    }
}
