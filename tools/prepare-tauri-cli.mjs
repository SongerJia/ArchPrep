// 为 Android 的 Gradle BuildTask 准备可被 npm 调用的 Tauri CLI。
//
// 背景：tauri android init 生成的 BuildTask.kt 会 shell 出
//   npm run -- tauri android android-studio-script ...
// 来编译 Rust cdylib（见 tauri-cli/src/mobile/init.rs 的 npm_execpath 判定）。
// 上游 package.json 没有 "tauri" 脚本，node_modules 也没装 @tauri-apps/cli，
// 于是 Gradle 的 :app:rustBuildArm64Release 里 npm 以 "Missing script: tauri" 退出 1。
//
// 本脚本只在 CI 工作区改动 package.json / node_modules，不提交，
// 因此不触碰上游文件，合并上游提交零冲突。
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'

const run = (cmd, args) => {
  console.log(`[prepare-tauri-cli] ${cmd} ${args.join(' ')}`)
  execFileSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' })
}

// 1. 给 package.json 加 "tauri": "tauri"（npm 自带命令，仅改 CI 工作区）
const pkg = JSON.parse(execFileSync('npm', ['pkg', 'get', 'scripts.tauri'], { encoding: 'utf8' }).trim() || '{}')
if (pkg.scripts?.tauri !== 'tauri') {
  run('npm', ['pkg', 'set', 'scripts.tauri=tauri'])
} else {
  console.log('[prepare-tauri-cli] scripts.tauri 已存在')
}

// 2. 本地安装 CLI，让 npm run tauri 能解析到 node_modules/.bin/tauri
const localCli = 'node_modules/@tauri-apps/cli/tauri.js'
if (!existsSync(localCli)) {
  run('npm', ['i', '-D', '@tauri-apps/cli@2', '--no-save', '--no-audit', '--no-fund'])
} else {
  console.log('[prepare-tauri-cli] 本地 @tauri-apps/cli 已存在')
}
if (!existsSync(localCli)) {
  console.error('[prepare-tauri-cli] 本地 CLI 安装失败')
  process.exit(1)
}
console.log('[prepare-tauri-cli] 就绪：npm run tauri -- android ... 可用')
