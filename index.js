/**
 * dsh-plugin-naidan-balance — Host half (Node side).
 *
 * Responsibilities:
 *  1. Securely resolve DEEPSEEK_API_KEY via DSH's `credentials` service (with
 *     process.env fallback) and query https://api.deepseek.com/user/balance.
 *     The API key is NEVER sent to the browser or desktop helper.
 *  2. Track balance deltas (spend / recharge) and cumulative session spend so
 *     the round Naidan pet can react with bubbles, floating `-¥0.01` popups,
 *     low-balance alerts, and recharge celebrations.
 *  3. Manage an optional native Windows transparent always-on-top desktop pet
 *     (`desktopFloat: true` by default) that stays visible on the Windows
 *     desktop as long as DSH is running, and auto-exits when DSH closes.
 *  4. Serve local static pet assets and a standalone preview page on DSH's
 *     built-in `webServer`.
 */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDesktopFloatController, resolveDshCacheDir } from './desktop-host.js'
import { createWeChatNotifier } from './wechat-notify.js'

export const name = 'dsh-plugin-naidan-balance'
export const inject = ['credentials', 'webServer']

export const ROUTE_PREFIX = '/naidan-balance'
export const BALANCE_API_PATH = `${ROUTE_PREFIX}/api/balance`
export const DESKTOP_API_PATH = `${ROUTE_PREFIX}/api/desktop`
export const DESKTOP_HTML_PATH = `${ROUTE_PREFIX}/desktop.html`
export const WECHAT_API_PATH = `${ROUTE_PREFIX}/api/wechat`
export const WECHAT_CONFIG_PATH = `${ROUTE_PREFIX}/api/wechat/config`
export const WECHAT_ACK_PATH = `${ROUTE_PREFIX}/api/wechat/ack`
export const WECHAT_TEST_PATH = `${ROUTE_PREFIX}/api/wechat/test`
export const ASSET_NAIDAN_PATH = `${ROUTE_PREFIX}/assets/naidan.png`
export const ASSET_ICON_PATH = `${ROUTE_PREFIX}/assets/icon-180.png`
export const PREVIEW_PATH = `${ROUTE_PREFIX}/preview`

const PACKAGE_ROOT = fileURLToPath(new URL('.', import.meta.url))
const NAIDAN_PNG_FILE = resolve(PACKAGE_ROOT, 'assets', 'naidan.png')
const ICON_PNG_FILE = resolve(PACKAGE_ROOT, 'assets', 'icon-180.png')
const PREVIEW_HTML_FILE = resolve(PACKAGE_ROOT, 'preview.html')
const DESKTOP_HTML_FILE = resolve(PACKAGE_ROOT, 'desktop.html')

export const DEFAULTS = Object.freeze({
  apiKeyEnv: 'DEEPSEEK_API_KEY',
  baseUrl: 'https://api.deepseek.com',
  endpoint: '/user/balance',
  refreshMs: 30000,
  lowBalanceThreshold: 5,
  fetchTimeoutMs: 12000,
  desktopFloat: true,
  wechatNotify: true,
  wechatContacts: [],
  wechatHidePreview: false,
})

