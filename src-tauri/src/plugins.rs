//! Wtyczki JavaScript. Silnik nie ma dostępu do plików, sieci ani okna programu:
//! wtyczka dostaje tekst i oddaje tekst.

use rquickjs::{CatchResultExt, Context, Runtime};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::Path,
    time::{Duration, Instant},
};

const TIME: Duration = Duration::from_secs(3);
const MEMORY: usize = 128 << 20;

const HOST: &str = r#"
globalThis.__p = null;
globalThis.plugin = (p) => { __p = p; };
globalThis.__list = (lang) => {
  if (!__p || !Array.isArray(__p.commands)) throw new Error("plugin({ name, commands }) ?");
  const name = (n, d) => String((n && typeof n === "object" ? n[lang] ?? Object.values(n)[0] : n) ?? d);
  return JSON.stringify({ name: name(__p.name, "?"), commands: __p.commands.map((c, i) => ({ id: String(c.id ?? i), name: name(c.name, c.id ?? i) })) });
};
globalThis.__run = (id, input) => {
  const c = __p.commands.find((c, i) => String(c.id ?? i) === id);
  const r = c.run(JSON.parse(input));
  if (typeof r !== "string") throw new Error("run() → string");
  return r;
};
"#;

#[derive(Debug, Serialize, Deserialize)]
pub struct Command {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub struct Plugin {
    #[serde(default)]
    pub file: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub commands: Vec<Command>,
    #[serde(default)]
    pub error: String,
}

fn call(code: &str, func: &str, args: &[&str]) -> Result<String, String> {
    let rt = Runtime::new().map_err(|e| e.to_string())?;
    rt.set_memory_limit(MEMORY);
    let start = Instant::now();
    rt.set_interrupt_handler(Some(Box::new(move || start.elapsed() > TIME)));
    let cx = Context::full(&rt).map_err(|e| e.to_string())?;
    cx.with(|c| {
        let run = || -> rquickjs::Result<String> {
            c.eval::<(), _>(HOST)?;
            c.eval::<(), _>(code)?;
            let f: rquickjs::Function = c.globals().get(func)?;
            match args {
                [a] => f.call((*a,)),
                [a, b] => f.call((*a, *b)),
                _ => unreachable!(),
            }
        };
        run().catch(&c).map_err(|e| {
            if start.elapsed() > TIME {
                "timeout".into()
            } else {
                e.to_string().lines().next().unwrap_or("").to_owned()
            }
        })
    })
}

fn read(dir: &Path, file: &str) -> Result<String, String> {
    if file.contains(['/', '\\']) || !file.ends_with(".js") {
        return Err("zła nazwa".into());
    }
    fs::read_to_string(dir.join(file)).map_err(|e| e.to_string())
}

pub fn list(dir: &Path, lang: &str) -> Vec<Plugin> {
    let mut files: Vec<String> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| n.ends_with(".js") && !n.starts_with('.'))
        .collect();
    files.sort();
    files
        .into_iter()
        .map(|file| {
            let p = read(dir, &file)
                .and_then(|code| call(&code, "__list", &[lang]))
                .and_then(|j| serde_json::from_str::<Plugin>(&j).map_err(|e| e.to_string()));
            match p {
                Ok(p) => Plugin { file, ..p },
                Err(error) => Plugin {
                    file,
                    error,
                    ..Default::default()
                },
            }
        })
        .collect()
}

pub fn run(dir: &Path, file: &str, id: &str, input: &str) -> Result<String, String> {
    call(&read(dir, file)?, "__run", &[id, input])
}

pub const EXAMPLE: &str = include_str!("../../docs/wtyczka-przyklad.js");

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(code: &str) -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        fs::write(d.path().join("w.js"), code).unwrap();
        d
    }

    #[test]
    fn example_plugin_works() {
        let d = dir(EXAMPLE);
        let l = list(d.path(), "pl");
        assert_eq!(l[0].error, "");
        assert!(l[0].commands.len() > 1);
        let out = run(d.path(), "w.js", "sort", r#"{"text":"żaba\nćma\nala"}"#).unwrap();
        assert_eq!(out, "ala\nćma\nżaba");
    }

    #[test]
    fn plugins_are_sealed_off_and_limited() {
        let probe = r#"plugin({name:"x",commands:[{id:"a",name:"a",run:()=>["fetch","XMLHttpRequest","WebSocket","require","process","std","os","window","document","setTimeout","importScripts","Deno","__TAURI_INTERNALS__"].filter(n=>n in globalThis).join()}]})"#;
        assert_eq!(run(dir(probe).path(), "w.js", "a", "{}").unwrap(), "");
        let one = |body: &str| {
            let d = dir(&format!(
                "plugin({{name:'x',commands:[{{id:'a',name:'a',run(){{{body}}}}}]}})"
            ));
            run(d.path(), "w.js", "a", "{}")
        };
        assert_eq!(one("for(;;);"), Err("timeout".into()));
        assert_eq!(
            one("return '('+/^(a+)+$/.test('a'.repeat(40)+'b')"),
            Err("timeout".into())
        );
        assert!(one("let a='x';for(;;)a+=a+a;").is_err());
        assert!(one("const f=()=>f();f()").is_err());
        assert!(one("return 1").is_err());
        assert!(one("import('./w.js');return 'ok'").is_ok_and(|s| s == "ok"));
        assert!(run(dir(probe).path(), "../w.js", "a", "{}").is_err());
        assert!(!list(dir("???").path(), "pl")[0].error.is_empty());
    }
}
