# ArchPrep 二次开发说明（Windows 桌面 + Android + 检查更新）

本增量包把 `SongerJia/ArchPrep`（fork 自 `yj-liuzepeng/ArchPrep`）改造成：

1. **可长期合并上游**：定时/手动把上游提交 merge 进 fork；
2. **GitHub Actions 出包**：打 tag 自动产出 Windows NSIS/MSI 与 Android arm64 APK；
3. **应用内检查更新**：Windows 走 Tauri updater 签名更新，Android 走 GitHub Release 下载页。

## 安装增量包

```bash
git clone https://github.com/SongerJia/ArchPrep.git
cd ArchPrep
unzip archprep-2dev.zip -d .        # 解压后即新增下列文件，不覆盖任何上游文件
git checkout -b feat/desktop-android
git add .github/workflows/sync-upstream.yml .github/workflows/release.yml src-tauri tools/prepare-build.mjs tools/make-latest-json.mjs tools/patch-android-manifest.mjs docs/SECONDARY_DEV.md
git commit -m "feat: Tauri desktop/Android shell, upstream sync and release pipeline"
git push origin feat/desktop-android
```

合并进 `main`（或开 PR）后，先按下面「一次性配置」补齐 Secrets，再打第一个 tag 验证流水线。

## 设计原则：不碰上游已有文件

新增内容全部位于新目录/新文件：

| 路径 | 作用 |
|---|---|
| `.github/workflows/sync-upstream.yml` | 合并 `yj-liuzepeng/ArchPrep:main` |
| `.github/workflows/release.yml` | Windows + Android 打包与发版 |
| `src-tauri/` | Tauri 2 壳（Rust 侧更新逻辑、注入式更新组件、图标、配置） |
| `tools/prepare-build.mjs` | 注入版本号与 updater 公钥 |
| `tools/make-latest-json.mjs` | 生成 updater 静态清单 `latest.json` |
| `tools/patch-android-manifest.mjs` | 给 Android 补 `INTERNET` 权限 |
| `src-tauri/.gitignore` | 局部忽略生成物（**不改根目录 .gitignore**） |

`package.json`、`vite.config.mjs`、`tools/build_static.mjs`、`src/**` 等上游文件**一个都没改**。前端沿用上游 `npm run build:pages` 产出的纯静态版本（`VITE_BASE=./`、`SKIP_LIVE_EXAM_INFO=1`），题库、题图、报考资讯快照全部嵌入 `dist/`，Tauri 通过 `frontendDist: "../dist"` 把整个站点打进二进制，因此运行时不需要 Node、不需要服务器、不需要账号。

更新组件通过 `WebviewWindowBuilder::initialization_script` 在页面加载前注入，不改前端源码 —— 这是保证「合并上游零冲突」的关键。

## 一次性配置（必须做完）

### 1. 仓库权限

`Settings → Actions → General → Workflow permissions` 选 **Read and write permissions**，并勾选 *Allow GitHub Actions to create and approve pull requests*。否则 `sync-upstream` 无法 push、`release` 无法创建 Release。

### 2. 生成 updater 签名密钥（Windows 更新必需，私钥丢失后旧版本将无法再更新）

本地执行（会安装 Tauri CLI）：

```bash
npx --yes @tauri-apps/cli@2 signer generate -w ~/.tauri/archprep.key
# 按提示可设置密码；会生成 archprep.key（私钥）与 archprep.key.pub（公钥）
```

在仓库 `Settings → Secrets and variables → Actions → New repository secret` 添加：

| Secret | 值 |
|---|---|
| `TAURI_UPDATER_PUBKEY` | `archprep.key.pub` 的**内容**（不是路径） |
| `TAURI_SIGNING_PRIVATE_KEY` | `archprep.key` 的完整内容 |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | 生成时设的密码；**无密码密钥请直接不要创建这个 Secret**（不要建空值 Secret，见 `docs/CI_FIXES.md` 根因 5） |

> 公钥可公开，私钥务必离线备份。`tools/prepare-build.mjs` 会在每次 CI 构建时把公钥写进 `src-tauri/tauri.conf.json`，避免把密钥信息固化在仓库里。

### 3. Android 正式签名（可选，但想长期覆盖安装就必配）

```bash
keytool -genkeypair -v -keystore archprep-release.jks -alias archprep \
  -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 archprep-release.jks   # macOS 用 base64 -i ... | tr -d '\n'
```

添加 Secrets：

| Secret | 值 |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | 上面 base64 输出 |
| `ANDROID_KEYSTORE_PASSWORD` | keystore 密码 |
| `ANDROID_KEY_ALIAS` | `archprep` |
| `ANDROID_KEY_PASSWORD` | key 密码 |

