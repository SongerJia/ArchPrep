/* ArchPrep 二次开发注入脚本：检查更新小组件
 * 通过 Tauri WebviewWindowBuilder::initialization_script 注入，
 * 不修改上游 src/ 下的任何前端文件，合并上游提交时零冲突。
 */
;(function () {
  'use strict'
  if (window.__ARCHPREP_UPDATER__) return
  window.__ARCHPREP_UPDATER__ = true

  var NS = 'ap-up-'
  var invoke = function (cmd, args) {
    var ipc = window.__TAURI_INTERNALS__
    if (!ipc || typeof ipc.invoke !== 'function') return Promise.reject(new Error('Tauri IPC 不可用'))
    return ipc.invoke(cmd, args || {})
  }
  var state = { info: null, loading: false }

  function el(tag, cls, text) {
    var n = document.createElement(tag)
    if (cls) n.className = cls
    if (text != null) n.textContent = text
    return n
  }

  function css() {
    if (document.getElementById(NS + 'style')) return
    var s = document.createElement('style')
    s.id = NS + 'style'
    s.textContent = [
      '.' + NS + 'btn{position:fixed;right:14px;bottom:14px;z-index:2147483000;',
      'border:1px solid #cfe3d8;background:#fff;color:#14644d;border-radius:999px;',
      'padding:7px 13px;font:13px/1.4 system-ui,-apple-system,"Microsoft YaHei",sans-serif;',
      'box-shadow:0 2px 10px rgba(20,100,77,.16);cursor:pointer;opacity:.82;transition:opacity .2s}',
      '.' + NS + 'btn:hover{opacity:1}',
      '.' + NS + 'btn[data-dot="1"]::after{content:"";position:absolute;top:2px;right:3px;',
      'width:8px;height:8px;border-radius:50%;background:#d64545;border:2px solid #fff}',
      '.' + NS + 'mask{position:fixed;inset:0;z-index:2147483100;background:rgba(16,32,26,.42);',
      'display:flex;align-items:center;justify-content:center;padding:18px}',
      '.' + NS + 'card{width:min(420px,100%);background:#fff;border-radius:14px;padding:20px 22px;',
      'box-shadow:0 12px 40px rgba(0,0,0,.24);font:14px/1.65 system-ui,-apple-system,"Microsoft YaHei",sans-serif;color:#24342e}',
      '.' + NS + 'card h3{margin:0 0 10px;font-size:17px;color:#14644d}',
      '.' + NS + 'meta{color:#6a7b73;font-size:12px;margin-bottom:10px}',
      '.' + NS + 'notes{max-height:170px;overflow:auto;white-space:pre-wrap;background:#f6f9f7;',
      'border-radius:8px;padding:10px;font-size:13px;margin:0 0 14px}',
      '.' + NS + 'row{display:flex;gap:8px;justify-content:flex-end}',
      '.' + NS + 'row button{border:1px solid #cfe3d8;background:#fff;border-radius:8px;padding:7px 14px;',
      'cursor:pointer;font-size:13px;color:#14644d}',
      '.' + NS + 'row button.' + NS + 'primary{background:#14644d;color:#fff;border-color:#14644d}',
      '.' + NS + 'row button:disabled{opacity:.5;cursor:default}',
    ].join('')
    document.head.appendChild(s)
  }

  function closeDialog() {
    var m = document.getElementById(NS + 'mask')
    if (m && m.parentNode) m.parentNode.removeChild(m)
  }

  function showDialog(info, err) {
    closeDialog()
    css()
    var mask = el('div', NS + 'mask')
    mask.id = NS + 'mask'
    var card = el('div', NS + 'card')
    card.appendChild(el('h3', null, err ? '检查更新失败' : '检查更新'))
    if (err) {
      card.appendChild(el('div', NS + 'notes', String(err)))
    } else {
      card.appendChild(
        el('div', NS + 'meta', '当前版本 ' + info.currentVersion + (info.hasUpdate ? ' → 最新版本 ' + info.latestVersion : '（已是最新）')),
      )
      if (info.notes) card.appendChild(el('div', NS + 'notes', info.notes))
      else card.appendChild(el('div', NS + 'notes', info.hasUpdate ? '新版本已发布，建议及时更新。' : '暂无可用更新。'))
    }
    var row = el('div', NS + 'row')
    if (!err && info.hasUpdate) {
      var action = el(
        'button',
        NS + 'primary',
        info.platform === 'android' || info.platform === 'ios' ? '前往下载' : '立即下载并安装',
      )
      action.onclick = function () {
        action.disabled = true
        action.textContent = '处理中…'
        var p =
          info.platform === 'android' || info.platform === 'ios'
            ? invoke('open_release', { url: info.downloadUrl })
            : invoke('install_app_update')
        p.then(function () {
          action.textContent = '已发起'
          setTimeout(closeDialog, 1200)
        }).catch(function (e) {
          action.disabled = false
          action.textContent = '重试'
          card.insertBefore(el('div', NS + 'notes', String(e)), row)
        })
      }
      row.appendChild(action)
    }
    var close = el('button', null, '关闭')
    close.onclick = closeDialog
    row.appendChild(close)
    card.appendChild(row)
    mask.appendChild(card)
    mask.onclick = function (e) {
      if (e.target === mask) closeDialog()
    }
    document.body.appendChild(mask)
  }

  function check(silent) {
    if (state.loading) return Promise.resolve(null)
    state.loading = true
    return invoke('check_app_update')
      .then(function (info) {
        state.info = info
        var btn = document.getElementById(NS + 'btn')
        if (btn) btn.setAttribute('data-dot', info && info.hasUpdate ? '1' : '0')
        if (!silent) showDialog(info)
        return info
      })
      .catch(function (e) {
        if (!silent) showDialog(null, String((e && e.message) || e))
        return null
      })
      .then(function (r) {
        state.loading = false
        return r
      })
  }

  function mount() {
    css()
    if (document.getElementById(NS + 'btn')) return
    var btn = el('button', NS + 'btn', '检查更新')
    btn.id = NS + 'btn'
    btn.setAttribute('data-dot', '0')
    btn.title = 'ArchPrep 检查更新'
    btn.onclick = function () {
      check(false)
    }
    document.body.appendChild(btn)
    // 启动后静默检查一次，有新版本只在按钮上标红点，不打断刷题。
    setTimeout(function () {
      check(true)
    }, 3500)
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount)
  } else {
    mount()
  }
})()
