// 在 CI 构建前把发版版本号与 updater 公钥写入 Tauri 配置。
// 用法：APP_VERSION=1.0.0 TAURI_UPDATER_PUBKEY=... node tools/prepare-build.mjs
import { readFileSync, writeFileSync } from 'node:fs'

const version = (process.env.APP_VERSION || '').trim().replace(/^v/, '')
const pubkey = (process.env.TAURI_UPDATER_PUBKEY || '').trim()

if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) {
  console.error(`[prepare-build] APP_VERSION 非法: "${version}"，需要 SemVer（如 1.0.0）`)
  process.exit(1)
}

const confPath = 'src-tauri/tauri.conf.json'
const conf = JSON.parse(readFileSync(confPath, 'utf8'))
conf.version = version
if (pubkey) conf.plugins.updater.pubkey = pubkey
writeFileSync(confPath, JSON.stringify(conf, null, 2) + '\n')
console.log(`[prepare-build] tauri.conf.json -> version=${version}, pubkey=${conf.plugins.updater.pubkey.slice(0, 12)}…`)

const cargoPath = 'src-tauri/Cargo.toml'
const cargo = readFileSync(cargoPath, 'utf8')
const before = cargo
const after = cargo.replace(/^(\[package\][\s\S]*?^version\s*=\s*)"[^"]+"/m, `$1"${version}"`)
if (after === before && !cargo.includes(`version = "${version}"`)) {
  console.error('[prepare-build] 未能更新 Cargo.toml 的 [package] version')
  process.exit(1)
}
writeFileSync(cargoPath, after)
console.log(`[prepare-build] Cargo.toml -> version=${version}`)
