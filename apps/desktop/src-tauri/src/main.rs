// Sticial Studio desktop app.
//
// Shows the static export of apps/web (built with `npm run build:desktop`) and provides the
// native pieces the browser version gets from its API server or from Web Serial:
//   projects_load / projects_save   projects.json in the app data folder
//   ensure_arduino_core             installs the Arduino AVR tools on first use (offline from the
//                                   bundled download cache when present)
//   compile_sketch                  arduino-cli compile -> .hex
//   esp32_flash                     writes an ESP32 program with the tools pack's esptool
//   avr_flash                       writes an Uno/Nano program with avrdude (installed with the
//                                   Arduino AVR tools, what the Arduino IDE runs)
//   uf2_drives / uf2_install        a Pico in install mode, and copying MicroPython onto it
//   usb_boards_without_driver       boards Windows has no driver for (no COM port)
//   arduino_cli_json                arduino-cli lib list/search/install/uninstall
//   update_check / update_install   new versions from GitHub Releases (tauri-plugin-updater;
//                                   endpoint and public key in tauri.conf.json)
//   serial_*                        native serial ports behind navigator.serial
//                                   (serial_close_all frees ports a reloaded page forgot)
//                                   (apps/web/src/lib/desktop/desktopSerial.ts)
// The web side of each command lives in apps/web/src/lib/desktop/.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::path::BaseDirectory;
use tauri::{AppHandle, Emitter, Manager, State};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

/// Run arduino-cli without flashing a console window.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

// ---------------------------------------------------------------------------------------------
// arduino-cli
// ---------------------------------------------------------------------------------------------

#[derive(Serialize)]
struct CliOutput {
    code: i32,
    stdout: String,
    stderr: String,
}

fn to_args(list: &[&str]) -> Vec<String> {
    list.iter().map(|value| value.to_string()).collect()
}

/// Resource paths come back in Windows' extended form (`\\?\C:\...`). arduino-cli does not see
/// that as the same kind of path as `C:\...`: when a learner also has a library of the same name
/// in Documents\Arduino\libraries (LiquidCrystal_I2C, say), it builds both copies into one folder
/// and the link fails with "multiple definition of ...". Hand it the plain `C:\...` form.
fn plain_path(path: PathBuf) -> PathBuf {
    let plain = {
        let text = path.to_string_lossy();
        if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
            Some(PathBuf::from(format!(r"\\{rest}")))
        } else {
            text.strip_prefix(r"\\?\")
                .filter(|rest| rest.as_bytes().get(1) == Some(&b':'))
                .map(PathBuf::from)
        }
    };
    plain.unwrap_or(path)
}

fn cli_path(app: &AppHandle) -> Result<PathBuf, String> {
    let path = app
        .path()
        .resolve("bin/arduino-cli.exe", BaseDirectory::Resource)
        .map(plain_path)
        .map_err(|error| error.to_string())?;
    if path.exists() {
        Ok(path)
    } else {
        Err(format!("arduino-cli was not found at {}", path.display()))
    }
}

/// Download cache bundled with the installer (Arduino AVR core and tools), so the first
/// compile works without internet. Built by .github/workflows/desktop-app.yml.
fn arduino_staging_dir(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .resolve("arduino-staging", BaseDirectory::Resource)
        .ok()
        .map(plain_path)
        .filter(|path| path.exists())
}

/// Arduino libraries bundled with the installer (the ones the blocks use: displays, sensors,
/// NeoPixels...), passed to compiles with --libraries. Built by .github/workflows/desktop-app.yml.
fn arduino_libraries_dir(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .resolve("arduino-libraries", BaseDirectory::Resource)
        .ok()
        .map(plain_path)
        .filter(|path| path.exists())
}

/// The app's own Arduino data folder (boards platforms and their indexes). Kept apart from the
/// shared Arduino15 folder: the Arduino IDE often fills that with ESP32, RP2040 and other
/// platforms (gigabytes), and arduino-cli loads every installed platform on each compile, which
/// made a compile take ~20 s instead of ~4 s. Libraries still use the usual sketchbook folder.
fn arduino_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|error| error.to_string())?
        .join("arduino");
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir)
}

/// Where Espressif publishes its ESP32 Arduino core (arduino-cli's "additional URL").
const ESP32_PACKAGE_INDEX: &str = "https://espressif.github.io/arduino-esp32/package_esp32_index.json";

fn run_cli(app: &AppHandle, args: &[String]) -> Result<CliOutput, String> {
    run_cli_in(app, args, None)
}

