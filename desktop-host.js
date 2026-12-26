/**
 * Host-side lifecycle manager for the Windows transparent desktop pet helper.
 *
 * Preferred renderer on Windows: `desktop/naidan-webview2.ps1`, which opens a
 * transparent always-on-top Edge WebView2 window pointing at DSH's own
 * `/naidan-balance/desktop.html` — rendering the 100% verbatim v1.0.0 CSS,
 * jelly animations, Web Audio synth tones, glass bubble, and hover dock.
 *
 * Fallback renderer: `desktop/naidan-desktop.ps1` (pure native WPF) if no local
 * WebServer origin is available or if WebView2 fails to launch.
 *
 * Lifecycle: starts automatically with DSH, tracks `process.pid`, and terminates
 * cleanly when DSH closes (zero leftover background processes).
 */
import { spawn as nodeSpawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

export function resolveDshCacheDir(env = process.env) {
  const dshHome = typeof env.DSH_HOME === 'string' && env.DSH_HOME.trim()
    ? env.DSH_HOME.trim()
    : join(homedir(), '.dsh')
  return join(dshHome, 'cache')
}

export function createDesktopFloatController(options = {}) {
  const packageRoot = options.packageRoot
  const platform = options.platform ?? process.platform
  const spawnImpl = options.spawn ?? nodeSpawn
  const onRefreshRequest = typeof options.onRefreshRequest === 'function' ? options.onRefreshRequest : () => {}
  const getOrigin = typeof options.getOrigin === 'function' ? options.getOrigin : () => ''

  const cacheDir = options.cacheDir || resolveDshCacheDir()
  const stateFile = options.stateFile || join(cacheDir, 'naidan-balance-state.json')
  const refreshFile = options.refreshFile || join(cacheDir, 'naidan-balance-refresh.req')
  const prefsFile = options.prefsFile || join(cacheDir, 'naidan-balance-desktop-prefs.json')
  const webviewScriptFile = resolve(packageRoot, 'desktop', 'naidan-webview2.ps1')
  const wpfScriptFile = resolve(packageRoot, 'desktop', 'naidan-desktop.ps1')
  const assetFile = resolve(packageRoot, 'assets', 'naidan.png')

  const hasWebViewScript = existsSync(webviewScriptFile)
  const hasWpfScript = existsSync(wpfScriptFile)
  const supported = platform === 'win32' && (hasWebViewScript || hasWpfScript)
  let enabled = Boolean(options.enabled) && supported
  let child = null
  let disposed = false
  let lastRefreshToken = ''
  let lastSnapshot = null
  let originRetryTimer = null
  let rendererMode = 'none'

  function ensureDir() {
    try {
      mkdirSync(dirname(stateFile), { recursive: true })
    } catch {
      // ignore mkdir failures
    }
  }

  function writeState(snapshot) {
    lastSnapshot = snapshot
    if (!supported) return
    ensureDir()
    try {
      const payload = {
        ...snapshot,
        origin: getOrigin() || '',
      }
      const tmp = `${stateFile}.${process.pid}.tmp`
      writeFileSync(tmp, JSON.stringify(payload), 'utf8')
      renameSync(tmp, stateFile)
    } catch {
      // best-effort sync
    }
  }

  function psExePath() {
    return process.env.SystemRoot
      ? join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      : 'powershell.exe'
  }

  function spawnScript(scriptFile, extraArgs, mode, onExitFallback) {
    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle', 'Hidden',
      '-STA',
      '-ExecutionPolicy', 'Bypass',
      '-File', scriptFile,
      ...extraArgs,
    ]
    const spawnedAt = Date.now()
    try {
      const proc = spawnImpl(psExePath(), args, {
        stdio: 'ignore',
        windowsHide: true,
        detached: false,
      })
      child = proc
      rendererMode = mode
      proc.on('exit', (code) => {
        if (child === proc) {
          child = null
          rendererMode = 'none'
        }
        // If WebView2 exited quickly with an error (e.g. offline first boot without SDK),
        // seamlessly fall back to native WPF helper.
        if (!disposed && enabled && typeof onExitFallback === 'function' && code && Date.now() - spawnedAt < 10000) {
          onExitFallback()
        }
      })
      proc.on('error', () => {
        if (child === proc) {
          child = null
          rendererMode = 'none'
        }
        if (!disposed && enabled && typeof onExitFallback === 'function') {
          onExitFallback()
        }
      })
      return true
    } catch {
      child = null
      rendererMode = 'none'
      return false
    }
  }

  function startWpfFallback() {
    if (disposed || !supported || !enabled || !hasWpfScript) return false
    if (child && !child.killed && child.exitCode === null) return true
    ensureDir()
    if (lastSnapshot) writeState(lastSnapshot)
    const extra = [
      '-ParentPid', String(process.pid),
      '-StateFile', stateFile,
      '-RefreshFile', refreshFile,
      '-AssetPath', assetFile,
      '-PrefsFile', prefsFile,
    ]
    const origin = getOrigin()
    if (origin) extra.push('-Origin', origin)
    return spawnScript(wpfScriptFile, extra, 'wpf')
  }

  function startWebView(origin) {
    if (disposed || !supported || !enabled || !hasWebViewScript) return false
    if (child && !child.killed && child.exitCode === null) return true
    ensureDir()
    const cleanOrigin = String(origin).replace(/\/+$/, '')
    const url = `${cleanOrigin}/naidan-balance/desktop.html`
    return spawnScript(
      webviewScriptFile,
      [
        '-ParentPid', String(process.pid),
        '-Url', url,
        '-CacheDir', cacheDir,
      ],
      'webview2',
      () => { startWpfFallback() },
    )
  }

  function start() {
    if (disposed || !supported || !enabled) return false
    if (child && !child.killed && child.exitCode === null) return true

    if (originRetryTimer) {
      clearInterval(originRetryTimer)
      originRetryTimer = null
    }

    const origin = getOrigin()
    if (hasWebViewScript && origin) {
      return startWebView(origin)
    }

    if (hasWebViewScript && options.waitForOrigin !== false) {
      // DSH webServer may bind a few hundred ms after apply(); poll briefly before spawning.
      let attempts = 0
      originRetryTimer = setInterval(() => {
        if (disposed || !enabled) {
          clearInterval(originRetryTimer)
          originRetryTimer = null
          return
        }
        attempts += 1
        const liveOrigin = getOrigin()
        if (liveOrigin) {
          clearInterval(originRetryTimer)
          originRetryTimer = null
          startWebView(liveOrigin)
        } else if (attempts >= 20) {
          clearInterval(originRetryTimer)
          originRetryTimer = null
          startWpfFallback()
        }
      }, 250)
      if (typeof originRetryTimer.unref === 'function') originRetryTimer.unref()
      return true
    }

    return startWpfFallback()
  }

  function stop() {
    if (originRetryTimer) {
      clearInterval(originRetryTimer)
      originRetryTimer = null
    }
    if (!child) return
    const proc = child
    child = null
    rendererMode = 'none'
    try {
      proc.kill()
    } catch {
      // ignore kill errors
    }
  }

  function setEnabled(next) {
    if (!supported) return status()
    enabled = Boolean(next)
    if (enabled) start()
    else stop()
    return status()
  }

  function status() {
    const active = Boolean(child && !child.killed && child.exitCode === null)
    return {
      supported,
      enabled,
      active,
      renderer: active ? rendererMode : 'none',
    }
  }

  let pollTimer = null
  if (supported && options.watchRefresh !== false) {
    pollTimer = setInterval(() => {
      if (disposed) return
      try {
        if (!existsSync(refreshFile)) return
        const token = readFileSync(refreshFile, 'utf8').trim()
        if (token && token !== lastRefreshToken) {
          lastRefreshToken = token
          try { unlinkSync(refreshFile) } catch { /* ignore */ }
          onRefreshRequest()
        }
      } catch {
        // ignore transient read errors
      }
    }, 600)
    if (typeof pollTimer.unref === 'function') pollTimer.unref()
  }

  function dispose() {
    disposed = true
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    stop()
  }

  return {
    stateFile,
    refreshFile,
    start,
    stop,
    setEnabled,
    writeState,
    status,
    dispose,
  }
}
