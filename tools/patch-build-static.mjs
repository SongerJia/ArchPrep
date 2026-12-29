// 让 tools/build_static.mjs 在 Windows runner 上不依赖 npx shim。
//
// 背景：上游 build_static.mjs 用
//   execFileSync('npx', ['tsc', '--noEmit'])
//   execFileSync('npx', ['vite', 'build'])
// Windows 的 setup-node 只在 PATH 里放 npx.cmd（npm 的 cmd shim），
// Node 的 execFileSync 不带 shell 时不会用 cmd.exe 解析 .cmd，
// 于是 spawnSync npx ENOENT（errno -4058）。
//
// typescript 与 vite 都在 devDependencies 里，npm ci 之后本地二进制一定存在，
// 所以改成用当前 Node 直接执行本地入口，跨平台且不需要 npx / npm.cmd / shell。
//
// 本脚本只在 CI 工作区改 tools/build_static.mjs，不提交，
// 因此不触碰仓库里的上游文件，合并上游提交零冲突；且幂等可重跑。
import { readFileSync, writeFileSync } from 'node:fs'

const FILE = 'tools/build_static.mjs'
let text = readFileSync(FILE, 'utf8')

if (!text.includes("execFileSync('npx'")) {
  console.log('[patch-build-static] 已是兼容版本，跳过')
  process.exit(0)
}

const before = text
text = text.replace(
  "execFileSync('npx', ['tsc', '--noEmit'], { stdio: 'inherit' })",
  "execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit'], { stdio: 'inherit' })",
)
text = text.replace(
  "execFileSync('npx', ['vite', 'build'], {",
  "execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], {",
)

if (text === before) {
  console.error('[patch-build-static] 未匹配到预期的 npx 调用，请检查上游 build_static.mjs 是否改版')
  process.exit(1)
}
if (text.includes("execFileSync('npx'")) {
  console.error('[patch-build-static] 仍有残留 npx 调用')
  process.exit(1)
}

writeFileSync(FILE, text)
console.log('[patch-build-static] 已改为本地 TypeScript / Vite 入口调用（绕过 npx.cmd 解析）')
