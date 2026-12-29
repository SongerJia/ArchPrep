# 流水线失败诊断与修复补丁

针对两条日志：

- Windows：`npm run build:pages` → `server/bank.mjs:238 TypeError: Cannot read properties of undefined (reading 'title')`
- Android：`:app:rustBuildArm64Release` → `Process 'command 'npm'' finished with non-zero exit value 1`

**四个失败互相独立，根因不同，但都不需要改仓库里的上游源码。**

> 补充（第二轮 Windows 日志）：`spawnSync npx ENOENT` / `tools/build_static.mjs:11`，见下方「根因 3」。这是 CRLF 修复后暴露出来的下一层 Windows 特有问题，之前被 import 阶段的 TypeError 掩盖了。
>
> 补充（第三轮 Windows 日志）：`no method named relaunch found for struct AppHandle` / `src/lib.rs:131`，见下方「根因 4」。前端构建与 Android 均已通过，只剩 Tauri Rust 侧的一行 API 名用错。

## 根因 1：Windows 的 CRLF（已精确复现）

`actions/checkout@v4` 在 Windows runner 上沿用 Git for Windows 的默认 `core.autocrlf=true`，会把仓库里的文本文件（`.md`、`.jsonl`、`.mjs` 等）转成 CRLF。

上游 `server/bank.mjs` 用这个正则解析知识卡：

```js
[...markdown.matchAll(/^## (\d+)\. (.+)\n([\s\S]*?)(?=^## |(?![\s\S]))/gm)]
```

在 CRLF 内容下它匹配 **0 张**三色卡，于是 `cards.length` 从 39 掉到 **11**（只剩 case-templates / essay-guides / samples 的 md、来源与授权、专业英语）。而 `classify()` 会返回 1–40 的 card 值，`topics` 只覆盖 7/15/18/23/39/40，其余都靠 `cards[card - 1].title`：

```js
topic: topics[card] || cards[card - 1].title,
```

card = 12/13/14/19/24/25/27 时 `cards[card-1]` 为 `undefined` → 就是你看到的 TypeError。

沙盒复现结果（把关键文件转 CRLF 后）：

```
TypeError: Cannot read properties of undefined (reading 'title')   // 与日志一致
BADCARD {"card":12,"cardsLen":11,"id":"4ab34a0d6e123fa68377a91d","paper":"2025年 上半年 综合知识"}
BADCARD {"card":27,"cardsLen":11,...}
```

这也解释了为什么 Linux（Android job 的 `Build offline static frontend` 步骤）没报这个错：Linux runner 不做 CRLF 转换。

### 修复

新增 `tools/normalize-eol.mjs`，在两个 job 的 `npm ci` 之后、任何 `npm run build:pages` 之前调用，把 CI 工作区里被转成 CRLF 的文本归一为 LF，并自检三色卡匹配数为 28。脚本只改工作区文件，不提交、不碰上游文件。

沙盒验证：

```
[normalize-eol] 扫描 2108 个文本文件，归一 61 个 CRLF 文件
[normalize-eol] three-color-cards.md 匹配卡片数 = 28
OK cards.length = 39 questions = 2702
```

## 根因 2：Android Gradle 找不到 tauri 脚本

Tauri 的 `tauri android init` 生成 `src-tauri/gen/android/buildSrc/.../BuildTask.kt`，其中 `rustBuildArm64Release` 任务会 shell 出去执行 Tauri CLI 来编译 Rust cdylib。命令形态由 `crates/tauri-cli/src/mobile/init.rs` 根据启动 CLI 时的包管理器上下文决定；检测到 npm（环境变量 `npm_execpath` 指向 `npm-cli.js`）时生成：

```
npm run -- tauri android android-studio-script ...
```

而上游 `package.json` 的 scripts 只有 `dev` / `build` / `build:pages` / `start` / `test`，**没有 `tauri` 脚本**，`node_modules` 里也没有 `@tauri-apps/cli`（工作流用的是 `npx --yes @tauri-apps/cli@2`）。于是 Gradle 里那个 `npm` 子进程报 `Missing script: "tauri"`，退出码 1 → `:app:rustBuildArm64Release` 失败。

