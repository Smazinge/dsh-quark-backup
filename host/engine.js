/**
 * 夸克网盘备份 · 云端上传引擎（官方 Skill CLI 直连）
 *
 * 通道：调用夸克官方 Skill CLI（scripts/quark-drive.cjs）上传到本地选定的
 *       网盘目录，插件不存任何账号凭据；授权由官方 CLI 的 login 完成。
 *
 * 复用 dsh-baidu-backup 里经过验证的 quark 适配器 ./quark-cli.js：
 *   - 只走官方 CLI，不碰私有 HTTP 端点、token 或私有 CLI 配置
 *   - 同一目录批量上传、逐文件回执校验、未授权/空间不足等错误转成可读原因
 *
 * 备份源三类：
 *   - dsh      ：固定的 DSH 用户数据目录（username 由 home 自动识别），全量
 *   - workspace：从 DSH workspaceRegistry 勾选，按稳定 id 关联、路径可重解析
 *   - folder   ：用户自行指定的任意本地文件夹
 *
 * 增量：远端同路径同尺寸即跳过；本地有基线时再比对 mtime。官方 CLI 没有覆盖
 *       同名文件的接口，所以「内容变了且尺寸也变」的文件会作为冲突失败回报，
 *       不会谎称成功——这是通道限制，写在面板说明里。
 *
 * 所有状态落在本机 JSON 文件，原子写（tmp + rename），崩溃后可读回。
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { posix } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

import { createQuarkAdapter } from './quark-cli.js'

/* ---------------------------------------------------------------- 路径与持久化 */

const LEGACY_ROOT = 'H:/DSH/space/夸克网盘/data'
function copyLegacyData(next) {
  for (const f of ['config.json', 'state.json', 'job.json']) {
    const s = `${LEGACY_ROOT}/${f}`, d = `${next}/${f}`
    if (existsSync(s) && !existsSync(d)) { try { copyFileSync(s, d) } catch {} }
  }
}
function pickDataDir() {
  const env = process.env.DSH_QUARK_BACKUP_HOME
  if (env && String(env).trim()) return String(env).trim().replace(/\\/g, '/')
  const next = join(homedir(), '.dsh', 'quark-backup').replace(/\\/g, '/')
  if (!existsSync(`${next}/config.json`) && existsSync(LEGACY_ROOT)) {
    mkdirSync(next, { recursive: true })
    copyLegacyData(next)
  }
  return next
}
export const DATA_DIR = pickDataDir()
const CONFIG_FILE = `${DATA_DIR}/config.json`
const STATE_FILE = `${DATA_DIR}/state.json`
const JOB_FILE = `${DATA_DIR}/job.json`

const DEFAULT_CONFIG = {
  targets: [],
  dsh: true,
  mode: 'light',
  schedule: { enabled: false, everyHours: 6 },
}
const EMPTY_STATE = { targets: {}, lastRun: null }

