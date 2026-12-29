// 从 Tauri 打包产物生成 updater 静态清单 latest.json。
// 用法：APP_VERSION=1.0.0 RELEASE_TAG=v1.0.0 REPO=SongerJia/ArchPrep node tools/make-latest-json.mjs
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const version = (process.env.APP_VERSION || '').trim().replace(/^v/, '')
const tag = (process.env.RELEASE_TAG || `v${version}`).trim()
const repo = (process.env.REPO || 'SongerJia/ArchPrep').trim()
const bundleRoot = 'src-tauri/target/release/bundle'
const outDir = 'dist-release'

// Tauri 2 的 createUpdaterArtifacts: true 在 Windows 上生成的更新包是
// NSIS 的 *-setup.exe，签名为同目录下的 *.exe.sig；
// "v1Compatible" 才会额外产出 *.nsis.zip / *.msi.zip + .zip.sig。
// 因此不能只找 .zip，按 .sig 文件反推被签名的产物最稳。
function walk(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

const allFiles = walk(bundleRoot)
console.log(`[make-latest-json] 扫描 ${bundleRoot}，共 ${allFiles.length} 个文件`)
for (const f of allFiles) console.log(`  - ${relative(bundleRoot, f)}`)

const sigFiles = allFiles.filter((f) => f.endsWith('.sig'))
const candidates = []
for (const sig of sigFiles) {
  const payload = sig.slice(0, -4) // 去掉 ".sig"
  if (!existsSync(payload)) continue
  const rel = relative(bundleRoot, payload)
  candidates.push({
    payload,
    rel,
    file: payload.split(/[\\/]/).pop(),
    sig: readFileSync(sig, 'utf8').trim(),
  })
}

// 优先级：NSIS setup.exe（Tauri 2 默认）> nsis.zip > msi.zip > 其它 zip > 其它
function rank(c) {
  const n = c.rel.toLowerCase()
  if (n.includes('nsis') && c.file.endsWith('.exe')) return 0
  if (n.endsWith('.nsis.zip')) return 1
  if (n.endsWith('.msi.zip')) return 2
  if (c.file.endsWith('.zip')) return 3
  return 4
}
candidates.sort((a, b) => rank(a) - rank(b) || a.rel.localeCompare(b.rel))

if (!candidates.length) {
  const installers = allFiles.filter((f) => /\.(exe|msi|zip)$/i.test(f))
  console.error('[make-latest-json] 未找到任何「更新包 + 同名 .sig」组合。')
  if (installers.length) {
    console.error('  找到了安装包但缺签名文件：')
    for (const f of installers) console.error(`    - ${relative(bundleRoot, f)}`)
    console.error('  说明 tauri build 没有完成签名。请检查：')
    console.error('    1. TAURI_SIGNING_PRIVATE_KEY 是否为私钥全文（不是公钥、不是路径）')
    console.error('    2. 无密码密钥不要创建 TAURI_SIGNING_PRIVATE_KEY_PASSWORD（空值 Secret 会当作 Some("")）')
    console.error('    3. 带密码密钥需保证密码一字不差')
  } else {
    console.error(`  连安装包都没找到，请确认 ${bundleRoot} 存在且打包成功。`)
  }
  console.error('  另确认 tauri.conf.json 的 bundle.createUpdaterArtifacts 为 true 或 "v1Compatible"。')
  process.exit(1)
}

const picked = candidates[0]
console.log(`[make-latest-json] 选中更新包: ${picked.rel}`)
for (const c of candidates.slice(1)) console.log(`  备选: ${c.rel}`)

const url = `https://github.com/${repo}/releases/download/${tag}/${picked.file}`
const manifest = {
  version,
  notes: `ArchPrep ${version}：题库与功能更新（详见 Release 说明）`,
  pub_date: new Date().toISOString(),
  platforms: {
    'windows-x86_64': { signature: picked.sig, url },
  },
}

mkdirSync(outDir, { recursive: true })
const out = join(outDir, 'latest.json')
writeFileSync(out, JSON.stringify(manifest, null, 2) + '\n')
console.log(`[make-latest-json] ${out}`)
console.log(`[make-latest-json] url=${url}`)
console.log(`[make-latest-json] signature=${picked.sig.slice(0, 24)}…`)
