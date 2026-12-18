// 离线自检：用假适配器模拟夸克官方 CLI，跑通云端备份引擎，不联网、不碰真实凭据。
// 用法：node tools/smoke-cloud.mjs
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = mkdtempSync(join(tmpdir(), 'qbk-cloud-'))
const HOME = join(ROOT, 'data')
const SRC = join(ROOT, 'src')
const DSH_HOME = join(ROOT, '.dsh')
process.env.DSH_QUARK_BACKUP_HOME = HOME
process.env.DSH_HOME = DSH_HOME
const n = (p) => p.replace(/\\/g, '/')
function assert(c, m) { if (!c) throw new Error('ASSERT FAILED: ' + m); console.log('  ok - ' + m) }

// ---- 假官方 CLI 适配器：内存版远端目录树 ----
const remote = new Map() // remotePath -> { fid, isdir, size }
let fidSeq = 1
const fakeBackend = {
  async listRemoteRecursive(_ctx, root) {
    const map = new Map()
    const prefix = root.replace(/\/+$/, '') + '/'
    for (const [p, meta] of remote) {
      if (p === root || p.startsWith(prefix)) map.set(p, meta)
    }
    return map
  },
  async uploadBatch(_ctx, files) {
    return files.map((f) => {
      if (remote.has(f.remotePath)) {
        const e = new Error('云端已有同名文件，官方 CLI 不支持覆盖（31003）')
        e.code = 'QUARK_UPLOAD_CONFLICT'
        return { error: e }
      }
      remote.set(f.remotePath, { fid: `f${fidSeq++}`, isdir: false, size: f.size })
      return { error: null }
    })
  },
  async hashFile() { return { size: 0 } },
  async makeDir() { return false },
  async uploadFile() { return { fid: 'x', size: 0 } },
}
let loginShouldFail = false
const fakeAdapter = {
  quarkBackend: fakeBackend,
  createQuarkContext: (opts = {}) => ({ opts }),
  quarkAccount: async () => ({ account: { nickname: '测试用户', vipType: '' }, quota: { used: 100, total: 1000, available: 900 } }),
  loginQuark: async (opts = {}) => new Promise((resolve, reject) => {
    const onAbort = () => { const e = new Error('已取消'); e.code = 'ABORTED'; reject(e) }
    if (opts.signal?.aborted) return onAbort()
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    setTimeout(() => {
      opts.signal?.removeEventListener?.('abort', onAbort)
      resolve(loginShouldFail
        ? { code: -1, msg: '用户未完成授权', data: {}, notice: '' }
        : { code: 0, msg: '授权登录成功', data: { status: 'install_confirmed' }, notice: '授权范围提示（原文）' })
    }, 60)
  }),
}

