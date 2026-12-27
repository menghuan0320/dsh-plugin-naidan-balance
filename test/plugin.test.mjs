import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ASSET_NAIDAN_PATH,
  BALANCE_API_PATH,
  DESKTOP_API_PATH,
  DESKTOP_HTML_PATH,
  PREVIEW_PATH,
  WECHAT_ACK_PATH,
  WECHAT_API_PATH,
  WECHAT_CONFIG_PATH,
  WECHAT_TEST_PATH,
  apply,
  createBalanceTracker,
  normalizeConfig,
  parseBalancePayload,
} from '../index.js'
import { createDesktopFloatController } from '../desktop-host.js'
import { createWeChatNotifier, isWeChatCandidateHandler, matchVipContact, normalizeContacts, parseToastXml } from '../wechat-notify.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

test('normalizeConfig applies sane defaults and clamps invalid values', () => {
  const d = normalizeConfig({})
  assert.equal(d.apiKeyEnv, 'DEEPSEEK_API_KEY')
  assert.equal(d.baseUrl, 'https://api.deepseek.com')
  assert.equal(d.endpoint, '/user/balance')
  assert.equal(d.refreshMs, 30000)
  assert.equal(d.lowBalanceThreshold, 5)

  const c = normalizeConfig({
    baseUrl: 'https://api.deepseek.com///',
    endpoint: 'user/balance',
    refreshMs: 100, // too small, falls back
    lowBalanceThreshold: 12.5,
  })
  assert.equal(c.baseUrl, 'https://api.deepseek.com')
  assert.equal(c.endpoint, '/user/balance')
  assert.equal(c.refreshMs, 30000)
  assert.equal(c.lowBalanceThreshold, 12.5)
})

test('parseBalancePayload prefers CNY and parses numbers safely', () => {
  const parsed = parseBalancePayload({
    is_available: true,
    balance_infos: [
      { currency: 'USD', total_balance: '1.50', granted_balance: '0.00', topped_up_balance: '1.50' },
      { currency: 'CNY', total_balance: '42.68', granted_balance: '2.68', topped_up_balance: '40.00' },
    ],
  })
  assert.equal(parsed.is_available, true)
  assert.equal(parsed.primary.currency, 'CNY')
  assert.equal(parsed.primary.total, 42.68)
  assert.equal(parsed.primary.granted, 2.68)
  assert.equal(parsed.primary.toppedUp, 40)
})

test('createBalanceTracker tracks spending, recharge, and error recovery', () => {
  const tracker = createBalanceTracker({ lowBalanceThreshold: 5 })
  assert.equal(tracker.getSnapshot().status, 'loading')

  const s1 = tracker.recordSuccess({
    is_available: true,
    balance_infos: [{ currency: 'CNY', total_balance: '50.00', granted_balance: '0.00', topped_up_balance: '50.00' }],
  }, 1000)
  assert.equal(s1.status, 'ok')
  assert.equal(s1.deltaSeq, 0)
  assert.equal(s1.sessionSpent, 0)

  // Spend 0.03
  const s2 = tracker.recordSuccess({
    is_available: true,
    balance_infos: [{ currency: 'CNY', total_balance: '49.97', granted_balance: '0.00', topped_up_balance: '49.97' }],
  }, 2000)
  assert.equal(s2.deltaSeq, 1)
  assert.equal(s2.lastDelta, -0.03)
  assert.equal(s2.sessionSpent, 0.03)

  // Recharge +20.00
  const s3 = tracker.recordSuccess({
    is_available: true,
    balance_infos: [{ currency: 'CNY', total_balance: '69.97', granted_balance: '0.00', topped_up_balance: '69.97' }],
  }, 3000)
  assert.equal(s3.deltaSeq, 2)
  assert.equal(s3.lastDelta, 20)
  assert.equal(s3.sessionSpent, 0.03)

  // Error preserves last known primary balance
  const s4 = tracker.recordError(new Error('network blip'), 4000)
  assert.equal(s4.status, 'error')
  assert.equal(s4.error, 'network blip')
  assert.equal(s4.primary.total, 69.97)
})

