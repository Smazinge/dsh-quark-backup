/**
 * 夸克网盘备份 · 面板（浏览器半身）
 *
 * 通道：夸克官方 Skill CLI 直连云端，没有「同步文件夹」中转。
 * 六个分区：账号 → 备份源（固定 .dsh + 可选工作区 + 任意文件夹）→ 模式 →
 *          进度（预演/开始/暂停/继续/停止）→ 定时 → 说明。
 *
 * 每个按钮旁都有状态行：进行中 → 终态；成功含具体数据，失败含原因。
 * 样式只用宿主主题 token，不 import 任何 Harness Client 包。
 */
window.__ModuleLoader__.load({
  id: 'dsh-quark-backup',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useRef } = React

    const NS = 'dsh-quark-backup'
    const PANEL_ID = 'dsh-quark-backup'
    const PREFIX = '/dsh-quark-backup'

    async function rpc(method, params) {
      const res = await fetch(`${PREFIX}/rpc/${method}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(params || {}),
      })
      const body = await res.json().catch(() => ({}))
      if (!body.ok) throw new Error(body.error || `请求失败（${res.status}）`)
      return body.value
    }
    const fmtBytes = (n) => {
      const b = Number(n) || 0
      if (b < 1024) return `${b} B`
      if (b < 1024 ** 2) return `${(b / 1024).toFixed(1)} KB`
      if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(1)} MB`
      return `${(b / 1024 ** 3).toFixed(2)} GB`
    }
    const fmtSec = (s) => {
      if (s === null || s === undefined || !Number.isFinite(s)) return '—'
      if (s < 60) return `${s}s`
      if (s < 3600) return `${Math.floor(s / 60)}m${s % 60}s`
      return `${Math.floor(s / 3600)}h${Math.floor((s % 3600) / 60)}m`
    }
    const now = () => new Date().toLocaleTimeString('zh-CN', { hour12: false })

    const CSS = `
.qbk-root{--qbk-brand:var(--dsw-alias-brand-primary);--qbk-text:var(--dsw-alias-label-primary);
  --qbk-sub:var(--dsw-alias-label-secondary);--qbk-bg:var(--dsw-alias-bg-base);
  --qbk-surface:var(--dsw-alias-bg-layer-1);--qbk-surface2:var(--dsw-alias-bg-layer-2);
  --qbk-border:var(--dsw-alias-border-l1);--qbk-ok:var(--dsw-alias-state-success-primary);
  --qbk-warn:var(--dsw-alias-state-warn-primary);--qbk-err:var(--dsw-alias-state-error-primary);
  --qbk-idle:var(--dsw-alias-state-idle-primary);
  color:var(--qbk-text);background:var(--qbk-bg);font-size:14px;line-height:1.55;
  max-width:960px;margin:0 auto;padding:24px 20px 64px;box-sizing:border-box}
.qbk-root *{box-sizing:border-box}
.qbk-h{display:flex;align-items:center;gap:10px;margin:0 0 4px;font-size:20px;font-weight:650}
.qbk-lead{color:var(--qbk-sub);margin:0 0 22px}
.qbk-card{background:var(--qbk-surface);border:1px solid var(--qbk-border);border-radius:12px;padding:16px 18px;margin-bottom:16px}
.qbk-card h3{margin:0 0 12px;font-size:15px;font-weight:600;display:flex;align-items:center;gap:8px}
.qbk-num{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:6px;background:var(--qbk-surface2);color:var(--qbk-sub);font-size:12px;font-weight:600}
.qbk-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:8px 0}
.qbk-btn{padding:7px 13px;border-radius:8px;border:1px solid var(--qbk-border);background:var(--qbk-surface2);color:var(--qbk-text);font-size:13px;cursor:pointer;line-height:1.2}
.qbk-btn:hover{border-color:var(--qbk-brand)}
.qbk-btn:disabled{opacity:.5;cursor:not-allowed}
.qbk-btn.pri{background:var(--qbk-brand);border-color:var(--qbk-brand);color:var(--dsw-alias-bg-base);font-weight:600}
.qbk-btn.danger{color:var(--qbk-err)}
.qbk-status{margin:6px 0 0;font-size:12.5px;min-height:18px;color:var(--qbk-idle);white-space:pre-wrap}
.qbk-status.ok{color:var(--qbk-ok)}
.qbk-status.err{color:var(--qbk-err)}
.qbk-status.run{color:var(--qbk-warn)}
.qbk-targets{list-style:none;margin:0;padding:0}
.qbk-target{display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--qbk-border);flex-wrap:wrap}
.qbk-target:last-child{border-bottom:0}
.qbk-tinfo{flex:1;min-width:200px}
.qbk-tname{font-weight:600}
.qbk-tpath{font-size:12px;color:var(--qbk-sub);font-family:ui-monospace,Menlo,Consolas,monospace;word-break:break-all}
.qbk-seg{display:inline-flex;border:1px solid var(--qbk-border);border-radius:8px;overflow:hidden}
.qbk-seg button{padding:6px 14px;border:0;background:var(--qbk-surface2);color:var(--qbk-sub);cursor:pointer;font-size:13px}
.qbk-seg button.on{background:var(--qbk-brand);color:var(--dsw-alias-bg-base);font-weight:600}
.qbk-bar{height:10px;border-radius:6px;background:var(--qbk-surface2);overflow:hidden;margin:10px 0 6px;border:1px solid var(--qbk-border)}
.qbk-bar>i{display:block;height:100%;background:var(--qbk-brand);transition:width .4s}
.qbk-metrics{display:flex;gap:18px;flex-wrap:wrap;font-size:12.5px;color:var(--qbk-sub)}
.qbk-metrics b{color:var(--qbk-text);font-weight:600}
.qbk-fail{margin-top:10px;font-size:12px;color:var(--qbk-err);max-height:150px;overflow:auto}
.qbk-fail div{padding:2px 0;font-family:ui-monospace,Menlo,Consolas,monospace;word-break:break-all}
.qbk-note{font-size:12.5px;color:var(--qbk-sub);margin:6px 0 0}
.qbk-note b{color:var(--qbk-text)}
.qbk-switch{display:inline-flex;align-items:center;gap:8px;cursor:pointer}
.qbk-switch input{accent-color:var(--qbk-brand);width:16px;height:16px}
.qbk-empty{color:var(--qbk-sub);font-size:13px;padding:6px 0}
.qbk-num-input{width:72px;padding:6px 8px;border-radius:8px;border:1px solid var(--qbk-border);background:var(--qbk-bg);color:var(--qbk-text)}
.qbk-badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:600}
.qbk-badge.on{background:var(--qbk-surface2);color:var(--qbk-ok)}
.qbk-badge.off{background:var(--qbk-surface2);color:var(--qbk-err)}
`

    function QuarkIcon() {
      return h('svg', { viewBox: '0 0 16 16', width: 16, height: 16, fill: 'none', 'aria-hidden': true, style: { display: 'block' } },
        h('path', { d: 'M4.2 11.2a2.7 2.7 0 0 1-.2-5.4 3.9 3.9 0 0 1 7.5-.6 2.6 2.6 0 0 1-.3 5.9', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }),
        h('path', { d: 'M8 12.8V7.6m0 0L6.2 9.4M8 7.6l1.8 1.8', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function Status({ s }) {
      return h('p', { className: s?.kind ? `qbk-status ${s.kind}` : 'qbk-status', role: 'status', 'aria-live': 'polite' }, s?.text || '')
    }

    function Panel(props) {
      const t = props?.t || ((k) => k)
      const appCtx = props?.ctx
      const [info, setInfo] = useState(null)
      const [loadStatus, setLoadStatus] = useState({ kind: 'run', text: '正在读取备份配置…' })
      const [account, setAccount] = useState(null)
      const [accountStatus, setAccountStatus] = useState(null)
      const [loginStatus, setLoginStatus] = useState(null)
      const [loginBusy, setLoginBusy] = useState(false)
      const [loginRunning, setLoginRunning] = useState(false)
      const loginSeenRef = useRef(null)
      const loginInitRef = useRef(false)
      const [dshTarget, setDshTarget] = useState(null)
      const [dshStatus, setDshStatus] = useState(null)
      const [targets, setTargets] = useState([])
      const [addStatus, setAddStatus] = useState(null)
      const [removeStatus, setRemoveStatus] = useState({})
      const [workspaces, setWorkspaces] = useState([])
      const [workspaceStatus, setWorkspaceStatus] = useState(null)
      const [workspaceRegistryAvailable, setWorkspaceRegistryAvailable] = useState(true)
      const [showWorkspacePicker, setShowWorkspacePicker] = useState(false)
      const [mode, setMode] = useState('light')
      const [modeStatus, setModeStatus] = useState(null)
      const [schedule, setSchedule] = useState({ enabled: false, everyHours: 6 })
      const [schedStatus, setSchedStatus] = useState(null)
      const [job, setJob] = useState(null)
      const [plan, setPlan] = useState(null)
      const [planStatus, setPlanStatus] = useState(null)
      const [runStatus, setRunStatus] = useState(null)
      const [ctrlStatus, setCtrlStatus] = useState(null)
      const [notice, setNotice] = useState('')
      const [busyStart, setBusyStart] = useState(false)
      const [busyPlan, setBusyPlan] = useState(false)
      const mounted = useRef(true)
      const startingRef = useRef(false)
      const scheduleDirty = useRef(false)
      const jobStatusRef = useRef(null)
      const jobInitRef = useRef(false)
      const refreshSeq = useRef(0)
      const planSeenRef = useRef(null)
      const planInitRef = useRef(false)

      const applyInfo = useCallback((v) => {
        if (!v) return
        setInfo(v)
        setTargets(v.config?.targets || [])
        setDshTarget(v.config?.dshTarget || null)
        setMode(v.config?.mode || 'light')
        if (!scheduleDirty.current) setSchedule(v.config?.schedule || { enabled: false, everyHours: 6 })
        const nextJob = v.job || null
        setJob(nextJob)
        const nextStatus = nextJob?.status || 'idle'
        const prevStatus = jobStatusRef.current
        if (jobInitRef.current && prevStatus && prevStatus !== nextStatus) {
          if (nextStatus === 'done') {
            const j = nextJob
            setRunStatus({ kind: 'ok', text: `${j.trigger === 'schedule' ? '定时备份完成' : '备份完成'}：上传 ${j.copied} 个文件，跳过 ${j.skipped} 个，${j.failed} 个失败，${fmtBytes(j.bytesCopied)}，用时 ${fmtSec(j.elapsedSeconds)} · ${now()}` })
          } else if (nextStatus === 'error') setRunStatus({ kind: 'err', text: `备份失败：${nextJob.error || '未知原因'}` })
          else if (nextStatus === 'stopped') setRunStatus({ kind: 'run', text: `已停止：上传 ${j0(nextJob)} · ${now()}` })
        }
        jobStatusRef.current = nextStatus
        jobInitRef.current = true
      }, [])
      const j0 = (j) => `${j.copied} 个文件，${j.failed} 个失败`

      const loadAccount = useCallback(async (quiet) => {
        try {
          const a = await rpc('account.status')
          if (!mounted.current) return
          setAccount(a)
          if (!quiet) setAccountStatus({ kind: a.ok ? 'ok' : 'err', text: a.ok
            ? `已授权：${a.account?.nickname || '夸克账号'}${a.quota ? ` · 已用 ${fmtBytes(a.quota.used)} / 共 ${fmtBytes(a.quota.total)}` : ''}`
            : a.error })
        } catch (e) { if (!quiet && mounted.current) setAccountStatus({ kind: 'err', text: `检测失败：${e.message}` }) }
      }, [])

      const refresh = useCallback(async (quiet) => {
        const seq = ++refreshSeq.current
        try {
          const v = await rpc('backup.status')
          if (!mounted.current || seq !== refreshSeq.current) return
          applyInfo(v)
          if (!quiet) setLoadStatus({ kind: 'ok', text: `已读取配置 · ${now()}` })
        } catch (e) {
          if (!mounted.current || seq !== refreshSeq.current) return
          if (!quiet) setLoadStatus({ kind: 'err', text: `读取失败：${e.message}` })
        }
      }, [applyInfo])

      useEffect(() => {
        mounted.current = true
        refresh(false)
        loadAccount(false)
        loadWorkspacesSafe()
        const timer = setInterval(() => {
          refresh(true)
          rpc('backup.planResult').then((p) => {
            if (!mounted.current || !p) return
            if (!planInitRef.current) {
              planInitRef.current = true
              planSeenRef.current = p.startedAt ?? null
              if (p.result) setPlan(p.result)
              return
            }
            if (p.running) { setPlanStatus({ kind: 'run', text: p.phase || '预演中…' }); return }
            if (p.startedAt === planSeenRef.current) return
            planSeenRef.current = p.startedAt
            if (p.error) setPlanStatus({ kind: 'err', text: `预演失败：${p.error}` })
            else if (p.result) {
              setPlan(p.result)
              setPlanStatus({ kind: 'ok', text: `预演完成 · ${now()}：${p.result.total.toCopy} 个待上传，${p.result.total.skip} 个跳过` })
            }
          }).catch(() => {})
          rpc('account.loginResult').then((ls) => {
            if (!mounted.current || !ls) return
            setLoginRunning(!!ls.running)
            if (!loginInitRef.current) {
              loginInitRef.current = true
              // 若面板在 login 进行中挂载，标记设为 0，保证它收敛后终态能显示，不卡在"等待授权"。
              loginSeenRef.current = ls.running ? 0 : (ls.startedAt || 0)
              if (ls.running) setLoginStatus({ kind: 'run', text: ls.phase || '等待浏览器授权…' })
              return
            }
            if (ls.running) { setLoginStatus({ kind: 'run', text: ls.phase || '等待浏览器授权…' }); return }
            if (!ls.startedAt || ls.startedAt === loginSeenRef.current) return
            loginSeenRef.current = ls.startedAt
            if (ls.result) {
              setLoginStatus({ kind: 'ok', text: `${ls.result.msg || '授权成功'} · ${now()}` })
              loadAccount(false) // 授权后立刻刷新账号徽章
            } else if (ls.error) {
              setLoginStatus({ kind: 'err', text: `授权失败：${ls.error}` })
            }
          }).catch(() => {})
          rpc('account.notice').then((n) => {
            if (n?.notice && mounted.current) setNotice(n.notice)
          }).catch(() => {})
        }, 1000)
        return () => { mounted.current = false; clearInterval(timer) }
      }, [refresh, loadAccount])

      const loadWorkspacesSafe = async () => {
        try {
          const v = await rpc('workspaces.list')
          if (!mounted.current) return
          setWorkspaces(v?.workspaces || [])
          setWorkspaceRegistryAvailable(v?.registryAvailable !== false)
        } catch (e) { if (mounted.current) setWorkspaceStatus({ kind: 'err', text: `读取工作区失败：${e.message}` }) }
      }

      const doCheckAccount = async () => {
        setAccountStatus({ kind: 'run', text: '正在重新检测授权…' })
        await loadAccount(false)
      }

      const doLogin = async () => {
        if (loginBusy) return
        setLoginBusy(true)
        setLoginStatus({ kind: 'run', text: loginRunning
          ? '正在重新拉起授权浏览器（已中止上一次等待）…'
          : '正在启动授权登录，即将打开浏览器…' })
        try {
          const r = await rpc('account.login')
          if (!r.started) setLoginStatus({ kind: 'err', text: `未能开始：${r.reason}` })
          else setLoginStatus({ kind: 'run', text: `已启动 · ${now()}：请在浏览器里完成授权，这里会显示结果` })
        } catch (e) { setLoginStatus({ kind: 'err', text: `失败：${e.message}` }) }
        finally { setLoginBusy(false) }
      }

      const doCancelLogin = async () => {
        setLoginStatus({ kind: 'run', text: '正在取消授权等待…' })
        try {
          const r = await rpc('account.loginCancel')
          if (r?.ok) { setLoginRunning(false); setLoginStatus({ kind: 'ok', text: `已取消 · ${now()}：可重新点「授权登录」拉起浏览器` }) }
          else setLoginStatus({ kind: 'ok', text: r?.error || '当前没有正在进行的授权' })
        } catch (e) { setLoginStatus({ kind: 'err', text: `取消失败：${e.message}` }) }
      }

      const doToggleDsh = async () => {
        const next = !dshTarget?.enabled
        setDshStatus({ kind: 'run', text: next ? '正在加入 .dsh 用户数据…' : '正在移除 .dsh 用户数据…' })
        try {
          const v = await rpc('settings.setDsh', { enabled: next })
          applyInfo(v)
          setDshStatus({ kind: 'ok', text: next
            ? `已启用：${v.config.dshTarget.source}（用户 ${v.config.dshTarget.username}）→ ${v.config.dshTarget.remote}，全量`
            : '已从备份源移除 .dsh（不会删除云端文件）' })
        } catch (e) { setDshStatus({ kind: 'err', text: `失败：${e.message}` }) }
      }

      const doOpenWorkspacePicker = async () => {
        setShowWorkspacePicker((v) => !v)
        if (!showWorkspacePicker) { setWorkspaceStatus(null); await loadWorkspacesSafe() }
      }

      const doAddWorkspace = async (ws) => {
        setWorkspaceStatus({ kind: 'run', text: `正在添加工作区「${ws.title}」…` })
        try {
          const v = await rpc('settings.addWorkspace', { workspaceId: ws.workspaceId })
          applyInfo(v)
          setWorkspaceStatus({ kind: 'ok', text: `已添加：${ws.title} → ${v.config.targets.find((x) => x.workspaceId === ws.workspaceId)?.remote || ''}` })
          await loadWorkspacesSafe()
        } catch (e) { setWorkspaceStatus({ kind: 'err', text: `失败：${e.message}` }) }
      }

      const doAddTarget = async () => {
        const ui = appCtx?.get?.('uiWorkspace')
        if (!ui || typeof ui.pickDirectory !== 'function') { setAddStatus({ kind: 'err', text: '当前环境不支持目录选择' }); return }
        setAddStatus({ kind: 'run', text: '正在选择备份源文件夹…' })
        try {
          const p = await ui.pickDirectory()
          if (!p) { setAddStatus({ kind: 'ok', text: '已取消' }); return }
          setAddStatus({ kind: 'run', text: '正在校验并添加…' })
          const v = await rpc('settings.addTarget', { source: p })
          applyInfo(v)
          setAddStatus({ kind: 'ok', text: `已添加：${p} → ${v.config.targets.at(-1)?.remote || ''}` })
        } catch (e) { setAddStatus({ kind: 'err', text: `失败：${e.message}` }) }
      }

      const doRemoveTarget = async (key, label) => {
        setRemoveStatus((s) => ({ ...s, [key]: { kind: 'run', text: `正在移除「${label}」…` } }))
        try {
          const v = await rpc('settings.removeTarget', { key })
          applyInfo(v)
          setRemoveStatus((s) => { const n = { ...s }; delete n[key]; return n })
          setAddStatus({ kind: 'ok', text: `已移除：${label}（云端文件未删除）· ${now()}` })
        } catch (e) { setRemoveStatus((s) => ({ ...s, [key]: { kind: 'err', text: `移除失败：${e.message}` } })) }
      }


      const doSetMode = async (next) => {
        setModeStatus({ kind: 'run', text: '正在保存备份模式…' })
        try { const v = await rpc('settings.setMode', { mode: next }); applyInfo(v); setModeStatus({ kind: 'ok', text: `已切换为${next === 'full' ? '全量' : '轻量'}模式` }) }
        catch (e) { setModeStatus({ kind: 'err', text: `失败：${e.message}` }) }
      }

      const doSetSchedule = async (next) => {
        setSchedStatus({ kind: 'run', text: '正在保存定时设置…' })
        try {
          const v = await rpc('settings.setSchedule', next)
          scheduleDirty.current = false
          applyInfo(v)
          const saved = v?.config?.schedule || next
          setSchedStatus({ kind: 'ok', text: saved.enabled ? `已开启：每 ${saved.everyHours} 小时自动备份` : '已关闭定时备份' })
        } catch (e) { scheduleDirty.current = true; setSchedStatus({ kind: 'err', text: `失败：${e.message}` }) }
      }

      const doPlan = async () => {
        if (busyPlan) return
        setBusyPlan(true)
        setPlanStatus({ kind: 'run', text: '已提交预演，正在扫描…' })
        try { const r = await rpc('backup.plan'); if (!r.started) setPlanStatus({ kind: 'err', text: `未能开始：${r.reason}` }) }
        catch (e) { setPlanStatus({ kind: 'err', text: `失败：${e.message}` }) }
        finally { setBusyPlan(false) }
      }

      const doRun = async () => {
        if (busyStart || startingRef.current) return
        startingRef.current = true
        setBusyStart(true)
        setRunStatus({ kind: 'run', text: '正在启动备份…' })
        try {
          const r = await rpc('backup.run')
          if (r.started) { setRunStatus({ kind: 'run', text: `已开始 · ${now()}：正在扫描本地文件，进度见下方` }); refresh(true) }
          else setRunStatus({ kind: 'err', text: `未能开始：${r.reason}` })
        } catch (e) { setRunStatus({ kind: 'err', text: `失败：${e.message}` }) }
        finally { startingRef.current = false; setBusyStart(false) }
      }

      const doControl = async (action, label) => {
        setCtrlStatus({ kind: 'run', text: `正在${label}…` })
        try {
          const r = await rpc('backup.control', { action })
          if (r.ok) { setJob(r.job); setCtrlStatus({ kind: 'ok', text: `已${label} · ${now()}` }) }
          else setCtrlStatus({ kind: 'err', text: `失败：${r.error}` })
        } catch (e) { setCtrlStatus({ kind: 'err', text: `失败：${e.message}` }) }
      }

      const hasSource = !!dshTarget?.enabled || targets.length > 0
      const unauthorized = account?.ok === false
      const canRun = hasSource && !unauthorized
      const st = job?.status || 'idle'
      const pct = job?.bytesTotal > 0 ? Math.min(100, Math.round((job.bytesCopied / job.bytesTotal) * 100)) : 0
      const live = st === 'running' || st === 'paused' || st === 'planning'
      const disabledWhy = unauthorized ? '夸克网盘未授权，请先在上方「重新检测」并完成官方 CLI 登录'
        : !hasSource ? '请启用 .dsh 或添加一个备份源' : live ? '已有备份任务在运行' : ''

      return h('div', { className: 'qbk-root' },
        h('h1', { className: 'qbk-h' }, h(QuarkIcon), t('panel.title')),
        h('p', { className: 'qbk-lead' }, t('panel.lead')),

        // 1. 账号
        h('section', { className: 'qbk-card' },
          h('h3', null, h('span', { className: 'qbk-num' }, '1'), t('section.account')),
          h('div', { className: 'qbk-row' },
            h('span', { className: `qbk-badge ${account ? (account.ok ? 'on' : 'off') : ''}` }, account ? (account.ok ? t('account.yes') : t('account.no')) : t('account.checking')),
            h('button', { className: 'qbk-btn pri', onClick: doLogin, disabled: loginBusy, title: loginRunning ? t('btn.loginAgainTitle') : t('btn.loginTitle') },
              loginBusy ? t('btn.logging') : loginRunning ? t('btn.loginAgain') : t('btn.login')),
            loginRunning ? h('button', { className: 'qbk-btn', onClick: doCancelLogin, disabled: loginBusy }, t('btn.cancelLogin')) : null,
            h('button', { className: 'qbk-btn', onClick: doCheckAccount }, t('btn.recheck')),
          ),
          h(Status, { s: loginStatus }),
          h(Status, { s: accountStatus }),
          h('p', { className: 'qbk-note' }, t('account.note')),
        ),

        // 2. 备份源
        h('section', { className: 'qbk-card' },
          h('h3', null, h('span', { className: 'qbk-num' }, '2'), t('section.targets')),
          dshTarget ? h('div', { className: 'qbk-target' },
            h('div', { className: 'qbk-tinfo' },
              h('div', { className: 'qbk-tname' }, `${dshTarget.label}（用户 ${dshTarget.username}）`,
                h('span', { style: { fontSize: 11, color: 'var(--qbk-sub)', marginLeft: 8 } }, t('dsh.fixed'))),
              h('div', { className: 'qbk-tpath' }, `${dshTarget.source}  →  ${dshTarget.remote}  ·  ${dshTarget.files || 0} 个已记录文件 · 全量`),
            ),
            h('button', { className: 'qbk-btn', onClick: doToggleDsh }, dshTarget.enabled ? t('dsh.disable') : t('dsh.enable')),
          ) : null,
          h(Status, { s: dshStatus }),
          targets.length === 0
            ? h('p', { className: 'qbk-empty' }, t('targets.empty'))
            : h('ul', { className: 'qbk-targets' }, targets.map((tg) =>
              h('li', { className: 'qbk-target', key: tg.key },
                h('div', { className: 'qbk-tinfo' },
                  h('div', { className: 'qbk-tname' }, tg.label,
                    h('span', { style: { fontSize: 11, color: 'var(--qbk-sub)', marginLeft: 8 } }, tg.kind === 'workspace' ? t('kind.workspace') : t('kind.folder'))),
                  h('div', { className: 'qbk-tpath' }, `${tg.source}  →  ${tg.remote}  ·  ${tg.files || 0} 个已记录文件`),
                ),
                h('button', { className: 'qbk-btn danger', onClick: () => doRemoveTarget(tg.key, tg.label) }, t('btn.remove')),
                removeStatus[tg.key] ? h('div', { style: { flexBasis: '100%', width: '100%' } }, h(Status, { s: removeStatus[tg.key] })) : null,
              ))),
          h('div', { className: 'qbk-row' },
            h('button', { className: 'qbk-btn', onClick: doOpenWorkspacePicker }, t('btn.pickWorkspace')),
            h('button', { className: 'qbk-btn', onClick: doAddTarget }, t('btn.addTarget'))),
          h(Status, { s: workspaceStatus }),
          h(Status, { s: addStatus }),
          showWorkspacePicker ? h('div', { className: 'qbk-card', style: { background: 'var(--qbk-surface2)', marginTop: 8 } },
            h('p', { className: 'qbk-note' }, t('workspace.pickerHint')),
            h('div', { className: 'qbk-row' },
              h('button', { className: 'qbk-btn', onClick: loadWorkspacesSafe }, t('workspace.refresh'))),
            workspaces.length === 0
              ? h('p', { className: 'qbk-empty' }, workspaceRegistryAvailable ? t('workspace.empty') : t('workspace.unavailable'))
              : h('ul', { className: 'qbk-targets' }, workspaces.map((ws) => {
                const added = targets.some((tg) => tg.kind === 'workspace' && tg.workspaceId === ws.workspaceId)
                return h('li', { className: 'qbk-target', key: ws.workspaceId },
                  h('div', { className: 'qbk-tinfo' },
                    h('div', { className: 'qbk-tname' }, ws.title || ws.workspaceId),
                    h('div', { className: 'qbk-tpath' }, ws.path)),
                  h('button', { className: 'qbk-btn', disabled: added, onClick: () => doAddWorkspace(ws) }, added ? t('workspace.added') : t('workspace.add')))
              }))) : null,
        ),

        // 3. 模式
        h('section', { className: 'qbk-card' },
          h('h3', null, h('span', { className: 'qbk-num' }, '3'), t('section.mode')),
          h('div', { className: 'qbk-row' }, h('div', { className: 'qbk-seg' },
            h('button', { className: mode === 'light' ? 'on' : '', onClick: () => doSetMode('light') }, t('mode.light')),
            h('button', { className: mode === 'full' ? 'on' : '', onClick: () => doSetMode('full') }, t('mode.full')))),
          h(Status, { s: modeStatus }),
          h('p', { className: 'qbk-note' }, t('mode.note')),
        ),

        // 4. 进度
        h('section', { className: 'qbk-card' },
          h('h3', null, h('span', { className: 'qbk-num' }, '4'), t('section.progress')),
          h('p', { className: 'qbk-note' }, t('progress.hint')),
          h('div', { className: 'qbk-row' },
            h('button', { className: 'qbk-btn', onClick: doPlan, disabled: !canRun || live || busyStart || busyPlan, title: disabledWhy }, t('btn.plan')),
            h('button', { className: 'qbk-btn pri', onClick: doRun, disabled: !canRun || live || busyStart, title: disabledWhy }, live ? t('btn.running') : t('btn.start')),
            st === 'running' ? h('button', { className: 'qbk-btn', onClick: () => doControl('pause', t('word.pause')) }, t('btn.pause'))
              : st === 'paused' ? h('button', { className: 'qbk-btn', onClick: () => doControl('resume', t('word.resume')) }, t('btn.resume')) : null,
            (st === 'running' || st === 'paused') ? h('button', { className: 'qbk-btn danger', onClick: () => doControl('stop', t('word.stop')) }, t('btn.stop')) : null),
          h(Status, { s: runStatus }),
          h(Status, { s: ctrlStatus }),
          h(Status, { s: planStatus }),
          notice ? h('p', { className: 'qbk-note', role: 'status' }, notice) : null,
          plan ? h('p', { className: 'qbk-note' }, t('plan.result').replace('{files}', plan.total.files).replace('{copy}', plan.total.toCopy).replace('{skip}', plan.total.skip).replace('{bytes}', fmtBytes(plan.total.bytes))) : null,
          h('div', { className: 'qbk-bar' }, h('i', { style: { width: `${pct}%` } })),
          h('div', { className: 'qbk-metrics' },
            h('span', null, t('metric.status'), ' ', h('b', null, st === 'idle' ? t('status.idle') : st === 'done' ? t('status.done') : st === 'error' ? t('status.error') : st === 'stopped' ? t('status.stopped') : st === 'paused' ? t('status.paused') : st === 'planning' ? t('status.planning') : t('status.running'))),
            h('span', null, t('metric.progress'), ' ', h('b', null, `${job?.copied || 0}/${job?.toCopy || 0} · ${pct}%`)),
            h('span', null, t('metric.bytes'), ' ', h('b', null, `${fmtBytes(job?.bytesCopied)}/${fmtBytes(job?.bytesTotal)}`)),
            h('span', null, t('metric.speed'), ' ', h('b', null, `${fmtBytes(job?.speed)}/s`)),
            h('span', null, t('metric.eta'), ' ', h('b', null, fmtSec(job?.etaSeconds))),
            h('span', null, t('metric.skipped'), ' ', h('b', null, String(job?.skipped || 0)))),
          job?.current ? h('p', { className: 'qbk-note' }, `${t('metric.current')} ${job.current}`) : null,
          job?.error ? h('p', { className: 'qbk-status err' }, `${t('status.error')}：${job.error}`) : null,
          job?.failedFiles?.length ? h('div', { className: 'qbk-fail' },
            h('div', null, `${t('fail.title')}（${job.failed}）：`),
            job.failedFiles.map((f, i) => h('div', { key: i }, `${f.rel} — ${f.reason}`))) : null,
        ),

        // 5. 定时
        h('section', { className: 'qbk-card' },
          h('h3', null, h('span', { className: 'qbk-num' }, '5'), t('section.schedule')),
          h('div', { className: 'qbk-row' },
            h('label', { className: 'qbk-switch' },
              h('input', { type: 'checkbox', checked: !!schedule.enabled, onChange: (e) => { scheduleDirty.current = true; setSchedule({ ...schedule, enabled: e.target.checked }) } }), t('schedule.enable')),
            h('span', null, t('schedule.every'), ' '),
            h('input', { className: 'qbk-num-input', type: 'number', min: 1, max: 720, value: schedule.everyHours, onChange: (e) => { scheduleDirty.current = true; setSchedule({ ...schedule, everyHours: Number(e.target.value) }) } }),
            h('span', null, t('schedule.hours')),
            h('button', { className: 'qbk-btn pri', onClick: () => doSetSchedule(schedule) }, t('btn.save'))),
          h(Status, { s: schedStatus }),
          h('p', { className: 'qbk-note' }, t('schedule.note')),
        ),

        // 6. 说明
        h('section', { className: 'qbk-card' },
          h('h3', null, h('span', { className: 'qbk-num' }, '6'), t('section.about')),
          h('p', { className: 'qbk-note' }, t('about.body')),
          h('p', { className: 'qbk-note' }, t('about.limit')),
        ),
        h(Status, { s: loadStatus }),
      )
    }

    const zh = {
      'panel.title': '夸克网盘备份',
      'panel.lead': '参考百度网盘备份逻辑，通过夸克官方 Skill CLI 直连云端：备份 DSH 用户数据（.dsh，用户名自动识别）与勾选的 DSH 工作区。',
      'section.account': '夸克账号', 'account.yes': '已授权', 'account.no': '未授权', 'account.checking': '检测中…',
      'btn.login': '授权登录', 'btn.logging': '正在授权…', 'btn.loginTitle': '打开浏览器完成夸克官方授权，插件不接触你的密码',
      'btn.loginAgain': '重新拉起浏览器', 'btn.loginAgainTitle': '上次授权未完成，点此中止旧等待并重新打开浏览器', 'btn.cancelLogin': '取消等待', 'btn.recheck': '重新检测',
      'account.note': '点「授权登录」会启动夸克官方 CLI 并自动打开浏览器，请在浏览器里完成授权；命令会等待授权完成，下方会显示结果与具体提示。插件不接触你的密码或 token。',
      'section.targets': '备份源',
      'dsh.fixed': '固定 · 只读', 'dsh.enable': '纳入备份', 'dsh.disable': '不备份 .dsh',
      'kind.workspace': 'DSH 工作区', 'kind.folder': '本地文件夹',
      'targets.empty': '还没有额外备份源。上面固定备份 .dsh；也可勾选 DSH 工作区或添加任意本地文件夹。',
      'btn.pickWorkspace': '勾选 DSH 工作区', 'btn.addTarget': '添加任意文件夹', 'btn.remove': '移除',
      'workspace.pickerHint': '工作区按稳定 ID 关联，路径随 DSH 注册表变化；移除关联不会删除任何文件。',
      'workspace.empty': '当前没有可勾选的工作区（DSH 注册表为空）。', 'workspace.unavailable': '宿主工作区服务暂不可用，请点「刷新列表」重试；若重启后仍如此，需检查 DSH 工作区服务。',
      'workspace.refresh': '刷新列表', 'workspace.add': '添加', 'workspace.added': '已添加',
      'section.mode': '备份模式', 'mode.light': '轻量', 'mode.full': '全量',
      'mode.note': '轻量跳过 node_modules、.git、构建产物、锁文件与日志；全量复制所有普通文件。两者都跳过符号链接。固定的 .dsh 行始终全量。',
      'section.progress': '备份进度',
      'progress.hint': '先「预演」看工作量，再「开始备份」。云端同路径同尺寸即跳过。',
      'btn.plan': '预演', 'btn.start': '开始备份', 'btn.running': '备份进行中…',
      'btn.pause': '暂停', 'btn.resume': '继续', 'btn.stop': '停止',
      'word.pause': '暂停', 'word.resume': '继续', 'word.stop': '停止',
      'plan.result': '预演：共 {files} 个文件，待上传 {copy} 个（{bytes}），跳过 {skip} 个已同步。',
      'metric.status': '状态：', 'metric.progress': '进度：', 'metric.bytes': '字节：', 'metric.speed': '速度：', 'metric.eta': '剩余：', 'metric.skipped': '跳过：', 'metric.current': '当前：',
      'status.idle': '空闲', 'status.done': '已完成', 'status.error': '失败', 'status.stopped': '已停止', 'status.paused': '已暂停', 'status.planning': '规划中', 'status.running': '进行中',
      'fail.title': '失败文件',
      'section.schedule': '定时备份', 'schedule.enable': '启用定时备份', 'schedule.every': '每', 'schedule.hours': '小时', 'btn.save': '保存设置',
      'schedule.note': '按间隔自动备份，DSH 保持开启且已授权时生效。上次运行后重新计时。',
      'section.about': '说明与安全边界',
      'about.body': '只上传到你添加的网盘目录，不删除你的任何本地文件、网盘文件或账号凭据；远端同路径同尺寸跳过，避免重复上传。',
      'about.limit': '通道限制：官方 CLI 没有覆盖同名文件的接口，所以「内容变了且尺寸也变」的文件会作为同名冲突失败回报，不会谎称成功；如需更新，请先在网盘删掉同名文件。增量判定基于尺寸与 mtime，尺寸与时间都未变的内容改写不会被重传。',
    }
    const en = {
      'panel.title': 'Quark Drive backup',
      'panel.lead': 'Baidu-style backup via the official Quark Skill CLI: back up DSH user data (.dsh, username auto-detected) and selected DSH workspaces directly to the cloud.',
      'section.account': 'Quark account', 'account.yes': 'Authorized', 'account.no': 'Not authorized', 'account.checking': 'Checking…',
      'btn.login': 'Authorize', 'btn.logging': 'Authorizing…', 'btn.loginTitle': 'Open the browser to complete official Quark authorization; the plugin never sees your password',
      'btn.loginAgain': 'Reopen browser', 'btn.loginAgainTitle': 'Previous authorization did not finish; abort it and open the browser again', 'btn.cancelLogin': 'Cancel wait', 'btn.recheck': 'Recheck',
      'account.note': 'Click Authorize to start the official CLI, which opens a browser; finish authorization there. The command waits for completion and the result and exact notice appear below. This plugin never sees your password or token.',
      'section.targets': 'Backup sources',
      'dsh.fixed': 'Fixed · read-only', 'dsh.enable': 'Include', 'dsh.disable': 'Exclude .dsh',
      'kind.workspace': 'DSH workspace', 'kind.folder': 'Local folder',
      'targets.empty': 'No extra sources yet. .dsh is backed up above; add DSH workspaces or any local folder below.',
      'btn.pickWorkspace': 'Select DSH workspaces', 'btn.addTarget': 'Add local folder', 'btn.remove': 'Remove',
      'workspace.pickerHint': 'Workspaces are linked by stable ID; paths follow the DSH registry. Removing a link deletes no files.',
      'workspace.empty': 'No workspaces available (DSH registry is empty).', 'workspace.unavailable': 'The host workspace service is unavailable. Click Refresh list to retry; if it persists after restart, check the DSH workspace service.',
      'workspace.refresh': 'Refresh list', 'workspace.add': 'Add', 'workspace.added': 'Added',
      'section.mode': 'Backup mode', 'mode.light': 'Lite', 'mode.full': 'Full',
      'mode.note': 'Lite skips node_modules, .git, build output, lockfiles, and logs. Full copies all regular files. Both skip symlinks. The fixed .dsh row is always full.',
      'section.progress': 'Backup progress',
      'progress.hint': 'Plan first to see the workload, then start. Files with the same remote path and size are skipped.',
      'btn.plan': 'Plan', 'btn.start': 'Start backup', 'btn.running': 'Running…',
      'btn.pause': 'Pause', 'btn.resume': 'Resume', 'btn.stop': 'Stop',
      'word.pause': 'pause', 'word.resume': 'resume', 'word.stop': 'stop',
      'plan.result': 'Plan: {files} files, {copy} to upload ({bytes}), {skip} already synced skipped.',
      'metric.status': 'Status:', 'metric.progress': 'Progress:', 'metric.bytes': 'Bytes:', 'metric.speed': 'Speed:', 'metric.eta': 'ETA:', 'metric.skipped': 'Skipped:', 'metric.current': 'Current:',
      'status.idle': 'Idle', 'status.done': 'Done', 'status.error': 'Failed', 'status.stopped': 'Stopped', 'status.paused': 'Paused', 'status.planning': 'Planning', 'status.running': 'Running',
      'fail.title': 'Failed files',
      'section.schedule': 'Scheduled backup', 'schedule.enable': 'Enable scheduled backup', 'schedule.every': 'every', 'schedule.hours': 'hours', 'btn.save': 'Save settings',
      'schedule.note': 'Runs automatically at the interval while DSH stays open and authorized. Timing restarts after each run.',
      'section.about': 'Notes and safety',
      'about.body': 'Only uploads into your chosen cloud folders; deletes none of your local files, cloud files, or credentials. Same remote path and size are skipped.',
      'about.limit': 'Transport limit: the official CLI has no overwrite command, so a file whose content changed together with its size is reported as a same-name conflict, never falsely reported as success; delete the remote file first to update it. Incremental checks use size and mtime, so content edits with unchanged size and mtime are not re-uploaded.',
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => {
          const tag = document.createElement('style')
          tag.dataset.plugin = NS
          tag.textContent = CSS
          document.head.appendChild(tag)
          return () => tag.remove()
        }, `${NS}: styles`)
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), `${NS}: dictionaries`)
        const t = ctx.locale.bind(NS)
        const slots = ctx.get('slots')
        if (!slots) return

        // 放在设置页分区里（与百度备份一致），由设置页容器提供滚动。
        ctx.slots.inject('settings.section', () =>
          ctx.slots.register({ name: 'settings.section', id: PANEL_ID, order: 245, label: () => t('panel.title'), locale: NS, inject: () => ({ t, ctx }) }, Panel))
      },
    }
  },
})
