/**
 * 路径解析：本插件是「exe 在哪、游戏在哪、包里的资源在哪」的唯一真源。
 *
 * 原因：cordis patch 里的 `!!js` 表达式只能读环境变量和已注册的服务，
 * 没法自己算包内相对路径。把这件事集中在插件里，patch 只写
 * `ctx.junimoPaths.exe` / `ctx.junimoPaths.skillDir` 即可。
 *
 * @module dsh-junimo/paths
 */

import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeApiUrl } from './config.js'

const here = dirname(fileURLToPath(import.meta.url))
/** 包根目录（src/ 的上一级）。 */
export const packageRoot = resolve(here, '..')

/** mod 的 HTTP 端点。**必须**用 localhost，127.0.0.1 会被 Windows HTTP.sys 拒。 */
export const DEFAULT_API_URL = 'http://localhost:7850'

/**
 * 当前平台能否使用**随包/官方渠道**的二进制。
 *
 * 随包的 `bin/junimo-mcp.exe` 是 Windows PE。在 macOS/Linux 上它"存在但跑不起来"，
 * 所以不能只看文件是否存在——否则 doctor 会报一节绿灯，直到 spawn 才炸（假绿）。
 * 内核本身是跨平台的（CI 在 Linux/macOS 上跑通全部免游戏断言），只是没有发布
 * 非 Windows 产物。用户若自己 `dune build` 过，可用 JUNIMO_MCP_BIN 指过去。
 */
export const bundledBinaryUsable = process.platform === 'win32'

/** 随包 exe 在包内的原始位置（在 node_modules 里，pnpm 随时可能替换整个目录）。 */
const bundledExePath = join(packageRoot, 'bin', 'junimo-mcp.exe')