日志里 `Deprecated Gradle features were used in this build` 和 `--warning-mode all` 的提示只是 Gradle 9 的弃用警告，不是失败原因；`Configuration cache entry stored` 也是正常信息。

### 修复

新增 `tools/prepare-tauri-cli.mjs`，在 `android init` 前执行（只改 CI 工作区）：

1. `npm pkg set scripts.tauri=tauri` —— 让 `npm run -- tauri ...` 能找到脚本
2. `npm i -D @tauri-apps/cli@2 --no-save` —— 让 `node_modules/.bin/tauri` 存在

同时把 Android job 的 `android init` 和 `android build` 两条命令从 `npx --yes @tauri-apps/cli@2 ...` 改为 `npm run tauri -- ...`，使 `tauri android init` 在 npm 脚本上下文中执行，生成的 Gradle BuildTask 自然指向可用的 `npm run -- tauri ...`。

Windows job 不需要这套（没有 Gradle BuildTask），保留 `npx` 即可。

## 根因 3：Windows 上 `execFileSync('npx', ...)` 找不到 npx

CRLF 修好之后，`server/bank.mjs` 能正常 import，于是执行流第一次走到 `tools/build_static.mjs` 第 11 行：

```js
execFileSync('npx', ['tsc', '--noEmit'], { stdio: 'inherit' })
execFileSync('npx', ['vite', 'build'], { ... })
```

Windows 的 `actions/setup-node` 只在 PATH 里放 `npx.cmd`（npm 的 cmd shim），没有无扩展名的 `npx`。Node 的 `execFileSync` 不带 `shell` 时不会用 `cmd.exe` 去解析 `.cmd`，于是：

```
Error: spawnSync npx ENOENT   (errno -4058, syscall: 'spawnSync npx', path: 'npx')
```

这也解释了为什么第一轮日志没出现它：ESM 的静态 import 先加载 `../server/bank.mjs`，CRLF 版在那一步就抛 TypeError，模块体根本没执行。

注意这跟 Gradle 无关。你贴的 Gradle CLI 文档里 `--warning-mode all` 只列弃用警告；要看子进程真实错误用 `--stacktrace` / `--info`。当前的错误发生在 npm 脚本里，连 Gradle 都还没启动。

### 修复

新增 `tools/patch-build-static.mjs`，在两个 job 的 `npm ci` 之后、`build:pages` 之前调用（只改 CI 工作区，不提交、幂等）。把两处调用改成用当前 Node 直接执行本地入口：

```js
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit'], { stdio: 'inherit' })
execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], { ... })
```

`typescript@5.9.3` 的 bin 是 `bin/tsc`，`vite@7.3.8` 的 bin 是 `bin/vite.js`，两者都在 devDependencies，`npm ci` 后必然存在。这个写法不依赖 `npx` / `npm.cmd` / shell / PATH，Linux 与 Windows 一致。

沙盒验证（用桩替换真实 tsc/vite 以验证调用形式与后续链路）：

```
[build:pages] Building frontend with VITE_STATIC=1 VITE_BASE=./
[stub tsc] --noEmit
[stub vite] build
[build:pages] Exporting 2702 questions and 39 cards...
[build:pages] Exam info ready: source=offline, batch=2026年下半年软考, regions=35 ...
[build:pages] Copied data/assets -> dist/data/assets
[build:pages] Done! Static site generated in dist/
```

`npm ci` 后 `node_modules` 里是真实的 tsc/vite，产出的 `dist/` 就是完整前端。

## 根因 4：`relaunch()` 是 JS API，Rust 侧叫 `restart()`

前端构建过了、Android 也成功了，Windows 最后卡在 Tauri 壳的 Rust 编译：

```
error[E0599]: no method named `relaunch` found for struct `AppHandle<R>`
   --> src\lib.rs:131:13
warning: unused import: `Manager`
```