test('host apply registers routes, never leaks API key, and serves assets', async () => {
  const routes = new Map()
  const cleanups = []
  const origFetch = globalThis.fetch
  const secretKey = 'sk-test-super-secret-value-12345'

  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://api.deepseek.com/user/balance')
    assert.equal(init.headers.Authorization, `Bearer ${secretKey}`)
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => ({
        is_available: true,
        balance_infos: [{ currency: 'CNY', total_balance: '18.88', granted_balance: '0.88', topped_up_balance: '18.00' }],
      }),
    }
  }

  try {
    const fakeCtx = {
      credentials: {
        resolve: async (key) => (key === 'DEEPSEEK_API_KEY' ? { value: secretKey } : undefined),
      },
      webServer: {
        register: (def) => {
          routes.set(def.path, def)
          return () => routes.delete(def.path)
        },
      },
      effect: (fn) => {
        const dispose = fn()
        if (typeof dispose === 'function') cleanups.push(dispose)
      },
    }

    apply(fakeCtx, { refreshMs: 60000, desktopFloat: false, wechatNotify: false })
    assert.ok(routes.has(BALANCE_API_PATH))
    assert.ok(routes.has(DESKTOP_API_PATH))
    assert.ok(routes.has(DESKTOP_HTML_PATH))
    assert.ok(routes.has(WECHAT_API_PATH))
    assert.ok(routes.has(WECHAT_CONFIG_PATH))
    assert.ok(routes.has(WECHAT_ACK_PATH))
    assert.ok(routes.has(WECHAT_TEST_PATH))
    assert.ok(routes.has(ASSET_NAIDAN_PATH))
    assert.ok(routes.has(PREVIEW_PATH))

    // Call balance API route
    let statusCode = 0
    let bodyBuf = null
    await routes.get(BALANCE_API_PATH).handler(
      { method: 'GET', url: `${BALANCE_API_PATH}?refresh=1` },
      {
        writeHead: (code) => { statusCode = code },
        end: (data) => { bodyBuf = data },
      },
    )
    assert.equal(statusCode, 200)
    const bodyText = String(bodyBuf)
    assert.ok(!bodyText.includes(secretKey), 'API key must NEVER appear in response')
    const json = JSON.parse(bodyText)
    assert.equal(json.status, 'ok')
    assert.equal(json.primary.total, 18.88)

    // Call naidan.png route
    let pngStatus = 0
    let pngData = null
    await routes.get(ASSET_NAIDAN_PATH).handler(
      { method: 'GET', url: ASSET_NAIDAN_PATH },
      {
        writeHead: (code) => { pngStatus = code },
        end: (data) => { pngData = data },
      },
    )
    assert.equal(pngStatus, 200)
    assert.ok(Buffer.isBuffer(pngData) && pngData.byteLength > 10000)

    // Verify client.js is syntactically valid, registers shell.overlay, and renders cleanly
    const clientSrc = await readFile(resolve(ROOT, 'client.js'), 'utf8')
    let registeredModule = null
    const mockWin = {
      __ModuleLoader__: {
        load: (mod) => { registeredModule = mod },
      },
      innerWidth: 1280,
      innerHeight: 720,
      addEventListener: () => {},
      removeEventListener: () => {},
    }
    const runner = new Function('window', clientSrc)
    runner(mockWin)
    assert.equal(registeredModule.id, 'dsh-plugin-naidan-balance')
    assert.equal(typeof registeredModule.factory, 'function')

    // Mock React and DSH slots service to smoke-test apply() + component render
    const mockReact = {
      Fragment: Symbol('Fragment'),
      createElement: (type, props, ...children) => ({ type, props, children }),
      useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
      useEffect: () => {},
      useRef: (v) => ({ current: v }),
      useCallback: (fn) => fn,
    }
    const exported = registeredModule.factory((id) => {
      if (id === 'react') return mockReact
      throw new Error('Unexpected require: ' + id)
    })
    assert.deepEqual(exported.inject, ['slots'])
    let OverlayComponent = null
    exported.apply({
      slots: {
        inject: (slotName, fn) => {
          assert.equal(slotName, 'shell.overlay')
          fn()
        },
        register: (meta, comp) => {
          assert.equal(meta.name, 'shell.overlay')
          assert.equal(meta.id, 'naidan-balance-pet')
          OverlayComponent = comp
          return () => {}
        },
      },
    })
    assert.equal(typeof OverlayComponent, 'function')
    const origWindow = globalThis.window
    globalThis.window = mockWin
    try {
      const tree = OverlayComponent()
      assert.equal(tree.props.className, 'ndb-root')
    } finally {
      globalThis.window = origWindow
    }
  } finally {
    globalThis.fetch = origFetch
    for (const fn of cleanups) fn()
  }
})

