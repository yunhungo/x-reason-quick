// @created 2026-11-03
// @description 启动桌面应用的原生运行时
// @author yunhungo
// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    reason_quick_lib::run()
}