`relaunch()` 来自前端包 `@tauri-apps/plugin-process` 的 JS API（`await relaunch()`），**Rust 侧没有这个方法**。Tauri 2 里 `AppHandle<Wry>` 的固有方法是 `restart()`（官方进程插件文档也明确写「请注意 app 是 AppHandle 的实例：`app.restart()`」），新版返回 `!`。

`warning: unused import: Manager` 是同一处的连带信息：`app.config()` / `app.handle()` 在 Tauri 2 里是固有方法，`WebviewWindowBuilder::from_config` 的泛型约束也不需要把 trait 导入作用域，所以 `use tauri::Manager` 纯属多余。

Android 之所以不受影响：`install_app_update` 的桌面实现在 `#[cfg(not(any(target_os = "android", target_os = "ios")))]` 分支里，移动端走的是同名占位命令，根本不编译这行。

### 修复（改仓库文件，需要 commit）

`src-tauri/src/lib.rs` 三处小改：

1. `use tauri::{Manager, WebviewWindowBuilder};` → `use tauri::WebviewWindowBuilder;`
2. `app.relaunch();` → `app.restart();`
3. 函数上加 `#[allow(unreachable_code)]`，因为 `restart()` 返回 `!`，其后的 `Ok(())` 会触发不可达代码警告（不是错误，但顺手清干净）

没有引入新 crate：`restart()` 是 `tauri = "2"` 自带的，不需要 `tauri-plugin-process` 的 Rust 依赖或插件注册。行为与原设计一致——updater 下载安装签名包后重启应用。

**注意**：`restart()` 在 Windows 上会立即重启进程，而 NSIS 安装器本身可能也会拉起应用。若实测出现双实例，把这一行换成 `app.request_restart();`（较新 Tauri 2 提供，触发 `ExitRequested` 而非立即重启），或干脆去掉——安装器通常会自行重启。当前先保持最小改动。

## 怎么应用补丁

补丁包里是**全量替换**的文件，解压覆盖到 fork 仓库根目录：

```bash
unzip ArchPrep_CI修复补丁.zip -d .
git status
git add .github/workflows/release.yml tools/normalize-eol.mjs tools/prepare-tauri-cli.mjs docs/
git commit -m "fix(ci): normalize LF on Windows checkout and prepare Tauri CLI for Android Gradle task"
git push
```

然后重新触发（二选一）：

```bash
# 重跑失败的 workflow（GitHub Actions 页面点 Re-run all jobs），或
git tag -f v1.0.0 && git push -f origin v1.0.0     # 强制重建同一 tag
```

**注意**：如果之前那个 tag 已经产生了 Release，先删掉旧 Release 再重跑，否则 `softprops/action-gh-release` 会往同一个 Release 追加产物。

## 验证清单

- [ ] Windows job 的 `Normalize line endings (LF)` 输出 `匹配卡片数 = 28`
- [ ] Windows job 的 `Build offline static frontend` 输出 `[build:pages] Exporting ... questions`
- [ ] Android job 的 `Prepare Tauri CLI for Gradle build task` 输出 `就绪：npm run tauri -- android ... 可用`
- [ ] Android job 走到 `Build Android APK` 并在 Release 里出现 `ArchPrep_<版本>_arm64.apk`
- [ ] Release 里同时有 `.exe` / `.msi` / `.zip` / `latest.json`

## 以后 Gradle 再报错怎么查

你贴的 Gradle 命令行文档里的参数用得上，但只用于定位，不参与修复：

```bash
cd src-tauri/gen/android
./gradlew :app:rustBuildArm64Release --stacktrace --info --warning-mode all
```

或在 Tauri 命令上加 `--verbose`：

```bash
npm run tauri -- android build --apk --debug --target aarch64 --split-per-abi --verbose
```

`--warning-mode all` 只列弃用警告；要看到 npm/node 子进程的真实 stderr，用 `--stacktrace` / `--info` / `--debug`。`--scan` 会发布 Build Scan，需要同意条款，CI 里一般不用。