try {
  mkdirSync(join(SRC, 'sub'), { recursive: true })
  mkdirSync(DSH_HOME, { recursive: true })
  writeFileSync(join(SRC, 'a.txt'), 'hello')
  writeFileSync(join(SRC, 'sub', 'b.log'), 'skip')
  writeFileSync(join(SRC, 'sub', 'c.txt'), 'world')
  writeFileSync(join(DSH_HOME, 'cfg.json'), '{}')

  const url = pathToFileURL(resolve('host/engine.js')).href + '?t=' + Date.now()
  const engine = await import(url)
  engine.__setAdapter(fakeAdapter)

  assert(engine.DATA_DIR === n(HOME), 'isolated data dir honours env override')
  assert(engine.dshHome() === n(DSH_HOME), 'DSH_HOME auto-detected for .dsh row')

  // 账号
  const acc = await engine.account()
  assert(acc.ok && acc.account.nickname === '测试用户', 'account() reads nickname from official CLI')

  // 授权登录：异步启动 + 轮询到终态，成功含官方 msg，失败含原因
  const started = engine.startLogin()
  assert(started.started === true, 'startLogin() returns immediately (browser flow is async)')
  for (let i = 0; i < 100; i++) {
    if (!engine.loginResult().running) break
    await new Promise((r) => setTimeout(r, 10))
  }
  let lr = engine.loginResult()
  assert(!lr.running && lr.result && lr.result.code === 0, 'login settles to success terminal')
  assert(lr.phase.includes('授权'), 'login success phase carries official msg')
  loginShouldFail = true
  engine.startLogin()
  for (let i = 0; i < 100; i++) {
    if (!engine.loginResult().running) break
    await new Promise((r) => setTimeout(r, 10))
  }
  lr = engine.loginResult()
  assert(!lr.running && !lr.result && /未完成授权/.test(lr.error), 'login failure carries CLI reason')
  loginShouldFail = false

  // 取消等待：起一个 login 立刻 cancel，收敛到可继续的终态
  engine.startLogin()
  assert(engine.loginResult().running === true, 'login running before cancel')
  const cancelled = engine.cancelLogin()
  assert(cancelled.ok === true && engine.loginResult().running === false, 'cancelLogin stops running state')
  assert(/取消/.test(engine.loginResult().phase), 'cancel phase is terminal and resumable')
  await new Promise((r) => setTimeout(r, 80)) // 旧 login promise 的回写不应覆盖取消终态
  assert(engine.loginResult().phase.includes('取消'), 'stale login callback does not clobber cancel terminal')
  // 取消后再点可重新拉起
  const restarted = engine.startLogin()
  assert(restarted.started === true, 'startLogin after cancel restarts without "in progress" block')
  for (let i = 0; i < 100; i++) { if (!engine.loginResult().running) break; await new Promise((r) => setTimeout(r, 10)) }
  assert(engine.loginResult().result?.code === 0, 'restarted login reaches success')

  // 默认 .dsh 行启用
  let s = engine.status()
  assert(s.config.dsh === true && s.config.dshTarget.remote === '/DSH备份/.dsh', '.dsh row enabled with fixed remote')
  engine.setDsh({ enabled: false }) // 经典断言只测任意文件夹
  s = engine.status()
  assert(s.config.dsh === false, '.dsh row can be disabled')

  await engine.addTarget({ source: SRC })
  s = engine.status()
  const folder = s.config.targets[0]
  assert(folder.kind === 'folder' && folder.remote.startsWith('/DSH备份/'), 'folder added with cloud remote')

  // 预演：远端空 → 全部待上传；.log 被跳过
  const p1 = await engine.plan()
  assert(p1.total.files === 2, 'lite mode skips .log (2 of 3 files)')
  assert(p1.total.toCopy === 2, 'empty remote: both files to upload')

  // 备份：上传到模拟远端
  await engine.startBackup({ trigger: 'panel' })
  for (let i = 0; i < 200; i++) {
    const j = engine.jobSnapshot()
    if (['done', 'error', 'stopped'].includes(j.status)) break
    await new Promise((r) => setTimeout(r, 20))
  }
  const j1 = engine.jobSnapshot()
  assert(j1.status === 'done', 'first backup completed: ' + j1.status + ' / ' + j1.error)
  assert(j1.copied === 2 && j1.failed === 0, 'two files uploaded, none failed')
  assert(remote.has(`${folder.remote}/a.txt`) && remote.has(`${folder.remote}/sub/c.txt`), 'files landed in cloud tree')

  // 二次预演：同尺寸跳过
  const p2 = await engine.plan()
  assert(p2.total.toCopy === 0 && p2.total.skip === 2, 'second plan: same size skipped')

  // 内容变化且尺寸变化 → 同名冲突，作为失败回报（不谎称成功）
  writeFileSync(join(SRC, 'a.txt'), 'hello-world-changed')
  const p3 = await engine.plan()
  assert(p3.total.toCopy === 1, 'changed-size file re-queued')
  await engine.startBackup({ trigger: 'panel' })
  for (let i = 0; i < 200; i++) {
    const j = engine.jobSnapshot()
    if (['done', 'error', 'stopped'].includes(j.status)) break
    await new Promise((r) => setTimeout(r, 20))
  }
  const j3 = engine.jobSnapshot()
  assert(j3.status === 'done' && j3.failed === 1 && j3.copied === 0, 'same-name conflict reported as failure, not false success')

  // 工作区：按稳定 id 关联，路径可重解析
  engine.setWorkspaceResolver(() => [{ workspaceId: 'ws-1', title: '工作区甲', path: SRC }])
  await engine.addWorkspace({ workspaceId: 'ws-1' })
  const ws = engine.status().config.targets.find((t) => t.workspaceId === 'ws-1')
  assert(ws && ws.kind === 'workspace', 'workspace added with stable id')
  engine.setWorkspaceResolver(() => [{ workspaceId: 'ws-1', title: '工作区甲', path: join(ROOT, 'moved') }])
  engine.refreshWorkspaces()
  const moved = engine.status().config.targets.find((t) => t.workspaceId === 'ws-1')
  assert(moved && moved.source === n(join(ROOT, 'moved')), 'workspace path re-resolved by id')
  engine.removeTarget({ key: ws.key })
  assert(remote.size >= 2, 'removing a workspace link deletes no cloud file')

  console.log('\nSMOKE PASS (cloud mock)')
} finally {
  rmSync(ROOT, { recursive: true, force: true })
  console.log('cleaned up ' + ROOT)
}
