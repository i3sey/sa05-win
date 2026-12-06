use std::path::Path;

use crate::models::{AutoStartMode, AutoStartStatus};

pub const AUTOSTART_ARG: &str = "--autostart";
pub const MINIMIZED_ARG: &str = "--minimized";

#[cfg(windows)]
const RUN_KEY_PATH: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
#[cfg(windows)]
const STARTUP_APPROVED_RUN_KEY_PATH: &str =
    "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run";
#[cfg(windows)]
const VALUE_NAME: &str = "SA05";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LaunchFlags {
    pub autostart: bool,
    pub minimized: bool,
}

/// Extracts `--autostart` and `--minimized` flags from process CLI arguments.
pub fn parse_launch_flags<I, S>(args: I) -> LaunchFlags
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut autostart = false;
    let mut minimized = false;
    for arg in args {
        match arg.as_ref() {
            AUTOSTART_ARG => autostart = true,
            MINIMIZED_ARG => minimized = true,
            _ => {}
        }
    }
    LaunchFlags {
        autostart,
        minimized,
    }
}

/// Formats the Windows Run registry command string for the requested autostart mode.
pub fn build_autostart_command(exe_path: &Path, mode: AutoStartMode) -> Option<String> {
    let exe = exe_path.to_string_lossy();
    match mode {
        AutoStartMode::Off => None,
        AutoStartMode::Normal => Some(format!("\"{exe}\" {AUTOSTART_ARG}")),
        AutoStartMode::Minimized => Some(format!("\"{exe}\" {AUTOSTART_ARG} {MINIMIZED_ARG}")),
    }
}

/// Checks Windows `StartupApproved\Run` binary value to see if Task Manager disabled the entry.
/// Windows uses 0x02 (or even values) for enabled and 0x03 (or odd values) for disabled.
pub fn is_startup_approved_disabled(raw_bytes: &[u8]) -> bool {
    raw_bytes.first().is_some_and(|&flag| flag != 0x02 && flag % 2 == 1)
}

#[cfg(windows)]
fn current_exe_path() -> Result<std::path::PathBuf, String> {
    std::env::current_exe().map_err(|e| format!("Не удалось определить путь к приложению: {e}"))
}

#[cfg(windows)]
fn clear_startup_approved_block() {
    use winreg::enums::*;
    use winreg::RegKey;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    if let Ok(key) = hkcu.open_subkey_with_flags(STARTUP_APPROVED_RUN_KEY_PATH, KEY_WRITE) {
        let _ = key.delete_value(VALUE_NAME);
    }
}

#[cfg(windows)]
fn read_run_value() -> Option<String> {
    use winreg::enums::*;
    use winreg::RegKey;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let key = hkcu
        .open_subkey_with_flags(RUN_KEY_PATH, KEY_READ)
        .ok()?;
    key.get_value::<String, _>(VALUE_NAME).ok()
}

#[cfg(windows)]
fn read_startup_approved_disabled() -> bool {
    use winreg::enums::*;
    use winreg::RegKey;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let Ok(key) = hkcu.open_subkey_with_flags(STARTUP_APPROVED_RUN_KEY_PATH, KEY_READ) else {
        return false;
    };
    let Ok(val) = key.get_raw_value(VALUE_NAME) else {
        return false;
    };
    is_startup_approved_disabled(&val.bytes)
}

