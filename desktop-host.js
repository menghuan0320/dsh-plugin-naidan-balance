/**
 * Host-side lifecycle manager for the Windows transparent desktop pet helper.
 *
 * - Spawns `desktop/naidan-desktop.ps1` (native Windows WPF layered window)
 *   when DSH starts on Windows and `desktopFloat` is enabled.
 * - Syncs non-sensitive balance snapshots atomically to `$DSH_HOME/cache/naidan-balance-state.json`
 *   (API key is NEVER written to disk or exposed to the desktop helper).
 * - Watches `$DSH_HOME/cache/naidan-balance-refresh.req` so clicking Naidan on
 *   the desktop triggers an immediate live DeepSeek balance refresh in DSH.
 * - Cleanly terminates the helper when DSH closes (`dispose()`), plus passes
 *   `process.pid` so the helper self-exits if DSH is force-killed.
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
  const scriptFile = resolve(packageRoot, 'desktop', 'naidan-desktop.ps1')
  const assetFile = resolve(packageRoot, 'assets', 'naidan.png')

  const supported = platform === 'win32' && existsSync(scriptFile)
  let enabled = Boolean(options.enabled) && supported
  let child = null
  let disposed = false
  let lastRefreshToken = ''
  let lastSnapshot = null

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

  function start() {
    if (disposed || !supported || !enabled) return false
    if (child && !child.killed && child.exitCode === null) return true

    ensureDir()
    if (lastSnapshot) writeState(lastSnapshot)

    const psExe = process.env.SystemRoot
      ? join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      : 'powershell.exe'

    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle', 'Hidden',
      '-STA',
      '-ExecutionPolicy', 'Bypass',
      '-File', scriptFile,
      '-ParentPid', String(process.pid),
      '-StateFile', stateFile,
      '-RefreshFile', refreshFile,
      '-AssetPath', assetFile,
      '-PrefsFile', prefsFile,
    ]
    const origin = getOrigin()
    if (origin) {
      args.push('-Origin', origin)
    }

    try {
      const proc = spawnImpl(psExe, args, {
        stdio: 'ignore',
        windowsHide: true,
        detached: false,
      })
      child = proc
      proc.on('exit', () => {
        if (child === proc) child = null
      })
      proc.on('error', () => {
        if (child === proc) child = null
      })
      return true
    } catch {
      child = null
      return false
    }
  }

  function stop() {
    if (!child) return
    const proc = child
    child = null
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
    }
  }

  // Poll refresh trigger file written by the desktop helper when user clicks Naidan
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
