// 个人数据台桌面壳：启动时拉起本地 Node 服务，窗口指向回环地址，退出时收掉子进程。
// 数据与凭据仍全部留在本机，桌面壳不引入任何网络出口。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

// Windows 上从 GUI 进程起 node 会闪一个控制台窗口，用这个标志压掉
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

use tauri::{Manager, RunEvent};

const PORT: u16 = 8788;
const URL: &str = "http://127.0.0.1:8788";

struct ServerChild(Mutex<Option<Child>>);

/// 运行期定位服务代码：显式覆盖 → 随包携带的 app/ → 开发期仓库根。
/// 编译期路径只在开发机上成立，打包后必须按可执行文件位置找，否则换台机器就打不开。
fn project_dir() -> PathBuf {
    if let Ok(p) = std::env::var("WX_PROJECT") {
        return PathBuf::from(p);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let candidates = [
                dir.join("app"),                        // Windows 便携包 / Linux
                dir.join("resources").join("app"),      // tauri NSIS / MSI 资源目录
                dir.join("../Resources/app"),           // macOS .app
            ];
            for c in candidates {
                if c.join("live").join("server.js").exists() {
                    return c.canonicalize().unwrap_or(c);
                }
            }
        }
    }
    std::env::var("CARGO_MANIFEST_DIR")
        .ok()
        .and_then(|d| PathBuf::from(d).parent().map(|p| p.to_path_buf()))
        .unwrap_or_else(|| PathBuf::from("."))
}

fn has_server(dir: &Path) -> bool {
    dir.join("live").join("server.js").exists()
}

fn node_bin() -> String {
    if let Ok(p) = std::env::var("WX_NODE") {
        return p;
    }
    // GUI 启动（open/双击）的 PATH不含 homebrew 等 shell 路径，按常见安装位探测
    for c in ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"] {
        if Path::new(c).exists() {
            return c.to_string();
        }
    }
    "node".to_string()
}

fn listening() -> bool {
    TcpStream::connect(("127.0.0.1", PORT)).is_ok()
}

fn spawn_server() -> Option<Child> {
    let dir = project_dir();
    if !has_server(&dir) {
        eprintln!("找不到服务脚本：{}", dir.join("live").join("server.js").display());
        return None;
    }
    let script = dir.join("live").join("server.js");
    let mut cmd = Command::new(node_bin());
    cmd.arg(&script)
        .current_dir(&dir)
        .env("WX_PROJECT", &dir)
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    match cmd.spawn() {
        Ok(child) => Some(child),
        Err(e) => {
            eprintln!("起本地服务失败（需要 Node >= 22 在 PATH 里，或用 WX_NODE 指定）：{e}");
            None
        }
    }
}

fn wait_ready(timeout: Duration) -> bool {
    let start = Instant::now();
    while start.elapsed() < timeout {
        if listening() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    listening()
}

#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    // WKWebView 不处理 _blank 新窗口：桌面壳里这类链接交系统默认浏览器
    if !(url.starts_with("http://") || url.starts_with("https://")) || url.contains('"') {
        return Err("仅支持 http/https 链接".to_string());
    }
    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut c = Command::new("open");
        c.arg(&url);
        c
    };
    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = Command::new("cmd");
        c.args(["/C", "start", "", &url]);
        c
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut cmd = {
        let mut c = Command::new("xdg-open");
        c.arg(&url);
        c
    };
    cmd.spawn().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn server_status() -> serde_json::Value {
    let dir = project_dir();
    serde_json::json!({
        "url": URL,
        "running": listening(),
        "project": dir.display().to_string(),
        "bundled": has_server(&dir),
        "platform": std::env::consts::OS,
        "keyCaptureSupported": cfg!(target_os = "macos"),
    })
}

#[tauri::command]
fn restart_server(state: tauri::State<'_, ServerChild>) -> serde_json::Value {
    let mut guard = state.0.lock().unwrap();
    if let Some(mut child) = guard.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    *guard = spawn_server();
    let ok = wait_ready(Duration::from_secs(15));
    serde_json::json!({ "restarted": guard.is_some(), "ready": ok })
}

fn main() {
    tauri::Builder::default()
        .manage(ServerChild(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![server_status, restart_server, open_external])
        .setup(|app| {
            let child = if listening() { None } else { spawn_server() };
            let ready = wait_ready(Duration::from_secs(20));
            if !ready {
                eprintln!("本地服务未就绪，窗口仍会打开，可在页面里重试");
            }
            *app.state::<ServerChild>().0.lock().unwrap() = child;

            if let Some(win) = app.get_webview_window("main") {
                let _ = win.set_title("个人数据台");
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("桌面壳启动失败")
        .run(|app, event| {
            if let RunEvent::ExitRequested { .. } | RunEvent::Exit = event {
                if let Some(state) = app.try_state::<ServerChild>() {
                    if let Some(mut child) = state.0.lock().unwrap().take() {
                        let _ = child.kill();
                        let _ = child.wait();
                    }
                }
            }
        });
}