export function normalizeConfig(config = {}) {
  const apiKeyEnv = typeof config.apiKeyEnv === 'string' && config.apiKeyEnv.trim()
    ? config.apiKeyEnv.trim()
    : DEFAULTS.apiKeyEnv
  const baseUrl = String(config.baseUrl ?? DEFAULTS.baseUrl).trim().replace(/\/+$/, '') || DEFAULTS.baseUrl
  const rawEndpoint = String(config.endpoint ?? DEFAULTS.endpoint).trim() || DEFAULTS.endpoint
  const endpoint = rawEndpoint.startsWith('/') ? rawEndpoint : `/${rawEndpoint}`
  const refreshMs = Number.isFinite(Number(config.refreshMs)) && Number(config.refreshMs) >= 5000
    ? Math.floor(Number(config.refreshMs))
    : DEFAULTS.refreshMs
  const lowBalanceThreshold = Number.isFinite(Number(config.lowBalanceThreshold)) && Number(config.lowBalanceThreshold) >= 0
    ? Number(config.lowBalanceThreshold)
    : DEFAULTS.lowBalanceThreshold
  const fetchTimeoutMs = Number.isFinite(Number(config.fetchTimeoutMs)) && Number(config.fetchTimeoutMs) >= 2000
    ? Math.floor(Number(config.fetchTimeoutMs))
    : DEFAULTS.fetchTimeoutMs
  const desktopFloat = typeof config.desktopFloat === 'boolean'
    ? config.desktopFloat
    : DEFAULTS.desktopFloat
  const wechatNotify = typeof config.wechatNotify === 'boolean'
    ? config.wechatNotify
    : DEFAULTS.wechatNotify
  const wechatContacts = Array.isArray(config.wechatContacts)
    ? config.wechatContacts
    : typeof config.wechatContacts === 'string'
      ? config.wechatContacts.split(/[\n,，、;；]+/).map((s) => s.trim()).filter(Boolean)
      : DEFAULTS.wechatContacts
  const wechatHidePreview = typeof config.wechatHidePreview === 'boolean'
    ? config.wechatHidePreview
    : DEFAULTS.wechatHidePreview

  return {
    apiKeyEnv,
    baseUrl,
    endpoint,
    refreshMs,
    lowBalanceThreshold,
    fetchTimeoutMs,
    desktopFloat,
    wechatNotify,
    wechatContacts,
    wechatHidePreview,
  }
}

function toFiniteNumber(value) {
  const num = Number(value)
  return Number.isFinite(num) ? num : null
}

function roundMoney(num) {
  return Math.round(num * 10000) / 10000
}

/**
 * Parse the official DeepSeek `/user/balance` payload into a normalized object.
 */
export function parseBalancePayload(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('DeepSeek 余额接口返回了无法解析的数据')
  }
  const isAvailable = Boolean(data.is_available)
  const rawInfos = Array.isArray(data.balance_infos) ? data.balance_infos : []
  const infos = rawInfos
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      currency: typeof item.currency === 'string' && item.currency ? item.currency : 'CNY',
      total_balance: String(item.total_balance ?? '0.00'),
      granted_balance: String(item.granted_balance ?? '0.00'),
      topped_up_balance: String(item.topped_up_balance ?? '0.00'),
      total: toFiniteNumber(item.total_balance) ?? 0,
      granted: toFiniteNumber(item.granted_balance) ?? 0,
      toppedUp: toFiniteNumber(item.topped_up_balance) ?? 0,
    }))

  const primary = infos.find((entry) => entry.currency === 'CNY') ?? infos[0] ?? null

  return {
    is_available: isAvailable,
    balance_infos: infos.map(({ currency, total_balance, granted_balance, topped_up_balance }) => ({
      currency,
      total_balance,
      granted_balance,
      topped_up_balance,
    })),
    primary,
  }
}

/**
 * Stateful balance tracker that records deltas, recharge events, and cumulative
 * spend during the current DSH process lifetime.
 */