/// `esp32_data` runs arduino-cli on the ESP32 tools pack's folder (see ensure_esp32_tools_blocking)
/// instead of the app's own Arduino folder, with downloads (small helper tools, if any are missing)
/// going next to it rather than into the installer's read-only cache.
fn run_cli_in(app: &AppHandle, args: &[String], esp32_data: Option<&Path>) -> Result<CliOutput, String> {
    let mut command = Command::new(cli_path(app)?);
    command.args(args);
    command.env("ARDUINO_BOARD_MANAGER_ADDITIONAL_URLS", ESP32_PACKAGE_INDEX);
    match esp32_data {
        Some(folder) => {
            command.env("ARDUINO_DIRECTORIES_DATA", folder);
            command.env("ARDUINO_DIRECTORIES_DOWNLOADS", folder.join("downloads"));
        }
        None => {
            command.env("ARDUINO_DIRECTORIES_DATA", arduino_data_dir(app)?);
            if let Some(staging) = arduino_staging_dir(app) {
                command.env("ARDUINO_DIRECTORIES_DOWNLOADS", staging);
            }
        }
    }
    #[cfg(windows)]
    {
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let output = command
        .output()
        .map_err(|error| format!("Could not run arduino-cli: {error}"))?;
    Ok(CliOutput {
        code: output.status.code().unwrap_or(-1),
        stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
    })
}

/// Library manager commands only; the web side cannot run anything else through this.
#[tauri::command]
async fn arduino_cli_json(app: AppHandle, args: Vec<String>) -> Result<CliOutput, String> {
    let first = args.first().map(String::as_str);
    let second = args.get(1).map(String::as_str);
    let allowed = first == Some("lib") && matches!(second, Some("list" | "search" | "install" | "uninstall"));
    if !allowed {
        return Err("This arduino-cli command is not allowed from the app.".into());
    }
    tauri::async_runtime::spawn_blocking(move || run_cli(&app, &args))
        .await
        .map_err(|error| error.to_string())?
}

fn core_installed(app: &AppHandle, core: &str) -> Result<bool, String> {
    let output = run_cli(app, &to_args(&["core", "list", "--json"]))?;
    Ok(output.code == 0 && output.stdout.contains(&format!("\"{core}\"")))
}

/// arduino-cli needs package_index.json before it can install from the bundled cache.
fn seed_package_index(app: &AppHandle, staging: &Path) -> Result<(), String> {
    let data_dir = arduino_data_dir(app)?;
    for name in ["package_index.json", "package_index.json.sig"] {
        let source = staging.join(name);
        let target = data_dir.join(name);
        if source.exists() && !target.exists() {
            fs::copy(&source, &target).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

/// The ESP32 C++ tools pack: only what a plain ESP32 build needs (the Xtensa compiler, the ESP32
/// libraries, esptool), about 1.6 GB unpacked instead of the full core's 6 GB, as one download
/// (about 550 MB). Built and published once per core version by .github/workflows/desktop-app.yml
/// (keep the version in step with ESP32_CORE_VERSION there).
const ESP32_TOOLS_VERSION: &str = "3.3.12";
/// Download plus unpacked tools, with some room to spare.
const ESP32_TOOLS_SPACE_NEEDED: u64 = 2_600_000_000;

fn esp32_tools_url() -> String {
    format!(
        "https://github.com/nanayawsticial/edtech-ide/releases/download/esp32-tools-{v}/esp32-tools-{v}.tar.gz",
        v = ESP32_TOOLS_VERSION
    )
}

/// Where the ESP32 tools pack is unpacked: `esp32-<version>` in the tools folder the learner chose.
fn esp32_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(tools_dir(app)?.join(format!("esp32-{ESP32_TOOLS_VERSION}")))
}

fn esp32_tools_installed(app: &AppHandle) -> Result<bool, String> {
    Ok(esp32_data_dir(app)?.join(".installed").exists())
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ToolsProgress {
    /// "download" or "unpack".
    phase: String,
    done: u64,
    total: u64,
}

/// Runs a Windows tool (curl.exe, tar.exe: both built into Windows 10 and 11) without a console window.
fn quiet_command(program: &str) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// The pack's size, from the server (0 if it does not say): shown as download progress.
fn esp32_tools_size() -> u64 {
    let output = quiet_command("curl.exe")
        .args(["--silent", "--head", "--location", "--fail", &esp32_tools_url()])
        .output();
    let Ok(output) = output else { return 0 };
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(|line| {
            let (name, value) = line.split_once(':')?;
            if name.trim().eq_ignore_ascii_case("content-length") {
                value.trim().parse::<u64>().ok()
            } else {
                None
            }
        })
        .last()
        .unwrap_or(0)
}

/// Downloads the ESP32 tools pack and unpacks it into the tools folder, the first time an ESP32
/// sketch is compiled. One file instead of arduino-cli's many, and only the plain-ESP32 parts.
/// Progress goes to the web side as "esp32-tools-progress" events.
fn ensure_esp32_tools_blocking(app: &AppHandle) -> Result<String, String> {
    if esp32_tools_installed(app)? {
        return Ok(String::new());
    }

    let tools = tools_dir(app)?;
    fs::create_dir_all(&tools).map_err(|error| format!("Could not use the tools folder {}: {error}", tools.display()))?;
    if let Ok(free) = fs2::available_space(&tools) {
        if free < ESP32_TOOLS_SPACE_NEEDED {
            return Err(format!(
                "The ESP32 tools need about 2.6 GB of free space, but {} has only {:.1} GB free. \
                 Choose a folder on a drive with more space in Preferences (ESP32 tools folder), or free up space.",
                tools.display(),
                free as f64 / 1e9
            ));
        }
    }

    // Download (curl.exe, with retries), reporting progress from the file's size.
    let download = tools.join(format!("esp32-tools-{ESP32_TOOLS_VERSION}.tar.gz.part"));
    let _ = fs::remove_file(&download);
    let total = esp32_tools_size();
    let mut child = quiet_command("curl.exe")
        .args(["--location", "--fail", "--silent", "--show-error", "--retry", "3", "--output"])
        .arg(&download)
        .arg(esp32_tools_url())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|error| format!("Could not start the download: {error}"))?;
    loop {
        if let Some(status) = child.try_wait().map_err(|error| error.to_string())? {
            if !status.success() {
                let mut message = String::new();
                if let Some(mut stderr) = child.stderr.take() {
                    let _ = stderr.read_to_string(&mut message);
                }
                let _ = fs::remove_file(&download);
                return Err(format!(
                    "Could not download the ESP32 tools. Check the internet connection and try again. {}",
                    message.trim()
                ));
            }
            break;
        }
        let done = fs::metadata(&download).map(|meta| meta.len()).unwrap_or(0);
        let _ = app.emit("esp32-tools-progress", ToolsProgress { phase: "download".into(), done, total });
        std::thread::sleep(Duration::from_millis(1000));
    }

    // Unpack into a fresh folder, then move it into place: a half-unpacked pack is never used.
    let _ = app.emit("esp32-tools-progress", ToolsProgress { phase: "unpack".into(), done: 0, total: 0 });
    let target = esp32_data_dir(app)?;
    let partial = tools.join(format!("esp32-{ESP32_TOOLS_VERSION}.partial"));
    let _ = fs::remove_dir_all(&partial);
    fs::create_dir_all(&partial).map_err(|error| error.to_string())?;
    let unpacked = quiet_command("tar.exe")
        .arg("-xzf")
        .arg(&download)
        .arg("-C")
        .arg(&partial)
        .output()
        .map_err(|error| format!("Could not unpack the ESP32 tools: {error}"))?;
    if !unpacked.status.success() {
        let _ = fs::remove_dir_all(&partial);
        let _ = fs::remove_file(&download);
        return Err(format!(
            "Could not unpack the ESP32 tools (the download may be incomplete: try again). {}",
            String::from_utf8_lossy(&unpacked.stderr).trim()
        ));
    }
    let _ = fs::remove_dir_all(&target);
    fs::rename(&partial, &target).map_err(|error| format!("Could not move the ESP32 tools into place: {error}"))?;
    fs::write(target.join(".installed"), ESP32_TOOLS_VERSION).map_err(|error| error.to_string())?;
    let _ = fs::remove_file(&download);
    Ok(format!(
        "Installed the ESP32 tools in {} (first ESP32 compile only).",
        target.display()
    ))
}

// --- Tools folder (chosen in Preferences) ------------------------------------------------------

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AppSettings {
    tools_dir: Option<String>,
}

fn settings_file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|error| error.to_string())?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir.join("settings.json"))
}

fn read_settings(app: &AppHandle) -> AppSettings {
    settings_file(app)
        .ok()
        .and_then(|file| fs::read_to_string(file).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn default_tools_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|error| error.to_string())?
        .join("tools"))
}

