// 从 Tauri 打包产物生成 updater 静态清单 latest.json。
// 用法：APP_VERSION=1.0.0 RELEASE_TAG=v1.0.0 REPO=SongerJia/ArchPrep node tools/make-latest-json.mjs
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const version = (process.env.APP_VERSION || '').trim().replace(/^v/, '')
const tag = (process.env.RELEASE_TAG || `v${version}`).trim()
const repo = (process.env.REPO || 'SongerJia/ArchPrep').trim()
const bundleRoot = 'src-tauri/target/release/bundle'
const outDir = 'dist-release'

const candidates = []
for (const dir of ['nsis', 'msi']) {
  const p = join(bundleRoot, dir)
  if (!existsSync(p)) continue
  for (const f of readdirSync(p)) {
    if (f.endsWith('.zip') && existsSync(join(p, f + '.sig'))) {
      candidates.push({ dir, file: f, sig: readFileSync(join(p, f + '.sig'), 'utf8').trim() })
    }
  }
}

if (!candidates.length) {
  console.error(
    '[make-latest-json] 未找到 .zip + .sig 更新包。请确认 bundle.createUpdaterArtifacts=true 且已设置 TAURI_SIGNING_PRIVATE_KEY。',
  )
  process.exit(1)
}

// 优先使用 NSIS 更新包（与 installMode=passive 的交互一致）。
const picked = candidates.find((c) => c.dir === 'nsis' && c.file.includes('nsis')) || candidates[0]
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