function readJson(file, fallback) {
  try {
    if (!existsSync(file)) return structuredClone(fallback)
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : structuredClone(fallback)
  } catch { return structuredClone(fallback) }
}
function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}`
  writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8')
  renameSync(tmp, file)
}
const clone = (v) => structuredClone(v)
const norm = (p) => String(p || '').trim().replace(/\\/g, '/')

/** DSH 用户数据目录：用户名由 home 自动识别。 */
export function dshHome() { return norm(process.env.DSH_HOME || join(homedir(), '.dsh')) }
export function dshUsername() {
  const m = /^(?:[A-Za-z]:)?\/Users\/([^/]+)/i.exec(dshHome())
  if (m) return m[1]
  const parts = dshHome().split('/').filter(Boolean)
  return parts[parts.length - 1] || '当前用户'
}

/* ---------------------------------------------------------------- 适配器（可注入以便离线自检） */

let adapter = createQuarkAdapter()
export function __setAdapter(next) { if (next && next.quarkBackend) adapter = next }

function context(options = {}) {
  return adapter.createQuarkContext({ onNotice: options.onNotice })
}

/* ---------------------------------------------------------------- 配置 */

export function readConfig() {
  const raw = readJson(CONFIG_FILE, DEFAULT_CONFIG)
  return {
    targets: Array.isArray(raw.targets) ? raw.targets.filter((t) => t && t.source && t.remote) : [],
    dsh: raw.dsh !== false,
    mode: raw.mode === 'full' ? 'full' : 'light',
    schedule: {
      enabled: raw.schedule?.enabled === true,
      everyHours: Math.min(720, Math.max(1, Number(raw.schedule?.everyHours) || 6)),
    },
  }
}
export function readState() {
  const raw = readJson(STATE_FILE, EMPTY_STATE)
  return { targets: raw.targets && typeof raw.targets === 'object' ? raw.targets : {}, lastRun: raw.lastRun ?? null }
}

function uniqueRemote(remote, cfg) {
  const used = new Set(cfg.targets.map((t) => norm(t.remote).toLowerCase()))
  if (cfg.dsh) used.add('/dsh备份/.dsh')
  if (!used.has(remote.toLowerCase())) return remote
  let i = 2
  while (used.has(`${remote}-${i}`.toLowerCase())) i++
  return `${remote}-${i}`
}

export function status() {
  const cfg = readConfig()
  const st = readState()
  const targets = cfg.targets.map((t) => ({
    key: t.key,
    kind: t.kind === 'workspace' ? 'workspace' : 'folder',
    workspaceId: t.workspaceId || '',
    label: t.label || basename(norm(t.source)),
    source: norm(t.source),
    remote: norm(t.remote),
    files: Object.keys(st.targets[t.key] || {}).length,
  }))
  const dshTarget = {
    key: 'dsh', kind: 'dsh', label: 'DSH 用户数据', username: dshUsername(),
    source: dshHome(), remote: '/DSH备份/.dsh', enabled: cfg.dsh,
    files: Object.keys(st.targets.dsh || {}).length,
  }
  return {
    ok: true,
    config: { dsh: cfg.dsh, dshTarget, mode: cfg.mode, schedule: cfg.schedule, targets },
    dataDir: DATA_DIR,
    dataDirReady: existsSync(DATA_DIR),
    job: jobSnapshot(),
  }
}

/** 账号与容量：来自官方 CLI 的 get-user-info，不落盘、不缓存凭据。 */
export async function account() {
  try {
    const r = await adapter.quarkAccount({})
    return { ok: true, ...r }
  } catch (err) {
    const code = err?.code || ''
    const message = err?.message || String(err)
    const unauthorized = code === 'QUARK_UNAUTHORIZED' || /未授权|授权|login/i.test(message)
    return {
      ok: false,
      code,
      unauthorized,
      error: unauthorized
        ? '夸克网盘未授权或授权已过期。请在本机按官方 Skill 指引运行一次登录（quarkclouddrive login），完成后点「重新检测」。'
        : message,
    }
  }
}

/* ---------------------------------------------------------------- 授权登录 */

let loginState = { running: false, startedAt: 0, phase: '', result: null, error: null }
let loginController = null // 当前 login 的 AbortController：中止它会 kill 掉官方 CLI 子进程
let loginGen = 0            // 代次号：防止被中止的旧 login 的异步回写覆盖新一次的状态
export function loginResult() { return clone(loginState) }

/** 中止正在等待的 login（浏览器被关掉却没授权时用），给出可继续的终态。 */
export function cancelLogin() {
  if (!loginState.running || !loginController) return { ok: false, error: '当前没有正在进行的授权' }
  loginGen++                 // 旧任务的回写全部作废
  loginController.abort()    // kill 掉阻塞等待回调的 CLI 子进程
  loginController = null
  loginState = { running: false, startedAt: 0, phase: '已取消授权等待', result: null, error: null }
  return { ok: true, login: loginSnapshot() }
}
const loginSnapshot = () => clone(loginState)

/**
 * 后台启动官方 CLI 的 login（会打开浏览器并阻塞等待），RPC 立即返回，面板轮询 loginResult。
 * 重复点击视为「重新发起」：先中止上一次，再拉起新的浏览器，避免关错浏览器后卡死。
 */
export function startLogin() {
  if (loginController) { try { loginController.abort() } catch { /* 已结束 */ } }
  const gen = ++loginGen
  const controller = new AbortController()
  loginController = controller
  loginState = { running: true, startedAt: Date.now(), phase: '正在打开浏览器，请完成授权…', result: null, error: null }
  const timer = setInterval(() => {
    if (gen === loginGen && loginState.running) {
      loginState.phase = `等待浏览器授权…${Math.round((Date.now() - loginState.startedAt) / 1000)}s`
    }
  }, 1000)
  void adapter.loginQuark({ signal: controller.signal })
    .then((r) => {
      if (gen !== loginGen) return // 已被新一轮或取消作废
      // 官方 auth.md：code 0 = 成功；-118 = 当前账号已授权（同样视为可用）
      if (r.code === 0 || r.code === -118) {
        loginState.result = { code: r.code, msg: r.msg, data: r.data }
        loginState.phase = r.code === -118 ? (r.msg || '当前账号已授权') : (r.msg || '授权成功')
      } else {
        loginState.error = r.msg || `登录失败（代码 ${r.code}）`
        loginState.phase = '授权失败'
      }
      if (r.notice) collectNotice(r.notice)
    })
    .catch((err) => {
      if (gen !== loginGen) return
      if (controller.signal.aborted) { loginState.phase = '授权已中止'; return }
      loginState.error = err?.message || String(err)
      loginState.phase = '授权失败'
    })
    .finally(() => {
      clearInterval(timer)
      if (gen === loginGen) { loginState.running = false; loginController = null }
    })
  return { started: true }
}

/* ---------------------------------------------------------------- 工作区注册表 */

let workspaceResolver = () => []
export function setWorkspaceResolver(fn) { workspaceResolver = typeof fn === 'function' ? fn : () => [] }
export function listWorkspaces() {
  return workspaceResolver().map((w) => ({
    workspaceId: String(w.workspaceId || w.id || ''),
    title: String(w.title || w.name || ''),
    path: norm(w.path || ''),
  })).filter((w) => w.workspaceId && w.path)
}
export function refreshWorkspaces() {
  const cfg = readConfig()
  const current = new Map(listWorkspaces().map((w) => [w.workspaceId, w]))
  let changed = false
  for (const t of cfg.targets) {
    if (t.kind !== 'workspace' || !t.workspaceId) continue
    const hit = current.get(t.workspaceId)
    if (hit && hit.path !== t.source) { t.source = hit.path; changed = true }
    if (hit && hit.title && hit.title !== t.label) { t.label = hit.title; changed = true }
  }
  if (changed) writeJson(CONFIG_FILE, cfg)
  return status()
}

/* ---------------------------------------------------------------- 配置变更 */

const isDir = async (p) => { try { return (await fs.stat(p)).isDirectory() } catch { return false } }

export function setDsh({ enabled } = {}) {
  const cfg = readConfig()
  cfg.dsh = enabled === true
  writeJson(CONFIG_FILE, cfg)
  return status()
}

export async function addWorkspace({ workspaceId } = {}) {
  const hit = listWorkspaces().find((w) => w.workspaceId === String(workspaceId || ''))
  if (!hit) throw new Error('工作区不在当前注册表里，请刷新后重试')
  const cfg = readConfig()
  if (cfg.targets.some((t) => t.workspaceId === hit.workspaceId)) return status()
  if (!(await isDir(hit.path))) throw new Error(`工作区目录不存在或不是目录：${hit.path}`)
  const remote = uniqueRemote(`/DSH备份/工作区-${hit.title || basename(hit.path)}`, cfg)
  cfg.targets.push({
    key: `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    kind: 'workspace', workspaceId: hit.workspaceId,
    label: hit.title || basename(hit.path), source: hit.path, remote,
  })
  writeJson(CONFIG_FILE, cfg)
  return status()
}

