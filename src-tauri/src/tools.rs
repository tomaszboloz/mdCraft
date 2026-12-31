//! Uruchamianie programów użytkownika (Pandoc, Codex, Claude, Gemini) z limitem czasu i anulowaniem.

use std::{
    env, fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};

pub fn home() -> Option<PathBuf> {
    env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

/// Foldery z programami. Aplikacja uruchomiona z Docka dostaje krótki PATH, więc dokładamy typowe miejsca.
fn folders() -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = env::var_os("PATH")
        .map(|p| env::split_paths(&p).collect())
        .unwrap_or_default();
    if let Some(h) = home() {
        for d in [
            ".local/bin",
            ".claude/local",
            ".bun/bin",
            ".volta/bin",
            ".npm-global/bin",
            ".cargo/bin",
        ] {
            v.push(h.join(d));
        }
        let mut node: Vec<PathBuf> = fs::read_dir(h.join(".nvm/versions/node"))
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path().join("bin"))
            .collect();
        node.sort();
        v.extend(node.into_iter().rev());
    }
    if cfg!(windows) {
        for (var, sub) in [
            ("APPDATA", "npm"),
            ("LOCALAPPDATA", "Pandoc"),
            ("ProgramFiles", "Pandoc"),
            ("LOCALAPPDATA", "Microsoft/WinGet/Links"),
        ] {
            v.extend(env::var_os(var).map(|d| Path::new(&d).join(sub)));
        }
    } else {
        v.extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].map(PathBuf::from));
    }
    // Ścieżka względna w PATH pozwoliłaby podstawić program z otwartego folderu.
    v.retain(|d| d.is_absolute());
    let mut seen = std::collections::HashSet::new();
    v.retain(|d| seen.insert(d.clone()));
    v
}

#[cfg(unix)]
fn runnable(p: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    fs::metadata(p).is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}
#[cfg(not(unix))]
fn runnable(p: &Path) -> bool {
    p.is_file()
}

pub fn find(name: &str) -> Option<PathBuf> {
    let ext: &[&str] = if cfg!(windows) {
        &[".exe", ".cmd"]
    } else {
        &[""]
    };
    folders()
        .iter()
        .flat_map(|d| ext.iter().map(move |e| d.join(format!("{name}{e}"))))
        .find(|p| runnable(p))
}

/// Polecenie z czystym środowiskiem. Klucze API z terminala nie przechodzą dalej.
pub fn command(program: &Path) -> Command {
    let mut c = Command::new(program);
    c.env_clear();
    for k in [
        "HOME",
        "USER",
        "LOGNAME",
        "LANG",
        "TMPDIR",
        "XDG_CONFIG_HOME",
        "XDG_DATA_HOME",
        "XDG_CACHE_HOME",
        "XDG_RUNTIME_DIR",
        "DBUS_SESSION_BUS_ADDRESS",
        "SystemRoot",
        "windir",
        "ComSpec",
        "PATHEXT",
        "TEMP",
        "TMP",
        "USERPROFILE",
        "USERNAME",
        "APPDATA",
        "LOCALAPPDATA",
        "ProgramData",
        "ProgramFiles",
        "HOMEDRIVE",
        "HOMEPATH",
    ] {
        if let Some(v) = env::var_os(k) {
            c.env(k, v);
        }
    }
    let mut dirs = folders();
    if let Some(d) = program.parent() {
        dirs.insert(0, d.to_path_buf());
    }
    // Znak „:” w nazwie folderu psuje złączenie, wtedy zostaje sam folder programu.
    let path = env::join_paths(&dirs).or_else(|_| env::join_paths(dirs.first()));
    if let Ok(p) = path {
        c.env("PATH", p);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        c.process_group(0);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // bez okna konsoli
    }
    c
}

/// Zatrzymuje program razem z procesami, które uruchomił.
fn stop(child: &mut Child) {
    let id = child.id();
    let _ = if cfg!(windows) {
        Command::new("taskkill")
            .args(["/T", "/F", "/PID", &id.to_string()])
            .output()
    } else {
        Command::new("/bin/kill")
            .args(["-KILL", "--", &format!("-{id}")])
            .output()
    };
    let _ = child.kill();
    let _ = child.wait();
}

fn collect(mut r: impl Read + Send + 'static) -> mpsc::Receiver<Vec<u8>> {
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut v = Vec::new();
        let _ = r.read_to_end(&mut v);
        let _ = tx.send(v);
    });
    rx
}

pub struct Output {
    pub ok: bool,
    pub out: String,
    pub err: String,
}

pub fn run(
    mut cmd: Command,
    input: Vec<u8>,
    limit: Duration,
    cancel: &AtomicBool,
) -> Result<Output, String> {
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut stdin = child.stdin.take().expect("stdin");
    thread::spawn(move || stdin.write_all(&input));
    let out = collect(child.stdout.take().expect("stdout"));
    let err = collect(child.stderr.take().expect("stderr"));
    let start = Instant::now();
    let status = loop {
        if let Some(s) = child.try_wait().map_err(|e| e.to_string())? {
            break s;
        }
        if cancel.load(Ordering::Relaxed) || start.elapsed() > limit {
            stop(&mut child);
            return Err(if start.elapsed() > limit {
                "timeout"
            } else {
                "cancelled"
            }
            .into());
        }
        thread::sleep(Duration::from_millis(40));
    };
    // Proces w tle mógłby trzymać otwarte wyjście, więc nie czekamy bez końca.
    let text = |r: mpsc::Receiver<Vec<u8>>| {
        String::from_utf8_lossy(&r.recv_timeout(Duration::from_secs(5)).unwrap_or_default())
            .into_owned()
    };
    Ok(Output {
        ok: status.success(),
        out: text(out),
        err: text(err),
    })
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn sh(script: &str, limit: u64, cancel: bool) -> Result<Output, String> {
        let mut c = command(Path::new("/bin/sh"));
        c.args(["-c", script]);
        run(
            c,
            b"wej".to_vec(),
            Duration::from_millis(limit),
            &AtomicBool::new(cancel),
        )
    }

    #[test]
    fn runs_with_clean_environment_and_limits() {
        let o = sh(
            "cat; echo \"$HOME|$CARGO_MANIFEST_DIR\"; echo x >&2",
            5000,
            false,
        )
        .unwrap();
        assert!(o.ok && o.out.starts_with("wej/") && o.out.trim_end().ends_with('|'));
        assert_eq!(o.err, "x\n");
        assert!(!sh("exit 3", 5000, false).unwrap().ok);
        let t = Instant::now();
        assert_eq!(
            sh("sleep 20 & sleep 20", 300, false).err().unwrap(),
            "timeout"
        );
        assert_eq!(sh("sleep 20", 5000, true).err().unwrap(), "cancelled");
        assert!(t.elapsed() < Duration::from_secs(4));
        assert!(find("sh").is_some() && find("nie-ma-takiego").is_none());
    }
}
