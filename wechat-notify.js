/**
 * Windows Notification Center watcher for WeChat VIP contact alerts.
 *
 * Zero-ban safety design:
 *  - NEVER touches, hooks, injects, or reads WeChat's own process/memory/database.
 *  - Only reads Windows' own local notification history SQLite file
 *    (`%LOCALAPPDATA%\Microsoft\Windows\Notifications\wpndatabase.db`) in read-only
 *    snapshot mode using Node 24's built-in `node:sqlite`.
 *  - Zero CPU when idle: skips SQLite reads unless db/wal mtime or size changes.
 *  - Alerts stay active until explicitly acknowledged by clicking Naidan.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)

function loadDatabaseSync() {
  try {
    const mod = require('node:sqlite')
    return mod && typeof mod.DatabaseSync === 'function' ? mod.DatabaseSync : null
  } catch {
    return null
  }
}

export function decodeXmlEntities(text) {
  return String(text || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const cp = parseInt(hex, 16)
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : ''
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10)
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : ''
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

/**
 * Parse a Windows Toast XML payload into `{ title, body, lines }`.
 */
export function parseToastXml(rawPayload) {
  let xml = ''
  if (typeof rawPayload === 'string') {
    xml = rawPayload
  } else if (rawPayload && ArrayBuffer.isView(rawPayload)) {
    xml = Buffer.from(rawPayload.buffer, rawPayload.byteOffset, rawPayload.byteLength).toString('utf8')
  } else if (rawPayload instanceof ArrayBuffer) {
    xml = Buffer.from(rawPayload).toString('utf8')
  }
  if (!xml) return { title: '', body: '', lines: [] }

  const lines = []
  const re = /<text\b[^>]*>([\s\S]*?)<\/text>/gi
  let match
  while ((match = re.exec(xml)) !== null) {
    const cleaned = decodeXmlEntities(match[1]).replace(/\s+/g, ' ').trim()
    if (cleaned) lines.push(cleaned)
  }
  return {
    title: lines[0] || '',
    body: lines.slice(1).join(' ').trim(),
    lines,
  }
}

const KNOWN_NON_WECHAT_RE = /screensketch|windowsstore|antigravity|skydrive|onedrive|microsoftedge|chrome|firefox|windowscommunicationsapps|outlook|securityhealth|defender|settings|explorer/i
const WECHAT_APP_RE = /weixin|wechat|微信|tencent/i
const GENERIC_DESKTOP_HANDLER_RE = /^(\{[0-9a-f-]+\}|NotifyIconGeneratedAumid_)/i

export function isWeChatCandidateHandler(primaryId, displayName, scope = 'wechat') {
  if (scope === 'all') return true
  const pid = String(primaryId || '')
  const name = String(displayName || '')
  const combined = `${pid} ${name}`
  if (WECHAT_APP_RE.test(combined)) return true
  if (KNOWN_NON_WECHAT_RE.test(combined)) return false
  // WeChat 4.x / tray desktop apps sometimes register under an unlabeled GUID or NotifyIcon AUMID.
  // Because contact matching still requires an explicit VIP contact keyword, admitting generic
  // desktop handlers keeps detection reliable across WeChat 3.x and 4.x builds.
  return GENERIC_DESKTOP_HANDLER_RE.test(pid)
}

export function normalizeContacts(input) {
  let list = []
  if (Array.isArray(input)) {
    list = input
  } else if (typeof input === 'string') {
    list = input.split(/[\n,，、;；]+/)
  }
  const seen = new Set()
  const result = []
  for (const raw of list) {
    const item = String(raw || '').trim()
    if (!item || item.length > 60) continue
    const key = item.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(item)
    if (result.length >= 50) break
  }
  return result
}

/**
 * Check if a parsed toast matches any configured VIP contact keyword.
 * Matches sender/title substring, or `contact: message` prefix in group chats.
 */
export function matchVipContact({ title, body }, contacts) {
  if (!Array.isArray(contacts) || contacts.length === 0) return null
  const t = String(title || '')
  const b = String(body || '')
  const tl = t.toLowerCase()
  const bl = b.toLowerCase()

  for (const contact of contacts) {
    const cl = contact.toLowerCase()
    if (tl.includes(cl)) {
      return { matchedContact: contact, sender: t || contact, preview: b }
    }
    // Group chat format: body often starts with "联系人: 消息内容" or "联系人：消息内容"
    const sepIdx = b.search(/[:：]/)
    if (sepIdx > 0 && sepIdx <= 40) {
      const prefix = bl.slice(0, sepIdx)
      if (prefix.includes(cl)) {
        return {
          matchedContact: contact,
          sender: t ? `${t} · ${b.slice(0, sepIdx).trim()}` : b.slice(0, sepIdx).trim(),
          preview: b.slice(sepIdx + 1).trim(),
        }
      }
    }
  }
  return null
}

