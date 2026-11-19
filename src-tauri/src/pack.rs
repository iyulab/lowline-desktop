//! A sample pack in a folder outside the vault, read for the page to show before anything is
//! brought in. The folder is picked and read here, in the shell, so the page never names a path
//! outside the vault; the page gets the files' text and the names they have inside the pack.

use serde::Serialize;
use std::fs;
use std::path::Path;

/// What a pack can hold: `pack.json`, and Markdown files at the top of the folder or in its
/// `templates/` and `records/` folders. Nothing deeper is read.
const FOLDERS: [&str; 2] = ["templates", "records"];
/// A file larger than this is not a template or a record a person wrote; it is left unread.
const LARGEST_FILE: u64 = 2 * 1024 * 1024;
/// The most files a pack is read with — beyond that the rest are counted as unread.
const MOST_FILES: usize = 20_000;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PackFolder {
    /// The folder's own name — the pack's title when `pack.json` gives none.
    pub name: String,
    /// The pack's files by their `/`-separated paths inside the folder.
    pub files: Vec<PackFolderFile>,
    /// Files a pack could hold that were not read: too large, not text, or past the most files.
    pub unread: usize,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PackFolderFile {
    pub path: String,
    pub source: String,
}

/// Reads the pack in `folder`. A folder with no Markdown file reads as a pack with no files — the
/// page says what a pack is.
pub fn read_pack_folder(folder: &Path) -> std::io::Result<PackFolder> {
    let name = folder
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let mut candidates = Vec::new();
    collect(folder, "", &mut candidates)?;
    for sub in FOLDERS {
        let dir = folder.join(sub);
        if dir.is_dir() {
            collect(&dir, sub, &mut candidates)?;
        }
    }
    candidates.sort();
    let mut files = Vec::new();
    let mut unread = 0;
    for (path, full) in candidates {
        if files.len() == MOST_FILES {
            unread += 1;
            continue;
        }
        let small = fs::metadata(&full).is_ok_and(|m| m.len() <= LARGEST_FILE);
        match small.then(|| fs::read_to_string(&full)) {
            Some(Ok(source)) => files.push(PackFolderFile { path, source }),
            _ => unread += 1,
        }
    }
    Ok(PackFolder {
        name,
        files,
        unread,
    })
}

/// The files of `dir` (not its folders) a pack can hold, as (path inside the pack, full path).
fn collect(
    dir: &Path,
    prefix: &str,
    into: &mut Vec<(String, std::path::PathBuf)>,
) -> std::io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        if !entry.file_type()?.is_file() {
            continue;
        }
        let file = entry.file_name().to_string_lossy().into_owned();
        let wanted = file.ends_with(".md") || (prefix.is_empty() && file == "pack.json");
        if !wanted || file.starts_with('.') {
            continue;
        }
        let path = if prefix.is_empty() {
            file
        } else {
            format!("{prefix}/{file}")
        };
        into.push((path, entry.path()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(files: &[(&str, &[u8])]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for (path, content) in files {
            let full = dir.path().join(path);
            fs::create_dir_all(full.parent().unwrap()).unwrap();
            fs::write(full, content).unwrap();
        }
        dir
    }

    fn paths(pack: &PackFolder) -> Vec<&str> {
        pack.files.iter().map(|f| f.path.as_str()).collect()
    }

    #[test]
    fn reads_pack_json_and_markdown_at_the_top_and_in_the_two_folders() {
        let dir = folder(&[
            ("pack.json", b"{}"),
            ("templates/a.fd.md", b"a"),
            ("records/r1.md", b"r"),
            ("loose.md", b"l"),
            ("notes.txt", b"n"),
            ("other/deep.md", b"d"),
            ("records/more/deeper.md", b"d"),
            (".hidden.md", b"h"),
        ]);
        let pack = read_pack_folder(dir.path()).unwrap();
        assert_eq!(
            paths(&pack),
            [
                "loose.md",
                "pack.json",
                "records/r1.md",
                "templates/a.fd.md"
            ]
        );
        assert_eq!(pack.unread, 0);
    }

    #[test]
    fn an_empty_folder_reads_as_a_pack_with_no_files() {
        let dir = folder(&[("photo.jpg", b"x")]);
        let pack = read_pack_folder(dir.path()).unwrap();
        assert!(pack.files.is_empty());
        assert_eq!(pack.unread, 0);
        assert!(!pack.name.is_empty());
    }

    #[test]
    fn a_file_that_is_not_text_or_too_large_is_counted_unread() {
        let large = vec![b'a'; (LARGEST_FILE + 1) as usize];
        let dir = folder(&[
            ("templates/a.fd.md", b"a"),
            ("records/bad.md", &[0xff, 0xfe, 0xfd]),
            ("records/large.md", &large),
        ]);
        let pack = read_pack_folder(dir.path()).unwrap();
        assert_eq!(paths(&pack), ["templates/a.fd.md"]);
        assert_eq!(pack.unread, 2);
    }
}
