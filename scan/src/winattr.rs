//! Windows file attributes and process priority. Everything here compiles on every platform; the Windows-only
//! parts are no-ops elsewhere so the scanner (and its tests) build the same on Linux and macOS.

use std::fs::Metadata;

const FILE_ATTRIBUTE_OFFLINE: u32 = 0x0000_1000;
const FILE_ATTRIBUTE_RECALL_ON_OPEN: u32 = 0x0004_0000;
const FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS: u32 = 0x0040_0000;

/// A file whose content is not on this drive (cloud placeholder, offline storage): it takes no space here.
pub fn is_cloud_only(attrs: u32) -> bool {
    attrs & (FILE_ATTRIBUTE_OFFLINE | FILE_ATTRIBUTE_RECALL_ON_OPEN | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS) != 0
}

/// `dwFileAttributes` on Windows, 0 elsewhere.
pub fn attributes(md: &Metadata) -> u32 {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        md.file_attributes()
    }
    #[cfg(not(windows))]
    {
        let _ = md;
        0
    }
}

/// Puts the whole process in Windows "background" mode: lower CPU, I/O and memory priority, so a long scan does
/// not make the machine feel frozen. Returns false when the call failed (the scan simply runs at normal priority).
pub fn enter_background_mode() -> bool {
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::Threading::{GetCurrentProcess, SetPriorityClass, PROCESS_MODE_BACKGROUND_BEGIN};
        // SAFETY: GetCurrentProcess returns a pseudo handle that is always valid; SetPriorityClass only reads it.
        unsafe { SetPriorityClass(GetCurrentProcess(), PROCESS_MODE_BACKGROUND_BEGIN) != 0 }
    }
    #[cfg(not(windows))]
    {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recall_and_offline_bits_mean_cloud_only() {
        assert!(is_cloud_only(0x0040_0000));
        assert!(is_cloud_only(0x0004_0000 | 0x20));
        assert!(is_cloud_only(0x1000));
        assert!(!is_cloud_only(0x20)); // archive
        assert!(!is_cloud_only(0x400)); // reparse point alone (e.g. a pinned OneDrive file)
        assert!(!is_cloud_only(0));
    }
}
