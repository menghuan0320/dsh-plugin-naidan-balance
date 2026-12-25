/**
 * Local standalone preview server for dsh-plugin-naidan-balance.
 * Run with: node scripts/preview-server.mjs
 *
 * If DEEPSEEK_API_KEY is set in the environment, queries the real DeepSeek API;
 * otherwise runs in interactive mock mode so you can test spend/recharge/low-balance effects.
 */
import http from 'node:http'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ASSET_ICON_PATH,
  ASSET_NAIDAN_PATH,
  BALANCE_API_PATH,
  PREVIEW_PATH,
  createBalanceTracker,
} from '../index.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const PORT = Number(process.env.PORT || 4791)

const tracker = createBalanceTracker({ lowBalanceThreshold: 5 })
let mockTotal = 42.68
let mockGranted = 2.68

function pushMock() {
  const topped = Math.max(0, +(mockTotal - mockGranted).toFixed(2))
  return tracker.recordSuccess({
    is_available: mockTotal > 0,
    balance_infos: [
      {
        currency: 'CNY',
        total_balance: mockTotal.toFixed(2),
        granted_balance: Math.min(mockGranted, mockTotal).toFixed(2),
        topped_up_balance: topped.toFixed(2),
      },
    ],
  })
}

pushMock()

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`)

  if (url.pathname === '/' || url.pathname === PREVIEW_PATH) {
    const html = await readFile(resolve(ROOT, 'preview.html'))
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' })
    res.end(html)
    return
  }
  if (url.pathname === ASSET_NAIDAN_PATH) {
    const png = await readFile(resolve(ROOT, 'assets', 'naidan.png'))
    res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=3600' })
    res.end(png)
    return
  }
  if (url.pathname === ASSET_ICON_PATH) {
    const png = await readFile(resolve(ROOT, 'assets', 'icon-180.png'))
    res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=3600' })
    res.end(png)
    return
  }
  if (url.pathname === BALANCE_API_PATH) {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify(tracker.getSnapshot()))
    return
  }
  if (url.pathname === '/naidan-balance/api/simulate' && req.method === 'POST') {
    const action = url.searchParams.get('action')
    if (action === 'spend-sm') mockTotal = Math.max(0, +(mockTotal - 0.03).toFixed(2))
    else if (action === 'spend-lg') mockTotal = Math.max(0, +(mockTotal - 1.25).toFixed(2))
    else if (action === 'recharge') mockTotal = +(mockTotal + 20.0).toFixed(2)
    else if (action === 'low') mockTotal = 2.8
    else if (action === 'reset') mockTotal = 42.68
    const snap = pushMock()
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify(snap))
    return
  }

  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
  res.end('Not found')
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Naidan Balance Preview running at http://127.0.0.1:${PORT}/`)
})
