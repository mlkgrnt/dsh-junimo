/**
 * 宿主 HTTP 路由：设置页的数据面。
 *
 *   GET  /junimo/panel     —— 季历面板（旧）
 *   GET  /junimo/settings  —— 设置页：doctor 摘要 + 存档列表 + 游戏状态
 *   POST /junimo/action    —— 设置页按钮：launch / load_save / pause / resume
 *
 * 浏览器端打不通 localhost:7850，所以全部由宿主代理。
 *
 * @module dsh-junimo/routes
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { apiGet } from './api.js'
import { runAction } from './actions.js'
import { doctorReport } from './doctor.js'
import { readPanelState } from './panel.js'

function sendJson(res, status, value) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(value))
}

/** 读请求体（JSON）。读不到 / 不是对象 → {}。 */
async function readJsonBody(req, limit = 64 * 1024) {
  if (typeof req.on !== 'function') return {}
  const text = await new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', chunk => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('请求体太大'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
  if (!text) return {}
  try {
    const parsed = JSON.parse(text)
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function decodeXml(text) {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

/**
 * 列存档，顺序与游戏读档界面一致：**修改时间倒序**（slot 0 是最近写的）。
 * farmer 名取自 SaveGameInfo 的 <name>。
 */
export function listSaves(appData = process.env.APPDATA) {
  if (!appData) return []
  const root = join(appData, 'StardewValley', 'Saves')
  let dirs
  try {
    dirs = readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name)
  } catch {
    return []
  }
  const rows = []
  for (const dir of dirs) {
    const full = join(root, dir)
    let mtime = 0
    let farmer = ''
    try { mtime = statSync(full).mtimeMs } catch {}
    try {
      const text = readFileSync(join(full, 'SaveGameInfo'), 'utf8')
      const m = /<name>(.*?)<\/name>/.exec(text)
      if (m !== null) farmer = decodeXml(m[1])
    } catch {}
    rows.push({ dir, farmer, mtime })
  }
  rows.sort((a, b) => b.mtime - a.mtime)
  return rows.map((r, slot) => ({ slot, name: r.farmer || r.dir, dir: r.dir, mtime: r.mtime }))
}

/** 设置页整屏快照。 */
export async function settingsSnapshot({ paths, ctx, state }) {
  const report = await doctorReport(paths, { ctx, network: false })
  let status = null
  try { status = await apiGet(paths.apiUrl, '/status', 1500) } catch {}
  const mod = status !== null && status.ok === true && status.data !== null && typeof status.data === 'object'
  return {
    ok: true,
    at: Date.now(),
    doctor: {
      headline: report.headline,
      summary: report.summary,
      checks: report.checks,
      environment: report.environment,
      text: report.text,
      latestVersion: report.latestVersion,
      at: report.at,
    },
    game: {
      mod,
      ready: mod && status.data.worldReady === true,
      /** true=已暂停 false=正常 null=不知道（宿主重启后） */
      frozen: state?.timeFrozen ?? null,
    },
    saves: listSaves(),
    paths: {
      apiUrl: paths.apiUrl,
      apiUrlSource: paths.apiUrlSource,
      gameDir: paths.gameDir,
      gameDirSource: paths.gameDirSource,
      exe: paths.exe,
      exeExists: paths.exeExists,
    },
  }
}

/**
 * 注册三条路由。返回 disposer。
 * @param {{register: Function}} webServer
 * @param {object} paths 最新的 paths 对象（原地 update，闭包一直指向它）
 * @param {object} ctx 宿主 ctx（doctor 读 profileContext）
 * @param {{timeFrozen?: boolean|null}} state 设置页动作的即时状态
 */
export function registerJunimoRoutes(webServer, paths, ctx, state) {
  const disposers = []

  // —— 季历面板（原有） ——
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/junimo/panel',
    async handler(req, res) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.statusCode = 405
        res.setHeader('allow', 'GET, HEAD')
        res.end()
        return
      }
      let body
      try {
        body = JSON.stringify(await readPanelState(paths))
      } catch (error) {
        body = JSON.stringify({
          ok: false, mod: false, ready: false,
          error: error instanceof Error ? error.message : String(error),
        })
      }
      res.statusCode = 200
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.setHeader('cache-control', 'no-store')
      res.end(body)
    },
  }))

  // —— 设置页快照 ——
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/junimo/settings',
    async handler(req, res) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.statusCode = 405
        res.setHeader('allow', 'GET, HEAD')
        res.end()
        return
      }
      let payload
      try {
        payload = await settingsSnapshot({ paths, ctx, state })
      } catch (error) {
        payload = { ok: false, error: error instanceof Error ? error.message : String(error), at: Date.now() }
      }
      sendJson(res, 200, payload)
    },
  }))

  // —— 设置页按钮 ——
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/junimo/action',
    async handler(req, res) {
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
      let body
      try {
        body = await readJsonBody(req)
      } catch (error) {
        sendJson(res, 400, { ok: false, message: error instanceof Error ? error.message : String(error) })
        return
      }
      const action = typeof body.action === 'string' ? body.action : ''
      let result
      try {
        result = await runAction(paths, action, body)
      } catch (error) {
        result = { ok: false, message: error instanceof Error ? error.message : String(error) }
      }
      if (result.ok === true) {
        if (action === 'pause') state.timeFrozen = true
        else if (action === 'resume') state.timeFrozen = false
        else if (action === 'launch') state.timeFrozen = null
      }
      sendJson(res, 200, { ok: result.ok === true, message: result.message, at: Date.now() })
    },
  }))

  return () => {
    for (const dispose of disposers) {
      try { if (typeof dispose === 'function') dispose() } catch {}
    }
  }
}
