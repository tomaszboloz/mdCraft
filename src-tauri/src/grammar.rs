//! Sprawdzanie tekstu przez LanguageTool działający na tym komputerze.
//! Adres jest stały, więc tekst nie może trafić na zewnątrz.

use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Debug, Serialize, Deserialize)]
pub struct Problem {
    pub message: String,
    pub offset: usize,
    pub length: usize,
    #[serde(default)]
    pub replacements: Vec<Replacement>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Replacement {
    pub value: String,
}

#[derive(Deserialize)]
struct Answer {
    matches: Vec<Problem>,
}

/// `data` to tekst z oznaczonymi znacznikami Markdown w formacie LanguageTool.
pub fn check(port: u16, language: &str, data: &str) -> Result<Vec<Problem>, String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(2)))
        .timeout_global(Some(Duration::from_secs(60)))
        .proxy(None)
        .max_redirects(0)
        .build()
        .into();
    let mut form = vec![("language", language), ("data", data)];
    if language == "auto" {
        form.push(("preferredVariants", "en-US,de-DE,pt-BR"));
    }
    let mut r = agent
        .post(format!("http://127.0.0.1:{port}/v2/check"))
        .send_form(form)
        .map_err(|e| match e {
            ureq::Error::StatusCode(c) => format!("LanguageTool: {c}"),
            _ => "offline".to_owned(),
        })?;
    let mut a: Answer = r.body_mut().read_json().map_err(|e| e.to_string())?;
    for m in &mut a.matches {
        m.replacements.truncate(5);
    }
    Ok(a.matches)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_missing_server() {
        let free = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        assert_eq!(check(free, "pl-PL", "{}").unwrap_err(), "offline");
    }

    /// Wymaga LanguageTool na porcie 8081: cargo test -- --ignored
    #[test]
    #[ignore]
    fn talks_to_real_server() {
        let data =
            r#"{"annotation":[{"markup":"**"},{"text":"Wziąść"},{"markup":"**"},{"text":" to."}]}"#;
        let p = check(8081, "pl-PL", data).unwrap();
        assert_eq!((p[0].offset, p[0].length), (2, 6));
        assert!(p[0].replacements.iter().any(|r| r.value == "Wziąć"));
        let long = "To jest zupełnie zwykły polski tekst, który nie zawiera błędów. ".repeat(5);
        assert!(
            check(
                8081,
                "auto",
                &format!(r#"{{"annotation":[{{"text":"{long}"}}]}}"#)
            )
            .is_ok()
        );
    }
}
