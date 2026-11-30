use std::fs;
use std::io::Write;
use std::path::Path;

use crate::error::AppResult;

/// Atomic write per PLAN.md ground rule 5: write `<file>.tmp` next to the
/// target, then rename over it. A crash mid-write never corrupts the original.
pub fn atomic_write(path: &Path, contents: &str) -> AppResult<()> {
    atomic_write_bytes(path, contents.as_bytes())
}

/// Binary variant (attachment assets are arbitrary bytes).
pub fn atomic_write_bytes(path: &Path, contents: &[u8]) -> AppResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("tmp");
    let mut file = fs::File::create(&tmp)?;
    file.write_all(contents)?;
    file.sync_all()?;
    drop(file);
    fs::rename(&tmp, path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    // kill -9 mid-save must never corrupt the target: the write goes to a
    // .tmp sibling and a single rename publishes it (PLAN.md Step 8).
    #[test]
    fn success_replaces_and_leaves_no_tmp() {
        let dir = std::env::temp_dir().join(format!("calcite-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("project.json");
        atomic_write(&file, "{\"v\":1}").unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "{\"v\":1}");
        atomic_write(&file, "{\"v\":2}").unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "{\"v\":2}");
        // A second save must atomically replace (no leftover tmp, no dupes).
        assert!(!dir.join("project.tmp").exists());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn failed_tmp_write_leaves_original_intact() {
        let dir = std::env::temp_dir().join(format!("calcite-test-f-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("sheet.json");
        atomic_write(&file, "original").unwrap();
        // Occupy the tmp path with a directory: File::create(tmp) fails,
        // mirroring a crash (or disk-full) before the rename.
        let tmp = file.with_extension("tmp");
        fs::create_dir_all(&tmp).unwrap();
        assert!(atomic_write(&file, "new").is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "original");
        fs::remove_dir_all(&dir).unwrap();
    }
}
