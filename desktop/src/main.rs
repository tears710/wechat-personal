// 个人数据台桌面壳：启动时拉起本地 Node 服务，窗口指向回环地址，退出时收掉子进程。
// 数据与凭据仍全部留在本机，桌面壳不引入任何网络出口。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::net::TcpStream;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{Manager, RunEvent};

const PORT: u16 = 8788;
const URL: &str = "http://127.0.0.1:8788";

struct ServerChild(Mutex<Option<Child>>);

fn project_dir() -> PathBuf {
    // 开发期用仓库根；打包后可用 WX_PROJECT 覆盖
    if let Ok(p) = std::env::var("WX_PROJECT") {
        return PathBuf::from(p);
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| PathBuf::from("."))
}

fn node_bin() -> String {
    std::env::var("WX_NODE").unwrap_or_else(|_| "node".to_string())
}

fn listening() -> bool {
    TcpStream::connect(("127.0.0.1", PORT)).is_ok()
}

fn spawn_server() -> Option<Child> {
    let dir = project_dir();
    let script = dir.join("live").join("server.js");
    if !script.exists() {
        eprintln!("找不到服务脚本：{}", script.display());
        return None;
    }
    Command::new(node_bin())
        .arg(&script)
        .current_dir(&dir)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .ok()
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
fn server_status() -> serde_json::Value {
    serde_json::json!({
        "url": URL,
        "running": listening(),
        "project": project_dir().display().to_string(),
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
        .invoke_handler(tauri::generate_handler![server_status, restart_server])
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