/** 运行副本的根目录：必须在包目录之外，pnpm 才不会碰到它。 */
export function runtimeRoot() {
  return process.env.LOCALAPPDATA
    ? join(process.env.LOCALAPPDATA, 'dsh-junimo', 'runtime')
    : join(homedir(), '.dsh-junimo', 'runtime')
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

/**
 * 把随包 exe 复制到「包外」的运行目录，返回可直接 spawn 的路径。
 *
 * 为什么必须复制（0.5.1 修，实测踩过）：Windows 上正在运行的 exe 不能被删除/替换。
 * mcp-client 以 stdio 长驻子进程运行 junimo-mcp.exe；若它直接指向
 * `node_modules\\dsh-junimo\\bin\\junimo-mcp.exe`，pnpm 在装/卸/更新任何插件时
 * 重装 dsh-junimo（改名旧目录再删，importPackage）就会 EPERM，卡死整次安装。
 * 另外 mcp-client 的 cwd 若落在包目录，包目录本身也无法改名（EBUSY）—— 所以
 * patch 里的 cwd 用 `mcpCwd`（指向运行目录），别改回 packageRoot。
 *
 * 目录按「版本 + sha256 前 12 位」命名：新版内核用新目录，旧进程还锁着旧目录
 * 也不影响升级；一天以前的旧目录顺手清理（正被占用的删不掉，忽略即可）。
 *
 * @param {string} source 随包 exe 的路径
 * @param {{runtimeRoot?: string, version?: string}} [options]
 * @returns {{exe: string, dir: string, key: string, source: string, version: string, sha256: string, copied: boolean, reused: boolean}}
 */
export function materializeBundledExe(source, options = {}) {
  if (!existsSync(source)) throw new Error(`bundled exe not found: ${source}`)
  const root = options.runtimeRoot || runtimeRoot()
  let version = options.version
  if (!version) {
    try { version = readFileSync(join(dirname(source), 'BUNDLED_VERSION'), 'utf8').trim() || 'unknown' } catch { version = 'unknown' }
  }
  const sha = sha256File(source)
  // BUNDLED_VERSION 写作 `v3.4.1`：目录名统一成 v<版本>-<sha12>，别出现 vv。
  const safeVersion = version.replace(/^v/i, '').replace(/[^0-9A-Za-z._-]/g, '_') || 'unknown'
  const key = `v${safeVersion}-${sha.slice(0, 12)}`
  const dir = join(root, key)
  const dest = join(dir, basename(source))
  const srcSize = statSync(source).size
  mkdirSync(dir, { recursive: true })

  let reused = false
  try { reused = existsSync(dest) && statSync(dest).size === srcSize } catch { reused = false }
  let copied = false
  if (!reused) {
    const tmp = `${dest}.copy-${process.pid}-${Date.now()}`
    try {
      copyFileSync(source, tmp)
      // 复制后核对哈希：半截/写坏的副本不能当可用 exe。
      const got = sha256File(tmp)
      if (got !== sha) throw new Error(`runtime copy hash mismatch: expected ${sha}, got ${got}`)
      try {
        renameSync(tmp, dest)
        copied = true
      } catch (error) {
        // dest 已存在又被旧进程占着时 rename 可能失败；同尺寸的旧副本就是同一份内容，直接用。
        if (existsSync(dest) && statSync(dest).size === srcSize) { reused = true } else throw error
      }
    } finally {
      try { if (existsSync(tmp)) unlinkSync(tmp) } catch { /* ignore */ }
    }
  }

  // 清理一天以前的旧版本运行目录（尽力而为：还锁着的旧进程会让 rm 失败，跳过）。
  try {
    const now = Date.now()
    for (const ent of readdirSync(root, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name === key) continue
      const stale = join(root, ent.name)
      try {
        if (now - statSync(stale).mtimeMs > 24 * 3600 * 1000) rmSync(stale, { recursive: true, force: true })
      } catch { /* in use by an old process: clean next time */ }
    }
  } catch { /* cleanup is best effort */ }

  return { exe: dest, dir, key, source, version, sha256: sha, copied, reused }
}

/**
 * 本平台对应的 Junimo-MCP **发布产物**名；没有对应产物时返回 undefined。
 *
 * 命名必须与 `.github/workflows/release-binaries.yml` 里的 `asset` 一致——
 * 那是产物唯一的生产者，这里只是把它翻译成给用户看的下载地址。
 * 随包的内置二进制仍然只有 Windows（`bin/junimo-mcp.exe`），
 * 其它平台要用户自己下载后经 JUNIMO_MCP_BIN 指过来。
 */
export function platformAssetName(platform = process.platform, arch = process.arch) {
  if (platform === 'win32') return 'junimo-mcp.exe'
  if (platform === 'darwin' && arch === 'arm64') return 'junimo-mcp-macos-arm64'
  if (platform === 'linux' && arch === 'x64') return 'junimo-mcp-linux-x86_64'
  return undefined
}

function firstExisting(candidates) {
  const list = candidates.filter(x => typeof x === 'string' && x.length > 0)
  return { hit: list.find(p => existsSync(p)), list }
}

/** 解析 Steam 的 libraryfolders.vdf，拿到所有库根目录。 */
function steamLibraries() {
  const roots = []
  const vdfPlaces = [
    'C:\\Program Files (x86)\\Steam\\steamapps\\libraryfolders.vdf',
    'C:\\Program Files\\Steam\\steamapps\\libraryfolders.vdf',
  ]
  for (const vdf of vdfPlaces) {
    if (!existsSync(vdf)) continue
    try {
      const text = readFileSync(vdf, 'utf8')
      // 只认 "path" 行：够用，且不依赖完整 VDF 解析。
      for (const m of text.matchAll(/"path"\s+"([^"]+)"/g)) roots.push(m[1].replace(/\\\\/g, '\\'))
    } catch {
      // 读不到就当没有，不影响其它探测路径。
    }
  }
  return roots
}

/** 常见盘符下的 Steam 库（Steam 可能装在任意盘）。 */
function guessGameDirs() {
  const dirs = []
  if (process.env.STARDEW_GAME_DIR) dirs.push(process.env.STARDEW_GAME_DIR)

  for (const lib of steamLibraries()) dirs.push(join(lib, 'steamapps', 'common', 'Stardew Valley'))
  for (const drive of ['C:', 'D:', 'E:', 'F:']) {
    dirs.push(`${drive}\\SteamLibrary\\steamapps\\common\\Stardew Valley`)
    dirs.push(`${drive}\\Steam\\steamapps\\common\\Stardew Valley`)
  }
  dirs.push('C:\\Program Files (x86)\\Steam\\steamapps\\common\\Stardew Valley')
  return dirs
}

/** exe 的候选位置：环境变量优先，其次**随包内置**，最后是本机其它副本。 */
function exeCandidates() {
  // 非 Windows：随包与硬编码的那些都是 PE，列进来只会伪造"找到了"。
  // 唯一有意义的来源是用户自己构建并显式指定的二进制。
  if (!bundledBinaryUsable) return [process.env.JUNIMO_MCP_BIN]
  return [
    process.env.JUNIMO_MCP_BIN,
    join(packageRoot, 'bin', 'junimo-mcp.exe'),
    process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'junimo-mcp', 'junimo-mcp.exe') : undefined,
    'E:\\junimo-mcp\\release\\v3\\junimo-mcp.exe',
    'E:\\junimo-mcp\\release\\junimo-mcp.exe',
  ]
}

/** 随包内置的 exe 版本记号（`bin/BUNDLED_VERSION`）。 */
function readBundledVersion() {
  try {
    return readFileSync(join(packageRoot, 'bin', 'BUNDLED_VERSION'), 'utf8').trim()
  } catch {
    return undefined
  }
}

/** 命中的 exe 是从哪来的：环境变量 / 随包 / 本机其它位置。 */
function sourceOf(exe) {
  if (process.env.JUNIMO_MCP_BIN && exe === process.env.JUNIMO_MCP_BIN) return 'env'
  if (exe === join(packageRoot, 'bin', 'junimo-mcp.exe')) return 'bundled'
  return 'external'
}

/** 兼容 `release/vN/` 这种带版本子目录的开发副本：取 N 最大的一个。 */
function newestReleaseExe() {
  const base = 'E:\\junimo-mcp\\release'
  if (!existsSync(base)) return undefined
  try {
    const versions = readdirSync(base)
      .filter(name => /^v\d+$/.test(name))
      .sort((a, b) => Number(b.slice(1)) - Number(a.slice(1)))
    for (const v of versions) {
      const candidate = join(base, v, 'junimo-mcp.exe')
      if (existsSync(candidate)) return candidate
    }
  } catch {
    // 目录不可读时当作没有。
  }
  return undefined
}

