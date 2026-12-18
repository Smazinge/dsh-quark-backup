// 夸克网盘备份 · DeepSeek Harness 宿主半身
//
// 只做两件事：
// 1) 注册面板的 JSON-RPC 路由 POST /dsh-quark-backup/rpc/<method>，
//    供「夸克备份」面板读写配置、预演、备份、看进度。
// 2) 定时备份调度（DSH 开着即生效）。
//
// 业务逻辑全部在 ./engine.js；这里只做协议适配与方法白名单。
// 安全边界：HTTP 认证、Host/Origin 围栏由 WebServer 在分发前统一处理；
// 本插件只实施方法白名单与业务参数校验。

import * as engine from './engine.js'

const PREFIX = '/dsh-quark-backup'

/** 面板路由依赖 WebServer；workspaceRegistry 是 DSH 核心服务，硬注入保证 apply 时可取。 */
export const inject = ['webServer', 'workspaceRegistry']

const OPS = {
  'settings.read': () => engine.status(),
  'account.status': () => engine.account(),
  'account.login': () => engine.startLogin(),
  'account.loginCancel': () => engine.cancelLogin(),
  'account.loginResult': () => engine.loginResult(),
  'account.notice': () => ({ notice: engine.takeNotice() }),
  'settings.setDsh': (p) => engine.setDsh(p),
  'settings.addWorkspace': (p) => engine.addWorkspace(p),
  'workspaces.list': () => {
    engine.refreshWorkspaces()
    return { workspaces: engine.listWorkspaces(), registryAvailable: !!currentRegistry() }
  },
  'settings.addTarget': (p) => engine.addTarget(p),
  'settings.removeTarget': (p) => engine.removeTarget(p),
  'settings.setMode': (p) => engine.setMode(p),
  'settings.setSchedule': (p) => engine.setSchedule(p),
  'backup.status': () => engine.status(),
  'backup.plan': () => engine.startPlan(),
  'backup.planResult': () => engine.planResult(),
  'backup.run': () => engine.startBackup({ trigger: 'panel' }),
  'backup.job': () => engine.jobSnapshot(),
  'backup.control': (p) => engine.controlJob(p),
}

function writeJson(res, code, body) {
  const text = JSON.stringify(body)
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  })
  res.end(text)
}

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 256 * 1024) throw new Error('请求体过大')
    chunks.push(chunk)
  }
  if (!chunks.length) return {}
  const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  return parsed && typeof parsed === 'object' ? parsed : {}
}

async function rpcHandler(req, res) {
  try {
    const url = new URL(req.url || '/', 'http://dsh')
    const marker = '/rpc/'
    const at = url.pathname.indexOf(marker)
    const method = at < 0 ? '' : url.pathname.slice(at + marker.length)
    if (!Object.hasOwn(OPS, method)) return writeJson(res, 404, { ok: false, error: `unknown method: ${method}` })
    if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'POST only' })
    const params = await readBody(req)
    const value = await OPS[method](params)
    return writeJson(res, 200, { ok: true, value })
  } catch (err) {
    return writeJson(res, 200, { ok: false, error: err?.message || String(err) })
  }
}

// 硬注入后由 ctx.workspaceRegistry 提供；同时保留惰性重取，避免服务延后激活时拿到旧的 undefined。
let registryRef = undefined
function currentRegistry() {
  if (registryRef && typeof registryRef.list === 'function') return registryRef
  return undefined
}
function rowsOf() {
  const reg = currentRegistry()
  if (!reg) return []
  try {
    const rows = reg.list() || []
    return rows.map((w) => ({
      workspaceId: String(w.id || w.workspaceId || ''),
      title: String(w.title || w.name || ''),
      path: String(w.path || ''),
    }))
  } catch { return [] }
}

export function apply(ctx) {
  // DSH 核心服务，硬注入保证此时已可用；仍保留 ctx.get 兜底。
  registryRef = (ctx.workspaceRegistry && typeof ctx.workspaceRegistry.list === 'function')
    ? ctx.workspaceRegistry
    : (ctx.get ? ctx.get('workspaceRegistry') : undefined)
  engine.setWorkspaceResolver(rowsOf)

  ctx.effect(
    () => ctx.webServer.register({ kind: 'prefix', path: PREFIX, handler: (req, res) => rpcHandler(req, res) }),
    'quark-backup: rpc routes',
  )

  // 把上次异常退出遗留的「运行中」改成已中断，面板才不会卡在假进度上
  engine.recoverInterruptedJob()

  ctx.effect(() => {
    const tick = () => engine.runScheduledBackup().catch((err) => console.warn('[quark-backup] 定时备份异常:', err?.message || err))
    const timer = setInterval(tick, 60_000)
    if (typeof timer.unref === 'function') timer.unref()
    tick()
    return () => clearInterval(timer)
  }, 'quark-backup: scheduler')
}
