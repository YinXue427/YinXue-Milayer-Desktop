// 发布版不弹控制台窗口
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod backend;

fn main() {
    let port = backend::spawn();
    println!("[milayer] 内置 API 已启动: http://127.0.0.1:{port}");

    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("Milayer 启动失败");
}