/// Where large board tools (the ESP32 tools pack) go: chosen in Preferences, so they can live on a
/// drive with space (G:\ rather than a full C:\).
fn tools_dir(app: &AppHandle) -> Result<PathBuf, String> {
    match read_settings(app).tools_dir {
        Some(folder) if !folder.trim().is_empty() => Ok(PathBuf::from(folder)),
        _ => default_tools_dir(app),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ToolsFolderInfo {
    path: String,
    default_path: String,
    free_bytes: Option<u64>,
    esp32_installed: bool,
    space_needed: u64,
}

fn tools_folder_info(app: &AppHandle) -> Result<ToolsFolderInfo, String> {
    let path = tools_dir(app)?;
    // The folder may not exist yet: measure the nearest folder that does.
    let mut probe = path.clone();
    while !probe.exists() {
        match probe.parent() {
            Some(parent) => probe = parent.to_path_buf(),
            None => break,
        }
    }
    Ok(ToolsFolderInfo {
        path: path.to_string_lossy().into_owned(),
        default_path: default_tools_dir(app)?.to_string_lossy().into_owned(),
        free_bytes: fs2::available_space(&probe).ok(),
        esp32_installed: esp32_tools_installed(app)?,
        space_needed: ESP32_TOOLS_SPACE_NEEDED,
    })
}

#[tauri::command]
fn tools_folder_get(app: AppHandle) -> Result<ToolsFolderInfo, String> {
    tools_folder_info(&app)
}

/// Sets the tools folder (an empty path goes back to the default). Tools already installed in the
/// old folder stay there; the next ESP32 compile installs them in the new one.
#[tauri::command]
fn tools_folder_set(app: AppHandle, path: String) -> Result<ToolsFolderInfo, String> {
    let trimmed = path.trim().to_string();
    if !trimmed.is_empty() {
        let folder = PathBuf::from(&trimmed);
        if !folder.is_absolute() {
            return Err("Give a full folder path, for example G:\\SticialStudio\\tools.".into());
        }
        fs::create_dir_all(&folder).map_err(|error| format!("Could not create {trimmed}: {error}"))?;
        let probe = folder.join(".sticial-write-test");
        fs::write(&probe, b"ok").map_err(|error| format!("Sticial Studio cannot write to {trimmed}: {error}"))?;
        let _ = fs::remove_file(&probe);
    }
    let settings = AppSettings { tools_dir: if trimmed.is_empty() { None } else { Some(trimmed) } };
    let text = serde_json::to_string_pretty(&settings).map_err(|error| error.to_string())?;
    fs::write(settings_file(&app)?, text).map_err(|error| error.to_string())?;
    tools_folder_info(&app)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DriveSpace {
    path: String,
    free_bytes: u64,
}

/// Drive roots on this computer's own disks and USB drives ("C:\", "I:\"). Network drives, CD
/// drives and letters with nothing behind them are left out: asking an offline network drive
/// anything can take half a minute, which froze the app while it looked for a Pico.
fn local_drive_roots() -> Vec<String> {
    #[cfg(windows)]
    {
        #[link(name = "kernel32")]
        extern "system" {
            fn GetLogicalDrives() -> u32;
            fn GetDriveTypeW(root_path_name: *const u16) -> u32;
        }
        const DRIVE_REMOVABLE: u32 = 2;
        const DRIVE_FIXED: u32 = 3;
        // SAFETY: plain Win32 calls; the path is a NUL-terminated UTF-16 string that outlives the call.
        let mask = unsafe { GetLogicalDrives() };
        (2..26u32)
            .filter(|bit| mask & (1 << bit) != 0)
            .map(|bit| format!("{}:\\", (b'A' + bit as u8) as char))
            .filter(|root| {
                let wide: Vec<u16> = root.encode_utf16().chain(std::iter::once(0)).collect();
                let kind = unsafe { GetDriveTypeW(wide.as_ptr()) };
                kind == DRIVE_REMOVABLE || kind == DRIVE_FIXED
            })
            .collect()
    }
    #[cfg(not(windows))]
    {
        Vec::new()
    }
}

/// The computer's drives and their free space, so Preferences can suggest one with room.
#[tauri::command(async)]
fn drives_list() -> Vec<DriveSpace> {
    local_drive_roots()
        .into_iter()
        .filter_map(|root| {
            let free = fs2::available_space(Path::new(&root)).ok()?;
            Some(DriveSpace { path: root, free_bytes: free })
        })
        .collect()
}

/// This app's version (shown in the status bar and Preferences).
#[tauri::command]
fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

/// One tools install at a time (two Verify clicks would otherwise start two installs).
static CORE_INSTALL_LOCK: Mutex<()> = Mutex::new(());

fn ensure_core_blocking(app: &AppHandle, core: &str) -> Result<String, String> {
    let _installing = CORE_INSTALL_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if core == "esp32:esp32" {
        return ensure_esp32_tools_blocking(app);
    }
    if core_installed(app, core)? {
        return Ok(String::new());
    }

    let staging = arduino_staging_dir(app);
    let mut spec = core.to_string();
    match &staging {
        Some(staging) => {
            seed_package_index(app, staging)?;
            if let Ok(version) = fs::read_to_string(staging.join("avr-core-version.txt")) {
                if !version.trim().is_empty() {
                    spec = format!("{core}@{}", version.trim());
                }
            }
        }
        None => {
            run_cli(app, &to_args(&["core", "update-index"]))?;
        }
    }

    let installed = run_cli(app, &to_args(&["core", "install", spec.as_str()]))?;
    if installed.code != 0 {
        // The bundled cache did not work (or is missing): try once more online.
        let _ = run_cli(app, &to_args(&["core", "update-index"]));
        let retry = run_cli(app, &to_args(&["core", "install", core]))?;
        if retry.code != 0 {
            return Err(format!(
                "Could not install the Arduino tools ({core}). {}",
                retry.stderr.trim()
            ));
        }
    }
    Ok("Installed the Arduino tools on this computer (first run only).".into())
}

#[tauri::command]
async fn ensure_arduino_core(app: AppHandle, core: String) -> Result<String, String> {
    if core != "arduino:avr" && core != "esp32:esp32" {
        return Err(format!("Unsupported Arduino core: {core}"));
    }
    tauri::async_runtime::spawn_blocking(move || ensure_core_blocking(&app, &core))
        .await
        .map_err(|error| error.to_string())?
}

#[derive(Deserialize)]
struct SketchFile {
    path: String,
    content: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CompileOutcome {
    success: bool,
    stdout: String,
    stderr: String,
    hex: Option<String>,
    /// ESP32: the whole flash image (bootloader, partitions, program) for address 0, as hex.
    bin_hex: Option<String>,
    sketch_file: String,
}

/// An ESP32 build's merged flash image with the erased (0xFF) padding at the end cut off, as hex:
/// arduino-cli pads it to the full 4 MB, but only the first few hundred KB hold anything.
fn read_esp_flash_image_hex(path: &Path) -> Option<String> {
    let image = fs::read(path).ok()?;
    let mut end = image.len();
    while end > 0 && image[end - 1] == 0xff {
        end -= 1;
    }
    end = ((end + 3) / 4 * 4).min(image.len());
    let mut hex = String::with_capacity(end * 2);
    for byte in &image[..end] {
        hex.push_str(&format!("{byte:02x}"));
    }
    Some(hex)
}

/// A relative path inside the sketch folder, or None for absolute paths and `..`.
fn safe_relative_path(raw: &str) -> Option<PathBuf> {
    let normalized = raw.replace('\\', "/");
    if normalized.starts_with('/') || normalized.contains(':') {
        return None;
    }
    let mut path = PathBuf::new();
    for segment in normalized.split('/') {
        let segment = segment.trim();
        if segment.is_empty() {
            continue;
        }
        if segment == "." || segment == ".." {
            return None;
        }
        path.push(segment);
    }
    if path.as_os_str().is_empty() {
        None
    } else {
        Some(path)
    }
}

fn compile_blocking(
    app: &AppHandle,
    fqbn: &str,
    primary: &str,
    files: &[SketchFile],
) -> Result<CompileOutcome, String> {
    let is_esp32 = fqbn.starts_with("esp32:esp32:");
    if !fqbn.starts_with("arduino:avr:") && !is_esp32 {
        return Err(format!("Unsupported board: {fqbn}"));
    }

    // One compile at a time: they share the board's folders below.
    let _compiling = COMPILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());

    // The same sketch and build folders every time for a board, so arduino-cli reuses what it
    // built before (core, libraries, unchanged files). The sketch folder is emptied first so
    // files from the last compile cannot leak in; the build folder is kept.
    let name = "sketch";
    let board_dir = std::env::temp_dir()
        .join("sticial-studio")
        .join(fqbn.replace(|c: char| !c.is_ascii_alphanumeric(), "-"));
    let sketch_dir = board_dir.join(name);
    let build_dir = board_dir.join("build");
    let sketch_file = sketch_dir.join(format!("{name}.ino"));

    let outcome = (|| -> Result<CompileOutcome, String> {
        let _ = fs::remove_dir_all(&sketch_dir);
        fs::create_dir_all(&sketch_dir).map_err(|error| error.to_string())?;
        fs::write(&sketch_file, primary).map_err(|error| error.to_string())?;
        for file in files {
            if let Some(relative) = safe_relative_path(&file.path) {
                let destination = sketch_dir.join(relative);
                if let Some(parent) = destination.parent() {
                    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
                }
                fs::write(&destination, &file.content).map_err(|error| error.to_string())?;
            }
        }

        let mut args = vec![
            "compile".to_string(),
            "--fqbn".to_string(),
            fqbn.to_string(),
            "--build-path".to_string(),
            build_dir.to_string_lossy().into_owned(),
        ];
        if let Some(libraries) = arduino_libraries_dir(app) {
            args.push("--libraries".to_string());
            args.push(libraries.to_string_lossy().into_owned());
        }
        args.push(sketch_dir.to_string_lossy().into_owned());
        let esp32_data = if is_esp32 { Some(esp32_data_dir(app)?) } else { None };
        let output = run_cli_in(app, &args, esp32_data.as_deref())?;
        let hex = if output.code == 0 && !is_esp32 {
            fs::read_to_string(build_dir.join(format!("{name}.ino.hex"))).ok()
        } else {
            None
        };
        let bin_hex = if output.code == 0 && is_esp32 {
            read_esp_flash_image_hex(&build_dir.join(format!("{name}.ino.merged.bin")))
        } else {
            None
        };
        Ok(CompileOutcome {
            success: output.code == 0 && (hex.is_some() || bin_hex.is_some()),
            stdout: output.stdout,
            stderr: output.stderr,
            hex,
            bin_hex,
            sketch_file: sketch_file.to_string_lossy().into_owned(),
        })
    })();

    outcome
}

/// Serialises compiles (see compile_blocking).
static COMPILE_LOCK: Mutex<()> = Mutex::new(());

#[tauri::command]
async fn compile_sketch(
    app: AppHandle,
    fqbn: String,
    primary: String,
    files: Vec<SketchFile>,
) -> Result<CompileOutcome, String> {
    tauri::async_runtime::spawn_blocking(move || compile_blocking(&app, &fqbn, &primary, &files))
        .await
        .map_err(|error| error.to_string())?
}

// ---------------------------------------------------------------------------------------------
// ESP32 upload with esptool (the one in the ESP32 tools pack)
// ---------------------------------------------------------------------------------------------
//
// The browser writes ESP32 programs with esptool-js, which restarts the board into its install
// mode through the serial bridge's DTR/RTS calls. Many ESP32 boards' auto-restart circuits only
// catch that some of the time; Espressif's own esptool (what the Arduino IDE runs) drives the
// lines directly and retries, and gets these boards into install mode reliably.

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FlashProgress {
    /// "connecting", "writing", "slower" (esptool) or "verifying" (avrdude), and "done".
    phase: String,
    percent: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FlashOutcome {
    success: bool,
    /// The chip esptool found, e.g. "ESP32-D0WD-V3 (revision v3.1)".
    chip: Option<String>,
    /// esptool's output, for the error message when it fails.
    log: String,
}

/// esptool.exe from the installed ESP32 tools pack (the newest version folder if there are several).
fn esptool_path(app: &AppHandle) -> Result<PathBuf, String> {
    let root = esp32_data_dir(app)?
        .join("packages")
        .join("esp32")
        .join("tools")
        .join("esptool_py");
    let mut found: Vec<PathBuf> = fs::read_dir(&root)
        .map(|entries| {
            entries
                .filter_map(|entry| entry.ok())
                .map(|entry| entry.path().join("esptool.exe"))
                .filter(|path| path.exists())
                .collect()
        })
        .unwrap_or_default();
    found.sort();
    found
        .pop()
        .ok_or_else(|| "The ESP32 tools are not installed yet. Click Verify once to install them, then Upload.".to_string())
}

fn hex_to_bytes(hex: &str) -> Option<Vec<u8>> {
    if hex.len() % 2 != 0 {
        return None;
    }
    (0..hex.len())
        .step_by(2)
        .map(|index| u8::from_str_radix(hex.get(index..index + 2)?, 16).ok())
        .collect()
}

/// The last percentage in a line of esptool output ("Writing at 0x00010000 [===>  ] 25.3% ...").
fn last_percent(line: &str) -> Option<u32> {
    let end = line.rfind('%')?;
    let digits: String = line[..end]
        .chars()
        .rev()
        .take_while(|c| c.is_ascii_digit() || *c == '.')
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    digits.parse::<f64>().ok().map(|value| value.clamp(0.0, 100.0) as u32)
}

/// What to write and how: a program upload keeps the board's flash settings; installing
/// MicroPython erases the chip and lets esptool detect the flash size.
#[derive(Clone, Copy)]
struct FlashJob<'a> {
    path: &'a str,
    image_hex: &'a str,
    address: u32,
    /// "esp32" or "esp8266": esptool stops before writing if the board has another chip.
    chip: &'a str,
    erase_all: bool,
    /// "keep" or "detect".
    flash_size: &'a str,
}

fn flash_blocking(app: &AppHandle, job: &FlashJob) -> Result<FlashOutcome, String> {
    let FlashJob { path, image_hex, chip: chip_name, flash_size, .. } = *job;
    if !matches!(chip_name, "esp32" | "esp8266") || !matches!(flash_size, "keep" | "detect") {
        return Err("Unsupported board for this upload.".into());
    }
    let esptool = esptool_path(app)?;
    let image = hex_to_bytes(image_hex).ok_or("The compiled program could not be read.")?;

    // esptool must have the port to itself.
    release_held_port(app, path)?;

    let file = std::env::temp_dir().join(format!("sticial-esp32-{}.bin", std::process::id()));
    fs::write(&file, &image).map_err(|error| format!("Could not prepare the upload: {error}"))?;

    let _ = app.emit("esp32-flash-progress", FlashProgress { phase: "connecting".into(), percent: 0 });
    let outcome = match run_esptool(app, &esptool, job, &file, "460800") {
        // Writing stopped partway at the fast speed. CH340 chips and long or thin cables drop bytes
        // at 460800 baud, and a board whose USB dropped for a moment (power dip) comes back on the
        // same port: one more go at 115200, the speed every board manages, fixes most of these.
        Ok(first) if !first.success && first.chip.is_some() && !first.log.contains("This chip is") => {
            let _ = app.emit("esp32-flash-progress", FlashProgress { phase: "slower".into(), percent: 0 });
            wait_for_port(path, Duration::from_secs(8));
            match run_esptool(app, &esptool, job, &file, "115200") {
                Ok(mut retry) => {
                    retry.log = format!("{}\n--- second try at 115200 baud ---\n{}", first.log, retry.log);
                    if retry.chip.is_none() {
                        retry.chip = first.chip;
                    }
                    Ok(retry)
                }
                Err(_) => Ok(first),
            }
        }
        other => other,
    };
    let _ = fs::remove_file(&file);
    let _ = app.emit("esp32-flash-progress", FlashProgress { phase: "done".into(), percent: 100 });
    outcome
}

/// Closes `path` if this app still holds it, so an upload tool (esptool, avrdude) can open it.
fn release_held_port(app: &AppHandle, path: &str) -> Result<(), String> {
    let state = app.state::<SerialState>();
    let held: Vec<OpenPort> = {
        let mut ports = lock_ports(&state)?;
        let ids: Vec<u32> = ports.iter().filter(|(_, open)| open.path == path).map(|(id, _)| *id).collect();
        ids.into_iter().filter_map(|id| ports.remove(&id)).collect()
    };
    for open in held {
        open.shut();
    }
    Ok(())
}

/// Waits (up to `limit`) until `path` is listed again, for a board that dropped off USB for a moment.
fn wait_for_port(path: &str, limit: Duration) {
    let deadline = Instant::now() + limit;
    while Instant::now() < deadline {
        let listed = serialport::available_ports()
            .map(|ports| ports.iter().any(|port| port.port_name == path))
            .unwrap_or(false);
        if listed {
            // Windows lists the port a moment before it can be opened.
            std::thread::sleep(Duration::from_millis(400));
            return;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
}

/// One esptool run at `baud`, writing `file`. Progress goes out as esp32-flash-progress events.
fn run_esptool(app: &AppHandle, esptool: &Path, job: &FlashJob, file: &Path, baud: &str) -> Result<FlashOutcome, String> {
    let FlashJob { path, address, chip: chip_name, erase_all, flash_size, .. } = *job;
    let mut command = Command::new(esptool);
    command
        .args(["--chip", chip_name, "--port", path, "--baud", baud])
        .args(["--before", "default-reset", "--after", "hard-reset", "--connect-attempts", "10"])
        .args(["write-flash", "-z", "--flash-mode", "keep", "--flash-freq", "keep", "--flash-size", flash_size]);
    if erase_all {
        command.arg("--erase-all");
    }
    command
        .arg(format!("0x{address:x}"))
        .arg(&file)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    #[cfg(windows)]
    {
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = command
        .spawn()
        .map_err(|error| format!("Could not start esptool: {error}"))?;

    // stderr on its own thread, so neither pipe can fill up and stall esptool.
    let stderr_reader = child.stderr.take().map(|mut stderr| {
        std::thread::spawn(move || {
            let mut text = String::new();
            let _ = stderr.read_to_string(&mut text);
            text
        })
    });

    let mut log = String::new();
    let mut chip = None;
    let mut last_reported = u32::MAX;
    if let Some(mut stdout) = child.stdout.take() {
        let mut buffer = [0u8; 1024];
        let mut line = String::new();
        loop {
            let count = match stdout.read(&mut buffer) {
                Ok(0) | Err(_) => break,
                Ok(count) => count,
            };
            for ch in String::from_utf8_lossy(&buffer[..count]).chars() {
                log.push(ch);
                // Progress lines end in \r (redrawn in place) or \n.
                if ch != '\r' && ch != '\n' {
                    line.push(ch);
                    continue;
                }
                let text = line.trim();
                if chip.is_none() {
                    if let Some(rest) = text.strip_prefix("Chip type:").or_else(|| text.strip_prefix("Chip is")) {
                        chip = Some(rest.trim().to_string());
                    }
                }
                if text.contains("Writing at") {
                    if let Some(percent) = last_percent(text) {
                        let step = percent / 10 * 10;
                        if step != last_reported {
                            last_reported = step;
                            let _ = app.emit("esp32-flash-progress", FlashProgress { phase: "writing".into(), percent: step });
                        }
                    }
                }
                line.clear();
            }
        }
    }
    let status = child.wait().map_err(|error| error.to_string())?;
    if let Some(reader) = stderr_reader {
        if let Ok(text) = reader.join() {
            log.push_str(&text);
        }
    }
    Ok(FlashOutcome { success: status.success(), chip, log })
}

/// Writes a flash image (as hex) to the ESP32 or ESP8266 on `path`: a compiled program (the merged
/// image, at 0) or the MicroPython firmware (`erase_all`, `flash_size` "detect").
#[tauri::command]
async fn esp32_flash(
    app: AppHandle,
    path: String,
    image_hex: String,
    address: u32,
    chip: String,
    erase_all: bool,
    flash_size: String,
) -> Result<FlashOutcome, String> {
    tauri::async_runtime::spawn_blocking(move || {
        flash_blocking(
            &app,
            &FlashJob {
                path: &path,
                image_hex: &image_hex,
                address,
                chip: &chip,
                erase_all,
                flash_size: &flash_size,
            },
        )
    })
    .await
    .map_err(|error| error.to_string())?
}

// ---------------------------------------------------------------------------------------------
// Arduino Uno / Nano upload with avrdude
// ---------------------------------------------------------------------------------------------
//
// avrdude is the uploader the Arduino IDE runs. It comes with the Arduino AVR tools the app
// installs to compile (arduino:avr), so it is there whenever a compile worked. The browser keeps
// its own STK500 code (stk500-esm and apps/web/src/lib/serial/intelHex.ts); in this app avrdude
// opens the port itself, restarts the board through DTR, writes every page and reads every page back.

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AvrFlashOutcome {
    success: bool,
    /// avrdude's messages, for the error message when it fails.
    log: String,
}

/// avrdude.exe and its avrdude.conf from the app's Arduino AVR tools (the newest version folder).
fn avrdude_paths(app: &AppHandle) -> Result<(PathBuf, PathBuf), String> {
    let root = arduino_data_dir(app)?
        .join("packages")
        .join("arduino")
        .join("tools")
        .join("avrdude");
    let mut found: Vec<(PathBuf, PathBuf)> = fs::read_dir(&root)
        .map(|entries| {
            entries
                .filter_map(|entry| entry.ok())
                .map(|entry| {
                    let dir = entry.path();
                    (dir.join("bin").join("avrdude.exe"), dir.join("etc").join("avrdude.conf"))
                })
                .filter(|(exe, conf)| exe.exists() && conf.exists())
                .collect()
        })
        .unwrap_or_default();
    found.sort();
    found.pop().ok_or_else(|| {
        "The Arduino upload tool (avrdude) is not installed yet. Click Verify once to install the Arduino tools, then Upload.".to_string()
    })
}

/// Writes a compiled Uno/Nano program (Intel HEX text) to the board on `path` at the bootloader's
/// speed: 115200, or 57600 for a Nano with the old bootloader. Progress goes out as
/// avr-flash-progress events: "connecting", then "writing" and "verifying" with a percentage, then "done".
#[tauri::command]
async fn avr_flash(app: AppHandle, path: String, hex: String, baud_rate: u32) -> Result<AvrFlashOutcome, String> {
    tauri::async_runtime::spawn_blocking(move || avr_flash_blocking(&app, &path, &hex, baud_rate))
        .await
        .map_err(|error| error.to_string())?
}

fn avr_flash_blocking(app: &AppHandle, path: &str, hex: &str, baud_rate: u32) -> Result<AvrFlashOutcome, String> {
    if !matches!(baud_rate, 115200 | 57600) {
        return Err("Unsupported upload speed.".into());
    }
    if !hex.trim_start().starts_with(':') {
        return Err("The compiled program could not be read.".into());
    }
    let (avrdude, conf) = avrdude_paths(app)?;

    // avrdude must have the port to itself.
    release_held_port(app, path)?;

    let file = std::env::temp_dir().join(format!("sticial-avr-{}.hex", std::process::id()));
    fs::write(&file, hex).map_err(|error| format!("Could not prepare the upload: {error}"))?;
    let _ = app.emit("avr-flash-progress", FlashProgress { phase: "connecting".into(), percent: 0 });
    let outcome = run_avrdude(app, &avrdude, &conf, path, baud_rate, &file);
    let _ = fs::remove_file(&file);
    let _ = app.emit("avr-flash-progress", FlashProgress { phase: "done".into(), percent: 100 });
    outcome
}

/// One avrdude run. Its progress bars ("Writing | ####... | 100% 1.22s", then "Reading | ..." for
/// the read-back) arrive on stderr one # at a time, 50 to a bar.
fn run_avrdude(
    app: &AppHandle,
    avrdude: &Path,
    conf: &Path,
    path: &str,
    baud_rate: u32,
    file: &Path,
) -> Result<AvrFlashOutcome, String> {
    let baud = baud_rate.to_string();
    let mut command = Command::new(avrdude);
    command
        .arg("-C")
        .arg(conf)
        // The Arduino IDE's settings for an Uno or Nano: ATmega328P, the "arduino" (Optiboot,
        // STK500v1) programmer, no chip erase (-D: the bootloader rewrites each page). Unlike the
        // IDE's default (-V), the program is read back and compared.
        .args(["-p", "atmega328p", "-c", "arduino", "-P", path, "-b", baud.as_str(), "-D", "-U"])
        .arg(format!("flash:w:{}:i", file.display()))
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    #[cfg(windows)]
    {
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = command
        .spawn()
        .map_err(|error| format!("Could not start avrdude: {error}"))?;

    // stdout on its own thread, so neither pipe can fill up and stall avrdude.
    let stdout_reader = child.stdout.take().map(|mut stdout| {
        std::thread::spawn(move || {
            let mut text = String::new();
            let _ = stdout.read_to_string(&mut text);
            text
        })
    });

    let mut log = String::new();
    if let Some(mut stderr) = child.stderr.take() {
        let mut buffer = [0u8; 256];
        let mut line = String::new();
        // The bar being drawn ("writing" or "verifying") and how many of its 50 marks have arrived.
        let mut bar: Option<&'static str> = None;
        let mut marks = 0u32;
        let mut last_reported = u32::MAX;
        let mut wrote = false;
        loop {
            let count = match stderr.read(&mut buffer) {
                Ok(0) | Err(_) => break,
                Ok(count) => count,
            };
            for ch in String::from_utf8_lossy(&buffer[..count]).chars() {
                log.push(ch);
                if ch == '\r' || ch == '\n' {
                    line.clear();
                    bar = None;
                    continue;
                }
                line.push(ch);
                match bar {
                    Some(phase) => {
                        if ch == '#' {
                            marks += 1;
                            let step = (marks * 2).min(100) / 10 * 10;
                            if step != last_reported {
                                last_reported = step;
                                let _ = app.emit("avr-flash-progress", FlashProgress { phase: phase.into(), percent: step });
                            }
                        }
                    }
                    None => {
                        if line.ends_with("Writing |") {
                            bar = Some("writing");
                            wrote = true;
                        } else if wrote && line.ends_with("Reading |") {
                            bar = Some("verifying");
                        }
                        if bar.is_some() {
                            marks = 0;
                            last_reported = u32::MAX;
                        }
                    }
                }
            }
        }
    }
    let status = child.wait().map_err(|error| error.to_string())?;
    if let Some(reader) = stdout_reader {
        if let Ok(text) = reader.join() {
            log.push_str(&text);
        }
    }
    Ok(AvrFlashOutcome { success: status.success(), log })
}

// ---------------------------------------------------------------------------------------------
// Raspberry Pi Pico: MicroPython goes on by copying a .uf2 file onto the drive the Pico shows
// while it is in install mode (BOOTSEL). That drive has INFO_UF2.TXT ("Board-ID: RP2350").
// ---------------------------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Uf2Drive {
    /// "I:\"
    path: String,
    /// "Raspberry Pi RP2350"
    model: String,
    /// "RP2350", or "RPI-RP2" for the RP2040 (the first Pico and Pico W).
    board_id: String,
}

/// Drives with INFO_UF2.TXT: a Pico (or another UF2 board) waiting in install mode. Runs off the
/// app's main thread (the port picker asks every 1.5 s): a slow drive must never freeze the window.
#[tauri::command(async)]
fn uf2_drives() -> Vec<Uf2Drive> {
    local_drive_roots()
        .into_iter()
        .filter_map(|root| {
            // Skips a card reader with no card before reading a file.
            fs2::available_space(Path::new(&root)).ok()?;
            let info = fs::read_to_string(Path::new(&root).join("INFO_UF2.TXT")).ok()?;
            let field = |name: &str| {
                info.lines()
                    .find_map(|line| line.trim().strip_prefix(name))
                    .map(|value| value.trim().to_string())
                    .unwrap_or_default()
            };
            Some(Uf2Drive { model: field("Model:"), board_id: field("Board-ID:"), path: root })
        })
        .collect()
}

/// Copies a .uf2 image (as hex) onto a Pico's install drive. The Pico restarts into the new
/// firmware as soon as it has the whole file, so the drive may vanish before the copy "finishes".
#[tauri::command]
async fn uf2_install(drive: String, image_hex: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = drive.as_bytes();
        let valid = bytes.len() == 3 && bytes[0].is_ascii_uppercase() && &drive[1..] == ":\\";
        if !valid {
            return Err("That is not a drive.".to_string());
        }
        let root = Path::new(&drive);
        if !root.join("INFO_UF2.TXT").exists() {
            return Err("The Pico's drive is gone. Hold BOOTSEL while you plug the Pico in, then try again.".into());
        }
        let image = hex_to_bytes(&image_hex).ok_or("The MicroPython file could not be read.")?;
        let mut file = fs::File::create(root.join("micropython.uf2"))
            .map_err(|error| format!("Could not write to the Pico's drive: {error}"))?;
        file.write_all(&image)
            .map_err(|error| format!("Copying MicroPython to the Pico stopped: {error}"))?;
        // Errors here mean the Pico already restarted with the new firmware.
        let _ = file.sync_all();
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}

/// USB boards Windows found but has no working driver for (a CH340 or CP210x USB chip needs
/// one on some PCs): they never show up as a COM port. Names, e.g. "USB2.0-Serial".
#[tauri::command]
async fn usb_boards_without_driver() -> Vec<String> {
    tauri::async_runtime::spawn_blocking(|| {
        #[cfg(windows)]
        {
            let script = "Get-PnpDevice -PresentOnly | Where-Object { $_.InstanceId -match 'VID_(1A86|10C4|0403|2341|2A03|2E8A|303A)' -and $_.Status -ne 'OK' } | ForEach-Object { $_.FriendlyName }";
            let output = quiet_command("powershell.exe")
                .args(["-NoProfile", "-NonInteractive", "-Command", script])
                .output();
            if let Ok(output) = output {
                return String::from_utf8_lossy(&output.stdout)
                    .lines()
                    .map(|line| line.trim().to_string())
                    .filter(|line| !line.is_empty())
                    .collect();
            }
        }
        Vec::new()
    })
    .await
    .unwrap_or_default()
}

// ---------------------------------------------------------------------------------------------
// Projects (one JSON file in the app data folder)
// ---------------------------------------------------------------------------------------------

fn projects_file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|error| error.to_string())?;
    Ok(dir.join("projects.json"))
}

#[tauri::command]
fn projects_load(app: AppHandle) -> Result<String, String> {
    let path = projects_file(&app)?;
    if !path.exists() {
        return Ok(String::new());
    }
    fs::read_to_string(&path).map_err(|error| format!("Could not read {}: {error}", path.display()))
}

/// Write to a temporary file and rename it over the old one, keeping the previous save as .bak,
/// so a crash mid-write never leaves an empty or half-written projects file.
#[tauri::command]
fn projects_save(app: AppHandle, data: String) -> Result<(), String> {
    serde_json::from_str::<serde_json::Value>(&data)
        .map_err(|error| format!("Refusing to save invalid project data: {error}"))?;
    let path = projects_file(&app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    if path.exists() {
        let _ = fs::copy(&path, path.with_extension("json.bak"));
    }
    let temporary = path.with_extension("json.tmp");
    fs::write(&temporary, data.as_bytes()).map_err(|error| error.to_string())?;
    fs::rename(&temporary, &path).map_err(|error| error.to_string())?;
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Serial ports
// ---------------------------------------------------------------------------------------------

struct OpenPort {
    path: String,
    port: Box<dyn serialport::SerialPort>,
    stop: Arc<AtomicBool>,
    reader: Option<std::thread::JoinHandle<()>>,
}

impl OpenPort {
    /// Stops the reader thread and waits for it, so the OS handle is really released when this
    /// returns (Windows lets only one program open a COM port at a time).
    fn shut(mut self) {
        self.stop.store(true, Ordering::SeqCst);
        drop(self.port);
        if let Some(reader) = self.reader.take() {
            // The thread checks `stop` after each 20 ms read timeout. Never block the app for long.
            let deadline = std::time::Instant::now() + Duration::from_millis(500);
            while !reader.is_finished() && std::time::Instant::now() < deadline {
                std::thread::sleep(Duration::from_millis(5));
            }
            if reader.is_finished() {
                let _ = reader.join();
            }
        }
    }
}

#[derive(Default)]
struct SerialState {
    next_id: AtomicU32,
    ports: Mutex<HashMap<u32, OpenPort>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PortInfo {
    path: String,
    label: String,
    usb_vendor_id: Option<u16>,
    usb_product_id: Option<u16>,
}

#[derive(Clone, Serialize)]
struct SerialData {
    id: u32,
    data: Vec<u8>,
}

#[derive(Clone, Serialize)]
struct SerialClosed {
    id: u32,
    reason: String,
}

#[tauri::command(async)]
fn serial_list() -> Result<Vec<PortInfo>, String> {
    let ports = serialport::available_ports().map_err(|error| error.to_string())?;
    Ok(ports
        .into_iter()
        .map(|port| match port.port_type {
            serialport::SerialPortType::UsbPort(usb) => {
                let label = usb
                    .product
                    .clone()
                    .filter(|product| !product.trim().is_empty())
                    // Windows' names often end in the port already ("Arduino Uno (COM44)").
                    .map(|product| {
                        let product = product.trim();
                        if product.contains(&port.port_name) {
                            product.to_string()
                        } else {
                            format!("{} ({})", product, port.port_name)
                        }
                    })
                    .unwrap_or_else(|| port.port_name.clone());
                PortInfo {
                    path: port.port_name,
                    label,
                    usb_vendor_id: Some(usb.vid),
                    usb_product_id: Some(usb.pid),
                }
            }
            _ => PortInfo {
                label: port.port_name.clone(),
                path: port.port_name,
                usb_vendor_id: None,
                usb_product_id: None,
            },
        })
        .collect())
}

fn lock_ports(state: &SerialState) -> Result<std::sync::MutexGuard<'_, HashMap<u32, OpenPort>>, String> {
    state
        .ports
        .lock()
        .map_err(|_| "Serial port state is unavailable.".to_string())
}

#[tauri::command(async)]
fn serial_open(
    app: AppHandle,
    state: State<'_, SerialState>,
    path: String,
    baud_rate: u32,
) -> Result<u32, String> {
    // A port this app still holds for the same device (for example after the page reloaded and
    // forgot it) is released first, or the open below would be refused.
    let stale: Vec<OpenPort> = {
        let mut ports = lock_ports(&state)?;
        let ids: Vec<u32> = ports
            .iter()
            .filter(|(_, open)| open.path == path)
            .map(|(id, _)| *id)
            .collect();
        ids.into_iter().filter_map(|id| ports.remove(&id)).collect()
    };
    for open in stale {
        open.shut();
    }

    let port = serialport::new(&path, baud_rate)
        .timeout(Duration::from_millis(20))
        .open()
        .map_err(|error| format!("Could not open {path}: {error}"))?;
    let mut reader = port.try_clone().map_err(|error| error.to_string())?;

    let id = state.next_id.fetch_add(1, Ordering::SeqCst) + 1;
    let stop = Arc::new(AtomicBool::new(false));
    let thread_stop = stop.clone();
    let events = app.clone();
    let thread_path = path.clone();

    // Reader thread: forwards bytes to the web side until the port is closed or fails.
    //
    // Bytes are sent in batches, at most about 60 a second: a board printing in a tight loop
    // otherwise sent thousands of tiny events a second, which froze the app's window. A batch goes
    // out as soon as the board pauses, so typing at a prompt still feels instant.
    let reader_thread = std::thread::spawn(move || {
        let mut buffer = [0u8; 4096];
        let mut pending: Vec<u8> = Vec::new();
        let mut pending_since: Option<Instant> = None;
        // Reads that come back at once with nothing, over and over: some USB serial drivers report
        // an unplugged board this way instead of with an error, which spun this thread at full speed.
        let mut empty_quick_reads = 0u32;
        let failure: Option<String> = loop {
            if thread_stop.load(Ordering::SeqCst) {
                break None;
            }
            let started = Instant::now();
            let mut board_paused = false;
            match reader.read(&mut buffer) {
                Ok(count) if count > 0 => {
                    empty_quick_reads = 0;
                    pending.extend_from_slice(&buffer[..count]);
                    pending_since.get_or_insert(started);
                }
                Ok(_) => board_paused = true,
                Err(error)
                    if matches!(
                        error.kind(),
                        std::io::ErrorKind::TimedOut | std::io::ErrorKind::Interrupted
                    ) =>
                {
                    board_paused = true
                }
                Err(error) => break Some(error.to_string()),
            }

            if board_paused && started.elapsed() < Duration::from_millis(5) {
                empty_quick_reads += 1;
                std::thread::sleep(Duration::from_millis(10));
                if empty_quick_reads >= 50 {
                    empty_quick_reads = 0;
                    let still_there = serialport::available_ports()
                        .map(|ports| ports.iter().any(|port| port.port_name == thread_path))
                        .unwrap_or(true);
                    if !still_there {
                        break Some("The board was unplugged.".to_string());
                    }
                }
            }

            let waited = pending_since.map(|since| since.elapsed()).unwrap_or_default();
            if !pending.is_empty()
                && (board_paused || waited >= Duration::from_millis(16) || pending.len() >= 16 * 1024)
            {
                let _ = events.emit(
                    "serial-data",
                    SerialData {
                        id,
                        data: std::mem::take(&mut pending),
                    },
                );
                pending_since = None;
            }
        };

        if let Some(reason) = failure {
            if !thread_stop.load(Ordering::SeqCst) {
                if !pending.is_empty() {
                    let _ = events.emit("serial-data", SerialData { id, data: std::mem::take(&mut pending) });
                }
                let _ = events.emit("serial-closed", SerialClosed { id, reason });
            }
            // Let go of the port now: a handle kept open on an unplugged board can stop Windows
            // from giving it back cleanly when it is plugged in again (or it comes back "busy").
            let state = events.state::<SerialState>();
            let lost = state.ports.lock().ok().and_then(|mut ports| ports.remove(&id));
            drop(lost);
        }
    });

    lock_ports(&state)?.insert(
        id,
        OpenPort {
            path,
            port,
            stop,
            reader: Some(reader_thread),
        },
    );
    Ok(id)
}

#[tauri::command(async)]
fn serial_write(state: State<'_, SerialState>, id: u32, data: Vec<u8>) -> Result<(), String> {
    // Written through a copy of the handle, outside the lock: a board that stops taking bytes
    // (unplugged mid-upload) then holds up only this write, not every other port command.
    let mut port = {
        let ports = lock_ports(&state)?;
        let open = ports.get(&id).ok_or("The serial port is not open.")?;
        open.port.try_clone().map_err(|error| error.to_string())?
    };
    port.write_all(&data).map_err(|error| error.to_string())?;
    port.flush().map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn serial_set_signals(
    state: State<'_, SerialState>,
    id: u32,
    dtr: Option<bool>,
    rts: Option<bool>,
) -> Result<(), String> {
    let mut ports = lock_ports(&state)?;
    let open = ports.get_mut(&id).ok_or("The serial port is not open.")?;
    if let Some(level) = dtr {
        open.port
            .write_data_terminal_ready(level)
            .map_err(|error| error.to_string())?;
    }
    if let Some(level) = rts {
        open.port
            .write_request_to_send(level)
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command(async)]
fn serial_close(state: State<'_, SerialState>, id: u32) -> Result<(), String> {
    let open = lock_ports(&state)?.remove(&id);
    if let Some(open) = open {
        open.shut();
    }
    Ok(())
}

/// Called when the web page starts: a reloaded page has forgotten any port it opened before.
#[tauri::command(async)]
fn serial_close_all(state: State<'_, SerialState>) -> Result<(), String> {
    let all: Vec<OpenPort> = lock_ports(&state)?.drain().map(|(_, open)| open).collect();
    for open in all {
        open.shut();
    }
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Updates
// ---------------------------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateInfo {
    current_version: String,
    version: String,
    notes: Option<String>,
}

/// Asks GitHub Releases whether a newer version exists. `None` when this is the latest.
#[tauri::command]
async fn update_check(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    use tauri_plugin_updater::UpdaterExt;
    let update = app
        .updater()
        .map_err(|error| error.to_string())?
        .check()
        .await
        .map_err(|error| error.to_string())?;
    Ok(update.map(|update| UpdateInfo {
        current_version: update.current_version.clone(),
        version: update.version.clone(),
        notes: update.body.clone(),
    }))
}

/// Downloads the new version, checks its signature, and runs its installer. On Windows the
/// installer closes the app, updates it, and opens it again.
#[tauri::command]
async fn update_install(app: AppHandle) -> Result<(), String> {
    use tauri_plugin_updater::UpdaterExt;
    let update = app
        .updater()
        .map_err(|error| error.to_string())?
        .check()
        .await
        .map_err(|error| error.to_string())?;
    let Some(update) = update else {
        return Err("Sticial Studio is already up to date.".into());
    };
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|error| error.to_string())?;
    app.restart();
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(SerialState::default())
        .invoke_handler(tauri::generate_handler![
            projects_load,
            projects_save,
            ensure_arduino_core,
            compile_sketch,
            esp32_flash,
            avr_flash,
            uf2_drives,
            uf2_install,
            usb_boards_without_driver,
            arduino_cli_json,
            serial_list,
            serial_open,
            serial_write,
            serial_set_signals,
            serial_close,
            serial_close_all,
            update_check,
            update_install,
            tools_folder_get,
            tools_folder_set,
            drives_list,
            app_version
        ])
        .run(tauri::generate_context!())
        .expect("error while running Sticial Studio");
}