/**
 * 解析全部路径。
 *
 * 返回的字段见 README 的「junimoPaths 服务」一节；插件内部与 patch 的
 * `!!js` 表达式都消费同一个对象。
 *
 * @param {{gameDir?: string, exePath?: string, apiUrl?: string, autoLaunch?: boolean}} [config]
 *   用户配置（`readConfig()` 的返回值）。字段为空时回落到自动探测 / 环境变量。
 */
export function resolvePaths(config = {}) {
  const cfgGameDir = typeof config.gameDir === 'string' ? config.gameDir.trim() : ''
  const cfgExePath = typeof config.exePath === 'string' ? config.exePath.trim() : ''
  const cfgApiUrl = typeof config.apiUrl === 'string' ? config.apiUrl.trim() : ''

  // 用户在配置页里写了的路径优先：即使写错也照用（doctor 会说「不存在」），
  // 而不是悄悄退回探测结果，让用户以为配置生效了。
  const gameCandidates = cfgGameDir ? [cfgGameDir, ...guessGameDirs()] : guessGameDirs()
  const gameProbe = firstExisting(gameCandidates)
  const gameDir = cfgGameDir || gameProbe.hit

  const exeCandidateList = cfgExePath
    ? [cfgExePath, ...exeCandidates(), bundledBinaryUsable ? newestReleaseExe() : undefined]
    : [...exeCandidates(), bundledBinaryUsable ? newestReleaseExe() : undefined]
  const exeProbe = firstExisting(exeCandidateList)
  // 非 Windows 且没人指定自定义二进制时，这个字段只作展示用途（真实值见 exeExists）。
  const exe = cfgExePath || exeProbe.hit || exeProbe.list[0] || bundledExePath
  const exeSource = cfgExePath
    ? 'config'
    : exe === process.env.JUNIMO_MCP_BIN
      ? 'env'
      : exe === bundledExePath
        ? 'bundled'
        : 'external'

  // 随包 exe 复制到包外运行（不锁 node_modules）。复制失败就回落到原路径：至少功能可用。
  let runtime
  let runtimeError
  if (bundledBinaryUsable && existsSync(exe) && (exeSource === 'bundled' || resolve(exe) === resolve(bundledExePath))) {
    try { runtime = materializeBundledExe(exe) } catch (error) { runtimeError = error?.message ?? String(error) }
  }
  const launchExe = runtime ? runtime.exe : exe
  const exeExists = runtime ? existsSync(launchExe) : (cfgExePath ? existsSync(cfgExePath) : exeProbe.hit !== undefined)

  // 桥地址的优先级：配置页 > STARDEW_API_URL > 默认 localhost:7850。
  const apiUrl = normalizeApiUrl(cfgApiUrl, normalizeApiUrl(process.env.STARDEW_API_URL ?? '', DEFAULT_API_URL))

  return {
    exe: launchExe,
    exeExists,
    exeSource,
    exeVersion: readBundledVersion(),
    /** 包内原始 exe 的路径（`exe` 是实际 spawn 的路径：随包时它是包外的运行副本）。 */
    bundledExe: bundledExePath,
    /** true = 随包 exe 已复制到包外运行目录，不再占用 node_modules。 */
    exeRelocated: runtime !== undefined,
    /** 运行副本所在目录（未复制时为 undefined）。 */
    exeRuntimeDir: runtime?.dir,
    /** 复制失败的原因（成功或不需要复制时为 undefined）。 */
    exeRuntimeError: runtimeError,
    /** mcp-client 子进程的 cwd：包外目录。别改回 packageRoot —— Windows 上会锁住包目录改名/删除。 */
    mcpCwd: runtime ? runtime.dir : homedir(),
    exeCandidates: exeCandidateList,
    platform: process.platform,
    arch: process.arch,
    /** 随包二进制在本平台是否可用；false 时 doctor 会给出专门的说明。 */
    platformSupported: bundledBinaryUsable,
    /** 本平台可下载的发布产物名（undefined = 上游没为该平台出产物）。 */
    platformAsset: platformAssetName(),
    packageRoot,
    skillDir: join(packageRoot, 'skills'),
    referenceDir: join(packageRoot, 'reference'),
    gameDir,
    /** 是否来自配置页（doctor / 设置页会显示来源）。 */
    gameDirSource: cfgGameDir ? 'config' : gameProbe.hit ? 'auto' : 'none',
    gameDirCandidates: gameCandidates,
    smapiPath: gameDir ? join(gameDir, 'StardewModdingAPI.exe') : undefined,
    apiUrl,
    apiUrlSource: cfgApiUrl ? 'config' : process.env.STARDEW_API_URL ? 'env' : 'default',
    /** 用户配置里要不要自动拉起游戏（默认 false，永远不强制）。 */
    autoLaunch: config.autoLaunch === true,
  }
}