test('desktop-host syncs state safely, handles refresh triggers, and ps1 has UTF-8 BOM', async () => {
  const ps1Bytes = await readFile(resolve(ROOT, 'desktop', 'naidan-desktop.ps1'))
  assert.equal(ps1Bytes[0], 0xef, 'naidan-desktop.ps1 must have UTF-8 BOM for Windows PowerShell 5.1')
  assert.equal(ps1Bytes[1], 0xbb)
  assert.equal(ps1Bytes[2], 0xbf)
  const wvBytes = await readFile(resolve(ROOT, 'desktop', 'naidan-webview2.ps1'))
  assert.equal(wvBytes[0], 0xef, 'naidan-webview2.ps1 must have UTF-8 BOM for Windows PowerShell 5.1')
  assert.equal(wvBytes[1], 0xbb)
  assert.equal(wvBytes[2], 0xbf)

  const dir = await mkdtemp(join(tmpdir(), 'naidan-desktop-test-'))
  try {
    let spawned = null
    let killed = false
    let refreshCount = 0
    const ctrl = createDesktopFloatController({
      packageRoot: ROOT,
      platform: 'win32',
      enabled: true,
      cacheDir: dir,
      watchRefresh: false,
      getOrigin: () => 'http://127.0.0.1:4321',
      onRefreshRequest: () => { refreshCount += 1 },
      spawn: (exe, args) => {
        spawned = { exe, args }
        return {
          killed: false,
          exitCode: null,
          on: () => {},
          kill: () => { killed = true },
        }
      },
    })

    ctrl.writeState({ status: 'ok', primary: { total: 25.5, currency: 'CNY' }, deltaSeq: 1 })
    const saved = JSON.parse(await readFile(ctrl.stateFile, 'utf8'))
    assert.equal(saved.primary.total, 25.5)
    assert.equal(saved.origin, 'http://127.0.0.1:4321')

    assert.equal(ctrl.start(), true)
    assert.ok(spawned && spawned.args.includes('-STA'))
    assert.ok(spawned.args.some((a) => String(a).includes('naidan-webview2.ps1')))
    assert.equal(ctrl.status().active, true)
    assert.equal(ctrl.status().renderer, 'webview2')

    ctrl.dispose()
    assert.equal(killed, true)
    assert.equal(ctrl.status().active, false)
    assert.equal(refreshCount, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('wechat-notify parses Toast XML, matches VIP contacts, and persists alerts until acknowledged', async () => {
  const xmlBuf = new Uint8Array(Buffer.from('<toast><visual><binding><text>妈妈</text><text>晚上回家吃饭吗 &amp; 带点水果</text></binding></visual></toast>', 'utf8'))
  const parsed = parseToastXml(xmlBuf)
  assert.equal(parsed.title, '妈妈')
  assert.equal(parsed.body, '晚上回家吃饭吗 & 带点水果')

  assert.deepEqual(normalizeContacts('妈妈, 老板，文件传输助手\n妈妈'), ['妈妈', '老板', '文件传输助手'])
  assert.equal(isWeChatCandidateHandler('WeixinShare_abc!Weixin', '', 'wechat'), true)
  assert.equal(isWeChatCandidateHandler('{E7504AB1-8F86-470F-9102-F150EE9321E3}', '', 'wechat'), true)
  assert.equal(isWeChatCandidateHandler('electron.app.Antigravity', '', 'wechat'), false)
  assert.equal(isWeChatCandidateHandler('electron.app.Antigravity', '', 'all'), true)

  const direct = matchVipContact(parsed, ['妈妈'])
  assert.equal(direct.sender, '妈妈')
  assert.equal(direct.preview, '晚上回家吃饭吗 & 带点水果')

  const group = matchVipContact({ title: '家庭群', body: '妈妈：快回来吃饭' }, ['妈妈'])
  assert.equal(group.sender, '家庭群 · 妈妈')
  assert.equal(group.preview, '快回来吃饭')

  const dir = await mkdtemp(join(tmpdir(), 'naidan-wx-test-'))
  try {
    const wx = createWeChatNotifier({ cacheDir: dir, initialContacts: ['妈妈'], pollMs: 60000 })
    assert.equal(wx.getSnapshot().activeAlert, null)
    wx.triggerAlert({ sender: '妈妈', preview: '到家了吗', matchedContact: '妈妈' })
    const s1 = wx.getSnapshot()
    assert.equal(s1.unreadCount, 1)
    assert.equal(s1.activeAlert.sender, '妈妈')
    assert.equal(s1.activeAlert.preview, '到家了吗')

    // Privacy mode hides preview while keeping alert active
    wx.updateConfig({ hidePreview: true })
    assert.equal(wx.getSnapshot().activeAlert.preview, '')
    assert.equal(wx.getSnapshot().activeAlert.hiddenPreview, true)

    // Acknowledge clears alert
    wx.acknowledge()
    assert.equal(wx.getSnapshot().activeAlert, null)
    assert.equal(wx.getSnapshot().unreadCount, 0)
    wx.dispose()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
