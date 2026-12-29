// 隐藏 Windows release 构建下的控制台窗口。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    archprep_lib::run()
}
