/**
 * 随包 exe 的「运行副本」语义（0.5.1 修 EPERM 锁 bin 的核心）：
 * 复制到包外、复用、损坏后重拷、旧版本清理；以及 resolvePaths 在 Windows 上
 * 返回的 exe / mcpCwd 都在 packageRoot 之外。
 *
 * 跑法：node test/runtime-exe.mjs
 */

import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'

import { bundledBinaryUsable, materializeBundledExe, packageRoot, resolvePaths } from '../src/paths.js'

const base = mkdtempSync(join(tmpdir(), 'dsh-junimo-runtime-'))
try {
  /* ---------- 1. 假包：第一次复制 ---------- */
  const makePkg = (name, version, payload) => {
    const bin = join(base, name, 'bin')
    mkdirSync(bin, { recursive: true })
    const exe = join(bin, 'junimo-mcp.exe')
    writeFileSync(exe, payload)
    writeFileSync(join(bin, 'BUNDLED_VERSION'), version + '\n')
    return exe
  }
  const fake = Buffer.from('fake junimo-mcp payload v9.9.9')
  const sha = createHash('sha256').update(fake).digest('hex')
  const runtimeRoot = join(base, 'runtime')
  const src = makePkg('pkg', 'v9.9.9', fake)

  const a = materializeBundledExe(src, { runtimeRoot })
  assert.equal(a.exe, join(runtimeRoot, `v9.9.9-${sha.slice(0, 12)}`, 'junimo-mcp.exe'), '运行副本按版本+哈希命名')
  assert.equal(a.dir, dirname(a.exe))
  assert.equal(a.copied, true)
  assert.equal(a.reused, false)
  assert.deepEqual(readFileSync(a.exe), fake, '副本内容应与源一致')

  /* ---------- 2. 第二次直接复用 ---------- */
  const b = materializeBundledExe(src, { runtimeRoot })
  assert.equal(b.exe, a.exe)
  assert.equal(b.reused, true)
  assert.equal(b.copied, false)

  /* ---------- 3. 副本损坏（尺寸不对）会重新复制 ---------- */
  writeFileSync(a.exe, 'broken')
  const c = materializeBundledExe(src, { runtimeRoot })
  assert.equal(c.exe, a.exe)
  assert.equal(c.copied, true)
  assert.deepEqual(readFileSync(c.exe), fake, '损坏的副本应被重新复制覆盖')

  /* ---------- 4. 源包整个被删（模拟 pnpm 卸载/重装 dsh-junimo）后副本仍在 ---------- */
  rmSync(join(base, 'pkg'), { recursive: true, force: true })
  assert.equal(existsSync(src), false)
  assert.equal(existsSync(c.exe), true, '包目录被删后运行副本应仍然存在')
  assert.deepEqual(readFileSync(c.exe), fake)

  /* ---------- 5. 新版本用新目录；超过一天的旧目录被清理，新的无关目录保留 ---------- */
  const oldDir = join(runtimeRoot, 'v9.9.9-000000000000')
  mkdirSync(oldDir, { recursive: true })
  writeFileSync(join(oldDir, 'junimo-mcp.exe'), 'old')
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 3600 * 1000)
  utimesSync(oldDir, twoDaysAgo, twoDaysAgo)
  const freshDir = join(runtimeRoot, 'v9.9.8-ffffffffffff')
  mkdirSync(freshDir, { recursive: true })
  const newPayload = Buffer.from('fake junimo-mcp payload v9.9.10')
  const newSrc = makePkg('pkg2', 'v9.9.10', newPayload)
  const d = materializeBundledExe(newSrc, { runtimeRoot })
  assert.notEqual(d.key, c.key)
  assert.equal(existsSync(oldDir), false, '一天前的旧运行目录应被清理')
  assert.equal(existsSync(freshDir), true, '一天内的目录不清理（可能有别的实例在用）')
  assert.equal(existsSync(c.exe), true, '当前仍在运行版本的目录保留（刚用过，未过期）')
  assert.equal(existsSync(d.exe), true)
  assert.deepEqual(readFileSync(d.exe), newPayload)

  /* ---------- 6. 源不存在时抛错（由 resolvePaths 捕获并回落） ---------- */
  assert.throws(() => materializeBundledExe(join(base, 'nope.exe'), { runtimeRoot }), /not found|ENOENT/)

  /* ---------- 7. resolvePaths：随包 exe 走运行副本，cwd 在包外 ---------- */
  const paths = resolvePaths({})
  if (bundledBinaryUsable && existsSync(join(packageRoot, 'bin', 'junimo-mcp.exe'))) {
    assert.equal(paths.exeSource, 'bundled')
    assert.equal(paths.exeExists, true)
    assert.equal(paths.exeRelocated, true, 'Windows 上随包 exe 应被复制到运行目录')
    assert.ok(paths.exe.startsWith(paths.exeRuntimeDir + sep), 'exe 应在运行副本目录里')
    assert.ok(!paths.exe.startsWith(packageRoot + sep), 'exe 不能指向包内（否则会锁 node_modules）')
    assert.equal(paths.exeRuntimeDir, dirname(paths.exe))
    assert.ok(paths.mcpCwd.startsWith(paths.exeRuntimeDir), 'mcpCwd 应为运行目录')
    assert.ok(!paths.mcpCwd.startsWith(packageRoot + sep), 'mcpCwd 必须在 packageRoot 之外')
    assert.equal(paths.bundledExe, join(packageRoot, 'bin', 'junimo-mcp.exe'))
    assert.equal(existsSync(paths.exe), true)
    assert.equal(paths.exeRuntimeError, undefined)
    // 再解析一次不应产生新目录或重新复制（热更新/多次 activate 稳定）
    const again = resolvePaths({})
    assert.equal(again.exe, paths.exe)
    assert.equal(again.mcpCwd, paths.mcpCwd)
  }
  console.log('✓ runtime-exe: 运行副本复制/复用/清理 + resolvePaths 包外路径 全部通过')
} finally {
  try { rmSync(base, { recursive: true, force: true }) } catch { /* ignore */ }
}