export function createBalanceTracker(options = {}) {
  const lowBalanceThreshold = Number.isFinite(options.lowBalanceThreshold)
    ? options.lowBalanceThreshold
    : DEFAULTS.lowBalanceThreshold

  let state = {
    status: 'loading',
    balance: null,
    primary: null,
    error: null,
    fetchedAt: 0,
    sessionStartBalance: null,
    sessionSpent: 0,
    lastDelta: 0,
    deltaSeq: 0,
    lastCurrency: null,
    lowBalanceThreshold,
  }

  return {
    getSnapshot() {
      return {
        status: state.status,
        balance: state.balance,
        primary: state.primary,
        error: state.error,
        fetchedAt: state.fetchedAt,
        sessionStartBalance: state.sessionStartBalance,
        sessionSpent: state.sessionSpent,
        lastDelta: state.lastDelta,
        deltaSeq: state.deltaSeq,
        lowBalanceThreshold: state.lowBalanceThreshold,
      }
    },

    recordSuccess(rawPayload, now = Date.now()) {
      const parsed = parseBalancePayload(rawPayload)
      const primary = parsed.primary
      let sessionStartBalance = state.sessionStartBalance
      let sessionSpent = state.sessionSpent
      let lastDelta = state.lastDelta
      let deltaSeq = state.deltaSeq
      let lastCurrency = state.lastCurrency

      if (primary) {
        const currentTotal = primary.total
        if (sessionStartBalance === null || (lastCurrency !== null && lastCurrency !== primary.currency)) {
          sessionStartBalance = currentTotal
          sessionSpent = 0
          lastDelta = 0
          lastCurrency = primary.currency
        } else if (state.primary && state.primary.currency === primary.currency) {
          const diff = roundMoney(currentTotal - state.primary.total)
          if (Math.abs(diff) >= 0.0001) {
            lastDelta = diff
            deltaSeq += 1
            if (diff < 0) {
              sessionSpent = roundMoney(sessionSpent + Math.abs(diff))
            }
          }
        }
      }

      state = {
        ...state,
        status: 'ok',
        balance: {
          is_available: parsed.is_available,
          balance_infos: parsed.balance_infos,
        },
        primary,
        error: null,
        fetchedAt: now,
        sessionStartBalance,
        sessionSpent,
        lastDelta,
        deltaSeq,
        lastCurrency,
      }
      return this.getSnapshot()
    },

    recordError(error, now = Date.now()) {
      const message = error instanceof Error ? error.message : String(error)
      state = {
        ...state,
        status: 'error',
        error: message,
        fetchedAt: now,
      }
      return this.getSnapshot()
    },
  }
}

async function resolveApiKey(ctx, apiKeyEnv) {
  const creds = ctx && typeof ctx.get === 'function' ? ctx.get('credentials') : ctx?.credentials
  if (creds && typeof creds.resolve === 'function') {
    try {
      const resolved = await creds.resolve(apiKeyEnv)
      if (resolved && typeof resolved.value === 'string' && resolved.value.trim()) {
        return resolved.value.trim()
      }
    } catch {
      // Fall through to environment variable fallback.
    }
  }
  const envVal = process.env[apiKeyEnv]
  if (typeof envVal === 'string' && envVal.trim()) {
    return envVal.trim()
  }
  return null
}

