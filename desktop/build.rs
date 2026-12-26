use std::{env, fs, io, path::PathBuf, process::Command};

// Build the same offline page as the browser launcher. The installed application
// contains just the resulting HTML and its WebKit scripts, no Node runtime.
fn main() -> io::Result<()> {
    println!("cargo:rerun-if-changed=../src");
    let page = Command::new("node")
        .args([
            "--input-type=module",
            "-e",
            "import {UI_HTML} from '../src/ui.ts'; process.stdout.write(UI_HTML)",
        ])
        .output()
        .map_err(|err| {
            io::Error::other(format!(
                "Building the viewer needs Node.js 22.18 or newer: {err}"
            ))
        })?;
    if !page.status.success() {
        return Err(io::Error::other(
            String::from_utf8_lossy(&page.stderr).into_owned(),
        ));
    }
    let dir =
        env::var_os("OUT_DIR").ok_or_else(|| io::Error::other("Missing Cargo output directory"))?;
    fs::write(PathBuf::from(dir).join("viewer.html"), page.stdout)
}
