//! The weekly counts a person agreed to send: written here as events `diagnostics.json` declares, and
//! nothing else — every field is a number under a cap or one of a few words of the app's own. No line
//! names the installation, the vault or the person.

use std::collections::BTreeMap;
use std::io;
use std::path::Path;

use serde::Deserialize;
use tauri_kit_diagnostics::{tidy, Events, Recorded, Segment, Value, MAX_COUNT, MAX_STREAM_BYTES};

use crate::report;

/// One event as the page counted it. Untrusted: what `diagnostics.json` does not declare is not written.
#[derive(Debug, Deserialize)]
pub struct CountEvent {
    name: String,
    fields: BTreeMap<String, Field>,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum Field {
    Count(u64),
    Word(String),
}

/// The most events of one name written at once: more than any vault's weeks come to.
const MOST: usize = 2_000;

/// The last week written to be sent, by its Monday, as `marker` holds it.
pub fn sent_through(marker: &Path) -> io::Result<Option<String>> {
    match std::fs::read_to_string(marker) {
        Ok(week) => Ok(Some(week.trim().to_string()).filter(|w| is_day(w))),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// Appends `events` to the stream in `dir`, and `through` to `marker` first: a write cut short leaves a
/// week out, never counted twice.
pub fn record(dir: &Path, marker: &Path, events: &[CountEvent], through: &str) -> io::Result<()> {
    if !is_day(through) {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "not a day"));
    }
    if let Some(kept) = marker.parent() {
        std::fs::create_dir_all(kept)?;
    }
    tauri_kit_fs::write_atomic(marker, through.as_bytes())?;
    if events.is_empty() {
        return Ok(());
    }
    std::fs::create_dir_all(dir)?;
    tidy(dir, MAX_STREAM_BYTES)?;
    let segment = Segment::open(dir)?;
    let registry = report::registry();
    let version = env!("CARGO_PKG_VERSION");
    let out =
        Events::without_session(version, registry.clone(), segment.file())?.max_per_event(MOST);
    for event in events {
        let Ok(name) = registry.event(&event.name) else {
            continue;
        };
        let fields: Vec<(&str, Value)> = event
            .fields
            .iter()
            .map(|(field, value)| {
                let value = match value {
                    // A count past the cap says the cap: the exact number of a very busy week is not needed.
                    Field::Count(n) => Value::Count((*n).min(MAX_COUNT)),
                    Field::Word(word) => Value::Choice(word.clone()),
                };
                (field.as_str(), value)
            })
            .collect();
        let _: Recorded = out.record(&name, &fields)?;
    }
    Ok(())
}

/// `YYYY-MM-DD`, by its shape.
fn is_day(written: &str) -> bool {
    written.len() == 10
        && written.bytes().enumerate().all(|(i, b)| match i {
            4 | 7 => b == b'-',
            _ => b.is_ascii_digit(),
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn events(json: serde_json::Value) -> Vec<CountEvent> {
        serde_json::from_value(json).unwrap()
    }

    fn written(dir: &Path) -> String {
        tauri_kit_diagnostics::segments(dir)
            .unwrap()
            .iter()
            .map(|s| std::fs::read_to_string(&s.file).unwrap_or_default())
            .collect()
    }

    #[test]
    fn what_the_page_counts_is_declared_and_written() {
        let dir = tempfile::tempdir().unwrap();
        let (stream, marker) = (dir.path().join("counts"), dir.path().join("sent/v.week"));
        assert_eq!(sent_through(&marker).unwrap(), None);
        // The page's own events (`usage-counts.test.ts` writes them), so the two never part.
        let page = include_str!("../../src/__tests__/count-events.json");
        let counted = events(serde_json::from_str(page).unwrap());
        let count = counted.len();
        record(&stream, &marker, &counted, "2026-11-30").unwrap();
        assert_eq!(
            sent_through(&marker).unwrap().as_deref(),
            Some("2026-11-30")
        );
        let lines = written(&stream);
        assert_eq!(lines.lines().count(), count);
        assert!(!lines.contains("kit.events.dropped"), "{lines}");
        assert!(!lines.contains("install"), "{lines}");
    }

    #[test]
    fn nothing_undeclared_is_written_whatever_the_page_asks() {
        let dir = tempfile::tempdir().unwrap();
        let (stream, marker) = (dir.path().join("counts"), dir.path().join("v.week"));
        let of = |extra: serde_json::Value| {
            let mut fields = serde_json::json!({ "weeks_ago": 1, "form": 1, "field": 1, "decided": 5000, "accepted": 1, "source": "key" });
            fields
                .as_object_mut()
                .unwrap()
                .extend(extra.as_object().unwrap().clone());
            serde_json::json!({ "name": "suggestions.by_source", "fields": fields })
        };
        let asked = serde_json::json!([
            of(serde_json::json!({})),
            of(serde_json::json!({ "source": "김영희" })),
            of(serde_json::json!({ "template": "면담 기록" })),
            { "name": "문서/비밀.md", "fields": {} },
        ]);
        record(&stream, &marker, &events(asked), "2026-11-30").unwrap();
        let lines = written(&stream);
        assert!(lines.contains("\"decided\":1000"), "{lines}");
        for secret in ["김영희", "면담", "비밀"] {
            assert!(!lines.contains(secret), "{lines}");
        }
        assert!(record(&stream, &marker, &[], "someone's day").is_err());
    }
}
