// 为 Tauri 生成的 Android 工程补齐 INTERNET 权限（检查更新需要访问 GitHub API）。
// 用法：node tools/patch-android-manifest.mjs [manifest 路径]
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const path = process.argv[2] || 'src-tauri/gen/android/app/src/main/AndroidManifest.xml'
if (!existsSync(path)) {
  console.error(`[patch-manifest] 未找到 ${path}，请先执行 tauri android init`)
  process.exit(1)
}
let xml = readFileSync(path, 'utf8')
if (xml.includes('android.permission.INTERNET')) {
  console.log('[patch-manifest] INTERNET 权限已存在，跳过')
} else {
  xml = xml.replace(
    /<\/manifest>/,
    '    <uses-permission android:name="android.permission.INTERNET" />\n</manifest>',
  )
  writeFileSync(path, xml)
  console.log(`[patch-manifest] 已写入 INTERNET 权限 -> ${path}`)
}