不配置时流水线自动降级为 `--debug` 签名 APK（可安装体验，但与正式包签名不同，无法覆盖安装）。

## 日常操作

### 合并上游

- 自动：每天北京时间 11:17 跑 `Sync upstream ArchPrep`；
- 手动：Actions → `Sync upstream ArchPrep` → `Run workflow`（可勾 `dry_run` 只检查）。

合并后会跑 `npm test` 与静态构建冒烟检查，通过才 push 到 `main`；出现冲突会中止合并并自动开 Issue 提醒，不会把半成品推上去。因为上游文件零改动，正常情况下只有题库/前端更新被合并进来。

### 发版

```bash
git tag v1.0.1
git push origin v1.0.1
```

`Build ArchPrep Desktop & Android` 随之触发：

- Windows job：静态前端 → 图标 → 注入版本与公钥 → Tauri 构建 → 生成 `latest.json` → 上传 `.exe` / `.msi` / `latest.json` 到 Release；
- Android job：静态前端 → 图标 → Android SDK/NDK → `tauri android init` → 权限补丁 → 签名配置 → 构建 `ArchPrep_1.0.1_arm64.apk` → 上传 Release。

两个 job 都会额外上传 Actions Artifacts，方便手动运行（不传 tag）时调试产物。

### 客户端检查更新

右下角常驻「检查更新」按钮；启动 3.5 秒后还会静默检查一次，有新版本只在按钮上标红点，不打断刷题。

- **Windows**：updater 插件请求 `https://github.com/SongerJia/ArchPrep/releases/latest/download/latest.json`，校验签名后下载安装并自动重启（`installMode: passive`）；
- **Android**：请求 GitHub Releases API 对比 tag 与内置版本，点「前往下载」用系统浏览器打开 APK 资产或 Release 页。

## 本地开发调试（Windows）

```bash
npm ci
SKIP_LIVE_EXAM_INFO=1 VITE_BASE=./ npm run build:pages
npx --yes @tauri-apps/cli@2 icon src-tauri/icons/icon.png
APP_VERSION=0.1.0 TAURI_UPDATER_PUBKEY="<公钥内容>" node tools/prepare-build.mjs
npx --yes @tauri-apps/cli@2 build --bundles nsis,msi
```

`tauri dev` 会先用 `beforeDevCommand: "npm run dev"` 启动上游本机服务（127.0.0.1:4317），适合改 Rust 侧时热调试；正式打包则完全用静态版，不依赖 Node 服务。

## 功能边界（重要）

桌面/安卓壳打包的是上游 `build:pages` **纯静态版本**，不是 Express 本机服务版，两者差异如下：

| 能力 | 静态壳 | 上游本地服务版 |
|---|---|---|
| 题库、题图、报考资讯快照、考点拓扑、间隔复习、限时模考 | ✅ 全部内嵌，断网可用 | ✅ |
| 学习记录存档 | WebView `localStorage`（可用页面内导出 JSON 备份） | `.local/study.sqlite` |
| 本地语义分析 | 静态版自带的文本相似度/知识卡检索（`staticApi.ts`） | 量化 BGE ONNX 模型 CPU 推理 |
| 外部大模型讲题 | ✅ 设置里配 OpenAI/DeepSeek 兼容接口，密钥存 WebView 本地 | ✅ 密钥存系统钥匙串 |
| 官网报考资讯实时刷新 | ❌ 用打包时的快照（Pages 版每日同步与包内无关） | ✅ 6 小时缓存 + 一键刷新 |

取舍是刻意的：**只有静态版才能做「资料打包进软件、无服务器、双击即用」**。如果需要 BGE 本机推理，后续可把 `server/` 作为 Tauri sidecar 打进包，但会显著增加包体与打包复杂度，建议等第一版跑通再评估。

## 已知边界与排错

