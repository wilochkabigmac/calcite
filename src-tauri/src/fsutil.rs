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