async function fetchDeepSeekBalance({ apiKey, baseUrl, endpoint, fetchTimeoutMs, fetchImpl = globalThis.fetch }) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('当前 Node 环境不支持 fetch，请升级至 Node 20+')
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), fetchTimeoutMs)
  try {
    const res = await fetchImpl(`${baseUrl}${endpoint}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    })
    if (!res.ok) {
      if (res.status === 401) {
        throw new Error('API Key 无效或已失效（401），请检查 DeepSeek 凭据')
      }
      throw new Error(`DeepSeek 余额接口返回 ${res.status} ${res.statusText || ''}`.trim())
    }
    return await res.json()
  } catch (error) {
    if (error && typeof error === 'object' && error.name === 'AbortError') {
      throw new Error('查询 DeepSeek 余额超时，请检查网络连接')
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

function sendJson(res, status, payload, method = 'GET') {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(method === 'HEAD' ? undefined : body)
}

async function readJsonBody(req, maxBytes = 4096) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > maxBytes) throw new Error('Payload too large')
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

async function sendStaticFile(req, res, filePath, contentType, cacheControl) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('Method not allowed')
    return
  }
  try {
    const data = await readFile(filePath)
    res.writeHead(200, {
      'content-type': contentType,
      'content-length': String(data.byteLength),
      'cache-control': cacheControl,
      'x-content-type-options': 'nosniff',
    })
    res.end(req.method === 'HEAD' ? undefined : data)
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('Not found')
  }
}

export function apply(ctx, rawConfig = {}) {
  const cfg = normalizeConfig(rawConfig)
  const tracker = createBalanceTracker({ lowBalanceThreshold: cfg.lowBalanceThreshold })
  let inFlight = null

  const desktop = createDesktopFloatController({
    packageRoot: PACKAGE_ROOT,
    enabled: cfg.desktopFloat,
    getOrigin: () => (
      ctx.webServer && typeof ctx.webServer.getOrigin === 'function'
        ? ctx.webServer.getOrigin()
        : ''
    ),
    onRefreshRequest: () => {
      void refresh()
    },
  })

  const wechat = createWeChatNotifier({
    cacheDir: resolveDshCacheDir(),
    enabled: cfg.wechatNotify,
    initialContacts: cfg.wechatContacts,
    hidePreview: cfg.wechatHidePreview,
    onAlertChange: () => {
      desktop.writeState(buildResponseSnapshot())
    },
  })

  function buildResponseSnapshot() {
    return {
      ...tracker.getSnapshot(),
      desktopFloat: desktop.status(),
      wechat: wechat.getSnapshot(),
    }
  }

  async function refresh() {
    if (inFlight !== null) return inFlight
    inFlight = (async () => {
      try {
        const apiKey = await resolveApiKey(ctx, cfg.apiKeyEnv)
        if (!apiKey) {
          throw new Error(`未配置凭据 ${cfg.apiKeyEnv}（请在 DSH 设置 → 模型 或 ~/.dsh/.credentials.yaml 中配置）`)
        }
        const payload = await fetchDeepSeekBalance({
          apiKey,
          baseUrl: cfg.baseUrl,
          endpoint: cfg.endpoint,
          fetchTimeoutMs: cfg.fetchTimeoutMs,
        })
        tracker.recordSuccess(payload)
        desktop.writeState(buildResponseSnapshot())
      } catch (error) {
        tracker.recordError(error)
        desktop.writeState(buildResponseSnapshot())
      } finally {
        inFlight = null
      }
      return buildResponseSnapshot()
    })()
    return inFlight
  }

  // Launch Windows desktop floating Naidan & WeChat notification watcher while DSH runs
  ctx.effect(() => {
    if (cfg.wechatNotify) {
      wechat.start()
    }
    desktop.writeState(buildResponseSnapshot())
    if (cfg.desktopFloat) {
      desktop.start()
    }
    return () => {
      wechat.dispose()
      desktop.dispose()
    }
  }, 'dsh-plugin-naidan-balance: desktop floating window and wechat watcher')

  // Initial fetch & background polling
  void refresh()
  ctx.effect(() => {
    const timer = setInterval(() => {
      void refresh()
    }, cfg.refreshMs)
    if (typeof timer.unref === 'function') timer.unref()
    return () => clearInterval(timer)
  }, 'dsh-plugin-naidan-balance: refresh timer')

  // HTTP routes on DSH webServer (compatible with DSH 0.2.x & 0.3.x)
  ctx.effect(() => {
    const unregisterApi = ctx.webServer.register({
      kind: 'exact',
      path: BALANCE_API_PATH,
      auth: 'anonymous',
      handler: async (req, res) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          sendJson(res, 405, { error: 'method not allowed' }, req.method)
          return
        }
        try {
          const url = new URL(req.url ?? '/', 'http://localhost')
          const current = tracker.getSnapshot()
          if (url.searchParams.get('refresh') === '1' || current.status === 'loading') {
            await refresh()
          }
        } catch {
          // Return latest snapshot even if refresh fails.
        }
        sendJson(res, 200, buildResponseSnapshot(), req.method)
      },
    })

    const unregisterDesktop = ctx.webServer.register({
      kind: 'exact',
      path: DESKTOP_API_PATH,
      handler: async (req, res) => {
        if (req.method === 'GET') {
          sendJson(res, 200, { ok: true, desktopFloat: desktop.status() }, 'GET')
          return
        }
        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'method not allowed' }, req.method)
          return
        }
        try {
          const body = await readJsonBody(req)
          const nextStatus = desktop.setEnabled(Boolean(body && body.enabled))
          sendJson(res, 200, { ok: true, desktopFloat: nextStatus }, 'POST')
        } catch (error) {
          sendJson(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) }, 'POST')
        }
      },
    })

    const unregisterPng = ctx.webServer.register({
      kind: 'exact',
      path: ASSET_NAIDAN_PATH,
      auth: 'anonymous',
      handler: (req, res) => sendStaticFile(req, res, NAIDAN_PNG_FILE, 'image/png', 'public, max-age=86400'),
    })

    const unregisterIcon = ctx.webServer.register({
      kind: 'exact',
      path: ASSET_ICON_PATH,
      auth: 'anonymous',
      handler: (req, res) => sendStaticFile(req, res, ICON_PNG_FILE, 'image/png', 'public, max-age=86400'),
    })

    const unregisterPreview = ctx.webServer.register({
      kind: 'exact',
      path: PREVIEW_PATH,
      auth: 'anonymous',
      handler: (req, res) => sendStaticFile(req, res, PREVIEW_HTML_FILE, 'text/html; charset=utf-8', 'no-cache'),
    })

    const unregisterDesktopHtml = ctx.webServer.register({
      kind: 'exact',
      path: DESKTOP_HTML_PATH,
      auth: 'anonymous',
      handler: (req, res) => sendStaticFile(req, res, DESKTOP_HTML_FILE, 'text/html; charset=utf-8', 'no-cache'),
    })

    const unregisterWechatGet = ctx.webServer.register({
      kind: 'exact',
      path: WECHAT_API_PATH,
      auth: 'anonymous',
      handler: (req, res) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          sendJson(res, 405, { error: 'method not allowed' }, req.method)
          return
        }
        sendJson(res, 200, wechat.getSnapshot(), req.method)
      },
    })

    const unregisterWechatCfg = ctx.webServer.register({
      kind: 'exact',
      path: WECHAT_CONFIG_PATH,
      auth: 'anonymous',
      handler: async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'method not allowed' }, req.method)
          return
        }
        try {
          const body = await readJsonBody(req)
          const next = wechat.updateConfig(body || {})
          sendJson(res, 200, { ok: true, wechat: next }, 'POST')
        } catch (error) {
          sendJson(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) }, 'POST')
        }
      },
    })

    const unregisterWechatAck = ctx.webServer.register({
      kind: 'exact',
      path: WECHAT_ACK_PATH,
      auth: 'anonymous',
      handler: (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'method not allowed' }, req.method)
          return
        }
        sendJson(res, 200, { ok: true, wechat: wechat.acknowledge() }, 'POST')
      },
    })

    const unregisterWechatTest = ctx.webServer.register({
      kind: 'exact',
      path: WECHAT_TEST_PATH,
      auth: 'anonymous',
      handler: async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'method not allowed' }, req.method)
          return
        }
        try {
          const body = await readJsonBody(req)
          const cur = wechat.getSnapshot()
          const sampleContact = (body && body.sender) || cur.contacts[0] || '特别关心好友'
          const next = wechat.triggerAlert({
            sender: sampleContact,
            preview: (body && body.preview) || '给你发了一条新微信！不点奶蛋我会一直提醒哦~',
            matchedContact: sampleContact,
            isTest: true,
          })
          sendJson(res, 200, { ok: true, wechat: next }, 'POST')
        } catch (error) {
          sendJson(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) }, 'POST')
        }
      },
    })

    return () => {
      try { unregisterWechatTest?.() } catch { /* ignore */ }
      try { unregisterWechatAck?.() } catch { /* ignore */ }
      try { unregisterWechatCfg?.() } catch { /* ignore */ }
      try { unregisterWechatGet?.() } catch { /* ignore */ }
      try { unregisterDesktopHtml?.() } catch { /* ignore */ }
      try { unregisterPreview?.() } catch { /* ignore */ }
      try { unregisterIcon?.() } catch { /* ignore */ }
      try { unregisterPng?.() } catch { /* ignore */ }
      try { unregisterDesktop?.() } catch { /* ignore */ }
      try { unregisterApi?.() } catch { /* ignore */ }
    }
  }, 'dsh-plugin-naidan-balance: http routes')
}