export async function addTarget({ source, label } = {}) {
  const src = norm(source)
  if (!src || !/^[A-Za-z]:/.test(src)) throw new Error('请选择一个本机绝对路径作为备份源文件夹')
  if (!(await isDir(src))) throw new Error(`备份源不存在或不是目录：${src}`)
  const cfg = readConfig()
  const remote = uniqueRemote(`/DSH备份/${basename(src)}`, cfg)
  const key = `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
  cfg.targets.push({ key, kind: 'folder', label: String(label || basename(src) || src), source: src, remote })
  writeJson(CONFIG_FILE, cfg)
  return status()
}

export function removeTarget({ key } = {}) {
  const cfg = readConfig()
  cfg.targets = cfg.targets.filter((t) => t.key !== key)
  writeJson(CONFIG_FILE, cfg)
  const st = readState()
  delete st.targets[key]
  writeJson(STATE_FILE, st)
  return status()
}
export function setMode({ mode } = {}) {
  const cfg = readConfig()
  cfg.mode = mode === 'full' ? 'full' : 'light'
  writeJson(CONFIG_FILE, cfg)
  return status()
}
export function setSchedule({ enabled, everyHours } = {}) {
  const cfg = readConfig()
  cfg.schedule = { enabled: enabled === true, everyHours: Math.min(720, Math.max(1, Number(everyHours) || 6)) }
  writeJson(CONFIG_FILE, cfg)
  return status()
}

/* ---------------------------------------------------------------- 扫描 */

const LIGHT_DIRS = new Set(['node_modules', '.git', '.svn', '.hg', 'dist', 'build', 'out', 'coverage', '__pycache__', '.next', '.nuxt', '.cache', 'quarkclouddrive', '.quarkclouddrive', 'dsh-runtimes'])
const LIGHT_FILES = new Set(['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'npm-shrinkwrap.json', 'Thumbs.db', '.DS_Store'])
const MTIME_TOLERANCE_MS = 2000

async function scanLocal(root, mode, onFile) {
  const files = []
  const stack = ['']
  let skippedSymlinks = 0
  const dataDir = resolve(DATA_DIR)
  while (stack.length) {
    const rel = stack.pop()
    const abs = rel ? join(root, rel) : root
    let entries
    try { entries = await fs.readdir(abs, { withFileTypes: true }) } catch { continue }
    for (const entry of entries) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name
      const childAbs = join(root, childRel)
      if (entry.isSymbolicLink()) { skippedSymlinks++; continue }
      if (resolve(childAbs).toLowerCase().startsWith(dataDir.toLowerCase() + sep)) continue
      if (entry.isDirectory()) {
        if (mode === 'light' && (LIGHT_DIRS.has(entry.name) || LIGHT_DIRS.has(entry.name.toLowerCase()))) continue
        stack.push(childRel)
      } else if (entry.isFile()) {
        const lower = entry.name.toLowerCase()
        if (mode === 'light' && (LIGHT_FILES.has(entry.name) || LIGHT_FILES.has(lower) || lower.endsWith('.log'))) continue
        let stat
        try { stat = await fs.stat(childAbs) } catch { continue }
        files.push({ abs: childAbs, rel: childRel, size: stat.size, mtimeMs: stat.mtimeMs })
        onFile?.(files.length)
      }
    }
  }
  files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))
  return { files, skippedSymlinks }
}

function effectiveTargets(cfg) {
  const list = []
  if (cfg.dsh) list.push({ key: 'dsh', kind: 'dsh', label: 'DSH 用户数据', mode: 'full', source: dshHome(), remote: '/DSH备份/.dsh' })
  for (const t of cfg.targets) list.push({ ...t, mode: cfg.mode })
  return list
}

/** 计算差异：远端同尺寸即跳过；本地基线在且 mtime 一致才算未改动。 */
function diff(files, remoteMap, target, state) {
  const toUpload = []
  let skip = 0
  const baseline = state.targets[target.key] || {}
  for (const f of files) {
    const rp = posix.join(target.remote, ...f.rel.split('/'))
    const remote = remoteMap.get(rp)
    const rec = baseline[f.rel]
    if (remote && !remote.isdir && remote.size === f.size) {
      if (rec && Number.isFinite(rec.mtime) && Math.abs(f.mtimeMs - rec.mtime) <= MTIME_TOLERANCE_MS) { skip++; continue }
      if (!rec) { skip++; continue }
    }
    toUpload.push({ ...f, remotePath: rp })
  }
  return { toUpload, skip }
}

/* ---------------------------------------------------------------- 预演与任务 */

let planState = { running: false, startedAt: 0, phase: '', result: null, error: null }
export function planResult() { return clone(planState) }
export async function startPlan() {
  if (planState.running) return { started: false, reason: '预演进行中' }
  const acc = await account()
  if (!acc.ok) {
    planState = { running: false, startedAt: 0, phase: '', result: null, error: acc.error }
    return { started: false, reason: acc.error }
  }
  planState = { running: true, startedAt: Date.now(), phase: '正在扫描本地文件…', result: null, error: null }
  const timer = setInterval(() => {
    if (!planState.result) planState.phase = `正在扫描本地文件…${Math.round((Date.now() - planState.startedAt) / 1000)}s`
  }, 1000)
  void plan().then((result) => { planState.result = result; planState.phase = '完成' })
    .catch((err) => { planState.error = err?.message || String(err); planState.phase = '失败' })
    .finally(() => { clearInterval(timer); planState.running = false })
  return { started: true }
}

export async function plan() {
  const cfg = readConfig()
  const st = readState()
  const targets = effectiveTargets(cfg)
  if (!targets.length) throw new Error('请先在「备份源」里启用 .dsh 或添加工作区 / 文件夹')
  const ctx = context()
  const result = { at: new Date().toISOString(), mode: cfg.mode, targets: [], total: { files: 0, toCopy: 0, skip: 0, bytes: 0 }, skippedSymlinks: 0 }
  for (const t of targets) {
    const { files, skippedSymlinks } = await scanLocal(t.source, t.mode)
    result.skippedSymlinks += skippedSymlinks
    const remoteMap = await adapter.quarkBackend.listRemoteRecursive(ctx, t.remote, { signal: undefined })
    const d = diff(files, remoteMap, t, st)
    result.targets.push({
      key: t.key, label: t.label, kind: t.kind, source: t.source, remote: t.remote,
      files: files.length, toCopy: d.toUpload.length, skip: d.skip,
      bytes: d.toUpload.reduce((s, f) => s + f.size, 0), remoteEntries: remoteMap.size,
    })
    result.total.files += files.length
    result.total.toCopy += d.toUpload.length
    result.total.skip += d.skip
    result.total.bytes += d.toUpload.reduce((s, f) => s + f.size, 0)
  }
  return result
}

const BLANK_JOB = {
  status: 'idle', phase: '', startedAt: 0, finishedAt: 0,
  scanned: 0, toCopy: 0, copied: 0, skipped: 0, failed: 0,
  bytesTotal: 0, bytesCopied: 0, current: '', trigger: '',
  error: '', failedFiles: [],
}
let job = clone(BLANK_JOB)
let control = { pause: false, stop: false }
let running = false

export function jobSnapshot() {
  const out = clone(job)
  if (out.status === 'running' && out.startedAt) {
    const sec = Math.max(0.001, (Date.now() - out.startedAt - (out.pausedMs || 0)) / 1000)
    out.speed = Math.round(out.bytesCopied / sec)
    out.etaSeconds = out.speed > 0 ? Math.ceil((out.bytesTotal - out.bytesCopied) / out.speed) : null
    out.elapsedSeconds = Math.round(sec)
  } else {
    out.speed = 0
    out.etaSeconds = null
    out.elapsedSeconds = out.finishedAt && out.startedAt ? Math.round((out.finishedAt - out.startedAt) / 1000) : 0
  }
  delete out.pausedMs
  return out
}
function saveJob() { job = { ...job }; writeJson(JOB_FILE, job) }

export function recoverInterruptedJob() {
  const raw = readJson(JOB_FILE, BLANK_JOB)
  if (raw && ['running', 'paused', 'planning'].includes(raw.status)) {
    job = { ...clone(BLANK_JOB), status: 'stopped', phase: '进程重启，任务已中断', startedAt: raw.startedAt || 0, finishedAt: Date.now(), copied: raw.copied || 0, skipped: raw.skipped || 0, failed: raw.failed || 0, bytesCopied: raw.bytesCopied || 0, bytesTotal: raw.bytesTotal || 0, error: 'DSH 重启导致任务中断，可重新备份；已上传的文件不会重传' }
    saveJob()
  } else if (raw && typeof raw.status === 'string') {
    job = { ...clone(BLANK_JOB), ...raw, failedFiles: Array.isArray(raw.failedFiles) ? raw.failedFiles : [] }
  }
}

export function controlJob({ action } = {}) {
  if (action === 'pause' && job.status === 'running') { control.pause = true; job.status = 'paused'; job.pausedAt = Date.now(); saveJob() }
  else if (action === 'resume' && job.status === 'paused') {
    control.pause = false; job.status = 'running'
    job.pausedMs = (job.pausedMs || 0) + (Date.now() - (job.pausedAt || Date.now()))
    delete job.pausedAt; saveJob()
  } else if (action === 'stop') {
    control.stop = true; control.pause = false
    if (job.status === 'paused') job.pausedMs = (job.pausedMs || 0) + (Date.now() - (job.pausedAt || Date.now()))
    delete job.pausedAt
    if (job.status === 'running' || job.status === 'paused') { job.status = 'stopped'; saveJob() }
  } else return { ok: false, error: '当前状态不支持该操作' }
  return { ok: true, job: jobSnapshot() }
}

function recordFailure(rel, err) {
  job.failed++
  if (job.failedFiles.length < 200) job.failedFiles.push({ rel, reason: err?.message || String(err) })
}

/** 把官方 CLI 返回的 notice 交给面板单独一行展示（不修改文案、不覆盖其它状态）。 */
let lastNotice = ''
export function takeNotice() { const n = lastNotice; lastNotice = ''; return n }
function collectNotice(text) { if (typeof text === 'string' && text.trim()) lastNotice = text }

export async function backup({ trigger = 'panel' } = {}) {
  if (running) return { started: false, reason: '已有备份任务在运行' }
  running = true
  control = { pause: false, stop: false }
  const startedAt = Date.now()
  job = { ...clone(BLANK_JOB), status: 'planning', phase: '正在扫描本地文件…', startedAt, trigger }
  saveJob()
  try {
    const cfg = readConfig()
    const targets = effectiveTargets(cfg)
    if (!targets.length) throw new Error('请先在「备份源」里启用 .dsh 或添加工作区 / 文件夹')
    const st = readState()
    const ctx = context({ onNotice: collectNotice })
    const queue = []
    let skipped = 0
    for (const t of targets) {
      const { files } = await scanLocal(t.source, t.mode, (n) => { job.scanned = n })
      const remoteMap = await adapter.quarkBackend.listRemoteRecursive(ctx, t.remote)
      const d = diff(files, remoteMap, t, st)
      skipped += d.skip
      for (const f of d.toUpload) queue.push({ target: t, file: f })
    }
    job.skipped = skipped
    job.toCopy = queue.length
    job.bytesTotal = queue.reduce((s, q) => s + q.file.size, 0)
    job.bytesCopied = 0
    job.copied = 0
    job.status = 'running'
    job.phase = `正在上传 ${queue.length} 个文件（另有 ${skipped} 个已同步跳过）`
    saveJob()

    // 同一远端目录分批上传，控制 argv 长度；逐文件回执更新进度与基线
    const groups = new Map()
    for (const q of queue) {
      const dir = posix.dirname(q.file.remotePath)
      if (!groups.has(dir)) groups.set(dir, [])
      groups.get(dir).push(q)
    }
    let lastSave = 0
    for (const [dir, group] of groups) {
      if (control.stop) break
      while (control.pause && !control.stop) await wait(200)
      if (control.stop) break
      for (let start = 0; start < group.length;) {
        if (control.stop) break
        let end = start, argvCost = 0
        while (end < group.length && end - start < 25) {
          const cost = group[end].file.abs.length * 2 + 6
          if (end > start && argvCost + cost > 14000) break
          argvCost += cost; end++
        }
        const batch = group.slice(start, end)
        start = end
        const files = batch.map(({ file }) => ({ abs: file.abs, remotePath: file.remotePath, size: file.size }))
        for (const q of batch) job.current = `${q.target.label}/${q.file.rel}`
        let outcomes
        try {
          outcomes = await adapter.quarkBackend.uploadBatch(ctx, files)
        } catch (err) {
          if (control.stop || err?.code === 'ABORTED') break
          outcomes = batch.map(() => ({ error: err }))
        }
        if (!Array.isArray(outcomes) || outcomes.length !== batch.length) outcomes = batch.map(() => ({ error: new Error('批量上传回执不完整') }))
        for (let i = 0; i < batch.length; i++) {
          const { target, file } = batch[i]
          const outcome = outcomes[i] || {}
          if (!outcome.error) {
            job.copied++
            job.bytesCopied += file.size
            st.targets[target.key] ||= {}
            st.targets[target.key][file.rel] = { size: file.size, mtime: Math.round(file.mtimeMs), at: Date.now() }
          } else {
            recordFailure(`${target.label}/${file.rel}`, outcome.error)
          }
        }
        const now = Date.now()
        if (now - lastSave > 700) { saveJob(); writeJson(STATE_FILE, st); lastSave = now }
      }
    }
    writeJson(STATE_FILE, st)
    st.lastRun = { at: Date.now(), trigger, copied: job.copied, skipped: job.skipped, failed: job.failed }
    writeJson(STATE_FILE, st)
    job.status = control.stop ? 'stopped' : 'done'
    job.phase = control.stop ? '已停止（未传完的文件下次续传）'
      : job.failed > 0 ? `完成，${job.failed} 个文件失败（同名冲突等，详见失败清单）` : '备份完成'
    job.finishedAt = Date.now()
    job.current = ''
    saveJob()
    return { started: true, job: jobSnapshot(), notice: takeNotice() }
  } catch (err) {
    job.status = 'error'; job.phase = '备份失败'; job.error = err?.message || String(err); job.finishedAt = Date.now()
    saveJob()
    return { started: false, reason: job.error }
  } finally {
    running = false
  }
}

export async function startBackup({ trigger = 'panel' } = {}) {
  if (running) return { started: false, reason: '已有备份任务在运行' }
  // 手动与定时一致：先确认官方 CLI 已授权，未授权立即返回可操作原因，
  // 不让面板先显示「已开始」再在后台失败。
  const acc = await account()
  if (!acc.ok) return { started: false, reason: acc.error }
  void backup({ trigger }).catch((err) => console.warn('[quark-backup] 后台备份异常:', err?.message || err))
  return { started: true, notice: takeNotice() }
}

export async function runScheduledBackup() {
  const cfg = readConfig()
  if (!cfg.schedule.enabled) return { skipped: 'off' }
  const st = readState()
  if (st.lastRun?.at && Date.now() - st.lastRun.at < cfg.schedule.everyHours * 3600 * 1000) return { skipped: 'not-due' }
  if (running) return { skipped: 'busy' }
  const acc = await account()
  if (!acc.ok) return { skipped: 'unauthorized', reason: acc.error }
  return startBackup({ trigger: 'schedule' })
}