/// Applies the requested autostart mode to the Windows `HKCU\...\Run` registry key.
/// When enabling, clears any prior Task Manager `StartupApproved\Run` disable flag so
/// explicit user selection in SA05 Settings always takes effect.
pub fn apply_autostart(mode: AutoStartMode) -> Result<(), String> {
    #[cfg(windows)]
    {
        use winreg::enums::*;
        use winreg::RegKey;

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let (run_key, _) = hkcu
            .create_subkey_with_flags(RUN_KEY_PATH, KEY_WRITE)
            .map_err(|e| format!("Не удалось открыть ключ автозапуска в реестре: {e}"))?;

        match mode {
            AutoStartMode::Off => {
                match run_key.delete_value(VALUE_NAME) {
                    Ok(()) => {}
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(e) => {
                        return Err(format!("Не удалось удалить запись автозапуска: {e}"));
                    }
                }
                clear_startup_approved_block();
            }
            AutoStartMode::Normal | AutoStartMode::Minimized => {
                let exe = current_exe_path()?;
                let cmd = build_autostart_command(&exe, mode)
                    .ok_or_else(|| "Не удалось сформировать команду автозапуска".to_string())?;
                run_key
                    .set_value(VALUE_NAME, &cmd)
                    .map_err(|e| format!("Не удалось записать автозапуск в реестр: {e}"))?;
                clear_startup_approved_block();
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = mode;
    }
    Ok(())
}

/// Passively updates the `Run` entry if autostart is enabled and the executable path or flags
/// are missing or out-of-date (e.g. after updating/moving the app), without altering
/// Windows Task Manager's `StartupApproved` state.
pub fn sync_if_enabled(mode: AutoStartMode) -> Result<(), String> {
    if mode == AutoStartMode::Off {
        return Ok(());
    }
    #[cfg(windows)]
    {
        use winreg::enums::*;
        use winreg::RegKey;

        let exe = current_exe_path()?;
        let Some(expected_cmd) = build_autostart_command(&exe, mode) else {
            return Ok(());
        };
        let existing = read_run_value();
        if existing.as_deref() == Some(expected_cmd.as_str()) {
            return Ok(());
        }
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let (run_key, _) = hkcu
            .create_subkey_with_flags(RUN_KEY_PATH, KEY_WRITE)
            .map_err(|e| format!("Не удалось обновить ключ автозапуска: {e}"))?;
        run_key
            .set_value(VALUE_NAME, &expected_cmd)
            .map_err(|e| format!("Не удалось синхронизировать автозапуск: {e}"))?;
    }
    Ok(())
}

/// Inspects current Windows Registry autostart status for diagnostics in Settings UI.
pub fn get_autostart_status(mode: AutoStartMode) -> AutoStartStatus {
    #[cfg(windows)]
    {
        let existing = read_run_value();
        let expected = current_exe_path()
            .ok()
            .and_then(|exe| build_autostart_command(&exe, mode));
        let registry_configured = existing.is_some();
        let registry_matches_current_exe = match (&existing, &expected) {
            (Some(cur), Some(exp)) => cur == exp,
            (None, None) => true,
            _ => false,
        };
        let disabled_by_windows = registry_configured && read_startup_approved_disabled();
        AutoStartStatus {
            mode,
            registry_configured,
            registry_matches_current_exe,
            disabled_by_windows,
            command: existing,
        }
    }
    #[cfg(not(windows))]
    {
        AutoStartStatus {
            mode,
            registry_configured: false,
            registry_matches_current_exe: mode == AutoStartMode::Off,
            disabled_by_windows: false,
            command: None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn builds_expected_autostart_commands() {
        let exe = PathBuf::from(r"C:\Program Files\SA05\SA05.exe");
        assert_eq!(build_autostart_command(&exe, AutoStartMode::Off), None);
        assert_eq!(
            build_autostart_command(&exe, AutoStartMode::Normal).as_deref(),
            Some(r#""C:\Program Files\SA05\SA05.exe" --autostart"#)
        );
        assert_eq!(
            build_autostart_command(&exe, AutoStartMode::Minimized).as_deref(),
            Some(r#""C:\Program Files\SA05\SA05.exe" --autostart --minimized"#)
        );
    }

    #[test]
    fn parses_launch_flags_correctly() {
        assert_eq!(
            parse_launch_flags(["SA05.exe"]),
            LaunchFlags {
                autostart: false,
                minimized: false
            }
        );
        assert_eq!(
            parse_launch_flags(["SA05.exe", "--autostart"]),
            LaunchFlags {
                autostart: true,
                minimized: false
            }
        );
        assert_eq!(
            parse_launch_flags(["SA05.exe", "--autostart", "--minimized"]),
            LaunchFlags {
                autostart: true,
                minimized: true
            }
        );
    }

    #[test]
    fn detects_windows_startup_approved_disabled_bytes() {
        assert!(!is_startup_approved_disabled(&[]));
        assert!(!is_startup_approved_disabled(&[0x02, 0, 0, 0]));
        assert!(is_startup_approved_disabled(&[0x03, 0, 0, 0]));
        assert!(is_startup_approved_disabled(&[0x01, 0, 0, 0]));
    }
}