function fileTimeToUnixMs(fileTimeStr) {
  try {
    const ft = BigInt(String(fileTimeStr || '0'))
    if (ft <= 0n) return Date.now()
    // Windows FILETIME epoch is 1601-01-01 in 100ns ticks
    const unixMs = (ft - 116444736000000000n) / 10000n
    const n = Number(unixMs)
    return Number.isFinite(n) && n > 0 ? n : Date.now()
  } catch {
    return Date.now()
  }
}

export function createWeChatNotifier(options = {}) {
  const platform = options.platform ?? process.platform
  const cacheDir = options.cacheDir
  const configFile = options.configFile || join(cacheDir, 'naidan-balance-wechat.json')
  const snapDir = options.snapDir || join(cacheDir, 'wpn-snap')
  const wpnDir = options.wpnDir || (
    process.env.LOCALAPPDATA
      ? join(process.env.LOCALAPPDATA, 'Microsoft', 'Windows', 'Notifications')
      : ''
  )
  const pollMs = Number.isFinite(options.pollMs) && options.pollMs >= 500 ? options.pollMs : 1500
  const onAlertChange = typeof options.onAlertChange === 'function' ? options.onAlertChange : () => {}

  const DatabaseSync = options.DatabaseSync ?? loadDatabaseSync()
  const supported = platform === 'win32' && Boolean(DatabaseSync) && Boolean(wpnDir)

  // Load persisted config, merged with cordis.patch.yml defaults if no saved file exists
  let config = {
    enabled: options.enabled !== false,
    contacts: normalizeContacts(options.initialContacts || []),
    scope: options.scope === 'all' ? 'all' : 'wechat',
    hidePreview: Boolean(options.hidePreview),
  }

  try {
    if (existsSync(configFile)) {
      const saved = JSON.parse(readFileSync(configFile, 'utf8'))
      if (saved && typeof saved === 'object') {
        config = {
          enabled: typeof saved.enabled === 'boolean' ? saved.enabled : config.enabled,
          contacts: Array.isArray(saved.contacts) ? normalizeContacts(saved.contacts) : config.contacts,
          scope: saved.scope === 'all' ? 'all' : 'wechat',
          hidePreview: typeof saved.hidePreview === 'boolean' ? saved.hidePreview : config.hidePreview,
        }
      }
    }
  } catch {
    // ignore malformed saved config
  }

  let activeAlert = null
  let unreadCount = 0
  let alertSeq = 0
  let recentAlerts = []
  let lastDbSignature = ''
  let baselineReady = false
  let lastSeenId = 0
  let lastSeenArrival = 0n
  let timer = null
  let disposed = false

  function saveConfig() {
    try {
      mkdirSync(dirname(configFile), { recursive: true })
      const tmp = `${configFile}.${process.pid}.tmp`
      writeFileSync(tmp, JSON.stringify(config, null, 2), 'utf8')
      renameSync(tmp, configFile)
    } catch {
      // ignore disk errors
    }
  }

  function getSnapshot() {
    const publicAlert = activeAlert
      ? {
          ...activeAlert,
          preview: config.hidePreview ? '' : activeAlert.preview,
          hiddenPreview: config.hidePreview,
        }
      : null
    return {
      supported,
      enabled: config.enabled,
      contacts: config.contacts,
      scope: config.scope,
      hidePreview: config.hidePreview,
      activeAlert: publicAlert,
      unreadCount,
      alertSeq,
      recentAlerts: recentAlerts.slice(0, 5).map((item) => ({
        ...item,
        preview: config.hidePreview ? '' : item.preview,
      })),
    }
  }

  function triggerAlert({ sender, preview, matchedContact, receivedAt = Date.now(), isTest = false }) {
    unreadCount += 1
    alertSeq += 1
    activeAlert = {
      id: `wx-${alertSeq}-${receivedAt}`,
      sender: String(sender || matchedContact || '微信联系人').slice(0, 60),
      preview: String(preview || '').slice(0, 140),
      matchedContact: String(matchedContact || sender || '').slice(0, 60),
      receivedAt,
      isTest: Boolean(isTest),
    }
    recentAlerts = [activeAlert, ...recentAlerts].slice(0, 10)
    onAlertChange(getSnapshot())
    return getSnapshot()
  }

  function acknowledge() {
    if (!activeAlert && unreadCount === 0) return getSnapshot()
    activeAlert = null
    unreadCount = 0
    onAlertChange(getSnapshot())
    return getSnapshot()
  }

  function updateConfig(patch = {}) {
    if (typeof patch.enabled === 'boolean') config.enabled = patch.enabled
    if (patch.contacts !== undefined) config.contacts = normalizeContacts(patch.contacts)
    if (patch.scope === 'wechat' || patch.scope === 'all') config.scope = patch.scope
    if (typeof patch.hidePreview === 'boolean') config.hidePreview = patch.hidePreview
    saveConfig()
    onAlertChange(getSnapshot())
    return getSnapshot()
  }

  function getDbSignature() {
    const dbPath = join(wpnDir, 'wpndatabase.db')
    if (!existsSync(dbPath)) return ''
    try {
      const s1 = statSync(dbPath)
      const walPath = join(wpnDir, 'wpndatabase.db-wal')
      const s2 = existsSync(walPath) ? statSync(walPath) : null
      return `${s1.size}:${Math.floor(s1.mtimeMs)}|${s2 ? `${s2.size}:${Math.floor(s2.mtimeMs)}` : '0'}`
    } catch {
      return ''
    }
  }

  function pollOnce(force = false) {
    if (disposed || !supported) return
    if (!config.enabled && baselineReady) return

    const sig = getDbSignature()
    if (!sig) return
    if (!force && baselineReady && sig === lastDbSignature) return
    lastDbSignature = sig

    let db = null
    try {
      mkdirSync(snapDir, { recursive: true })
      for (const name of ['wpndatabase.db', 'wpndatabase.db-wal', 'wpndatabase.db-shm']) {
        const src = join(wpnDir, name)
        if (existsSync(src)) {
          copyFileSync(src, join(snapDir, name))
        }
      }

      db = new DatabaseSync(join(snapDir, 'wpndatabase.db'), { readOnly: true })

      if (!baselineReady) {
        const latest = db.prepare(
          "SELECT COALESCE(MAX(Id), 0) AS maxId, COALESCE(CAST(MAX(ArrivalTime) AS TEXT), '0') AS maxArr FROM Notification",
        ).get()
        lastSeenId = Number(latest?.maxId || 0)
        try { lastSeenArrival = BigInt(String(latest?.maxArr || '0')) } catch { lastSeenArrival = 0n }
        baselineReady = true
        return
      }

      if (config.contacts.length === 0) return

      const rows = db.prepare(`
        SELECT n.Id AS id,
               CAST(n.ArrivalTime AS TEXT) AS arrivalStr,
               n.Type AS type,
               n.Payload AS payload,
               h.PrimaryId AS primaryId,
               a.AssetValue AS displayName
        FROM Notification n
        JOIN NotificationHandler h ON h.RecordId = n.HandlerId
        LEFT JOIN HandlerAssets a ON a.HandlerId = n.HandlerId AND a.AssetKey = 'DisplayName'
        WHERE n.Payload IS NOT NULL AND n.Id > ?
        ORDER BY n.Id ASC
        LIMIT 30
      `).all(lastSeenId)

      for (const row of rows) {
        const id = Number(row.id || 0)
        if (id > lastSeenId) lastSeenId = id
        let arr = 0n
        try { arr = BigInt(String(row.arrivalStr || '0')) } catch { arr = 0n }
        if (arr > 0n && arr < lastSeenArrival) continue
        if (arr > lastSeenArrival) lastSeenArrival = arr

        if (!isWeChatCandidateHandler(row.primaryId, row.displayName, config.scope)) continue
        const parsed = parseToastXml(row.payload)
        const matched = matchVipContact(parsed, config.contacts)
        if (matched) {
          triggerAlert({
            sender: matched.sender,
            preview: matched.preview,
            matchedContact: matched.matchedContact,
            receivedAt: fileTimeToUnixMs(row.arrivalStr),
          })
        }
      }
    } catch {
      // Transient Windows WPN lock/copy error — safely retry on next tick
    } finally {
      try { db?.close() } catch { /* ignore */ }
    }
  }

  function start() {
    if (disposed || !supported || timer) return
    pollOnce(true)
    timer = setInterval(() => { pollOnce(false) }, pollMs)
    if (typeof timer.unref === 'function') timer.unref()
  }

  function dispose() {
    disposed = true
    if (timer) {
      clearInterval(timer)
      timer = null
    }
  }

  return {
    getSnapshot,
    updateConfig,
    acknowledge,
    triggerAlert,
    pollOnce,
    start,
    dispose,
  }
}