| 现象 | 处理 |
|---|---|
| Windows 构建 `TypeError: Cannot read properties of undefined (reading 'title')` 在 `server/bank.mjs:238` | `actions/checkout@v4` 在 Windows 上默认 `core.autocrlf=true`，把 `.md`/`.jsonl` 转成 CRLF，导致三色卡正则匹配 0 张、`cards.length` 从 39 掉到 11。工作流已在 `npm ci` 后调用 `tools/normalize-eol.mjs` 归一为 LF，勿删该步骤 |
| `[make-latest-json] 未找到 .zip + .sig 更新包` | Tauri 2 的 Windows 更新包是 `setup.exe` + `.exe.sig`，不是 `.zip`。脚本已改为按 `.sig` 反推产物并递归扫描 bundle 目录，兼容 exe / nsis.zip / msi.zip |
| `failed to decode secret key: incorrect updater private key password: Wrong password for that key` | 私钥与 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` 不配对，或把「无密码」密钥配成了空值 Secret。工作流已加 `Verify updater signing key (fail fast)` 快速自检，并在 build 前 unset 空密码变量 |
| `no method named relaunch found for struct AppHandle` 在 `src/lib.rs` | `relaunch()` 是 `@tauri-apps/plugin-process` 的 JS API，Rust 侧应使用 `AppHandle::restart()`。已修正并删掉多余的 `Manager` 导入 |
| `spawnSync npx ENOENT` 在 `tools/build_static.mjs:11` | 上游构建脚本用 `execFileSync('npx', ...)`，Windows 只有 `npx.cmd`，Node 不带 shell 时无法解析。工作流已用 `tools/patch-build-static.mjs` 改为直接调本地 `node_modules/typescript/bin/tsc` 与 `node_modules/vite/bin/vite.js` |
| Android `:app:rustBuildArm64Release` 报 `Process 'command 'npm'' finished with non-zero exit value 1` | Tauri 生成的 Gradle `BuildTask.kt` 会执行 `npm run -- tauri android android-studio-script`，但上游 `package.json` 没有 `tauri` 脚本、也没装本地 CLI。工作流已用 `tools/prepare-tauri-cli.mjs` 在 CI 工作区临时补上，并把 `android init/build` 改为 `npm run tauri --` |
| 打包后没有 `.sig` / `latest.json` 生成失败 | 检查 `TAURI_SIGNING_PRIVATE_KEY` 是否配置；环境变量名是 `TAURI_SIGNING_PRIVATE_KEY`（不是 v1 的 `TAURI_PRIVATE_KEY`） |
| 客户端提示更新但安装失败 | `latest.json` 的 `signature` 必须是 `.sig` 文件的**内容**；`url` 必须指向 Release 里的 `.zip` 更新包 |
| Android `NDK not found / linker not found` | 确认 `NDK_HOME` 指向 `$ANDROID_HOME/ndk/27.0.12077973`，且 `sdkmanager` 已装对应版本 |
| Android 检查更新一直失败 | 确认 `tools/patch-android-manifest.mjs` 已写入 `android.permission.INTERNET`，且 Release 中有 `.apk` 资产 |
| 首次 Android 构建很慢 | Rust 全量编译 + Gradle 拉依赖属正常，CI 已启用 `Swatinem/rust-cache` |
| `setup-android` 报 `Failed to find package 'tools'` | 工作流里已带 `packages: 'platform-tools'`，勿删 |
| 上游合并后 Pages 挂了 | `deploy-pages.yml` 是上游原有工作流且仍按 `/ArchPrep/` 的 base 构建，与本壳的 `VITE_BASE=./` 互不影响 |

## CI 修复记录（v1.0.1）

`.github/workflows/release.yml` 的两个 job 各新增 `Normalize line endings (LF)`（`tools/normalize-eol.mjs`）与 `Patch build script`（`tools/patch-build-static.mjs`），Android job 另新增 `Prepare Tauri CLI for Gradle build task`（`tools/prepare-tauri-cli.mjs`）并把 `android init/build` 改为 `npm run tauri --`。三个脚本都只在 CI runner 工作区生效，**不改动仓库里任何上游文件**，因此 `sync-upstream` 合并仍然零冲突。详见 `docs/CI_FIXES.md`。

以后若 Gradle 层再出现看不清的失败，可用官方文档里的调试参数定位（不影响本修复）：

```bash
# 在 src-tauri/gen/android 下单独重跑失败任务
./gradlew :app:rustBuildArm64Release --stacktrace --info --warning-mode all

# 或让 Tauri CLI 打印完整 gradle 输出
npm run tauri -- android build --apk --debug --target aarch64 --split-per-abi --verbose
```

`--warning-mode all` 只列弃用警告（日志里 "Deprecated Gradle features … incompatible with Gradle 10" 属于提示，不是失败原因）；真正要看子进程错误用 `--stacktrace` / `--info`。

## 许可

二次开发代码（本增量包新增文件）可自行决定授权；上游应用代码为 MIT，收录的历年真题、考友回忆与解析仅用于个人学习交流、版权归原出题方及原作者所有，开源题库与知识库部分遵循 CC BY-SA 4.0（相同方式共享）。打包分发时请保留上游 README 中的来源声明与 LICENSE，并不要把带版权的题库内容用于商业分发。
