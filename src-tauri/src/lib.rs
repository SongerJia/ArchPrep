use tauri::WebviewWindowBuilder;

// 注入到 WebView 的「检查更新」小组件，不修改上游 src/ 下任何前端源码。
const UPDATE_WIDGET_JS: &str = include_str!("../update-widget.js");

// 仅移动端检查更新使用；桌面端走 updater 插件，编译时不应产生 dead_code 警告。
#[cfg(any(target_os = "android", target_os = "ios"))]
const RELEASES_API: &str = "https://api.github.com/repos/SongerJia/ArchPrep/releases/latest";

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    current_version: String,
    latest_version: String,
    has_update: bool,
    notes: String,
    download_url: String,
    platform: String,
}

fn current_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

fn idle_info() -> UpdateInfo {
    UpdateInfo {
        current_version: current_version(),
        latest_version: current_version(),
        has_update: false,
        notes: String::new(),
        download_url: format!("https://github.com/SongerJia/ArchPrep/releases"),
        platform: if cfg!(target_os = "android") {
            "android".into()
        } else {
            "windows".into()
        },
    }
}

#[cfg(any(target_os = "android", target_os = "ios"))]
fn semver_tuple(v: &str) -> (u64, u64, u64) {
    let mut parts = v.trim().trim_start_matches('v').split(['.', '-', '+']);
    let mut next = || parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    (next(), next(), next())
}

#[tauri::command]
fn app_version() -> String {
    current_version()
}

// 桌面端：交给 Tauri updater 插件做签名校验与版本比较。
#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
async fn check_app_update(app: tauri::AppHandle) -> Result<UpdateInfo, String> {
    use tauri_plugin_updater::UpdaterExt;

    let updater = app.updater().map_err(|e| e.to_string())?;
    match updater.check().await.map_err(|e| e.to_string())? {
        Some(update) => Ok(UpdateInfo {
            current_version: current_version(),
            latest_version: update.version.clone(),
            has_update: true,
            notes: update.body.clone().unwrap_or_default(),
            download_url: String::new(),
            platform: "windows".into(),
        }),
        None => Ok(idle_info()),
    }
}

// 移动端：updater 插件不适用，改为读取 GitHub Release 的最新 tag 与 APK 资产。
#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
async fn check_app_update() -> Result<UpdateInfo, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|e| e.to_string())?;
    let response = client
        .get(RELEASES_API)
        .header("User-Agent", "ArchPrep-Android")
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!("检查更新失败：HTTP {}", response.status()));
    }
    let json: serde_json::Value = response.json().await.map_err(|e| e.to_string())?;
    let tag = json["tag_name"].as_str().unwrap_or("").trim_start_matches('v');
    let mut apk_url = String::new();
    if let Some(assets) = json["assets"].as_array() {
        for asset in assets {
            let name = asset["name"].as_str().unwrap_or("");
            let url = asset["browser_download_url"].as_str().unwrap_or("");
            if name.ends_with(".apk") && (name.contains("arm64") || name.contains("universal")) {
                apk_url = url.to_string();
                break;
            }
            if name.ends_with(".apk") && apk_url.is_empty() {
                apk_url = url.to_string();
            }
        }
    }
    if apk_url.is_empty() {
        apk_url = json["html_url"]
            .as_str()
            .unwrap_or("https://github.com/SongerJia/ArchPrep/releases")
            .to_string();
    }
    Ok(UpdateInfo {
        current_version: current_version(),
        latest_version: tag.to_string(),
        has_update: semver_tuple(tag) > semver_tuple(&current_version()),
        notes: json["body"].as_str().unwrap_or("").chars().take(600).collect(),
        download_url: apk_url,
        platform: if cfg!(target_os = "android") { "android" } else { "ios" }.into(),
    })
}

// 桌面端：重新检查后下载并安装已签名更新包，完成后重启应用。
#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
#[allow(unreachable_code)] // Tauri 2 的 AppHandle::restart() 返回 !，其后的 Ok(()) 不可达
async fn install_app_update(app: tauri::AppHandle) -> Result<(), String> {
    use tauri_plugin_updater::UpdaterExt;

    let updater = app.updater().map_err(|e| e.to_string())?;
    if let Some(update) = updater.check().await.map_err(|e| e.to_string())? {
        update
            .download_and_install(|_, _| {}, || {})
            .await
            .map_err(|e| e.to_string())?;
        // relaunch() 是 @tauri-apps/plugin-process 的 JS API；Rust 侧对应 AppHandle::restart()。
        app.restart();
    }
    Ok(())
}

// 移动端的同名占位命令，保证 invoke_handler 在各平台一致；Android 走下载页安装 APK。
#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
async fn install_app_update() -> Result<(), String> {
    Err("移动端请通过下载页安装新版本 APK".into())
}

#[tauri::command]
fn open_release(app: tauri::AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default().plugin(tauri_plugin_opener::init());

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }

    builder
        .invoke_handler(tauri::generate_handler![
            app_version,
            check_app_update,
            install_app_update,
            open_release
        ])
        .setup(|app| {
            // 窗口由 Rust 侧创建，以便通过 initialization_script 注入更新组件。
            let config = app.config().app.windows[0].clone();
            WebviewWindowBuilder::from_config(app.handle(), &config)?
                .initialization_script(UPDATE_WIDGET_JS)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("failed to launch ArchPrep");
}
