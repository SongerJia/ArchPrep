// CI 构建前把 checkout 可能被转成 CRLF 的文本文件归一为 LF。
// 背景：actions/checkout@v4 在 Windows runner 上默认 core.autocrlf=true，
// 会把 .md/.jsonl/.mjs 等文本文件转成 CRLF；上游 server/bank.mjs 用
// /^## (\d+)\. (.+)\n([\s\S]*?)(?=^## |(?![\s\S]))/gm 解析三色卡，
// CRLF 下匹配数为 0，cards.length 从 39 掉到 11，随后
// `topics[card] || cards[card - 1].title` 对 card=12/13/14/19/24/25/27 越界。
// 本脚本只在 CI 工作区运行，不改动仓库里任何上游文件，合并上游零冲突。
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { extname, join, relative } from 'node:path'

const ROOT = process.cwd()
const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'dist', 'dist-release', 'target', 'gen',
  '.local', 'output', 'tmp', '__pycache__', '.venv',
])
const BINARY_EXT = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.icns',
  '.sqlite', '.db', '.zip', '.gz', '.pdf', '.jks', '.keystore',
  '.ttf', '.otf', '.woff', '.woff2', '.wasm', '.so', '.dll', '.exe', '.apk',
])
const TEXT_EXT = new Set([
  '.md', '.jsonl', '.json', '.mjs', '.js', '.cjs', '.ts', '.tsx',
  '.yml', '.yaml', '.html', '.css', '.svg', '.txt', '.toml', '.py',
  '.sh', '.command', '.rs', '.kt', '.kts', '.gradle', '.properties',
  '.gitignore', '.prettierrc', '.nojekyll',
])

let scanned = 0
let fixed = 0
const samples = []

function walk(dir) {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    const full = join(dir, e.name)
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(full)
      continue
    }
    if (!e.isFile()) continue
    const ext = extname(e.name).toLowerCase()
    const isText = TEXT_EXT.has(ext) || (ext === '' && ['.gitignore'].includes(e.name))
    if (!isText || BINARY_EXT.has(ext)) continue
    let buf
    try {
      if (statSync(full).size > 20 * 1024 * 1024) continue
      buf = readFileSync(full)
    } catch {
      continue
    }
    scanned++
    // 含 NUL 视为二进制，跳过
    if (buf.includes(0)) continue
    if (!buf.includes(13)) continue
    const out = Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n'), 'utf8')
    if (!out.equals(buf)) {
      writeFileSync(full, out)
      fixed++
      if (samples.length < 8) samples.push(relative(ROOT, full))
    }
  }
}

walk(ROOT)
console.log(`[normalize-eol] 扫描 ${scanned} 个文本文件，归一 ${fixed} 个 CRLF 文件`)
if (samples.length) console.log(`[normalize-eol] 样例: ${samples.join(', ')}`)

// 自检：三色卡必须能解析出 28 张，否则上游 build:pages 必崩
const cardsFile = join(ROOT, 'data/knowledge/three-color-cards.md')
try {
  const text = readFileSync(cardsFile, 'utf8')
  const n = [...text.matchAll(/^## (\d+)\. (.+)\n([\s\S]*?)(?=^## |(?![\s\S]))/gm)].length
  console.log(`[normalize-eol] three-color-cards.md 匹配卡片数 = ${n}`)
  if (n < 28) {
    console.error('[normalize-eol] 卡片数不足 28，build:pages 仍会失败，请检查行尾与文件格式')
    process.exit(1)
  }
} catch (e) {
  console.error('[normalize-eol] 无法读取三色卡:', e.message)
  process.exit(1)
}
