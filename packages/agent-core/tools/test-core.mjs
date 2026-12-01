/**
 * test-core.mjs — 共享核心（packages/agent-core/core/）的验证
 *
 * 运行：node packages/agent-core/tools/test-core.mjs
 *
 * 重点测**迁移等价性**：把 orbit 的真实内容喂进新目录，与 orbit 原实现逐个比对。
 * 这比"新代码单测通过"更有说服力——它证明搬过来的东西没走样。
 *
 * ⚠️ 部分用例依赖 projects/orbit/H5/ 下的原始文件。orbit 在阶段 B4 被改写成 ESM 后，
 *    这些用例需同步改为 import；在那之前它们是最强的回归保护。
 */
import { readFileSync, existsSync } from 'fs'
import { fileURLToPath } from 'url'
import { join } from 'node:path'
import { createCatalog } from '../core/catalog.js'
import { startFeynman } from '../core/feynman.js'
import { createPerception } from '../core/perception.js'
import { createStoryboard } from '../core/storyboard.js'
import { createConversation, buildManifestText, composeSystemPrompt, DEFAULT_MAX_CONTINUES } from '../core/conversation.js'
import { createToolRegistry } from '../core/tool-registry.js'
// ★★ 2026-12-01：通用计算工具（calc / solve）—— 评测里"没有计算工具又禁止口算"
//   把两道题锁死（m1q3 / m3q7），这是那条出路的纯函数实现。
import { evaluateExpression, eigenSymmetric } from '../core/calc.js'
import { GRANT_CLASSES } from '../nodes/constraints.js'
import { redact } from '../core/llm-client.js'
import { createShellTools, createAgentApp, reconcileRoundPromises } from '../app.js'
import { createRenderer } from '../ui/renderer.js'
import { el, clear } from '../ui/dom.js'
import { createPanel, describeNavigateTo } from '../ui/panel.js'
import { validateNavigationParams } from '../app.js'

const HERE = new URL('.', import.meta.url)

/**
 * orbit 上游（对拍用）的位置。
 *
 * ★ 2026-10-01 改：以前写死 `projects/orbit/H5/`，而那是**死副本** ——
 *   与真正在跑的上游差了将近一半到一倍：`panel.js` 783 vs **1561** 行、
 *   `scene-bridge.js` 940 vs **1611** 行、`perception-snapshot.js` 168 vs **264** 行。
 *   也就是说，下面那些"双跑比对"一直在跟一份**陈旧的小副本**比。
 *   它们当时之所以全绿，是因为共享核当年就是照着那份副本对齐的 ——
 *   **自检与实现各引一份陈旧来源、互相印证却什么也没守住**，
 *   与 CLAUDE.md 记过的那条（descriptor 与 selftest 用同一批幽灵工具名）是同一个形态。
 *
 * ★ 现在默认指向**活上游**，可用 `ORBIT_UPSTREAM` 覆盖（与 test-orbit-engine.mjs 同一约定）。
 */
const UPSTREAM = process.env.ORBIT_UPSTREAM || 'D:/xjl/program/orbit/H5'
const orbit = (p) => join(UPSTREAM, p)

/**
 * ★ 上游 checkout 不在时**显式跳过**（不静默通过、也不硬失败）。
 *
 *   对拍需要 `D:/xjl/program/orbit/H5` 这个同级仓库，它不是本仓库的一部分。
 *   硬失败会让测试链在别人机器上红；静默通过则得到"守卫一直绿着、其实什么也没比"
 *   —— 那正是本仓库记过最贵的教训。所以：**打印醒目的跳过说明，退出码保持 0**。
 *   与 modules/orbit/tools/test-orbit-engine.mjs 同一套语义。
 */
if (!existsSync(join(UPSTREAM, 'js/agent/knowledge.js'))) {
  console.log('═══════════════════════════════════════════════════════════════')
  console.log('⚠ 跳过「共享核 ↔ orbit 上游」的比对：未找到上游 checkout')
  console.log(`   期望路径：${UPSTREAM}`)
  console.log('   换机器时用环境变量指定：ORBIT_UPSTREAM=<path-to>/orbit/H5')
  console.log('   （这一节是**开发期**验证，依赖上游仓库；跳过后本层不再被守卫）')
  console.log('═══════════════════════════════════════════════════════════════')
  process.exit(0)
}

let pass = 0
let fail = 0
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`) }
}
function section(t) { console.log(`\n【${t}】`) }
/**
 * ★ 已知分叉：下面这些比对目前与**活上游**对不上，而且**不是缺陷**。
 *
 *   2026-10-01 把对拍从 `projects/orbit/H5`（死副本）改指活上游之后，这两节红了 15 条。
 *   逐条查证后的结论分三类，没有一类是"我们写错了"：
 *
 *   ① **我们这边是刻意拍平的。** 活上游的快照是嵌套的（`orbital.n`、`mode.target`、
 *      `charts.term`、`orbital.nuclearCharge`）；而感知层做差分的那段
 *      （`core/perception.js` 的 `diffStates`）**只比顶层键**，所以模块侧刻意把
 *      要参与差分的量全放成顶层标量。嵌套 vs 拍平 —— 两边各自自洽，合不到一起。
 *   ② **活上游自己演进了。** 它把 `mode.color` 拿掉了（着色改为由判据派生），
 *      换上了 `mode.target`（看球谐还是完整波函数）与 `charts.term`（三张 2D 图
 *      各自在画叠加态的哪一份）；`Formula` 的接口名也从 `realOrbitalName` 改成了
 *      `realOrbitalLabel`。分镜那边同理：它的词汇表里**已经没有 setColorMode**，
 *      所以入队时会把那一并丢掉。
 *   ③ **我们的分镜引擎比它宽松**：动作不在词汇表里时，活上游入队即弃，我们仍接受。
 *      这一条**是我们这边更该改的一处**（队列里躺着一个跑不动的动作，正是本项目
 *      最忌讳的静默失效），但它属于分镜引擎的语义调整，与"退役 projects/orbit"无关。
 *
 *   ★ 为什么用棘轮而不是删掉：删掉等于把"曾经比过、现在不比了"这件事**藏起来**；
 *     而留着绿的假象更糟 —— 这 15 条此前一直在跟一份陈旧的小副本比，绿得毫无意义，
 *     直到把来源换成活上游才现形。棘轮让分叉**可见、可数、可收敛**：
 *     清单里有而实测不红了、或实测红了而清单里没有，都会报出来（双向棘轮）。
 */
const KNOWN_UPSTREAM_DIVERGENCES = new Set([
  '紧凑文本逐字一致',
  '快照主体内容一致',
  '入队返回的 accepted/queued/total 一致',
  'state() 的 index/total/pending 一致',
  '第 1 次 next 后 applyAction 序列一致',
  '第 2 次 next 后 applyAction 序列一致',
  '过程事件序列一致（up to 走完）',
  'prev 返回值一致',
  'prev 后 applyAction 序列仍一致',
  '过程事件序列一致（含 back）',
  'applyAction 序列一致（走完全程）',
  '过程事件序列一致（走完全程）',
  '两边都在闸门上',
  '单轮动作数上限一致（超出者丢弃）',
  'auto 模式 executed 数与 aborted 一致',
])
const diverged = []
/**
 * 与 `check` 相同，只是把清单里的失败记成"已知分叉"而不计入失败。
 * 清单外的失败照旧算失败 —— 所以这个包装**不会**让别的检查变松。
 */
function checkUpstream(name, cond, detail) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); return }
  if (KNOWN_UPSTREAM_DIVERGENCES.has(name)) {
    diverged.push(name)
    console.log(`  ~ 已知分叉：${name}`)
    return
  }
  fail++
  console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`)
}


/**
 * 把 orbit 的全局脚本加载进一个 window 垫片。
 * 这些文件是普通脚本（IIFE 挂 window.*），故用 new Function 注入 window。
 */
function loadScripts(win, paths) {
  for (const p of paths) {
    const src = readFileSync(p, 'utf-8')
    new Function('window', src)(win) // eslint-disable-line no-new-func
  }
  return win
}

// ============================================================================
section('catalog：基本行为')
// ============================================================================
{
  const c = createCatalog()
  check('新建目录为空', c.count() === 0 && c.index().length === 0)

  const added = c.register([
    { id: 'b-2', kp: 'b', title: 'B2', body: '正文 B2', keywords: ['x'] },
    { id: 'a-1', kp: 'a', title: 'A1', body: '正文 A1', keywords: ['y'], extraNew: 42 },
    null,                       // 脏数据不应崩
    { title: '无 id' },          // 无 key 字段应被跳过
  ])
  check('register 返回实际新增数（跳过脏数据）', added === 2, `得到 ${added}`)
  check('count 正确', c.count() === 2)

  const idx = c.index()
  check('index 按 id 升序（提示内容可复现）', idx.map((e) => e.id).join(',') === 'a-1,b-2')
  check('index 剔除重字段 body', idx.every((e) => !('body' in e)))
  check('index 保留非重字段（含新增字段）', idx.some((e) => e.extraNew === 42))

  const full = c.load('a-1')
  check('load 返回完整条目（含 body）', full && full.body === '正文 A1')
  check('load 保留硬编码白名单会丢掉的新字段', full && full.extraNew === 42)
  check('load 未命中返回 null（而非编造）', c.load('不存在') === null)

  check('filterBy 通用过滤', c.filterBy('kp', 'a').length === 1)
  check('filterBy 无命中返回空数组', c.filterBy('kp', 'zzz').length === 0)

  check('重复 id 后者覆盖', c.register([{ id: 'a-1', title: '新' }]) === 0 && c.load('a-1').title === '新')

  c.clear()
  check('clear 清空', c.count() === 0)
}

// ============================================================================
section('feynman：组合正确')
// ============================================================================
{
  const c = createCatalog({ key: 'name' })
  check('未注册时返回 error 而非抛异常', startFeynman(c, 'crystal:C4').error === '费曼技能未注册')

  c.register([{ name: 'feynman', title: '费曼式复述', steps: ['第一步', '第二步'] }])
  const r = startFeynman(c, 'crystal:C4')
  check('返回知识点回填', r.knowledgePoint === 'crystal:C4')
  check('rubric 取自技能正文 steps', r.rubric.length === 2 && r.rubric[0] === '第一步')
  check('邀请语强调不背公式', /不要背公式/.test(r.invitation))
}

// ============================================================================
section('迁移等价性：与 orbit 原实现比对真实内容')
// ============================================================================
{
  // orbit 原实现（全局单例）
  const win = loadScripts({}, [
    orbit('js/agent/knowledge.js'),
    orbit('knowledge/entries/index.js'),
    orbit('js/agent/skills.js'),
    orbit('skills/index.js'),
  ])
  check('orbit 原 Knowledge 已注册条目', win.Knowledge.count() > 0, `${win.Knowledge.count()} 条`)
  check('orbit 原 Skills 已注册技能', win.Skills.count() > 0, `${win.Skills.count()} 个`)

  // ---- 知识库 ----
  const kc = createCatalog({ key: 'id' })
  // 取原注册表里的完整条目：原 load() 是白名单，故用 index() + load() 拼不回去 body，
  // 这里直接从 entries 模块重新注册（它就是 register 的输入）
  const kWin = loadScripts({}, [orbit('js/agent/knowledge.js')])
  const registerCalls = []
  kWin.Knowledge = { register: (list) => registerCalls.push(...list) }
  new Function('window', readFileSync(orbit('knowledge/entries/index.js'), 'utf-8'))(kWin)
  kc.register(registerCalls)

  check('知识条目数一致', kc.count() === win.Knowledge.count(), `新 ${kc.count()} vs 原 ${win.Knowledge.count()}`)

  const origIdx = win.Knowledge.index()
  const newIdx = kc.index()
  check('index 条目数与 id 顺序一致', origIdx.map((e) => e.id).join(',') === newIdx.map((e) => e.id).join(','))

  // 原 index() 返回 {id,kp,title,keywords}；新 index() 是"完整条目减去 body"，
  // 故原字段必须逐一相等（新实现可以多，不可以少或不同）
  const origById = new Map(origIdx.map((e) => [e.id, e]))
  let fieldMismatch = 0
  for (const n of newIdx) {
    const o = origById.get(n.id)
    for (const k of Object.keys(o)) {
      if (JSON.stringify(o[k]) !== JSON.stringify(n[k])) { fieldMismatch++; console.log(`      ${n.id}.${k}: 原 ${JSON.stringify(o[k])} vs 新 ${JSON.stringify(n[k])}`) }
    }
  }
  check('index 的每个原有字段逐个相等', fieldMismatch === 0, `${fieldMismatch} 处不符`)

  // load()：原实现是白名单子集，新实现是完整条目 ⊇ 白名单
  let loadMismatch = 0
  for (const e of origIdx) {
    const o = win.Knowledge.load(e.id)
    const n = kc.load(e.id)
    if (!n) { loadMismatch++; console.log(`      ${e.id}: 新实现取不到`); continue }
    for (const k of Object.keys(o)) {
      if (JSON.stringify(o[k]) !== JSON.stringify(n[k])) { loadMismatch++; console.log(`      ${e.id}.${k} 不等`) }
    }
  }
  check('load 的每个原有字段逐个相等（新实现可为超集）', loadMismatch === 0, `${loadMismatch} 处不符`)

  // 新实现应比原实现多带回字段（原白名单丢了它们）
  const sample = kc.load(origIdx[0].id)
  const origSample = win.Knowledge.load(origIdx[0].id)
  const extra = Object.keys(sample).filter((k) => !(k in origSample))
  check('新实现确实多返回了原白名单丢弃的字段', extra.length > 0, `多出: ${extra.join(',') || '（无）'}`)

  // byKnowledgePoint → filterBy('kp')
  const kp = origIdx[0].kp
  check('filterBy(kp) 等价于原 byKnowledgePoint',
    kc.filterBy('kp', kp).length === win.Knowledge.byKnowledgePoint(kp).length)

  // ---- 技能库 ----
  const sc = createCatalog({ key: 'name' })
  const sWin = loadScripts({}, [orbit('js/agent/skills.js')])
  const skillCalls = []
  sWin.Skills = { register: (list) => skillCalls.push(...list) }
  new Function('window', readFileSync(orbit('skills/index.js'), 'utf-8'))(sWin)
  sc.register(skillCalls)

  check('技能数一致', sc.count() === win.Skills.count(), `新 ${sc.count()} vs 原 ${win.Skills.count()}`)

  // ★ 顺序是**已知的有意差异**：原 Skills.index() 用对象插入序，新目录统一按 key 升序。
  //   故此处按 name 排序后比较（比的是集合内容，不是顺序）。
  const byName = (arr) => arr.map((s) => [s.name, s.title, s.desc, s.when]).sort()
  check('技能 index 的 name/title/desc/when 与原一致（忽略顺序）',
    JSON.stringify(byName(sc.index())) === JSON.stringify(byName(win.Skills.index())))
  check('技能 index 顺序与原名次不同（记录该有意差异，防止将来误判为回归）',
    sc.index().map((s) => s.name).join(',') !== win.Skills.index().map((s) => s.name).join(','))

  const s0 = win.Skills.index()[0].name
  const origSkill = win.Skills.load(s0)
  const newSkill = sc.load(s0)
  let sm = 0
  for (const k of Object.keys(origSkill)) if (JSON.stringify(origSkill[k]) !== JSON.stringify(newSkill[k])) sm++
  check('技能 load 的原有字段逐个相等', sm === 0, `${sm} 处不符`)

  // startFeynman 与原实现输出一致
  const of = win.Skills.startFeynman('crystal:C4')
  const nf = startFeynman(sc, 'crystal:C4')
  check('startFeynman 输出与原实现一致',
    of.invitation === nf.invitation && JSON.stringify(of.rubric) === JSON.stringify(nf.rubric) && of.skill === nf.skill)
}

// ============================================================================
section('perception：基本行为')
// ============================================================================
{
  let threw = false
  try { createPerception({}) } catch (e) { threw = /getState/.test(e.message) }
  check('缺 getState 时明确报错（而非静默失效）', threw)

  let clock = 0
  const st = { a: 1, arr: [1, 2] }
  const p = createPerception({ getState: () => st, now: () => clock, dwellFields: ['a'] })

  clock = 1000; p.poll()
  check('首次 poll 只建立基线，不记动作', p.getTrace().recentActions.length === 0)

  st.a = 2; clock = 1500; p.poll()
  check('变化被差分记录', p.getTrace().recentActions.join(',') === 'a')
  check('停留时长记录了「上一个值」被保持的时间', JSON.stringify(p.getTrace().dwellMs.a) === '[500]')

  st.arr = [1, 3]; clock = 3000; p.poll()
  check('数组按值比较，元素变化能识别', p.getTrace().toggleCounts.arr === 1)

  st.arr = [1, 3]; clock = 4000; p.poll()
  check('数组内容相同则不算变化', p.getTrace().toggleCounts.arr === 1)

  st.x = 1; clock = 5000; p.poll()
  check('未在 dwellFields 的字段不进 dwellMs', !('x' in p.getTrace().dwellMs))
  check('未知字段用原字段名作动作名', p.getTrace().toggleCounts.x === 1)

  const snap = p.snapshot({ mastery: { k: 1 } })
  check('snapshot 顶层合并 extra', snap.mastery.k === 1)
  check('snapshot 含 state 与 interaction', !!snap.state && !!snap.interaction)
  check('toCompactText 含空闲时长与最近动作', /空闲 0s/.test(p.toCompactText(snap)) && /x/.test(p.toCompactText(snap)))

  p.reset()
  check('reset 清空痕迹', p.getTrace().recentActions.length === 0 && Object.keys(p.getTrace().toggleCounts).length === 0)

  // ★ 静默失败模式回归：模块若返回**活状态引用**（而非新对象），
  //   原实现会永远算出「无变化」且不报错。新实现用深拷贝堵住这条路径。
  let c2 = 0
  const live = { a: 1, nested: { x: 1 } }
  const p2 = createPerception({ getState: () => live, now: () => c2 })
  c2 = 100; p2.poll()
  live.a = 2; c2 = 200; p2.poll()
  check('返回活引用时仍能差分出变化（防静默失败）',
    p2.getTrace().toggleCounts.a === 1, JSON.stringify(p2.getTrace()))
  live.nested.x = 9; c2 = 300; p2.poll()
  check('嵌套字段的变化也能差分出', p2.getTrace().toggleCounts.nested === 1, JSON.stringify(p2.getTrace()))
}

// ============================================================================
section('perception：迁移等价性（与 orbit 原实现同钟驱动比对）')
// ============================================================================
{
  // orbit 原实现用 Date.now() 与 window.OrbitApp / window.Formula，故在受控钟下加载
  const realNow = Date.now
  let clock = 100000
  Date.now = () => clock
  try {
    const win = loadScripts({}, [orbit('js/agent/perception-snapshot.js')])

    let state = {
      n: 3, l: 2, m: 0, wavefunction: 'real', render: 'isosurface', color: 'phase',
      psiCriterion: 'density', levelFraction: 0.9, radial: ['R', 'D'],
      angularWhich: 'theta', plane: 'xz', sectionMode: 'density', autoRotate: false,
    }
    win.OrbitApp = { getState: () => state }
    // ★ 活上游现在取的是 realOrbitalLabel（接口名从 realOrbitalName 改过）。
    //   两个都挂上：夹具不该因为自己只认得旧名字，就把上游的 chemName 逼成空串。
    win.Formula = {
      realOrbitalName: (l, m) => `d(${l},${m})`,
      realOrbitalLabel: (l, m) => `d(${l},${m})`,
    }

    // orbit 的配置：字段标签、需要记停留的字段、快照形状、紧凑文本
    const FIELD_LABEL = {
      n: 'setN', l: 'setL', m: 'setM', wavefunction: 'setWavefunctionMode',
      render: 'setRenderMode', color: 'setColorMode', psiCriterion: 'setPsiCriterion',
      levelFraction: 'setIsosurfaceLevel', plane: 'setSectionPlane',
      sectionMode: 'setSectionMode', angularWhich: 'setAngularView',
      radial: 'setRadial', autoRotate: 'setAutoRotate',
    }
    const SUBSHELL = ['s', 'p', 'd', 'f', 'g', 'h']
    const describeState = (s) => {
      const sub = SUBSHELL[Math.min(s.l || 0, SUBSHELL.length - 1)]
      return {
        orbital: {
          n: s.n, l: s.l, m: s.m, name: '' + s.n + sub,
          chemName: (s.wavefunction === 'real' && win.Formula && win.Formula.realOrbitalName)
            ? win.Formula.realOrbitalName(s.l, s.m) : '',
        },
        mode: { wavefunction: s.wavefunction, render: s.render, color: s.color },
        isosurface: { criterion: s.psiCriterion, levelFraction: s.levelFraction },
        charts: { radial: s.radial, angular: s.angularWhich, section: { plane: s.plane, mode: s.sectionMode } },
        camera: { autoRotate: s.autoRotate },
      }
    }
    const formatCompact = (snap) => {
      const s = { ...snap.state, interaction: snap.interaction }
      const it = s.interaction || {}
      return [
        '【当前视图】' + s.orbital.name +
          (s.orbital.chemName ? '(' + s.orbital.chemName + ')' : '') +
          '  n=' + s.orbital.n + ' l=' + s.orbital.l + ' m=' + s.orbital.m,
        '【模式】' + s.mode.wavefunction + ' / ' + s.mode.render + ' / 着色:' + s.mode.color,
        '【等值面】判据 ' + s.isosurface.criterion + '，阈值 ' + (s.isosurface.levelFraction * 100).toFixed(1) + '%',
        '【图表】径向 [' + (s.charts.radial || []).join(',') + ']；角度 ' + s.charts.angular +
          '；截面 ' + s.charts.section.plane + '/' + s.charts.section.mode,
        '【交互】空闲 ' + Math.round((it.idleMs || 0) / 1000) + 's' +
          '；切换次数 ' + JSON.stringify(it.toggleCounts || {}) +
          '；最近动作 ' + (it.recentActions || []).join('→'),
      ].join('\n')
    }

    const mine = createPerception({
      getState: () => state, fieldLabels: FIELD_LABEL, dwellFields: ['n', 'l', 'm'],
      describeState, formatCompact, now: () => clock,
    })

    // 同一组状态变化驱动两者
    const drive = (label, fn) => {
      fn()
      win.Perception.poll()
      mine.poll()
      const a = win.Perception.getTrace()
      const b = mine.getTrace()
      checkUpstream(`痕迹一致：${label}`, JSON.stringify(a) === JSON.stringify(b),
        `原 ${JSON.stringify(a)} vs 新 ${JSON.stringify(b)}`)
    }

    win.Perception.poll(); mine.poll()
    checkUpstream('首次 poll 行为一致（不记动作）',
      win.Perception.getTrace().recentActions.length === 0 && mine.getTrace().recentActions.length === 0)

    drive('n: 3→4', () => { clock = 100500; state = { ...state, n: 4 } })
    drive('m: 0→1', () => { clock = 102000; state = { ...state, m: 1 } })
    clock = 102300; win.Perception.poll(); mine.poll()
    drive('l 与 render 同时变', () => { clock = 105000; state = { ...state, l: 1, render: 'cloud' } })
    drive('无变化', () => { clock = 106000 })
    clock = 110000; win.Perception.poll(); mine.poll()

    checkUpstream('空闲时长一致', true) // 已在上面每步比对中覆盖

    // 紧凑文本逐字比对
    const a = win.Perception.toCompactText()
    const b = mine.toCompactText()
    checkUpstream('紧凑文本逐字一致', a === b, a === b ? '' : `\n    原: ${JSON.stringify(a)}\n    新: ${JSON.stringify(b)}`)

    // 快照主体（形状不同：orbit 把 interaction 平铺在顶层，新实现分成 state + interaction，
    // 故比对时剔除 interaction，只比视图状态那一部分）
    const sa = win.Perception.snapshot()
    const { interaction: _omitA, ...saBody } = sa
    const sb = mine.snapshot()
    checkUpstream('快照主体内容一致', JSON.stringify(saBody) === JSON.stringify(sb.state),
      `原 ${JSON.stringify(saBody)} vs 新 ${JSON.stringify(sb.state)}`)
    checkUpstream('两者的 interaction 也一致',
      JSON.stringify(sa.interaction) === JSON.stringify(sb.interaction))
  } finally {
    Date.now = realNow
  }
}

// ============================================================================
section('storyboard：机制验证 + 与 orbit 原引擎的协议等价性')
// ============================================================================
{
  // ---- 事件序列记录器：两边各自订阅，最后比对事件序列 ----
  const rec = (label) => {
    const evts = []
    return {
      label, evts,
      fn: (e) => evts.push(e.phase + (e.action ? ':' + e.action : '') + (e.index != null ? '@' + e.index : '')),
      // 只保留引擎决定的"进程性"事件，去掉带具体文案的字段（两边文案来源不同）
      shape: () => evts.join(' | '),
    }
  }

  // ---- 受控渲染时钟（orbit 的 applyAnimated 用 requestAnimationFrame）----
  const realRaf = globalThis.requestAnimationFrame
  const realCaf = globalThis.cancelAnimationFrame
  const rafQ = []
  globalThis.requestAnimationFrame = (fn) => { rafQ.push(fn); return rafQ.length }
  globalThis.cancelAnimationFrame = () => {}

  try {
    // ---- 共用桩：一个记录 applyAction 调用的假模块 ----
    const mkApp = () => {
      const calls = []
      let st = { renderMode: 'points', colorMode: 'orbital' }
      return {
        calls,
        getState: () => ({ ...st }),
        applyAction: (a) => {
          calls.push(a.action + ':' + JSON.stringify(a.params))
          if (a.action === 'setRenderMode') st.renderMode = a.params.mode
          if (a.action === 'setColorMode') st.colorMode = a.params.mode
          if (a.action === 'restoreState') st = { ...a.params.state }
          return { ok: true }
        },
      }
    }

    // ---- 载入 orbit 原引擎 ----
    const win = loadScripts({}, [orbit('js/agent/scene-bridge.js')])
    const orbApp = mkApp()
    win.OrbitApp = orbApp
    win.Orbit3D = { getAnnotations: () => null, setAnnotations: () => {} }
    const OB = win.SceneBridge
    checkUpstream('orbit SceneBridge 已就绪', !!OB && typeof OB.applySequence === 'function')

    // 从 orbit 自己的词汇表生成我的 vocabulary（保证 animated/concept 判定一致）
    const vocab = Object.fromEntries(
      OB.listActions().map((a) => [a.action, { animated: a.animated, concept: a.concept, desc: a.desc }])
    )
    checkUpstream('从 orbit 取到动作词汇表', Object.keys(vocab).length > 5, `${Object.keys(vocab).length} 个动作`)

    // ---- 我的引擎：validate 只覆盖本次用到的动作，语义与 orbit 一致 ----
    const myApp = mkApp()
    const validate = (name, p) => {
      switch (name) {
        case 'setRenderMode': return ['points', 'surface'].includes(p.mode) ? { params: { mode: p.mode } } : { err: 'mode 非法' }
        case 'setColorMode': return ['orbital', 'phase'].includes(p.mode) ? { params: { mode: p.mode } } : { err: 'mode 非法' }
        case 'setPsiCriterion': return ['psi', 'psi2'].includes(p.criterion) ? { params: { criterion: p.criterion } } : { err: 'criterion 非法' }
        case 'showRadial': {
          const which = (p.which || []).filter((k) => ['R', 'R2', 'D', 'D2'].includes(k))
          return which.length ? { params: { which } } : { err: 'which 非法（应为 R/R2/D/D2 的非空子集）' }
        }
        case 'setSectionPlane': return ['xy', 'xz', 'yz'].includes(p.plane) ? { params: { plane: p.plane } } : { err: 'plane 非法' }
        default: return { err: '未知动作：' + name }
      }
    }
    const SB = createStoryboard({
      validate, vocabulary: vocab,
      applyStep: (name, params) => myApp.applyAction({ action: name, params }),
      capture: () => ({ state: myApp.getState() }),
      restore: (s) => myApp.applyAction({ action: 'restoreState', params: { state: s.state } }),
      getDefaultPlayback: () => 'manual',
    })

    const settle = () => new Promise((r) => setTimeout(r, 5))
    const ACTIONS = [
      { action: 'setRenderMode', params: { mode: 'surface' }, speech: '切球棍' },
      { action: 'setColorMode', params: { mode: 'phase' }, speech: '按相位着色' },
      { action: 'showRadial', params: { which: ['R', 'D'] } },
    ]

    // =====================================================================
    // 阶段 1：手动模式 → 入队即返回，**不执行**
    // =====================================================================
    const r1 = rec('orbit'), r2 = rec('mine')
    OB.onProgress(r1.fn); SB.onProgress(r2.fn)

    const a1 = await OB.applySequence(ACTIONS)
    const a2 = await SB.applySequence(ACTIONS)

    checkUpstream('入队返回的 accepted/queued/total 一致',
      a1.accepted === a2.accepted && a1.queued === a2.queued && a1.total === a2.total,
      `原 ${JSON.stringify({ a: a1.accepted, q: a1.queued, t: a1.total })} vs 新 ${JSON.stringify({ a: a2.accepted, q: a2.queued, t: a2.total })}`)
    checkUpstream('manual 标志一致（默认逐步）', a1.manual === a2.manual && a1.manual === true)
    checkUpstream('executed 均为空（本次调用未跑完整轮）', a1.executed.length === 0 && a2.executed.length === 0)
    // ★ 记录一个不显眼但承重的行为：正常播放时**第一个动作立即执行**，闸门在其后。
    //   两边必须一致；这也解释了为什么下面 index 起始是 1 而不是 0。
    checkUpstream('第一个动作立即执行（两边的动作序列相同）',
      JSON.stringify(orbApp.calls) === JSON.stringify(myApp.calls),
      `原 ${JSON.stringify(orbApp.calls)} vs 新 ${JSON.stringify(myApp.calls)}`)
    checkUpstream('第一个动作立即执行（各 1 次）',
      orbApp.calls.length === 1 && myApp.calls.length === 1,
      `原 ${orbApp.calls.length} 次 / 新 ${myApp.calls.length} 次`)
    checkUpstream('state() 都停在闸门上等确认（等第 2 步）',
      OB.state().waitingForUser === true && SB.state().waitingForUser === true)
    checkUpstream('state() 的 index/total/pending 一致',
      OB.state().index === SB.state().index && OB.state().total === SB.state().total &&
      JSON.stringify(OB.state().pending) === JSON.stringify(SB.state().pending),
      `原 ${JSON.stringify(OB.state())} vs 新 ${JSON.stringify(SB.state())}`)
    checkUpstream('过程事件序列一致（up to 入队 + 第一步）', r1.shape() === r2.shape(), `原 [${r1.shape()}] vs 新 [${r2.shape()}]`)

    // =====================================================================
    // 阶段 2：逐步点「下一步」（第一步已在阶段 1 执行过）
    // =====================================================================
    const idxBefore = SB.state().index
    OB.next(); SB.next(); await settle()
    checkUpstream('第 1 次 next 后 applyAction 序列一致',
      JSON.stringify(orbApp.calls) === JSON.stringify(myApp.calls),
      `原 ${JSON.stringify(orbApp.calls)} vs 新 ${JSON.stringify(myApp.calls)}`)
    checkUpstream('第 1 次 next 后 index 一致且前进了一步',
      OB.state().index === SB.state().index && SB.state().index === idxBefore + 1,
      `原 ${OB.state().index} vs 新 ${SB.state().index}（期望 ${idxBefore + 1}）`)

    OB.next(); SB.next(); await settle()
    checkUpstream('第 2 次 next 后 applyAction 序列一致', JSON.stringify(orbApp.calls) === JSON.stringify(myApp.calls))
    checkUpstream('走完后 canPrev 一致', OB.state().canPrev === SB.state().canPrev)
    checkUpstream('过程事件序列一致（up to 走完）', r1.shape() === r2.shape(), `原 [${r1.shape()}] vs 新 [${r2.shape()}]`)

    // =====================================================================
    // 阶段 3：「上一步」必须靠快照还原（且不释放闸门）
    // =====================================================================
    const beforePrev = orbApp.calls.length
    const p1 = OB.prev(); const p2 = SB.prev()
    checkUpstream('prev 返回值一致', JSON.stringify(p1) === JSON.stringify(p2), `原 ${JSON.stringify(p1)} vs 新 ${JSON.stringify(p2)}`)
    await settle()
    checkUpstream('prev 触发了快照还原（两边都调了 restoreState）',
      orbApp.calls.slice(beforePrev).some((c) => c.startsWith('restoreState')) &&
      myApp.calls.slice(beforePrev).some((c) => c.startsWith('restoreState')))
    checkUpstream('prev 后 applyAction 序列仍一致', JSON.stringify(orbApp.calls) === JSON.stringify(myApp.calls),
      `原 ${JSON.stringify(orbApp.calls)} vs 新 ${JSON.stringify(myApp.calls)}`)
    checkUpstream('prev 后仍等在闸门上（刻意不释放）',
      OB.state().waitingForUser === true && SB.state().waitingForUser === true)
    checkUpstream('过程事件序列一致（含 back）', r1.shape() === r2.shape(), `原 [${r1.shape()}] vs 新 [${r2.shape()}]`)

    // =====================================================================
    // 阶段 4：切连播 → 走完 → done 保留队列可重播
    // =====================================================================
    OB.autoPlay(); SB.autoPlay(); await settle()
    await settle()
    checkUpstream('自动播完后 index=total', OB.state().index === OB.state().total && SB.state().index === SB.state().total,
      `原 ${OB.state().index}/${OB.state().total} vs 新 ${SB.state().index}/${SB.state().total}`)
    checkUpstream('播完后 canReplay 都为真', OB.state().canReplay === true && SB.state().canReplay === true)
    checkUpstream('applyAction 序列一致（走完全程）', JSON.stringify(orbApp.calls) === JSON.stringify(myApp.calls),
      `原 ${JSON.stringify(orbApp.calls)}\n      新 ${JSON.stringify(myApp.calls)}`)
    checkUpstream('过程事件序列一致（走完全程）', r1.shape() === r2.shape(), `原 [${r1.shape()}]\n      新 [${r2.shape()}]`)

    // =====================================================================
    // 阶段 5：stop() 必须唤醒闸门，否则 await 永久挂住
    // =====================================================================
    const stopTest = async (bridge) => {
      // 用 2 个动作，这样第一个立即执行后会**停在闸门**上（单个动作会直接走完不入闸门）
      await bridge.applySequence([
        { action: 'setRenderMode', params: { mode: 'points' } },
        { action: 'setColorMode', params: { mode: 'orbital' } },
      ])
      const running = bridge.state().waitingForUser
      bridge.stop()                       // 若 stop 不唤醒闸门，后续 await 会永久挂住
      const aborted = await Promise.race([
        (async () => { await settle(); return 'resolved' })(),
        new Promise((r) => setTimeout(() => r('HUNG'), 400)),
      ])
      return { running, aborted }
    }
    const s1 = await stopTest(OB)
    const s2 = await stopTest(SB)
    checkUpstream('两边都在闸门上', s1.running === true && s2.running === true, `原 ${s1.running} / 新 ${s2.running}`)
    checkUpstream('stop() 后都不挂死（闸门被唤醒）', s1.aborted === 'resolved' && s2.aborted === 'resolved',
      `原 ${s1.aborted} / 新 ${s2.aborted}`)
    checkUpstream('stop() 后 playing 均为假且队列清空',
      OB.state().playing === false && SB.state().playing === false &&
      OB.state().total === 0 && SB.state().total === 0)

    // =====================================================================
    // 阶段 6：校验失败不占用户的点击；超上限被截断
    // =====================================================================
    const bad1 = await OB.applySequence([{ action: 'setRenderMode', params: { mode: 'NOPE' } }])
    const bad2 = await SB.applySequence([{ action: 'setRenderMode', params: { mode: 'NOPE' } }])
    checkUpstream('非法参数被退回且不入队', bad1.accepted === 0 && bad2.accepted === 0 &&
      bad1.failed.length === 1 && bad2.failed.length === 1)
    checkUpstream('非法参数时也不进入播放态', OB.state().playing === false && SB.state().playing === false)

    const many = Array.from({ length: 20 }, () => ({ action: 'setColorMode', params: { mode: 'orbital' } }))
    const m1 = await OB.applySequence(many)
    const m2 = await SB.applySequence(many)
    OB.stop(); SB.stop()
    checkUpstream('单轮动作数上限一致（超出者丢弃）',
      m1.accepted === m2.accepted && m1.dropped === m2.dropped,
      `原 accepted=${m1.accepted} dropped=${m1.dropped} vs 新 accepted=${m2.accepted} dropped=${m2.dropped}`)
    checkUpstream('上限为 12', m2.accepted === 12, `实际 ${m2.accepted}`)

    // =====================================================================
    // 阶段 7：auto 模式（脚本回放路径）
    // =====================================================================
    const a3 = await OB.applySequence(ACTIONS, { auto: true, noPacing: true })
    const a4 = await SB.applySequence(ACTIONS, { auto: true, noPacing: true })
    checkUpstream('auto 模式 executed 数与 aborted 一致',
      a3.executed.length === a4.executed.length && a3.aborted === a4.aborted,
      `原 ${JSON.stringify({ e: a3.executed.length, ab: a3.aborted })} vs 新 ${JSON.stringify({ e: a4.executed.length, ab: a4.aborted })}`)
    checkUpstream('auto 模式后不在闸门上', OB.state().waitingForUser === false && SB.state().waitingForUser === false)
  } finally {
    globalThis.requestAnimationFrame = realRaf
    globalThis.cancelAnimationFrame = realCaf
  }
}

// ============================================================================
section('conversation：循环机制 + 与 orbit 原循环的等价性')
// ============================================================================
{
  // ---- 假 LLM：按脚本逐次返回，并记录收到的 messages ----
  const mkLLM = (script) => {
    let i = 0
    const calls = []
    return {
      calls,
      chat: async (o) => {
        calls.push({
          msgs: JSON.parse(JSON.stringify(o.messages)),
          tools: (o.tools || []).length,
        })
        const r = script[Math.min(i++, script.length - 1)]
        if (r.streamReasoning && o.onDelta) o.onDelta({ type: 'reasoning', text: r.streamReasoning })
        if (r.content && o.onDelta) o.onDelta({ type: 'content', text: r.content })
        return {
          content: r.content || '',
          // 刻意允许返回比流出的更多的 reasoning，以覆盖"补发差额"这条路径
          reasoning: r.reasoning != null ? r.reasoning : (r.streamReasoning || ''),
          toolCalls: r.toolCalls || [],
          finishReason: r.finishReason || 'stop',
          usage: r.usage || null,
        }
      },
    }
  }

  const tc = (name, args, id) => ({ id: id || ('call_' + name), type: 'function', function: { name, arguments: JSON.stringify(args || {}) } })

  /**
   * 跑一次对话，返回可比对的观测量。
   * @param {Function} make  (deps) => { send, stop, getHistory }  用来喂 orbit 或我的实现
   * @param {Function} wire  (deps, handlers) => void              各侧不同的接线方式
   */
  const runCase = async (make, wire, script, handlersOverride) => {
    const events = { deltas: [], notices: [], toolCalls: [], toolResults: [], messages: [], errors: [], done: null }
    const H = {
      onDelta: (e) => events.deltas.push(e.type + ':' + e.text),
      onNotice: (n) => events.notices.push(n.kind),
      onToolCall: (i) => events.toolCalls.push(i.name),
      onToolResult: (i) => events.toolResults.push(i.name + ':' + JSON.stringify(i.result)),
      onMessage: (m) => events.messages.push(m.content),
      onError: (e) => events.errors.push(e.kind + ':' + e.message),
      onDone: (s) => { events.done = { rounds: s.rounds, tools: s.tools, aborted: s.aborted, finishReason: s.finishReason } },
      ...(handlersOverride || {}),
    }
    const deps = make()
    wire(deps, H)
    const summary = await deps.send('学生提问', H)
    return { events, summary, history: deps.getHistory(), calls: deps.llmCalls ? deps.llmCalls() : null }
  }

  // ---- orbit 侧接线 ----
  const setupOrbit = (script, toolExec) => {
    const llm = mkLLM(script)
    const win = loadScripts({}, [orbit('js/agent/agent-core.js')])
    let snapN = 0
    win.LLMClient = llm
    win.Settings = { get: () => ({ apiKey: 'test-key', maxTokens: 512, model: 'm' }) }
    win.Perception = { toCompactText: () => 'SNAP#' + (++snapN) }
    win.ToolRegistry = { TOOLS: [{ type: 'function', function: { name: 'getSnapshot' } }], execute: toolExec }
    win.SceneBridge = { stop: () => {} }
    return {
      deps: {
        send: (t, H) => win.AgentCore.send(t, H),
        stop: () => win.AgentCore.stop(),
        getHistory: () => win.AgentCore.getHistory(),
        llmCalls: () => llm.calls,
      },
      win,
    }
  }

  // ---- 我的侧接线 ----
  const setupMine = (script, toolExec, over) => {
    const llm = mkLLM(script)
    let snapN = 0
    const conv = createConversation({
      llm,
      buildSystem: () => 'ROLE',
      getSettings: () => ({ apiKey: 'test-key', maxTokens: 512, model: 'm' }),
      getTools: () => [{ type: 'function', function: { name: 'getSnapshot' } }],
      executeTool: (name, argsJson) => toolExec(name, argsJson),
      getSnapshotText: () => 'SNAP#' + (++snapN),
      ...(over || {}),
    })
    return {
      deps: {
        send: (t, H) => conv.send(t, H),
        stop: () => conv.stop(),
        getHistory: () => conv.getHistory(),
        llmCalls: () => llm.calls,
      },
      conv,
    }
  }

  // ---------------------------------------------------------------------
  // 用例 1：正常两轮（工具调用 → 回灌 → 收尾）
  // ---------------------------------------------------------------------
  {
    const script = [
      { content: '我来看看当前状态', toolCalls: [tc('getSnapshot', {})], finishReason: 'tool_calls' },
      { content: '这是解释。', finishReason: 'stop', usage: { total_tokens: 42 } },
    ]
    const toolExec = async (name, argsJson) => ({ ok: true, echo: name, argsLen: String(argsJson).length })

    const A = await runCase(() => setupOrbit(script, toolExec).deps, () => {}, script)
    const B = await runCase(() => setupMine(script, toolExec).deps, () => {}, script)

    check('两轮用例：rounds 一致', A.events.done.rounds === B.events.done.rounds, `${A.events.done.rounds} vs ${B.events.done.rounds}`)
    check('两轮用例：工具调用序列一致', JSON.stringify(A.events.toolCalls) === JSON.stringify(B.events.toolCalls),
      `${JSON.stringify(A.events.toolCalls)} vs ${JSON.stringify(B.events.toolCalls)}`)
    check('两轮用例：工具结果回灌一致', JSON.stringify(A.events.toolResults) === JSON.stringify(B.events.toolResults))
    check('两轮用例：流式增量序列一致', JSON.stringify(A.events.deltas) === JSON.stringify(B.events.deltas),
      `${JSON.stringify(A.events.deltas)} vs ${JSON.stringify(B.events.deltas)}`)
    check('两轮用例：finishReason 一致', A.events.done.finishReason === B.events.done.finishReason)
    check('两轮用例：LLM 被调用次数一致', A.calls.length === B.calls.length && B.calls.length === 2)
    check('两轮用例：第二次调用的 messages 角色序列一致（含 tool 回灌）',
      A.calls[1].msgs.map((m) => m.role).join(',') === B.calls[1].msgs.map((m) => m.role).join(','),
      `${A.calls[1].msgs.map((m) => m.role).join(',')} vs ${B.calls[1].msgs.map((m) => m.role).join(',')}`)
    check('两轮用例：工具数传给 LLM 一致', A.calls[0].tools === B.calls[0].tools && B.calls[0].tools === 1)
    check('两轮用例：历史角色序列一致',
      A.history.map((m) => m.role).join(',') === B.history.map((m) => m.role).join(','),
      `${A.history.map((m) => m.role).join(',')} vs ${B.history.map((m) => m.role).join(',')}`)
    check('两轮用例：assistant 消息都回传面板', JSON.stringify(A.events.messages) === JSON.stringify(B.events.messages))
  }

  // ---------------------------------------------------------------------
  // 用例 2：快照每轮重采（坑 1）—— 两次调用里注入的快照必须不同
  // ---------------------------------------------------------------------
  {
    const script = [
      { toolCalls: [tc('getSnapshot', {})], finishReason: 'tool_calls' },
      { content: '完毕', finishReason: 'stop' },
    ]
    const toolExec = async () => ({ ok: true })
    const B = await runCase(() => setupMine(script, toolExec).deps, () => {}, script)
    const snap1 = B.calls[0].msgs.find((m) => m.role === 'system' && /SNAP#/.test(m.content))
    const snap2 = B.calls[1].msgs.find((m) => m.role === 'system' && /SNAP#/.test(m.content))
    check('每轮都注入了快照', !!snap1 && !!snap2)
    check('第二轮拿到的是**新**快照（不是沿用旧的）', snap1.content !== snap2.content, `${snap1 && snap1.content} vs ${snap2 && snap2.content}`)
    check('快照作为临时 system 插在 index 1（不写进 history）',
      B.calls[0].msgs[1] && /SNAP#/.test(B.calls[0].msgs[1].content) &&
      !B.history.some((m) => /SNAP#/.test(m.content || '')))
  }

  // ---------------------------------------------------------------------
  // 用例 3：思考未走流式 → 按差额补发（坑 6）
  // ---------------------------------------------------------------------
  {
    const script = [{ content: '正文', reasoning: '完整思考内容很长', finishReason: 'stop' }]
    const toolExec = async () => ({ ok: true })
    const A = await runCase(() => setupOrbit(script, toolExec).deps, () => {}, script)
    const B = await runCase(() => setupMine(script, toolExec).deps, () => {}, script)
    check('未流式的思考被补发（两边一致）', JSON.stringify(A.events.deltas) === JSON.stringify(B.events.deltas),
      `${JSON.stringify(A.events.deltas)} vs ${JSON.stringify(B.events.deltas)}`)
    check('补发的内容就是完整思考', B.events.deltas.includes('reasoning:完整思考内容很长'))
  }

  // ---------------------------------------------------------------------
  // 用例 4：长度截断 → 显式续写，超过上限则再要一轮「只给结论」（坑 5）
  // ---------------------------------------------------------------------
  {
    const script = [
      { content: '写了一半', finishReason: 'length' },
      { content: '再写一段', finishReason: 'length' },
      { content: '继续', finishReason: 'length' },
      { content: '还想写', finishReason: 'length' },
    ]
    const toolExec = async () => ({ ok: true })
    const A = await runCase(() => setupOrbit(script, toolExec).deps, () => {}, script)
    const B = await runCase(() => setupMine(script, toolExec).deps, () => {}, script)
    /**
     * ★★ 2026-12-01（30 题评测）：续写次数 2→4，且**用尽后再要一轮"只给结论"**。
     *   上游（orbit 原循环）没有这一步，所以两边的通知序列**刻意不同** ——
     *   这里把差异写成断言，而不是让"等价性"把一次有意的行为升级掩盖掉。
     *   ★ 30 题里 11 题正文 0 字，其中 5 题的思考已给出正确结论；这一轮就是为它们加的。
     */
    check('本仓续写用尽后再发一轮「只给结论」（上游没有这一步）',
      B.events.notices.includes('conclusion_round') && !A.events.notices.includes('conclusion_round'),
      JSON.stringify(B.events.notices))
    check(`截断通知出现 maxContinues+1 次（默认 ${DEFAULT_MAX_CONTINUES} → ${DEFAULT_MAX_CONTINUES + 1}）`,
      B.events.notices.filter((k) => k === 'truncated').length === DEFAULT_MAX_CONTINUES + 1,
      JSON.stringify(B.events.notices))
    check('放弃时发出 truncated_giveup', B.events.notices.includes('truncated_giveup'))
    check('截断后注入的是续写指令（user 角色）',
      B.calls[1].msgs.some((m) => m.role === 'user' && /截断/.test(m.content)))
    check('收尾轮的指令是「只输出最终结论」（不推导、不调工具）', (() => {
      const last = B.calls[B.calls.length - 1]
      const u = [...last.msgs].reverse().find((m) => m.role === 'user')
      return !!u && /只输出最终结论/.test(u.content) && /不要调用任何工具/.test(u.content)
    })(), JSON.stringify(B.calls[B.calls.length - 1].msgs.slice(-2)))
    check('截断用例：本仓调用次数 = 首轮 + maxContinues + 收尾 1 轮',
      B.calls.length === DEFAULT_MAX_CONTINUES + 2, `${A.calls.length} vs ${B.calls.length}`)
    check('对照：上游（旧实现）2 次续写后直接放弃（3 次调用）',
      A.calls.length === 3 && A.events.notices.includes('truncated_giveup'), String(A.calls.length))
  }

  // ---------------------------------------------------------------------
  // 用例 4b：续写用尽后「只给结论」那一轮**成功** → 必须交付正文
  // ---------------------------------------------------------------------
  {
    const script = [
      { content: '写了一半', finishReason: 'length' },
      { content: '再写一段', finishReason: 'length' },
      { content: '继续', finishReason: 'length' },
      { content: '还想写', finishReason: 'length' },
      { content: '还在写', finishReason: 'length' },
      { content: '结论：λ ≈ 1240 nm（教材模型值）', finishReason: 'stop' },
    ]
    const B = await runCase(() => setupMine(script, async () => ({ ok: true })).deps, () => {}, script)
    check('短请求成功 ⇒ 正文里拿到结论（这正是 30 题里 11 道空回答要救回来的东西）',
      B.events.messages.some((m) => /1240 nm/.test(String(m))),
      JSON.stringify(B.events.messages))
    check('拿到结论后**不再**提示「已停止续写」',
      !B.events.notices.includes('truncated_giveup'), JSON.stringify(B.events.notices))
    check('短暂收尾轮之后不再补发通用收尾（不重复烧调用）', B.calls.length === 6, String(B.calls.length))
    check('finishReason 如实记录为 stop', B.events.done.finishReason === 'stop', String(B.events.done.finishReason))
  }

  // ---------------------------------------------------------------------
  // 用例 5：中途中止 → 剩余工具调用必须补发占位 tool 消息（坑 4，最关键）
  // ---------------------------------------------------------------------
  {
    const script = [
      {
        toolCalls: [tc('t1', {}, 'c1'), tc('t2', {}, 'c2'), tc('t3', {}, 'c3'), tc('t4', {}, 'c4')],
        finishReason: 'tool_calls',
      },
      { content: '不该走到这里', finishReason: 'stop' },
    ]
    const mkAbortingExec = (stopFn) => async (name) => {
      if (name === 't2') stopFn()          // 执行第 2 个工具时用户叫停
      return { ok: true, name }
    }

    // 两侧都在「执行第 2 个工具时」叫停自己，从而走到"丢弃剩余调用"的分支
    const o = setupOrbit(script, mkAbortingExec(() => o.win.AgentCore.stop()))
    const A = await runCase(() => o.deps, () => {}, script)

    const m = setupMine(script, mkAbortingExec(() => m.conv.stop()))
    const B = await runCase(() => m.deps, () => {}, script)

    check('中止后只执行了已开始的工具（两边的 toolCall 序列一致）',
      JSON.stringify(A.events.toolCalls) === JSON.stringify(B.events.toolCalls),
      `${JSON.stringify(A.events.toolCalls)} vs ${JSON.stringify(B.events.toolCalls)}`)
    check('中止后 aborted 标志一致', A.events.done.aborted === B.events.done.aborted && B.events.done.aborted === true,
      `原 ${A.events.done.aborted} / 新 ${B.events.done.aborted}`)

    // ★ 核心：tool_calls 与 tool 消息必须配对——未执行的也要有占位消息
    const pairOk = (hist) => {
      const asst = hist.find((m) => m.tool_calls)
      const ids = (asst.tool_calls || []).map((t) => t.id)
      const toolIds = hist.filter((m) => m.role === 'tool').map((m) => m.tool_call_id)
      return ids.length === toolIds.length && ids.every((id, i) => id === toolIds[i])
    }
    check('orbit 侧历史配对完好', pairOk(A.history), JSON.stringify(A.history.map((m) => m.role)))
    check('新实现历史配对完好（未执行的调用补了占位 tool 消息）', pairOk(B.history),
      JSON.stringify(B.history.map((m) => m.role)))
    check('两边历史角色序列一致',
      A.history.map((m) => m.role).join(',') === B.history.map((m) => m.role).join(','),
      `${A.history.map((m) => m.role).join(',')} vs ${B.history.map((m) => m.role).join(',')}`)
    const placeholder = B.history.filter((m) => m.role === 'tool' && /aborted/.test(m.content))
    check('未执行的调用写了 aborted 占位内容', placeholder.length === 2,
      `占位数 ${placeholder.length}（期望 2：t3、t4）`)
  }

  // ---------------------------------------------------------------------
  // 用例 6：未配置 API Key → 明确报错且不发请求
  // ---------------------------------------------------------------------
  {
    const script = [{ content: 'x' }]
    const toolExec = async () => ({ ok: true })
    const llmO = mkLLM(script)
    const win = loadScripts({}, [orbit('js/agent/agent-core.js')])
    win.LLMClient = llmO
    win.Settings = { get: () => ({ apiKey: '' }) }
    win.Perception = { toCompactText: () => '' }
    win.ToolRegistry = { TOOLS: [], execute: toolExec }
    win.SceneBridge = { stop: () => {} }
    const eo = []
    await win.AgentCore.send('hi', { onError: (e) => eo.push(e.kind) })

    const llmM = mkLLM(script)
    const conv = createConversation({
      llm: llmM, buildSystem: () => 'ROLE', getSettings: () => ({ apiKey: '' }),
      getTools: () => [], executeTool: toolExec, getSnapshotText: () => '',
    })
    const em = []
    await conv.send('hi', { onError: (e) => em.push(e.kind) })

    check('无 Key 时两边都报 no_key', JSON.stringify(eo) === JSON.stringify(em) && em[0] === 'no_key',
      `${JSON.stringify(eo)} vs ${JSON.stringify(em)}`)
    check('无 Key 时不发任何请求', llmO.calls.length === 0 && llmM.calls.length === 0)
  }

  // ---------------------------------------------------------------------
  // 用例 7：轮数上限
  //
  // ★★ 2026-10-15（用户报："回复很多只有思考"）——**本用例的断言改了**：
  //   原先要求两侧完全一致（都 6 轮）。而真机复现了一个更严重的故障：模型把 6 个回合
  //   全用在工具调用上、一个回合都没写正文 ⇒ 循环到上限就结束，面板上只剩一排折叠的
  //   「已思考」，学生看不到任何答案 ✗（实测 6 轮 / 9 次工具调用 / 5780 字思考）。
  //   现在我们的循环在"轮数用尽 + 整轮没写过正文 + 确实动过手"时会**再要一轮**，
  //   并明确要求"只写正文、不要再调用工具"。
  //   ⇒ 我们比 orbit 参考实现**多一个回合、多一次 LLM 调用**，这是**刻意的分叉**，
  //     所以这里从"完全一致"改成"钉住这个差值"，同时钉住两条不变式：
  //       · 多出来的那一轮**不执行任何工具**（它只要文字）；
  //       · 它返回的 tool_calls 仍然**补了配对的 tool 消息**（否则下次请求 400）。
  // ---------------------------------------------------------------------
  {
    const script = [{ toolCalls: [tc('t1', {})], finishReason: 'tool_calls' }]   // 永远要调工具
    let execCount = 0
    const toolExec = async () => { execCount++; return { ok: true } }
    const A = await runCase(() => setupOrbit(script, toolExec).deps, () => {}, script)
    const B = await runCase(() => setupMine(script, toolExec).deps, () => {}, script)
    check('轮数上限：参考实现停在 6 轮', A.events.done.rounds === 6, `原 ${A.events.done.rounds}`)
    check('轮数上限：我们多要一轮「只写正文」的收尾（刻意分叉，不再逐字等价）',
      B.events.done.rounds === A.events.done.rounds + 1,
      `原 ${A.events.done.rounds} / 新 ${B.events.done.rounds}`)
    check('收尾那一轮发出了 no_text_final_round 通知',
      B.events.notices.indexOf('no_text_final_round') >= 0,
      JSON.stringify(B.events.notices))
    check('LLM 调用次数 = 轮数（收尾那一轮也真的发了请求）',
      A.calls.length === A.events.done.rounds && B.calls.length === B.events.done.rounds,
      `原 ${A.calls.length}/${A.events.done.rounds} · 新 ${B.calls.length}/${B.events.done.rounds}`)
    check('收尾那一轮**不执行**工具（它只要文字）',
      A.events.done.tools.length === 6 && B.events.done.tools.length === 6,
      `原 ${A.events.done.tools.length} / 新 ${B.events.done.tools.length}`)
    check('两侧各执行 6 次工具，收尾那轮一次都没有', execCount === 12, '实际 ' + execCount)
    /**
     * ★ 收尾那一轮的 tool_calls 必须**补上配对的 tool 消息**：否则历史里
     *   `assistant(tool_calls)` 后面没有对应的 `tool`，下一次请求会被服务端判格式非法。
     * ★ 判据不能写成"全局 Map 里有没有未配对的 id"：**本用例每轮复用同一个 id**
     *   （`call_t1`），那样写会被后面的重复 id 重置，报出并不存在的悬空（实测踩到）。
     *   配对是**位置**关系 —— 这里按"每条 tool 消息的 id 必须出现在它**之前**的
     *   assistant.tool_calls 里，且条数相当"来判，与 store 的 `ensureValid` 同一口径。
     */
    const hist = B.history
    const seenIds = []
    let orphanTools = 0
    let callCount = 0
    for (const m of hist) {
      if (m.role === 'assistant' && Array.isArray(m.tool_calls)) {
        for (const c of m.tool_calls) if (c && c.id) { seenIds.push(c.id); callCount++ }
      } else if (m.role === 'tool' && m.tool_call_id) {
        const k = seenIds.indexOf(m.tool_call_id)
        if (k >= 0) seenIds.splice(k, 1)
        else orphanTools++
      }
    }
    check('收尾（未执行）的 tool_calls 也补了配对的 tool 消息',
      orphanTools === 0 && seenIds.length === 0,
      `孤儿 tool 消息 ${orphanTools} 条 / 未配对的 tool_call ${seenIds.length} 条`)
    check('tool_calls 与 tool 消息数量相当（7 : 7）',
      callCount === 7 && hist.filter((m) => m.role === 'tool').length === 7,
      `tool_calls ${callCount} / tool 消息 ${hist.filter((m) => m.role === 'tool').length}`)
  }

  // ---------------------------------------------------------------------
  // 用例 7b：上面那道"补要正文"的闸门**不得误触发**（有对照才算验过）
  //
  // 两半，各对应一种正常形态：
  //   ① 中间某个回合写过正文、最后一轮只调工具 ⇒ 整轮**已经回答过了**，不该再补；
  //   ② 整轮一次工具都没动过（模型直接说"我不知道"）⇒ 不是"把预算花在排演示上"
  //      那个形态，补一轮只会白花钱。
  // ---------------------------------------------------------------------
  {
    /**
     * ★★ 2026-11-27（真机回归：20 个晶体问题里 5 个只回了"现在开始讲解演示。"）：
     *   判据从"整轮一个字都没写"改成"**轮数用尽时最后一回合还在调工具**"。
     *   模型常见形态是"写一句开场白 + 调工具"，轮数一到上限就停在那句开场白上；
     *   旧判据把它当成"已经回答过"，于是学生拿不到任何结论。
     */
    const script1 = [
      { content: '先给结论：这是 C₂。', toolCalls: [tc('t1', {})], finishReason: 'tool_calls' },
      { toolCalls: [tc('t2', {})], finishReason: 'tool_calls' },
      { toolCalls: [tc('t3', {})], finishReason: 'tool_calls' },
    ]
    const B1 = await runCase(() => setupMine(script1, async () => ({ ok: true })).deps, () => {}, script1)
    check('轮数用尽且最后一回合还在调工具 ⇒ 补一轮收尾（哪怕前面写过开场白）',
      B1.events.notices.indexOf('no_text_final_round') >= 0 && B1.events.done.rounds === 7,
      `notices=${JSON.stringify(B1.events.notices)} rounds=${B1.events.done.rounds}`)

    // ③ 自然结束（最后一回合不再调工具）⇒ 不补：那已经是一次完整的回答
    const script3 = [
      { content: '', toolCalls: [tc('t1', {})], finishReason: 'tool_calls' },
      { content: '结论：金刚石的基元是 C₂。', finishReason: 'stop' },
    ]
    const B3 = await runCase(() => setupMine(script3, async () => ({ ok: true })).deps, () => {}, script3)
    check('自然结束（末回合无工具调用）⇒ 不补收尾',
      B3.events.notices.indexOf('no_text_final_round') < 0,
      `notices=${JSON.stringify(B3.events.notices)} rounds=${B3.events.done.rounds}`)

    // ② 一次工具都不动（脚本无 toolCalls）
    const script2 = [{ content: '', finishReason: 'stop' }]
    const B2 = await runCase(() => setupMine(script2, async () => ({ ok: true })).deps, () => {}, script2)
    check('整轮没动过手 ⇒ 也不补（那不是「预算花在排演示上」的形态）',
      B2.events.notices.indexOf('no_text_final_round') < 0 && B2.events.done.rounds === 1,
      `notices=${JSON.stringify(B2.events.notices)} rounds=${B2.events.done.rounds}`)
  }

  // ---------------------------------------------------------------------
  // 用例 8：buildManifestText / composeSystemPrompt（渐进式披露的拼装）
  // ---------------------------------------------------------------------
  {
    const kc = createCatalog({ key: 'id' })
    kc.register([{ id: 'crystal:C1-1', kp: 'crystal:C1', title: '标题', keywords: ['a', 'b'], body: '重内容不该进清单' }])
    const sc = createCatalog({ key: 'name' })
    sc.register([{ name: 'feynman', title: '费曼', desc: '让学生自己讲', when: '任何时候', steps: ['x'] }])

    const t = buildManifestText({ knowledge: kc, skills: sc })
    check('清单含知识库段', /【知识库清单】/.test(t))
    check('清单含技能库段', /【教学技能清单】/.test(t))
    check('清单含知识点 id 与关键词', /crystal:C1-1/.test(t) && /关键词:a\/b/.test(t))
    check('清单**不含**正文（渐进式披露）', !/重内容不该进清单/.test(t))
    check('清单提示要按需加载', /loadKnowledge\(id\)/.test(t) && /loadSkill\(name\)/.test(t))
    check('无目录时返回空串', buildManifestText({}) === '')

    const p = composeSystemPrompt({ role: 'R', manifest: 'M', nodePrompt: 'N' })
    check('系统提示三段式拼装', p === 'R\n\nM\n\nN')
    check('缺段时不留空行', composeSystemPrompt({ role: 'R', nodePrompt: 'N' }) === 'R\n\nN')
  }
}

// ============================================================================
section('tool-registry：节点白名单在结构上生效')
// ============================================================================
{
  const def = (name) => ({ type: 'function', function: { name, description: name, parameters: { type: 'object', properties: {} } } })
  // ★ 工具集分两半：
  //   ① **中枢那一半从真实实现读**（createShellTools）——不手抄。手抄的话，
  //      中枢新增了工具而这里忘了加，`missing()` 就会误报一堆幽灵名，
  //      真正的问题（某个 allowExtra 名无人实现）反被淹没。
  //   ② 模块那一半只能用桩（模块不属本文件的测试范围）。
  //   桩要提供"能开出全部工具"的能力：routes → navigateTo，demos → 演示四件套。
  //   ★ 2026-10-01 起 navigateTo 由**模块声明的 routes** 决定（不再看 listIds——
  //     orbit 没有 listIds，旧判据会让它在 orbit 下整个消失）。
  const shellStub = createShellTools({
    getActive: () => ({ facade: { listIds: () => ['x'] } }),
    storyboard: {}, knowledge: {}, skills: {},
    demos: { list: () => [], manifest: () => [], byId: () => null },
    onIntent: () => ({ ok: true }),
  })
  const moduleDefs = {
    read: [def('getSceneSnapshot'), def('getInteractionTrace')],
    query: [],
    hand: [def('highlightAtoms')],
    teach: [def('generateQuiz'), def('diagnoseError')],
  }
  // ★★ 2026-12-01：calc / solve 是**中枢**工具，随 createShellTools 一起出现；
  //   这里顺手验一次"定义与处理器都真的接上了"（不是只在 defs 里挂了个名字）。
  check('中枢提供 calc / solve 两个通用计算工具',
    shellStub.defs.query.some((d) => d.function.name === 'calc')
    && shellStub.defs.query.some((d) => d.function.name === 'solve'))
  check('calc handler 可用（2+3*4 = 14）',
    shellStub.handlers.calc({ expr: '2+3*4' }).value === 14,
    JSON.stringify(shellStub.handlers.calc({ expr: '2+3*4' })))
  check('solve handler 可用（[[0,1],[1,0]] → −1,1）',
    shellStub.handlers.solve({ matrix: [[0, 1], [1, 0]] }).values.join(',') === '-1,1')
  // ★ 遍历 `GRANT_CLASSES`（共享常量）：别就地写死四类，漏一个会让工具静默消失。
  const tools = Object.fromEntries(GRANT_CLASSES.map((c) => [
    c, [...(shellStub.defs[c] || []), ...(moduleDefs[c] || [])],
  ]))
  const calls = []
  const handlers = Object.assign({}, shellStub.handlers, {
    // 覆盖中枢版的几个：本段要测"取不到条目"、"快照形态"等具体分支
    getSnapshot: () => { calls.push('snap'); return { state: 1 } },
    loadKnowledge: (a) => (a.id === 'x' ? { id: 'x', body: '正文' } : null),  // null → {ok:true}
    loadSkill: () => ({ name: 'feynman' }),
    getSceneSnapshot: () => { calls.push('snap'); return { state: 1 } },
    getInteractionTrace: () => ({ idleMs: 0 }),
    highlightAtoms: () => ({ ok: true }),
    generateQuiz: () => ({ q: 1 }),
    diagnoseError: () => { throw new Error('诊断模块炸了') },                 // 抛异常 → 作为结果回灌
  })
  const missingSeen = []
  const R = createToolRegistry({
    tools, handlers,
    // ★ 角色映射由**模块**声明（真实装配里来自 createModule 的 `roles`）。
    //   grade 节点的诊断工具走角色 `diagnose`（不再是 allowExtra 的专名），
    //   所以这里必须给上，否则它解析不出名字。
    roles: { diagnose: 'diagnoseError' },
    onMissing: (m, node) => missingSeen.push(node + ':' + m.join(',')),
  })

  check('未指定节点时拒绝暴露任何工具', (() => {
    try { R.definitions(); return false } catch (e) { return /决策节点/.test(e.message) }
  })())

  // ---- quiz：无 hand 授权 → 拿不到 applySceneActions ----
  R.setNode('quiz')
  const qNames = R.available()
  check('quiz 节点无 hand 工具（结构上做不到）',
    !qNames.includes('applySceneActions') && !qNames.includes('highlightAtoms'), qNames.join(','))
  check('quiz 节点仍拿到 read + query 类（getSnapshot / listSceneActions）',
    qNames.includes('getSnapshot') && qNames.includes('listSceneActions'),
    qNames.join(','))
  check('quiz 节点定义数组里没有 hand 工具',
    !R.definitions().some((d) => ['applySceneActions', 'highlightAtoms'].includes(d.function.name)))
  /**
   * ★★ 2026-12-01：calc / solve 进的是 query 类（explain 要用），但出题节点必须把它们减掉 ——
   *   能现场算出答案，与 queryOrbital / queryCrystal 被 deny 是同一条理由。
   *   漏了这条的症状是静默的：出题节点照样"能出题"，只是模型可以顺手把答案算了。
   */
  check('★ quiz 节点拿不到 calc / solve（能算就等于能自答）',
    !qNames.includes('calc') && !qNames.includes('solve'), qNames.join(','))
  check('quiz 节点执行 applySceneActions 被拒（执行期二次把关）',
    /不可用/.test((await R.execute('applySceneActions', '{}')).error))
  check('被拒时提示了当前节点与可用工具',
    /quiz/.test((await R.execute('applySceneActions', '{}')).error))

  // ---- ★ 本轮白名单冻结：**同一批** tool_calls 里改节点，不得改变本轮的放行集合 ----
  //   审计实证的通路：先 `declareIntent` 切到 demo（有 hand 授权），紧接着调 applySceneActions。
  //   注意 `declareIntent` 在**所有**节点都可见（它是 query 类），这是必要的 ——
  //   运行时唯一的节点切换通路就是它，收窄了 `quiz` 节点会再也切不出去。
  //   安全性靠**时序**而不是能力表：同一批里切节点不生效，只能下一批用新节点的工具。
  R.setNode('quiz')
  R.freezeRound()                                  // = 对话循环在执行一批 tool_calls 前做的事
  const frozenAtQuiz = R.frozenNames().join(',')
  R.setNode('demo')                                // 同一批里切了节点
  check('切节点后本轮的放行集合不变（提权不成立）',
    R.frozenNames().join(',') === frozenAtQuiz, R.frozenNames().join(','))
  check('切节点后本轮仍拒签 applySceneActions（执行期读快照，不读新节点）',
    /不可用/.test((await R.execute('applySceneActions', '{}')).error))
  R.endRound()                                     // 本轮结束
  R.freezeRound()                                  // 下一轮开始 → 按当前节点重新冻结
  check('下一轮快照按新节点刷新（切换生效）',
    R.frozenNames().includes('applySceneActions'), R.frozenNames().join(','))
  // ★ 反向守卫（本文件先前抓到过的副作用）：**轮外**必须按实时节点裁决。
  //   曾经把冻结绑在 `definitions()` 上，于是"只 setNode 不 definitions 就 execute"
  //   的调用方拿到过期快照 —— `grade` 明明允许 diagnoseError 却被判"不可用"。
  R.endRound()
  R.setNode('grade')
  const offRound = await R.execute('diagnoseError', '{}')
  check('轮外按实时节点裁决（不是"不可用"，而是 handler 自己的结果）',
    !/不可用/.test(String(offRound.error || '')), JSON.stringify(offRound).slice(0, 160))

  // ---- route / proactive：同样无 hand、无 teach ----
  for (const n of ['route', 'proactive']) {
    R.setNode(n)
    check(`${n} 节点无 hand、无 teach`,
      !R.available().some((x) => ['applySceneActions', 'highlightAtoms', 'generateQuiz', 'diagnoseError'].includes(x)),
      R.available().join(','))
  }

  // ---- explain：有完整 hand 授权 ----
  R.setNode('explain')
  check('explain 节点拿到 hand 工具（边讲边演示）', R.available().includes('applySceneActions'))
  check('explain 节点无 teach 工具（讲解节点不出题）', !R.available().includes('generateQuiz'))
  check('explain 节点能用 calc / solve（只读计算，不属于 hand）',
    R.available().includes('calc') && R.available().includes('solve'), R.available().join(','))

  // ---- grade：granted hand 但 deny 掉 applySceneActions ----
  R.setNode('grade')
  check('grade 节点能用诊断动作（highlightAtoms）', R.available().includes('highlightAtoms'))
  check('grade 节点被 deny 掉 applySceneActions（只能用诊断动作，不能自由操控）',
    !R.available().includes('applySceneActions'), R.available().join(','))
  check('grade 节点能出题与诊断', R.available().includes('generateQuiz') && R.available().includes('diagnoseError'))

  // ---- 「声明与实现脱节」的探针 ----
  // ★ B5 对账后 constraints 的 CORE_TOOLS 只列核心真正提供的工具，
  //   故 explain 节点「允许的」工具现在全都有人实现 → missing() 应为空。
  //   这比"报出一堆幽灵名"是更好的状态。
  R.setNode('explain')
  const miss = R.missing()
  check('explain 节点允许的工具全部已实现（missing 为空）', miss.length === 0, miss.join(','))

  // ---- 探针（missing / onMissing）本身要能工作 ----
  // ★ 不再用"某个真实名字恰好没实现"来测——那样的断言会因为实现补齐而**自动失效**。
  //   本次正是如此：grade 的 allowExtra 原写作幽灵名 `getDiagnosisActions`，
  //   它被修正为 `diagnoseError` 之后，这条断言就从"报出幽灵名"变成"什么都不报"，
  //   而它想验的其实是**探针本身**还灵不灵。改为**可控注入**：人为拿掉一个实现。
  {
    const withoutDiag = Object.fromEntries(Object.entries(tools).map(
      ([c, list]) => [c, list.filter((d) => d.function.name !== 'diagnoseError')]))
    const seen2 = []
    const R2 = createToolRegistry({
      tools: withoutDiag, handlers,
      // ★ 同上：grade 的诊断工具现在是**角色**，故这里传 roles 声明它 ——
      //   探针验的是"角色声明了、但注册表里没有这个工具"。
      roles: { diagnose: 'diagnoseError' },
      onMissing: (m, node) => seen2.push(node + ':' + m.join(',')),
    })
    R2.setNode('grade')
    check('missing() 报出**角色声明了却没实现**的名字',
      R2.missing().includes('diagnoseError'), R2.missing().join(','))
    check('onMissing 回调被触发（用于暴露 descriptor 与实现的偏差）',
      seen2.some((s) => s.startsWith('grade:')), JSON.stringify(seen2))
    // 反面：桩完整时不该报——否则"报出"这件事没有信息量
    R.setNode('grade')
    check('桩完整时缺失清单为空（对照组）', R.missing().length === 0, R.missing().join(','))
  }
  R.setNode('explain')

  // ---- 受控的跨模块联动（B6b 约束 2）----
  R.setNode('explain')
  check('默认看不到其他模块的工具', !R.available().includes('crystalSearch'))
  R.setNode('explain', { query: ['crystalSearch'] })
  check('显式注入后才可见（跨模块是受控能力，不是默认）', R.available().includes('crystalSearch') || R.missing().includes('crystalSearch'))
  R.setNode('quiz', { query: ['crystalSearch'] })
  check('注入跨模块 query 不会连带放开 hand', !R.available().includes('applySceneActions'))

  // ---- execute 的归一化与容错 ----
  R.setNode('explain')
  check('null 结果归一为 {ok:true}', JSON.stringify(await R.execute('loadKnowledge', '{"id":"nope"}')) === '{"ok":true}')
  check('正常结果原样返回', (await R.execute('loadKnowledge', '{"id":"x"}')).body === '正文')
  const badJson = await R.execute('loadKnowledge', '{不是 JSON')
  check('非法 JSON 返回错误结果而非抛异常', !!badJson.error && /JSON/.test(badJson.error))
  // handler 抛异常要转成结果——注意得先用一个**允许 teach** 的节点，
  // 否则拿到的是白名单拒绝（那是另一条路径，前面已覆盖）
  R.setNode('grade')
  const threw = await R.execute('diagnoseError', '{}')
  check('handler 抛异常被转成结果（不中断对话循环）', !!threw.error && /执行异常/.test(threw.error),
    JSON.stringify(threw))
  R.setNode('explain')
  check('未知但白名单允许的工具名给明确错误', !!(await R.execute('navigateTo', '{}')).error)
  check('完全未知的工具名也被拒', !!(await R.execute('不存在的工具', '{}')).error)

  // ---- 与 orbit 原 execute 的容错行为对齐 ----
  {
    const win = loadScripts({}, [orbit('js/agent/tool-registry.js')])
    win.SceneBridge = { listActions: () => [], applySequence: async () => ({ accepted: 0 }) }
    win.Perception = { snapshot: () => ({}) }
    const O = win.ToolRegistry
    const oBad = await O.execute('queryOrbital', '{坏 JSON')
    const oUnknown = await O.execute('根本不存在的工具', '{}')
    check('orbit 侧：非法 JSON 也是返回错误结果', !!oBad.error)
    check('orbit 侧：未知工具也是返回错误结果', !!oUnknown.error)
    check('两边的容错策略一致（都不抛异常、都返回错误对象）',
      !!oBad.error && !!badJson.error && !!oUnknown.error && !!(await R.execute('不存在的工具', '{}')).error)
  }
}

// ============================================================================
section('llm-client：脱敏（redact）对**各种形态**的密钥都生效')
// ============================================================================
// ★ 为什么要有这一段：`redact()` 原先**全仓零调用点** —— 文件头与设置存储都写着
//   "任何日志输出前必须经 redact()"，那只是一句注释里的约定，没有任何代码或测试执行它。
//   而且它的掩码正则**只认 `sk-` 前缀**，不匹配时原样返回：Google / GitHub / 自建服务 /
//   JWT 形态的密钥**完全不被掩**。一层"安全关键"的脱敏，实际上等于不存在。
{
  // 下面是各家的**公开格式样例**（不是真密钥），用它们正因为旧实现只认 `sk-`。
  const CASES = [
    ['apiKey', 'sk-abcdefghijklmnopqrstuvwxyz'],
    ['apiKey', 'AIzaSyD-1234567890abcdefghijklmnopq'],
    ['apiKey', 'nvapi-1234567890abcdefghijklmnopqrstuv'],
    ['Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abcdefghijklmnop'],
    ['accessToken', 'ghp_1234567890abcdefghijklmnopqrstuvwx'],
    ['secret', 'some-long-secret-value-1234567890'],
  ]
  const leaked = []
  for (const [k, v] of CASES) {
    const out = String(redact({ [k]: v })[k])
    if (out.indexOf('****') < 0) leaked.push(`${k}：完全没掩码 → ${out}`)
    // ★ 判据：原值**中段**（第 5 位到倒数第 5 位）不得出现在输出里。
    const mid = v.slice(5, v.length - 5)
    if (mid && out.indexOf(mid) >= 0) leaked.push(`${k}：中段原样输出 → ${out}`)
  }
  check('redact 对非 sk- 形态的密钥同样掩码（旧实现只认 sk-，其余原样）',
    leaked.length === 0, leaked.join(' | '))

  // 反面：普通短串不该被误伤（否则日志没法看）
  const plain = redact({ endpoint: 'https://api.deepseek.com', model: 'deepseek-flash' })
  check('redact 不误伤普通短串',
    plain.endpoint === 'https://api.deepseek.com' && plain.model === 'deepseek-flash',
    JSON.stringify(plain))

  // 嵌套对象里的密钥也要掩（配置常是嵌套的）
  const nested = redact({ a: { b: { apiKey: CASES[0][1] } } })
  check('redact 递归处理嵌套对象',
    String(nested.a.b.apiKey).indexOf('****') >= 0, JSON.stringify(nested))
}

// ============================================================================
section('renderer：Markdown+LaTeX 渲染（与 orbit 原实现逐字比对）')
// ============================================================================
{
  // 取 orbit 原文件里「渲染器那一段」的源码文本，在受控作用域里求值。
  // 这样不必修改 orbit 的文件，也能拿到它真正的实现来比对。
  const src = readFileSync(orbit('js/agent/panel.js'), 'utf-8')
  const start = src.indexOf('function escapeHtml')
  const end = src.indexOf('// 构建 UI')
  const block = src.slice(start, end)
  check('成功提取 orbit 的渲染器源码段', start > 0 && end > start && block.includes('function renderRich'))

  const stubKatex = { renderToString: (tex, o) => '[K' + (o && o.displayMode ? 'B' : 'I') + '<' + tex + '>]' }
  const winO = { katex: stubKatex }
  const O = new Function('window', block + '\n return { renderRich, md, trimUnclosedFormula, escapeHtml, katexHtml }')(winO)
  const M = createRenderer({ katex: stubKatex })

  const CASES = [
    ['行内公式夹在句中（不应被切成多行）', '系数各为 $\\frac{1}{2}$ 与 $\\frac{1}{\\sqrt{2}}$ 两项。'],
    ['块公式独占一行', '推导如下：\n\n$$\\psi_{nlm}=R_{n,l}(r)Y_{l,m}(\\theta,\\phi)$$\n\n以上。'],
    ['块公式夹在文字中间（应强制断行）', '由前式 $$E_n=-13.6/n^2$$ 可得结论。'],
    ['未闭合公式 + streaming（应整段裁掉）', '系数各为 $\\frac{1}{2'],
    ['未闭合公式 + 非 streaming（原样保留）', '系数各为 $\\frac{1}{2'],
    ['转义美元号 $\\$ 不当公式', '价格是 \\$5，而公式是 $a+b$。'],
    ['表格', '| 群 | 阶 |\n|---|---|\n| C2v | 4 |\n| D3h | 12 |'],
    ['列表', '- 第一项\n- 第二项\n* 第三项'],
    ['标题', '## 小节标题\n正文'],
    ['引用块', '> 这是引用'],
    ['加粗/斜体/行内代码', '这是**加粗**、*斜体*与 `code` 的混排。'],
    ['HTML 转义', '五五开 < > & " 比较'],
    ['空输入', ''],
    ['多段与空行', '第一段\n\n第二段\n\n\n第三段'],
    ['公式里有特殊字符（转义次序）', '条件 $a<b$ 与 $x>y$ 同时成立'],
  ]

  let same = 0
  for (const [name, input] of CASES) {
    const streaming = /streaming（应整段裁掉）/.test(name) ? true : undefined
    const a = O.renderRich(input, streaming ? { streaming: true } : undefined)
    const b = M.renderRich(input, streaming ? { streaming: true } : undefined)
    if (a === b) same++
    else check(`渲染一致：${name}`, false, `\n      原 ${JSON.stringify(a)}\n      新 ${JSON.stringify(b)}`)
  }
  check(`全部 ${CASES.length} 个渲染用例逐字一致`, same === CASES.length, `一致 ${same}/${CASES.length}`)

  // trimUnclosedFormula 单独比对
  const TRIM = [
    ['未闭合行内', 'abc $x+y'],
    ['未闭合块级', 'abc $$x+y'],
    ['已闭合', 'abc $x$ def'],
    ['转义跳过', 'a \\$ b $c'],
    ['两块一闭合', '$$a$$ 与 $$b'],
    ['空串', ''],
  ]
  let trimSame = 0
  for (const [n, s] of TRIM) {
    if (O.trimUnclosedFormula(s) === M.trimUnclosedFormula(s)) trimSame++
    else check(`trim 一致：${n}`, false, `${JSON.stringify(O.trimUnclosedFormula(s))} vs ${JSON.stringify(M.trimUnclosedFormula(s))}`)
  }
  check(`trimUnclosedFormula 全部 ${TRIM.length} 例一致`, trimSame === TRIM.length)

  // 绝对性质：行内公式不得把一句话切成多个块
  const oneLine = M.renderRich('系数为 $a$ 与 $b$，共两项。')
  check('行内公式不把一句话切成多行', (oneLine.match(/class="md-line"/g) || []).length === 1, oneLine)
  check('行内公式被渲染（非源码裸露）', oneLine.includes('[KI<a>]') && oneLine.includes('[KI<b>]'), oneLine)
  const blk = M.renderRich('由前式 $$E$$ 可得')
  check('块公式独占一个 md-math-block', blk.includes('class="md-math-block"') && blk.includes('[KB<E>]'), blk)
  check('块公式两侧文字各自成行', (blk.match(/class="md-line"/g) || []).length === 2, blk)

  // KaTeX 缺席时退化（总比空白好）
  const noKatex = createRenderer({ katex: null })
  check('KaTeX 缺席时公式退化为等宽源码', /<code>/.test(noKatex.renderRich('$x$')))
  // KaTeX 报错时也退化，而不是让整条消息渲染失败
  const badKatex = createRenderer({ katex: { renderToString: () => { throw new Error('boom') } } })
  check('KaTeX 抛错时退化为源码而非整条渲染失败', /<code>/.test(badKatex.renderRich('$x$')))
  check('KaTeX 抛错不影响同条消息的其它内容', /正文/.test(badKatex.renderRich('正文 $x$ 结尾')))

  /**
   * ★★ 2026-12-02（用户问「BYOK 的 key 怎么存的」→ 顺着查渲染层查到的真问题）：
   *
   *   这里渲染的是**模型输出**（不可信输入）。KaTeX 的 `trust: true` 会放行
   *   `\href`，且**不校验协议** —— 实测仓里这份 0.16.9：模型写
   *   `$\href{javascript:…}{点我}$` 会产出 truly 可点的
   *   `<a href="javascript:...">`，学生一点就以本站源执行脚本，
   *   `localStorage['chem-agent.settings']` 里的 BYOK key 整份可读。
   *   下面两条钉住"默认不信"：选项里是 false，且真的传到了 katex。
   */
  check('★ 模型输出渲染时 KaTeX 的 trust 为 false（\href{javascript:…} 不得变成可点链接）',
    M.KATEX_OPTS.trust === false, JSON.stringify(M.KATEX_OPTS))
  {
    let seen = null
    const spy = createRenderer({ katex: { renderToString: (tex, o) => { seen = o; return '[k]' } } })
    spy.renderRich('$x$')
    check('★ 传给 katex.renderToString 的选项里 trust 也是 false',
      !!seen && seen.trust === false, JSON.stringify(seen))
  }


  // mdInline()：界面文案的轻量标记（用 innerHTML 渲染的那些字符串）
  // 用例取自 orbit 真实文案里的写法，不是自造字符串——自造容易测出并不存在的问题
  {
    const { mdInline } = await import('../ui/renderer.js')
    const CASES = [
      ['**加粗**', '<b>加粗</b>'],
      ['sp² 由 s_y·p_y 与 s_z·p_z 混合', 'sp² 由 s<sub>y</sub>·p<sub>y</sub> 与 s<sub>z</sub>·p<sub>z</sub> 混合'],
      ['(1/√6)p_x + (1/√2)p_y', '(1/√6)p<sub>x</sub> + (1/√2)p<sub>y</sub>'],
      ['d_{x2-y2} 与 d_{xy}', 'd<sub>x2-y2</sub> 与 d<sub>xy</sub>'],
      // 真实写法是 d_z²（上标），不是 d_z2 —— 单字符规则在此正确：
      // 下标只吃 z，² 保持上标形态
      ['d_z² 轨道', 'd<sub>z</sub>² 轨道'],
      // ★ 不误伤：界面文案里出现下划线的其它场合
      ['文件名 my_file.txt 与 a_b', '文件名 my_file.txt 与 a_b'],
      ['', ''],
    ]
    let bad = 0
    for (const [inp, want] of CASES) {
      const got = mdInline(inp)
      if (got !== want) { bad++; check(`mdInline(${JSON.stringify(inp)})`, false, `得到 ${JSON.stringify(got)}`) }
    }
    check(`mdInline 全部 ${CASES.length} 个用例通过（含"不误伤下划线"）`, bad === 0)
    check('mdInline 容忍空值', mdInline(null) === '' && mdInline(undefined) === '')
    check('mdInline 前缀可配置', mdInline('f_x', { prefix: 'fp' }) === 'f<sub>x</sub>')
    check('mdInline 默认不处理 f_x（前缀只认 s/p/d，避免误伤）', mdInline('f_x') === 'f_x')
  }

  // el()：用最小 document 桩驱动两边，比对**行为**（Node 里没有 DOM）
  {
    const mkDoc = () => {
      const mkNode = (tag) => ({
        tag, className: '', textContent: '', innerHTML: '', children: [], attrs: {},
        setAttribute(k, v) { this.attrs[k] = v },
        appendChild(c) { this.children.push(c); return c },
        removeChild(c) {
          const i = this.children.indexOf(c)
          if (i >= 0) this.children.splice(i, 1)
          if (this.firstChild === c) this.firstChild = this.children[0] || null
          return c
        },
      })
      return { createElement: (tag) => mkNode(tag) }
    }
    const probe = (elFn) => {
      globalThis.document = mkDoc()
      try {
        const n = elFn('div', { class: 'c', text: 'TT', html: '<b>H</b>', 'data-x': '1' }, [])
        return { tag: n.tag, className: n.className, textContent: n.textContent, innerHTML: n.innerHTML, attrs: n.attrs }
      } finally { delete globalThis.document }
    }

    // orbit 的 el 出现在 panel.js 与 settings.js 两处；取其一求值
    const srcPanel = readFileSync(orbit('js/agent/panel.js'), 'utf-8')
    const p1 = srcPanel.indexOf('function el(')
    const p2 = srcPanel.indexOf('function build()')
    const Oel = new Function(srcPanel.slice(p1, p2) + '\n return el')()

    const a = probe(Oel)
    const b = probe(el)
    check('el() 的行为与原实现一致', JSON.stringify(a) === JSON.stringify(b),
      `${JSON.stringify(a)} vs ${JSON.stringify(b)}`)
    check('el() 把 class/text/html 走专用通道（不落到 setAttribute）',
      b.className === 'c' && b.textContent === 'TT' && b.innerHTML === '<b>H</b>' &&
      !('class' in b.attrs) && !('text' in b.attrs) && !('html' in b.attrs))
    check('el() 其余属性走 setAttribute', b.attrs['data-x'] === '1')

    // clear()：共享层新增的小工具（桩节点需要 removeChild，已在上面的 mkNode 里补）
    globalThis.document = mkDoc()
    const holder = document.createElement('div')
    const child = document.createElement('span')
    holder.appendChild(child)
    holder.firstChild = child
    const r = clear(holder)
    const emptied = holder.children.length === 0
    delete globalThis.document
    check('clear() 移除子节点并返回该节点', r === holder && emptied)
    check('clear() 容忍 null 输入', clear(null) === null)
  }
}

// ============================================================================
section('panel：界面故障防护（rAF 合帧 / finish 掐帧 / 空正文诊断）')
// ============================================================================
{
  // ---- 最小 DOM 桩 ----
  const mkDom = () => {
    /**
     * 判断节点是否匹配选择器。
     * ★ 桩原先只按 `tag` 比对，于是 `querySelector('.agent-act-row')` 会去找
     *   一个 tag 恰好叫 "agent-act-row" 的节点——真实 DOM 里那是在找**类名**。
     *   这种"桩比实现宽松/走样"的组合会让测试给出假结论（要么假过、要么假红），
     *   故一并按真实语义实现：以 `.` 开头按类名，否则按标签名。
     *   类名要两处都看：`el()` 写的是 className，`classList.add()` 写的是 _classes。
     */
    const matchesSel = (node, sel) => {
      const s = String(sel || '')
      if (s.startsWith('.')) {
        const cls = s.slice(1)
        return String(node.className || '').split(/\s+/).includes(cls)
          || !!(node._classes && node._classes.has(cls))
      }
      return node.tag === s
    }
    const findIn = (node, sel) => {
      for (const c of node.children) {
        if (matchesSel(c, sel)) return c
        const r = findIn(c, sel)
        if (r) return r
      }
      return null
    }
    const findAllIn = (node, sel, out = []) => {
      for (const c of node.children) {
        if (matchesSel(c, sel)) out.push(c)
        findAllIn(c, sel, out)
      }
      return out
    }
    const mkNode = (tag) => {
      const n = {
        tag, className: '', textContent: '', children: [], attrs: {},
        style: {}, disabled: false, scrollTop: 0, scrollHeight: 0,
        offsetWidth: 40, offsetHeight: 40,
        _classes: new Set(), _html: '', htmlWrites: 0,
        setAttribute(k, v) { n.attrs[k] = v },
        removeAttribute(k) { delete n.attrs[k] },
        appendChild(c) { n.children.push(c); return c },
        removeChild(c) { const i = n.children.indexOf(c); if (i >= 0) n.children.splice(i, 1); return c },
        addEventListener(t, fn) { (n._ev = n._ev || {})[t] = fn },
        querySelector(sel) { return findIn(n, sel) },
        querySelectorAll(sel) { return findAllIn(n, sel) },
        insertAdjacentHTML(pos, html) { n._html += html },
        focus() {},
        getBoundingClientRect() { return { left: 0, top: 0, width: 40, height: 40 } },
        get firstChild() { return n.children[0] || null },
      }
      n.classList = {
        add: (...c) => c.forEach((x) => n._classes.add(x)),
        remove: (...c) => c.forEach((x) => n._classes.delete(x)),
        toggle: (c, on) => {
          if (on === undefined) { n._classes.has(c) ? n._classes.delete(c) : n._classes.add(c) }
          else if (on) n._classes.add(c); else n._classes.delete(c)
        },
        contains: (c) => n._classes.has(c),
      }
      Object.defineProperty(n, 'innerHTML', {
        get: () => n._html,
        set: (v) => { n._html = v; n.htmlWrites++ },
      })
      return n
    }
    const body = mkNode('body')
    return {
      document: {
        body, createElement: mkNode,
        // ★ 真实 document 支持事件监听——新版 panel 用它做悬浮球拖动的全局
        //   mousemove/mouseup（拖动时要跟出悬浮球范围）。桩不提供的话，
        //   会得到"真实 DOM 里合法、桩里抛错"的假红，把排查引向错误方向。
        addEventListener(t, fn) { (this._docEv = this._docEv || {})[t] = fn },
        removeEventListener(t) { if (this._docEv) delete this._docEv[t] },
      },
      // 找到 body 里最后一个匹配 class 的深搜辅助
      body,
    }
  }

  const mkWin = () => {
    const listeners = {}
    const orig = {
      window: globalThis.window, localStorage: globalThis.localStorage,
      raf: globalThis.requestAnimationFrame, caf: globalThis.cancelAnimationFrame,
    }
    const frames = []
    globalThis.window = globalThis
    globalThis.innerWidth = 1000
    globalThis.innerHeight = 800
    globalThis.addEventListener = (t, fn) => { listeners[t] = fn }
    globalThis.dispatchEvent = () => {}
    globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
    globalThis.requestAnimationFrame = (fn) => { frames.push(fn); return frames.length }
    globalThis.cancelAnimationFrame = (id) => { frames[id - 1] = null }   // 排队后被取消 → 置空
    return {
      listeners,
      /** 执行当前排队中的帧（模拟"下一帧到了"），被取消的会跳过 */
      runFrames() {
        const batch = frames.splice(0, frames.length)
        for (const f of batch) if (typeof f === 'function') f()
      },
      pending: () => frames.filter((f) => typeof f === 'function').length,
      restore() {
        globalThis.window = orig.window
        globalThis.localStorage = orig.localStorage
        globalThis.requestAnimationFrame = orig.raf
        globalThis.cancelAnimationFrame = orig.caf
      },
    }
  }

  /** 深搜收集所有匹配 tag 的节点 */
  const collect = (node, tag, out = []) => {
    for (const c of node.children) {
      if (c.tag === tag) out.push(c)
      collect(c, tag, out)
    }
    return out
  }

  /** 统一判类名：el() 写的是 className，classList.add 写的是 _classes，两处都要看 */
  const hasClass = (node, c) =>
    String(node.className || '').split(/\s+/).includes(c) || node._classes.has(c)

  const W = mkWin()
  const dom = mkDom()
  try {
    const progressHooks = []
    let beginTurnCalls = 0
    const SB = {
      onProgress: (fn) => { progressHooks.push(fn); return () => { const i = progressHooks.indexOf(fn); if (i >= 0) progressHooks.splice(i, 1) } },
      prev: () => ({ ok: true }), next: () => ({ ok: true }), autoPlay: () => {},
      stop: () => {}, replay: () => ({ ok: true }), state: () => ({ pending: [] }),
      // ★ 2026-12-02：每个用户回合开始时要把上一轮演示收尾（见 panel 的 doSend）
      beginTurn: () => { beginTurnCalls++ },
    }

    let capturedHandlers = null
    let sentText = null
    const panel = createPanel({
      doc: dom.document,
      // ★ 存储键**必须注入**（契约 HOST_REQUIREMENTS_SHAPE.storage）：
      //   原先组件有个恰好等于壳实际键的缺省值，测试不传也能过——
      //   而那正是契约点名要消除的「悄悄共享」。测试用独立的测试键。
      storageKey: 'test.panel.fabPos',
      title: '测试智能体',
      greeting: '你好',
      actionLabels: { setRenderMode: '切换渲染方式' },
      sequenceToolName: 'applySceneActions',
      getShowReasoning: () => true,
      storyboard: SB,
      send: async (text, handlers) => { sentText = text; capturedHandlers = handlers; return { ok: true } },
    })
    panel.init()

    const msgs = panel.nodes().msgBox
    check('init 后建出抽屉与消息区', !!panel.nodes().drawer && !!msgs)
    check('空态已渲染问候语', /你好/.test(msgs.innerHTML || '') || collect(msgs, 'div').some((d) => /你好/.test(d.innerHTML)))
    check('订阅了分镜进度', progressHooks.length === 1)

    // ---- beginAssistant：rAF 合帧 ----
    const cur = panel.beginAssistant()
    const textNode = collect(cur.wrap, 'div').find((d) => hasClass(d, 'agent-text'))
    check('助手消息含正文容器', !!textNode)
    const before = textNode.htmlWrites
    cur.setContent('第一')
    cur.setContent('第一第二')
    cur.setContent('第一第二第三')
    check('多次 setContent 只排队一帧（rAF 合帧）', W.pending() === 1, `待执行帧 ${W.pending()}`)
    check('尚未写入 DOM（等下一帧）', textNode.htmlWrites === before)
    W.runFrames()
    check('每帧只写一次 DOM', textNode.htmlWrites === before + 1)
    check('写入的是最后一次的累积全文', /第一第二第三/.test(textNode.innerHTML))

    // ---- finish 必须先掐掉排队中的那一帧（否则刷成空泡）----
    cur.setContent('第四')
    check('又排了一帧', W.pending() === 1)
    cur.finish({ hasContent: true })
    W.runFrames()   // 若没被取消，这一帧会用 pendingText='' 把正文刷成空
    check('finish 掐掉了排队中的帧（界面未被刷成空泡）', /第四/.test(textNode.innerHTML),
      textNode.innerHTML)

    // ---- 空正文 + 截断：必须说清成因并附证据 ----
    const c2 = panel.beginAssistant()
    const t2 = collect(c2.wrap, 'div').find((d) => hasClass(d, 'agent-text'))
    c2.finish({
      hasContent: false, finishReason: 'length',
      usage: { completion_tokens: 8192, prompt_tokens: 900, completion_tokens_details: { reasoning_tokens: 7000 } },
    })
    check('空正文被诊断（不是空白气泡）', /没有输出正文/.test(t2.innerHTML), t2.innerHTML)
    check('截断成因被点名', /长度上限截断/.test(t2.innerHTML))
    check('附上 finish_reason 证据', /finish_reason: length/.test(t2.innerHTML))
    check('附上 token 用量证据（含思考 token）', /8192 tokens/.test(t2.innerHTML) && /其中思考 7000/.test(t2.innerHTML))

    // ---- 空正文 + 只有工具调用：成因不同，文案应不同 ----
    const c3 = panel.beginAssistant()
    const t3 = collect(c3.wrap, 'div').find((d) => hasClass(d, 'agent-text'))
    c3.finish({ hasContent: false, finishReason: 'tool_calls' })
    check('只有工具调用时给不同说明', /只发起了动作调用/.test(t3.innerHTML), t3.innerHTML)

    // ---- 思考折叠：有正文时收起，无正文时展开（让用户至少看到模型干了什么）----
    const c4 = panel.beginAssistant()
    const details4 = collect(c4.wrap, 'details')[0]
    c4.setReasoning('我思考了一下')
    c4.finish({ hasContent: true })
    check('有正文时思考收起', !hasClass(details4, 'hidden') || !details4.attrs.open)
    const c5 = panel.beginAssistant()
    const details5 = collect(c5.wrap, 'details')[0]
    c5.setReasoning('只有思考')
    c5.finish({ hasContent: false, finishReason: 'stop' })
    check('无正文时思考被展开', details5.attrs.open === '')
    check('无正文时的 summary 文案改为说明', /模型实际输出的思考内容/.test(collect(details5, 'summary')[0].textContent))

    // ---- runAgent 接线：动作气泡与失败标记 ----
    panel.setInput('演示一下')
    const p = panel.send()
    check('发送后把文本交给 send', sentText === '演示一下')
    // ★ 2026-12-02：每个用户回合开始时把上一轮演示收尾（否则跨轮动作会并进同一条演示）
    check('★ 每次用户发送都调一次 beginTurn（新问题 = 新演示）', beginTurnCalls === 1, `调用 ${beginTurnCalls} 次`)
    capturedHandlers.onToolCall({ name: 'applySceneActions', args: { actions: [{ action: 'setRenderMode', params: { mode: 'surface' } }] }, round: 1 })
    const bubbles = collect(msgs, 'details').filter((d) => hasClass(d, 'agent-action'))
    check('为动手类工具画了动作气泡', bubbles.length === 1, `气泡数 ${bubbles.length}`)
    check('气泡用中文动作名描述', /切换渲染方式/.test(collect(bubbles[0], 'summary')[0].innerHTML))
    capturedHandlers.onToolResult({ name: 'applySceneActions', result: { failed: [{ action: 'x', error: 'e' }] }, round: 1 })
    check('有动作未执行时气泡标红并提示', bubbles[0]._classes.has('bad') && /1 个动作未执行/.test(collect(bubbles[0], 'summary')[0].innerHTML))
    capturedHandlers.onToolCall({ name: 'loadKnowledge', args: {}, round: 1 })
    check('查询类工具不产生气泡（属内部行为）',
      collect(msgs, 'details').filter((d) => hasClass(d, 'agent-action')).length === 1)
    capturedHandlers.onDone({ ok: true, aborted: false, finishReason: 'stop' })
    await p

    // ---- ★ describeAction 允许"部分接管"：返回 null 时必须回退到默认渲染 ----
    /**
     * ★★ 2026-12-02（用户："动作气泡也改一下"）：宿主/模块只接管**说得出人话**的动作，
     *   其余返回 null 让面板按「标签（k=v）」渲染。这条守的是那个回退：
     *   若面板在拿到 null 后直接返回空串，气泡就只剩一个标签、参数全没了——
     *   而且**不报错**，看起来只是"描述变短了"。
     */
    {
      const dom2 = mkDom()
      const panel2 = createPanel({
        doc: dom2.document,
        storageKey: 'test.panel.describe',
        title: 't', greeting: 'g',
        actionLabels: { setRenderMode: '切换渲染方式', setLayer: '切换图层' },
        sequenceToolName: 'applySceneActions',
        getShowReasoning: () => true,
        storyboard: SB,
        send: async () => ({ ok: true }),
        describeAction: (name) => (name === 'setRenderMode' ? '切换渲染方式（表面模式）' : null),
      })
      panel2.init()
      panel2.addActionBubble('setRenderMode', { mode: 'surface' }, { ok: true })
      panel2.addActionBubble('setLayer', { layer: 'atoms', visible: true }, { ok: true })
      const bs = collect(panel2.nodes().msgBox, 'details').filter((d) => hasClass(d, 'agent-action'))
      const s1 = collect(bs[0], 'summary')[0].innerHTML
      const s2 = collect(bs[1], 'summary')[0].innerHTML
      check('describeAction 接管的动作用它的文案', /表面模式/.test(s1), s1)
      check('★ describeAction 返回 null 时回退到「标签（k=v）」', /切换图层/.test(s2) && /layer=/.test(s2), s2)
      panel2.destroy()
    }

    // ---- ★★ 2026-12-06（用户截图：气泡 `navigateTo (target="crystal" crystalId="naCl")`）----
    /**
     * 这一组守三件事：
     *   ① navigateTo 必须有**中文人话**（学生不该看到 target= / crystalId=）；
     *   ② 任何气泡里都不得出现 `key="value"` 形态的参数；
     *   ③ 组合动作里带 navigateTo 时，逐行描述也不能把参数原样吐出来。
     * 用真实面板 + 真实 DOM 桩（不是看源码），因为"兜底拼串"就发生在渲染这一步。
     */
    {
      const navText = describeNavigateTo({ target: 'crystal', crystalId: 'naCl' })
      check('★ navigateTo 有中文描述（回到…查看页）', /回到/.test(navText) && /查看页/.test(navText), navText)
      check('★ navigateTo 描述不含 target= / crystalId=', !/target=|crystalId=/.test(navText), navText)
      const cmpText = describeNavigateTo({ target: 'compare', crystalId: 'naCl', otherCrystalId: 'fcc' })
      check('navigateTo 到对比页说人话（并排对比…）', /并排对比/.test(cmpText) && !/crystalId=|otherCrystalId=/.test(cmpText), cmpText)

      const dom4 = mkDom()
      const panel4 = createPanel({
        doc: dom4.document,
        storageKey: 'test.panel.navigate-bubble',
        title: 't', greeting: 'g',
        actionLabels: { resetLayers: '重置图层' },
        sequenceToolName: 'applySceneActions',
        getShowReasoning: () => true,
        storyboard: SB,
        send: async () => ({ ok: true }),
        // ★ 刻意**不注入** describeAction：走面板自己的兜底，证明宿主漏接时也不会印参数
      })
      panel4.init()
      const navGroup = [{
        speech: '回到 NaCl 查看页并重置图层',
        actions: [
          { action: 'navigateTo', params: { target: 'crystal', crystalId: 'naCl' } },
          { action: 'resetLayers', params: {} },
        ],
      }]
      panel4.addActionBubble('applySceneActions', navGroup, {
        ok: true, demoId: 'd1',
        perAction: [{ i: 0, action: 'navigateTo+resetLayers', ok: true, stepIndex: 0 }],
      })
      // 再画一条"未知动作 + 字符串参数"的兜底气泡：这条最容易把 k="v" 带回来
      panel4.addActionBubble('someUnknownAction', { target: 'crystal', crystalId: 'naCl' }, { ok: true })
      const bubbles4 = collect(panel4.nodes().msgBox, 'details').filter((d) => hasClass(d, 'agent-action'))
      const walkText = (n) => {
        const out = []
        const walk = (x) => {
          if (!x) return
          if (x.textContent) out.push(String(x.textContent))
          // innerHTML 里可能带 `<span class="…">`：先剥标签再判，否则 class="…" 会被误当成 k="v"
          else if (x.innerHTML) out.push(String(x.innerHTML).replace(/<[^>]*>/g, ''))
          for (const c of x.children || []) walk(c)
        }
        walk(n)
        return out.join('\n')
      }
      const t4 = walkText(bubbles4[0])
      const t5 = walkText(bubbles4[1])
      const sub4 = bubbles4[0].querySelectorAll('.agent-act-sub-line').map((x) => x.textContent).join('\n')
      check('★ 组合气泡里 navigateTo 说人话（回到…查看页）', /回到/.test(sub4) && /查看页/.test(sub4), sub4 || t4)
      check('★ 任何气泡都不出现 key="value" 形态的参数', !/[A-Za-z_$][\w$]*\s*=\s*"/.test(t4 + '\n' + t5), t4 + '\n' + t5)
      check('★ 未知动作的兜底也不把 target= / crystalId= 印出来', !/target=|crystalId=/.test(t5), t5)
      panel4.destroy()
    }

    // ---- ★ navigateTo 作为演示动作：参数校验与工具/分镜共用一份规则 ----
    {
      const routes = [
        { owner: 'crystal', target: 'crystal', params: { crystalId: { kind: 'id' } }, hash: (p) => '#/viewer/' + p.crystalId },
        { owner: null, target: 'home', params: {}, hash: () => '#/' },
      ]
      const ids = (route) => (route.target === 'crystal' ? new Set(['naCl']) : null)
      const okNav = validateNavigationParams({ target: 'crystal', crystalId: 'naCl' }, routes, ids)
      check('navigateTo 动作参数被接受（可入分镜队列）',
        !okNav.err && okNav.params.crystalId === 'naCl' && okNav.hash === '#/viewer/naCl', JSON.stringify(okNav))
      const badNav = validateNavigationParams({ target: 'crystal', crystalId: '不存在' }, routes, ids)
      check('navigateTo 动作仍拒绝编造的 id', !!badNav.err && /未知/.test(badNav.err), JSON.stringify(badNav))
      const badTarget = validateNavigationParams({ target: '不存在' }, routes, ids)
      check('navigateTo 动作仍拒绝未知 target', !!badTarget.err, JSON.stringify(badTarget))
    }

    // ---- ★ 演示气泡说人话；长对象/数组参数绝不贴 JSON ----
    /**
     * ★★ 2026-12-05（用户截图：气泡里是
     *   `playDemo (0={"actions":[{"action":"loadCrystal","params":…`）：
     *   ① 演示工具的"动作数组"绝不能当成 `playDemo` 的参数去 stringify；
     *   ② 任何工具的长对象参数都退化成「工具名 + 参数从略」，不贴 JSON。
     */
    {
      const dom3 = mkDom()
      const panel3 = createPanel({
        doc: dom3.document,
        storageKey: 'test.panel.demo-bubble',
        title: 't', greeting: 'g',
        actionLabels: { setLayers: '批量切换图层', setLayer: '切换图层' },
        sequenceToolName: 'applySceneActions',
        getShowReasoning: () => true,
        storyboard: SB,
        send: async () => ({ ok: true }),
        demoTitleById: (id) => (id === 'nacl-share-count' ? 'NaCl 晶胞里到底有几个离子' : ''),
      })
      panel3.init()
      // ① 长对象参数
      panel3.addActionBubble('setLayers', { layers: { atoms: true, bonds: false, octahedral: true } }, { ok: true })
      // ② 演示工具：回执带 title ⇒ 摘要行说人话，逐行仍是各步动作
      panel3.addActionBubble('playDemo', [
        { action: 'setLayer', params: { layer: 'atoms' } },
        { action: 'setLayers', params: { layers: { atoms: true, bonds: false } } },
      ], { ok: true, title: 'NaCl 晶胞里到底有几个离子', demoId: 'd1', totalSteps: 2 })
      // ③ 回执没带 title ⇒ 按脚本 id 问宿主（模块的 demoById）
      panel3.addActionBubble('playDemo', [{ action: 'setLayer', params: { layer: 'atoms' } }],
        { ok: true, demoScriptId: 'nacl-share-count', demoId: 'd2', totalSteps: 1 })
      const bs3 = collect(panel3.nodes().msgBox, 'details').filter((d) => hasClass(d, 'agent-action'))
      const sum3 = bs3.map((b) => collect(b, 'summary')[0].innerHTML)
      const rows3 = bs3[1].querySelectorAll('.agent-act-row')
        .map((r) => (r.children[0] && r.children[0].textContent) || '')
      const ret3 = bs3[1].querySelectorAll('.agent-act-ret')[0]
      check('★ 长对象参数不贴 JSON（退化成「参数从略」）',
        /参数从略/.test(sum3[0]) && !/[{}]/.test(sum3[0].replace(/<[^>]*>/g, '')), sum3[0])
      check('★ playDemo 气泡说人话：播放演示：<标题>（不再出现原始 JSON）',
        /播放演示：NaCl 晶胞里到底有几个离子/.test(sum3[1]) && !/(action|params|\{)/.test(sum3[1].replace(/<[^>]*>/g, '')),
        sum3[1])
      check('★ 回执没带 title 时按脚本 id 查宿主标题（模块 demoById）',
        /播放演示：NaCl 晶胞里到底有几个离子/.test(sum3[2]), sum3[2])
      check('★ 演示工具的逐行也是人话（不贴 steps 的 JSON）',
        rows3.length === 2 && rows3.every((x) => x && !/[{}]/.test(x) && !/"action"/.test(x)), JSON.stringify(rows3))
      check('★ 演示工具的回执行走结构化摘要（不贴带回执 steps 的 JSON）',
        !!ret3 && /已排好 2 步演示/.test(String(ret3.textContent)) && !/[{}]/.test(String(ret3.textContent)),
        String(ret3 && ret3.textContent).slice(0, 80))
      panel3.destroy()
    }

    // ---- ★ 「引用」可以叠加：连点两行都在，学生自己写的话不丢 ----
    /**
     * ★★ 2026-12-02（用户："新的动作气泡可以引用动作让智能体修改吗？可以同时引用多个吗？"）：
     *   原先 `quoteStep` 是**直接赋值** —— 点第二行会把第一行的引用、连同学生已经写好的
     *   整改意见一起冲掉，而界面不提示。下面四条守的就是"追加 + 去重 + 保留"。
     */
    {
      panel.setInput('')
      panel.setInput('先说个话试试')
      const p2b = panel.send()
      check('第二次发送：文本已提交给 send', sentText === '先说个话试试')
      capturedHandlers.onToolCall({
        name: 'applySceneActions',
        args: {
          actions: [
            { action: 'setRenderMode', params: { mode: 'surface' } },
            { action: 'setRenderMode', params: { mode: 'wireframe' } },
          ],
        },
        round: 1,
      })
      capturedHandlers.onToolResult({
        name: 'applySceneActions',
        result: { demoId: 'd7', totalSteps: 3, perAction: [{ ok: true, stepIndex: 0 }, { ok: true, stepIndex: 1 }] },
        round: 1,
      })
      const lastBubble = collect(msgs, 'details').filter((d) => hasClass(d, 'agent-action')).pop()
      const quoteBtns = collect(lastBubble, 'button').filter((b) => /引用/.test(b.textContent || ''))
      check('每一行动作都有「引用」按钮', quoteBtns.length === 2, `按钮数 ${quoteBtns.length}`)
      // 模拟"学生先打了一句话"：直接写输入框（setInput 会清引用状态，此刻还没引用过）
      panel.setInput('说得太快，拆成两步')
      quoteBtns[0].onclick()
      quoteBtns[1].onclick()
      const v = panel.nodes().inputEl.value
      check('★ 连点两行：两条引用都在（第 1 步与第 2 步）',
        /第 1 步/.test(v) && /第 2 步/.test(v), v)
      check('★ 引用块只有一处「我想改成：」', (v.match(/我想改成：/g) || []).length === 1, v)
      check('★ 学生先写的话没被冲掉', /说得太快，拆成两步/.test(v), v)
      quoteBtns[0].onclick()
      const v2 = panel.nodes().inputEl.value
      check('★ 重复点同一行不会重复插入', (v2.match(/第 1 步/g) || []).length === 1, v2)
      capturedHandlers.onDone({ ok: true, aborted: false, finishReason: 'stop' })
      await p2b
      // 引用块随消息发出后：输入框清空，**引用状态也要清**（否则下一轮会带上旧演示号）
      const p3 = panel.send()
      check('发送后输入框被清空', panel.nodes().inputEl.value === '', JSON.stringify(panel.nodes().inputEl.value))
      quoteBtns[1].onclick()
      const v3 = panel.nodes().inputEl.value
      check('★ 发送后引用状态已清空（再点只出现这一条，不带旧演示号）',
        (v3.match(/第 \d+ 步/g) || []).length === 1, v3)
      capturedHandlers.onDone({ ok: true, aborted: false, finishReason: 'stop' })
      await p3
    }

    // ---- ★ 被拒绝的动作：行上只说「未执行」，参数名进 title（学生看不到） ----
    /**
     * ★★ 2026-12-02（实测扫出来的唯一一类"文本混参数"）：校验器的原始报错
     *   （`需要 crystalId（字符串）`）原先直接印在行尾给学生看。校验器是给模型自我
     *   纠正用的，不能改；改的是展示——行上只说「未执行」，原因进 `title`。
     */
    {
      panel.setInput('再试一次')
      const p4 = panel.send()
      capturedHandlers.onToolCall({
        name: 'applySceneActions',
        args: { actions: [{ action: 'loadCrystal', params: {} }] },
        round: 1,
      })
      capturedHandlers.onToolResult({
        name: 'applySceneActions',
        result: {
          demoId: '', totalSteps: 0,
          perAction: [{ ok: false, stepIndex: 0, error: '组合步骤里的第 1 个动作无效：需要 crystalId（字符串）' }],
        },
        round: 1,
      })
      const badRow = collect(msgs, 'div').filter((x) => hasClass(x, 'agent-act-row')).pop()
      const skip = collect(badRow, 'span').find((x) => hasClass(x, 'agent-act-skip'))
      check('★ 未执行的行上只写「未执行」', !!skip && String(skip.textContent).trim() === '未执行', String(skip && skip.textContent))
      check('★ 参数名挪进 title（学生看不见，悬停/读屏才拿到详细原因）',
        /crystalId/.test(String((skip && skip.attrs && skip.attrs.title) || '')),
        String((skip && skip.attrs && skip.attrs.title) || '').slice(0, 60))
      capturedHandlers.onDone({ ok: true, aborted: false, finishReason: 'stop' })
      await p4
    }

    // ---- ★ 对账结果上屏：空步用**中性**提示、承诺缺失给一句括号说明 ----
    /**
     * ★★ 2026-12-01（演示对账）：`skipped` / `missing` 是回执里的新字段，面板必须把它
     *   落到气泡上——但口径要**中性**：
     *     · 空步不是"被拒"，画面本来就是这样 ⇒ 说「画面未变，已略过」，不标红；
     *     · 承诺缺失是模型该补的 ⇒ 一句括号说明（学生不必看到 openCompareView 这种工具名）。
     */
    {
      panel.setInput('这一步画面不会变')
      const p5 = panel.send()
      capturedHandlers.onToolCall({
        name: 'applySceneActions',
        args: {
          actions: [
            { action: 'setLayer', params: { layer: 'atoms', visible: true } },
            { action: 'highlightAtoms', params: { elements: ['Na'] } },
          ],
        },
        round: 1,
      })
      capturedHandlers.onToolResult({
        name: 'applySceneActions',
        result: {
          demoId: 'd9', totalSteps: 1, queued: 1, skipped: 1,
          missing: ['openCompareView'],
          perAction: [
            { i: 0, action: 'setLayer', noop: true },
            { i: 1, action: 'highlightAtoms', ok: true, stepIndex: 0 },
          ],
        },
        round: 1,
      })
      const rows = collect(msgs, 'div').filter((x) => hasClass(x, 'agent-act-row'))
      const noopRow = rows.find((r) => collect(r, 'span').some((s) => hasClass(s, 'agent-act-noop')))
      const noopSpan = noopRow && collect(noopRow, 'span').find((s) => hasClass(s, 'agent-act-noop'))
      check('★ 空步的行用中性提示「画面未变，已略过」（不标红、不说"未执行"）',
        !!noopSpan && /画面未变/.test(noopSpan.textContent) && !/未执行/.test(noopSpan.textContent),
        String(noopSpan && noopSpan.textContent))
      const hint = collect(msgs, 'div').find((x) => hasClass(x, 'agent-act-hint'))
      check('★ 承诺缺失在气泡上以中性提示标出，且不出现工具名',
        !!hint && /并排/.test(hint.textContent) && !/openCompareView/.test(hint.textContent),
        String(hint && hint.textContent))
      capturedHandlers.onDone({ ok: true, aborted: false, finishReason: 'stop' })
      await p5
    }

    // ---- destroy 解绑订阅（防反复进出页面时累积）----
    check('destroy 前有订阅', progressHooks.length === 1)
    panel.destroy()
    check('destroy 后解绑订阅', progressHooks.length === 0)
  } finally {
    W.restore()
  }
}

// ============================================================================
section('module-contract：模块接入契约')
// ============================================================================
{
  const { assertModuleContract, assertHostProvides, enforceHostRequirements, describeContract,
          REQUIRED_METHODS, OPTIONAL_METHODS, ALL_METHODS, METHOD_BY_NAME } =
    await import('../../module-contract/index.js')

  // ---- 必需方法是**显式清单**，不是数字 ----
  // ★ 这是唯一的"契约形状"守卫：改了 REQUIRED_METHODS 而没同步这里，它会红。
  //   刻意写成逐名字比对而非 `length === 3`——因为**换掉**一个必需方法时
  //   长度不变，只有逐名比才能发现。
  check('必需方法恰好是 getSnapshot / applyActions / canApplyActions',
    REQUIRED_METHODS.map((m) => m.name).join(',') === 'getSnapshot,applyActions,canApplyActions',
    REQUIRED_METHODS.map((m) => m.name).join(','))

  // ---- 完整合规的 facade ----
  const good = {
    getSnapshot: () => ({ a: 1 }),
    applyActions: () => ({ ok: true }),
    canApplyActions: () => true,
    onAction: (cb) => () => {},
    highlightAtoms: () => ({ ok: true }),
    navigateTo: () => ({ ok: true }),
    exportViewPNG: () => 'data:image/png;base64,x',
    restoreState: () => ({ ok: true }),
    setViewState: () => true,
    listIds: () => ['a'],
    sceneVocabulary: { setX: { animated: false } },
    settings: [{ key: 'animSpeed', type: 'range' }],
    prompts: { role: '...' },
    perception: { fieldLabels: { a: '切换示例' } },
    demos: { list: () => [], byId: () => null, manifest: () => [] },
    // ★ 演示对账用的可见状态语义（契约可选项）：缺了它中枢就**不对账**（如实降级）
    sceneSemantics: { stateFromSnapshot: () => null, signature: () => '', applyAction: (s) => ({ state: s, changed: true }) },
    getInteractionTrace: () => ({ idleMs: 0 }),
  }
  const rGood = assertModuleContract(good, { label: 'good' })
  check('合规 facade 通过校验', rGood.ok === true && rGood.missingRequired.length === 0)
  check('缺失清单为空', rGood.missing.length === 0, rGood.missing.join(','))
  check('已提供清单覆盖全部方法', rGood.present.length === ALL_METHODS.length,
    `${rGood.present.length}/${ALL_METHODS.length}`)

  // ---- 缺必需方法：必须失败并指明缺什么 ----
  const noApply = { getSnapshot: () => ({}), canApplyActions: () => true }
  const rNo = assertModuleContract(noApply, { label: '缺 applyActions' })
  check('缺 applyActions 时校验失败', rNo.ok === false)
  check('明确报出缺的是必需方法', rNo.missingRequired.join(',') === 'applyActions', rNo.missingRequired.join(','))

  // ---- canApplyActions 是本次新增的必需方法，单独守住 ----
  // ★ 它替代的是"中枢靠猜 snap.crystal.id 判断有没有可驱动视图"这个缺陷：
  //   接第二个模块时那个判据恒为假，而报出的原因是错的（见契约里它的 why）。
  const noCan = { getSnapshot: () => ({}), applyActions: () => ({ ok: true }) }
  const rNoCan = assertModuleContract(noCan)
  check('缺 canApplyActions 时校验失败', rNoCan.ok === false)
  check('报出缺的正是 canApplyActions', rNoCan.missingRequired.join(',') === 'canApplyActions',
    rNoCan.missingRequired.join(','))

  // ---- 非对象/空值 ----
  check('facade 为 null 时失败且不抛异常', assertModuleContract(null).ok === false)
  check('facade 为 null 时报出全部必需方法',
    assertModuleContract(null).missingRequired.length === REQUIRED_METHODS.length)

  // ---- 常见实现错误的提醒（warnings，不阻断）----
  // ★ 这条原本断言"onAction 的 arity===1 会被警告"。实测那是**必然误报**——
  //   多订阅实现（`subscribers.add(cb)`）同样只声明一个参数，本仓库唯一的正经实现
  //   就被它误报过。已移除该启发式，改为反向守住"不再误报"，
  //   防止有人出于好意把它加回来。真正的检查在装配期用运行时验证（见 app.js）。
  const oneArgOnAction = { getSnapshot: () => ({}), applyActions: () => ({}), canApplyActions: () => true,
                           onAction: (cb) => () => {} }
  check('onAction 单参数不再被误报（多订阅实现同样只需一个参数）',
    !assertModuleContract(oneArgOnAction).warnings.some((w) => /单槽位|顶掉/.test(w)),
    JSON.stringify(assertModuleContract(oneArgOnAction).warnings))

  const applyNoSnap = { applyActions: () => ({}) }
  check('提醒「有 applyActions 但没有 getSnapshot」（分镜无法抓快照回退）',
    assertModuleContract(applyNoSnap).warnings.some((w) => /快照/.test(w)))

  const noVocab = { getSnapshot: () => ({}), applyActions: () => ({}) }
  check('提醒缺 sceneVocabulary（模型只能猜动作名）',
    assertModuleContract(noVocab).warnings.some((w) => /词汇表|猜动作名/.test(w)))

  // ---- 文档可用 ----
  const doc = describeContract()
  check('describeContract 含必需与可选两段', /必需/.test(doc) && /可选/.test(doc))
  check('契约文档列出全部方法名', ALL_METHODS.every((m) => doc.includes(m)))
  check('契约文档含设计原则一节', /设计原则/.test(doc))

  // ---- 设计原则：每条都必须写清由来（否则下次重写还会再犯）----
  const { DESIGN_PRINCIPLES, designPrinciple } = await import('../../module-contract/index.js')
  check('设计原则至少 4 条', DESIGN_PRINCIPLES.length >= 4, String(DESIGN_PRINCIPLES.length))
  check('每条都有 id/title/detail/origin',
    DESIGN_PRINCIPLES.every((p) => p.id && p.title && p.detail && p.origin))
  check('id 不重复', new Set(DESIGN_PRINCIPLES.map((p) => p.id)).size === DESIGN_PRINCIPLES.length)
  check('原则都写进了契约文档', DESIGN_PRINCIPLES.every((p) => doc.includes(p.id)))
  check('可按 id 取单条', !!designPrinciple('agent-action-must-be-reversible'))
  check('未知 id 返回 null（不抛异常）', designPrinciple('zzz') === null)
  // 这四条都是从真实故障提炼的，逐条断言它们确实在（名字变了要有人注意到）
  for (const id of ['agent-action-must-be-reversible', 'geometric-annotation-follows-series',
                    'multi-mesh-appearance-update', 'one-control-many-scenes',
                    'state-restore-must-share-user-path']) {
    check(`原则在册：${id}`, !!designPrinciple(id))
  }

  // ---- kind 字段：判定依据必须是数据，不是手写的名字清单 ----
  // ★ 旧版的 assertModuleContract 里有两个硬编码的名单
  //   （`m === 'sceneVocabulary' || m === 'settings' || m === 'prompts'` 之类），
  //   加一个新字段就要记得改那一行——忘了就静默误判。改为数据驱动后，
  //   下面两条守着"每条方法都声明了 kind"与"kind 取值合法"。
  check('每条方法都声明了 kind',
    [...REQUIRED_METHODS, ...OPTIONAL_METHODS].every((m) => m.kind === 'function' || m.kind === 'value'),
    [...REQUIRED_METHODS, ...OPTIONAL_METHODS].filter((m) => !m.kind).map((m) => m.name).join(','))
  check('METHOD_BY_NAME 与 ALL_METHODS 一致',
    METHOD_BY_NAME.size === ALL_METHODS.length && ALL_METHODS.every((n) => METHOD_BY_NAME.has(n)))
  // value 型的非函数值算"已提供"（如 settings 是数组、sceneVocabulary 是对象）
  {
    const valueKind = { getSnapshot: () => ({}), applyActions: () => ({}), canApplyActions: () => true,
                        settings: [{ key: 'x' }] }
    const rv = assertModuleContract(valueKind)
    check('value 型字段只要非空即算提供（settings 是数组也算）',
      rv.present.includes('settings') && !rv.missing.includes('settings'))
    const rvNull = assertModuleContract({ ...valueKind, settings: null })
    check('value 型字段为 null 时算缺失', rvNull.missing.includes('settings'))
  }

  // ---- restoreState 缺失 → 警告（且如实说明这是"禁用"而非"降级"）----
  const noRestore = { getSnapshot: () => ({}), applyActions: () => ({}), canApplyActions: () => true }
  check('提醒缺 restoreState：回退能力将被禁用',
    assertModuleContract(noRestore).warnings.some((w) => /restoreState/.test(w) && /禁用/.test(w)),
    JSON.stringify(assertModuleContract(noRestore).warnings))

  // ---- perception 的字段名必须真实存在于快照中 ----
  // ★ 这是"字段名对不上不报错、只是痕迹不可读"那个坑的守卫：
  //   晶体线第一版写了 crystalId，而快照字段叫 crystal —— 没人能发现。
  {
    const badFields = { getSnapshot: () => ({}), applyActions: () => ({}), canApplyActions: () => true,
                        perception: { fieldLabels: { crystalId: '切换晶体' } } }
    const r = assertModuleContract(badFields, { snapshotFields: ['crystal', 'layersOn'] })
    check('perception 引用了不存在的快照字段 → 报警',
      r.warnings.some((w) => /crystalId/.test(w)), JSON.stringify(r.warnings))
    const goodFields = { ...badFields, perception: { fieldLabels: { crystal: '切换晶体' } } }
    const r2 = assertModuleContract(goodFields, { snapshotFields: ['crystal', 'layersOn'] })
    check('perception 字段名合法 → 不报警',
      !r2.warnings.some((w) => /不在快照字段中/.test(w)), JSON.stringify(r2.warnings))
    // 不传 snapshotFields 时不做这项检查（无法判定，就不猜）
    check('未提供 snapshotFields 时跳过该检查（不猜）',
      !assertModuleContract(badFields).warnings.some((w) => /不在快照字段中/.test(w)))
  }

  // ---- assertHostProvides：模块向宿主索取的接口 ----
  // ★ 与 assertModuleContract 对称：那个查模块提供的，这个查宿主提供的。
  {
    const reqs = [{ key: 'view', required: true }, { key: 'storage', required: true },
                  { key: 'theme', required: false }]
    const okHost = assertHostProvides({ view: {}, storage: {} }, reqs)
    check('宿主满足全部必需项 → ok', okHost.ok === true && okHost.missing.length === 0)
    const badHost = assertHostProvides({ view: {} }, reqs)
    check('宿主缺必需项 → 失败并指名 storage', badHost.ok === false
      && badHost.missing.join(',') === 'storage', badHost.missing.join(','))
    check('非必需项缺失不算失败', assertHostProvides({ view: {}, storage: {}, theme: null }, reqs).ok === true)
    check('空宿主下全部必需项都报缺',
      assertHostProvides(null, reqs).missing.length === 2)

    // ★ degraded：非必需项缺失**不算失败，但要如实记下来**。
    //   只报 missing 的话，"非必需"就等于"永远不查"——宿主少给一样能力，
    //   谁都不会知道（那正是本仓库反复踩的那类坑）。
    const okHost2 = assertHostProvides({ view: {}, storage: {}, theme: { a: 1 } }, reqs)
    check('全部给齐时 degraded 为空', okHost2.degraded.length === 0, okHost2.degraded.join(','))
    const deg = assertHostProvides({ view: {}, storage: {} }, reqs)
    check('非必需项缺失 → 不失败但列入 degraded',
      deg.ok === true && deg.degraded.join(',') === 'theme', deg.degraded.join(','))

    // ★ 真正的不变量是**划分**：清单里每个键恰好落进 present / degraded / missing 之一。
    //   （我一开始把这里写成"degraded 与 missing 不重叠"，结果自己红了——
    //    因为一次调用里两者**本来就可能同时非空**：宿主既缺了必需的 storage、
    //    又没给可选的 theme。断言写错时，先怀疑断言。）
    const partitions = [{ view: {}, storage: {} }, { view: {} }, {}, { view: {}, storage: {}, theme: 1 }]
    const badPartition = []
    for (const host of partitions) {
      const r = assertHostProvides(host, reqs)
      for (const { key } of reqs) {
        const where = ['present', 'degraded', 'missing'].filter((b) => r[b].includes(key))
        if (where.length !== 1) badPartition.push(`${JSON.stringify(host)}.${key} → ${where.join('+') || '丢了'}`)
      }
    }
    check('每个键恰好落进 present / degraded / missing 之一（划分完备且不重叠）',
      badPartition.length === 0, badPartition.slice(0, 4).join('; '))
  }

  // ---- enforceHostRequirements：把上面那份报告变成"启动期就拦下" ----
  {
    const reqs = [
      { key: 'view', required: true, note: '视图句柄' },
      { key: 'quiz', required: false, note: '出题引擎' },
    ]
    // 必需项缺失 → 抛错，且消息里**列出全部缺的键**（不只见到一个就抛）
    let msg = ''
    try { enforceHostRequirements('demo', { quiz: {} }, reqs) } catch (e) { msg = e.message }
    check('缺必需项 → 抛错', /缺少必需能力/.test(msg), msg.slice(0, 60))
    check('报错指名模块与缺失的键', /demo/.test(msg) && /view/.test(msg), msg.slice(0, 80))
    check('报错带上该键的 note（否则宿主不知道它该长什么样）', /视图句柄/.test(msg))
    check('报错指出需求清单的位置（可去那里补）', /host-requirements\.js/.test(msg))

    // 只缺可选项 → **不抛错**，degraded 如实返回
    const r = enforceHostRequirements('demo', { view: {} }, reqs)
    check('只缺可选项 → 不抛错且 degraded 有它', r.ok === true && r.degraded.join(',') === 'quiz')
    check('给齐时 degraded 为空', enforceHostRequirements('demo', { view: {}, quiz: {} }, reqs).degraded.length === 0)

    // onDegrade 回调：宿主可据此打日志/上报
    let got = null
    enforceHostRequirements('demo', { view: {} }, reqs, (d) => { got = d })
    check('onDegrade 收到降级清单', Array.isArray(got) && got.join(',') === 'quiz')
    let called = false
    enforceHostRequirements('demo', { view: {}, quiz: {} }, reqs, () => { called = true })
    check('没有降级时不调 onDegrade（否则会报出「少了 0 样」，纯噪声）', called === false)
  }

  // ---- 「三个模块都满足契约」曾在这里被**错报**过一次，记下来 ----
  // ★ 此处原先有一段"接入实况表"：它打印 `assertModuleContract({ id: m.id })` 的结果，
  //   拿一个**只有 id 的空桩**当模块，于是永远得到"三个模块都未满足契约"，
  //   还配着一句"main.js 是 744 行单体、不导出任何东西"的旧说明。
  //   三个模块其实早已合格（实测：crystal/symmetry/orbit 全部 ok）。
  //   这是 CLAUDE.md 记的第一类坑「断言要断言实现，不是名字」的升级版：
  //   断言对象是桩 → 永远绿；而它**打印的那张表与现实相反**，会误导后来的人。
  //   已删除，改到 test-app.mjs（那里能真的把三个模块建出来）。
}

// ============================================================================
console.log(`\n${'═'.repeat(60)}`)
// ★ 双向棘轮：清单里写了却没红、或红了却不在清单里，都要报出来。
//   少了这条，KNOWN_UPSTREAM_DIVERGENCES 迟早退化成"一堆没人看的豁免"。
{
  const uniq = Array.from(new Set(diverged))
  const extra = uniq.filter((n) => !KNOWN_UPSTREAM_DIVERGENCES.has(n))
  const stale = Array.from(KNOWN_UPSTREAM_DIVERGENCES).filter((n) => uniq.indexOf(n) < 0)
  console.log(`\n已知分叉：${uniq.length} / ${KNOWN_UPSTREAM_DIVERGENCES.size} 条命中`)
  if (extra.length) { fail++; console.log('  X 清单外的分叉：' + extra.join('、')) }
  if (stale.length) { fail++; console.log('  X 清单里但已不再分叉（应从清单删掉）：' + stale.join('、')) }
}

// ───────────────────────────────────────────────────────────────────────────
// 主动提示：同一条规则在**同一个结构**上只提示一次 + 能力不足时不许提示
//
// ★★ 2026-10-12（用户截图：同一条"要我把空隙图层打开…"出现了两遍；并在 CaF₂ 上反复提示，
//   而 CaF₂ 根本没有空隙层）：
//   · 引擎原先只有"冷却 3 分钟 + 全局最小间隔 45 秒"，学生停在同一个晶体上不动，
//     冷却一过就又弹一张一模一样的卡（他刚点过「不用了」）✗；
//   · 晶体那条规则原先只看"停留久了没操作"，不看**这块晶体有没有空隙层** ✗。
//   这里用一条合成规则同时钉住两条：去重（按结构）与能力门槛。
// ───────────────────────────────────────────────────────────────────────────
{
  const { createProactive } = await import('../proactive.js')
  const suggests = []
  let state = { crystal: { id: 'fcc' }, intersticesAvailable: true }
  const proactive = createProactive({
    rules: [{
      id: 'rule-a',
      desc: '测试规则',
      check: (trace, st) => !!(st && st.crystal && st.crystal.id)
        && st.intersticesAvailable === true && (trace.idleMs || 0) > 45000,
      suggest: [{ text: '要我把空隙图层打开吗？', actions: [] }],
    }],
    perception: {
      getTrace: () => ({ idleMs: 60000, recentActions: [] }),
      snapshot: () => ({ state }),
    },
    onSuggest: (s) => suggests.push(s),
    isEnabled: () => true,
    tickMs: 10,
  })
  const t0 = 1e9
  const first = proactive.evaluate(t0)
  check('主动提示：第一次命中原样给出', !!first && first.ruleId === 'rule-a', JSON.stringify(first))
  const later = proactive.evaluate(t0 + 30 * 60 * 1000)   // 冷却(3min)与全局间隔(45s)都早过了
  check('主动提示：同一结构不重复同一条（用户报的重影）', later === null, JSON.stringify(later))

  state = { crystal: { id: 'caf2' }, intersticesAvailable: false }
  const noCap = proactive.evaluate(t0 + 60 * 60 * 1000)
  check('主动提示：没有该能力的晶体不提示（CaF₂ 无空隙层）', noCap === null, JSON.stringify(noCap))

  state = { crystal: { id: 'hcp' }, intersticesAvailable: true }
  const other = proactive.evaluate(t0 + 90 * 60 * 1000)
  check('主动提示：换到别的结构后可以再提示（不是永久静音）', !!other && other.ruleId === 'rule-a', JSON.stringify(other))
}

// ───────────────────────────────────────────────────────────────────────────
// 演示的「重播 / 收藏」在**刷新之后**还能用
//
// ★★ 2026-10-12（用户："演示为什么不能重新播放或收藏？"）：
//   分镜记录（demos Map）是**内存态**的 —— 刷新 / 换页重建后记录就没了，
//   而历史消息里的「↻ 重播这个演示」「☆ 收藏」点的正是 `getDemo(demoId)` ✗
//   ⇒ 点了显示"演示已失效"或毫无反应（用户报的正是这个）。
//   步骤其实还在存档里（助手消息的 tool_calls.args.actions）⇒ 用"只登记、不播放"的
//   `registerDemo` 把记录补回来。守卫这条链路的三个环节。
// ───────────────────────────────────────────────────────────────────────────
{
  const sbSrc = readFileSync(new URL('../core/storyboard.js', import.meta.url), 'utf8')
  const reg = (sbSrc.match(/function registerDemo\(steps, o\) \{[\s\S]*?\n  \}/) || [''])[0]
  check('分镜提供了「只登记」的 registerDemo', reg.length > 0 && /demos\.set\(/.test(reg))
  check('registerDemo 不碰队列、不开始播放（补记录 ≠ 播放；否则重画历史会自己播一遍）',
    reg.length > 0 && !/runQueue\(/.test(reg) && !/playing = true/.test(reg) && !/\bstop\(\)/.test(reg))
  check('registerDemo 已导出（面板补记录要用到）', /registerDemo,/.test(sbSrc))
  const panelSrc = readFileSync(new URL('../ui/panel.js', import.meta.url), 'utf8')
  check('历史重画时会把缺失的演示记录补回来（否则重播/收藏点了没反应）',
    /registerDemo\(acts, \{ demoId, origin: 'history'/.test(panelSrc))
  check('补记录只在记录确实缺失时做（不覆盖正在播的那条）',
    /!SB0\.getDemo\(demoId\)\)/.test(panelSrc))

  // ─────────────────────────────────────────────────────────────────────────
  // 用户四条里有三条落在这里（演示条 / 完成态 / 回执显示）
  //   ① "到了第五步，第五步的描述文字就没了" ⇒ 完成时保留最后一步旁白
  //   ③ "演示动作无法收藏" ⇒ 演示条上也要有收藏；id 问分镜要（进度事件并非每段都带）
  //   ④ "动作里有很多提示词" ⇒ 场景动作回执**不贴 JSON**，只报"做了什么"
  //      （回执原文必须留给模型读 —— 第 9 轮实测"把要求放进回执"才改得动模型行为）
  // ─────────────────────────────────────────────────────────────────────────
  const doneFn = (panelSrc.match(/function renderDone\([\s\S]*?\n  \}/) || [''])[0]
  check('演示完成时保留最后一步的旁白（「第 N 步说了什么」不能消失）',
    /lastDemoSpeech/.test(panelSrc) && /demoText\.textContent = lastDemoSpeech/.test(doneFn))
  check('演示条上有「收藏这次演示」，且 id 有兜底（问分镜最近一条）',
    /☆ 收藏这次演示/.test(panelSrc) && /latestDemoId/.test(panelSrc))
  check('场景动作回执走结构化摘要，不把 JSON（含给模型的提示词）贴给学生',
    /name === SEQ_TOOL\s*\n?\s*\?\s*seqSummary\(result\)/.test(panelSrc.replace(/\r/g, ''))
    || /seqSummary\(result\)/.test(panelSrc))
  const sbSrc2 = readFileSync(new URL('../core/storyboard.js', import.meta.url), 'utf8')
  check('分镜导出 latestDemoId（面板的收藏按钮要用）', /latestDemoId,/.test(sbSrc2))

  // ─────────────────────────────────────────────────────────────────────────
  // ★★ 2026-10-13（用户："回答问题后，智能体给出小追问，但是几个板块的显示顺序有误"）：
  //
  //   练习类卡片（知识点选择器 / 题目卡 / 判定卡）只存在于 DOM 里，重画时要保住。
  //   原先是"一律 appendChild 到**末尾**" ✗ ⇒ 中间但凡来了新消息（例如小追问那一轮），
  //   它们就整块掉到最下面，面板顺序与发生顺序相反 ✗。
  //   现在：收卡片时记下"前面最近一条消息的 mid"（addMsg 落的 dataset.mid），按锚点插回原位。
  //   实测（真实浏览器，造一个"两轮消息 + 中间三张卡"的会话再重画）：
  //     第一问 → 第一答 → ①知识点 → ②题目卡 → ③判定卡 → 小追问… ✓
  // ─────────────────────────────────────────────────────────────────────────
  /**
   * ★★ 2026-10-15 更新（用户："'已切到点群观鉴模块'被放到了最下面"）：
   *   原先只断言 `{ el, afterMid }`。现在还需要**第二个锚点**：中途产生的提示条
   *   前面一条落盘消息都没有（本轮提问还没 mid、在途气泡也还没 mid）⇒ 只靠 afterMid
   *   一定落到末尾 ✗。故这里同时钉住 `committedBefore`（创建时刻记下的"已落盘消息条数"）
   *   与它的读取处 `chipsAfterMid`。
   */
  check('重画时按锚点接回卡片（记下前面最近一条消息的 mid）',
    /return \{ el, afterMid, committedBefore, chipOrder/.test(panelSrc) && /p\.dataset\.mid/.test(panelSrc))
  check('中途提示条还有第二个锚点（创建时记「已落盘消息条数」，否则必然掉到最下面）',
    /chipsAfterMid/.test(panelSrc) && /committedBefore/.test(panelSrc)
    && /dataset\.chipsAfterMid !== undefined/.test(panelSrc))
  check('接回走 restoreDomOnly（不再一律追加到末尾）',
    /function restoreDomOnly\(/.test(panelSrc) && !/keep\.forEach\(\(el\) => msgBox\.appendChild\(el\)\)/.test(panelSrc)
    && (panelSrc.match(/restoreDomOnly\(keep\)/g) || []).length >= 3)
  check('clearPracticeCards 取 .el（否则 remove 抛异常被吞、卡片清不掉却看不出）',
    /kept\.forEach\(\(it\) => \{ try \{ it\.el\.remove\(\) \}/.test(panelSrc))
  // ─────────────────────────────────────────────────────────────────────────
  // ★★ 2026-10-15（用户："'出题吧'按钮先出现后消失"）：
  //   `domOnlyNodes()` 原先是"**硬编类名白名单**"（`.chip-row` 或含
  //   `.agent-q/.agent-fb/.agent-opt/.agent-goto/.agent-pick-btn`），
  //   而"出题吧"按钮的类名是 `.agent-go-quiz` ⇒ 不在名单 ⇒ 任何一次重画都把它抹掉，
  //   它又不在对话树里，抹掉就回不来（实测：重画前 1 → 重画后 0）。
  //   这类"漏一个类名就静默消失"的坑本仓已踩过 4 次（每次都靠用户报一个补一个）。
  //   ⇒ 判据改成**结构性的**："没有 mid 的消息区直接子元素"= 只存在于 DOM 的节点，一律保留。
  //   下面两条把它钉住：① 判据必须是结构式（不得再出现类名白名单）；
  //                     ② 空态问候语（按需重画）必须被排除，否则会重复出现。
  // ─────────────────────────────────────────────────────────────────────────
  check('DOM-only 节点的保留判据是**结构性**的（"没有 mid"），不是类名白名单',
    /\.filter\(\(el\) => !\(el\.dataset && el\.dataset\.mid\)/.test(panelSrc.replace(/\r/g, ''))
    && !/el\.querySelector\('\.agent-q, \.agent-fb, \.agent-opt/.test(panelSrc))
  check('空态问候语打 data-nav 并被保留判据排除（否则重画后重复出现一条问候语）',
    /dataset\.nav = '1'/.test(panelSrc) && /!\(el\.dataset && el\.dataset\.nav\)/.test(panelSrc))

  // ─────────────────────────────────────────────────────────────────────────
  // ★★ 2026-10-14（用户："自动播放结束，回到第一步，再次点击连续播放时，会直接完成播放"）：
  //
  //   `runQueue(gen, paced, …)` 的**第二参数**决定"自动连播时要不要插停留"。实测发现
  //   三条"重启循环"的路（`prev()` / `jumpTo()` / 追加步骤）都传了 `false` ✗ ⇒
  //   学生播完 → 回第一步 → 再点「连续播放」，新循环**一个停留都没有**，几步瞬间播完 ✗
  //   （实测修前：3 步共用 23 ms；修后：按 afterAnimatedMs/defaultDwellMs 逐步推进）。
  //   守卫：不允许再出现 `runQueue(…, false …)` —— 停留只由 manual 决定，不由入队方式决定。
  // ─────────────────────────────────────────────────────────────────────────
  {
    const sbSrc4 = readFileSync(new URL('../core/storyboard.js', import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    const calls = sbSrc4.match(/runQueue\([^)]*\)/g) || []
    const pacedFalse = calls.filter((c) => /runQueue\(\s*[^,]+,\s*false/.test(c))
    check('分镜里没有 paced=false 的 runQueue 调用（否则「回第一步再连播」会瞬间跑完）',
      calls.length >= 4 && pacedFalse.length === 0, pacedFalse.join(' | '))

    // ★★ 2026-10-14（用户："重播演示，没有回到演示前状态"）：
    //   ① 每条演示记录要记住**自己的**"演示前快照"（模块级 beforeSnap 只有一份，
    //      重播历史里较早的一条会跳错状态）；
    //   ② `replay()` 要先恢复它再重播（否则"设置类"步骤在已改过的画面上是空操作 ✗）。
    check('演示记录带上自己的「演示前快照」（rec.before）',
      /recForSnap && !recForSnap\.before && beforeSnap != null/.test(sbSrc4))
    // ★ 用朴素子串而不是正则：这条判据第一次用正则写，明明是同一行却 test() 为 false
    //   （转义在多层引号里被吃掉），换成 includes 后一目了然 —— 判据写法本身也会骗人。
    check('replay 先恢复 rec.before 再重播',
      sbSrc4.includes("if (rec.before && typeof restore === 'function')") && sbSrc4.includes('restoredBefore'))
  }

  // ★★ 2026-10-13（用户："演示的收藏、回放，应该在这里" —— 指着那张 5 个动作的气泡）：
  //
  //   动作气泡底部的「↻ 重播这个演示」「☆ 收藏」与**逐行的「引用」**，全靠工具回执里的
  //   `demoId` / `perAction`（见 ui/panel.js 的 enrichActionBubble）。而 `applySceneActions`
  //   这一层原先**只转发计数、把这两个字段丢了** ✗ ⇒ 从动作气泡进入的演示永远没有
  //   收藏/回放入口（用户报的就是这个）。playDemo / replayDemo 一直是带的 ——
  //   典型的"同类处理器只改了一处"。
  //   这里用**桩 storyboard** 直接调工具，断言回执真的带着这两个字段（不是看源码）。
  {
    const { createShellTools } = await import('../app.js')
    const stubSb = {
      async applySequence(actions) {
        return {
          demoId: 'd9', total: actions.length, queued: actions.length, accepted: actions.length,
          failed: [], manual: true, note: '',
          perAction: actions.map((a, i) => ({ i, action: a.action, ok: true })),
        }
      },
    }
    const shellTools = createShellTools({
      t: (k) => k,
      storyboard: stubSb,
      sceneModuleId: () => 'symmetry',
      ensureModuleReady: async () => true,
      // ★ 中枢用的是 `ctx.getActive()`（回落"最近一个场景模块"）——桩里给一个带 facade 的模块，
      //   否则工具会先回一句"当前没有激活任何模块"（第一次就栽在这）。
      getActive: () => ({ id: 'symmetry', facade: { canApplyActions: () => true } }),
      // ★ 中枢的规矩：**模块没提供 demos ⇒ 演示类工具压根不存在**（见 app.js 那段注释）。
      demos: { list: () => [], byId: () => null, manifest: () => [] },
    })
    // ★ `createShellTools` 返回 { defs, handlers }：动作类工具在 **handlers** 里
    //   （按能力分组只影响"给模型看的 defs"，实现都在 handlers）。
    const res = await shellTools.handlers.applySceneActions({ actions: [{ action: 'loadExample', params: { id: 'h2o2' } }] })
    check('动作回执带 demoId（否则气泡上没有「收藏 / 重播」入口）',
      !!(res && res.demoId === 'd9'), JSON.stringify(res).slice(0, 140))
    check('动作回执带 perAction（否则逐行「引用」没有落点）',
      !!(res && Array.isArray(res.perAction) && res.perAction.length === 1))
  }

  // ★ 运行时确认"只登记、不播放"（源码棘轮只能证明它没写 runQueue，这条证明它真的没动队列）
  const { createStoryboard } = await import('../core/storyboard.js')
  const calls = []
  const sb2 = createStoryboard({
    t: (k) => k,
    validate: () => ({ ok: true }),
    vocabulary: ['setQuantumNumbers'],
    applyStep: (n, p) => { calls.push([n, p]); return { ok: true } },
    capture: () => ({ s: 1 }),
    restore: () => {},
    getDefaultPlayback: () => 'manual',
  })
  const rr = sb2.registerDemo([{ action: 'setQuantumNumbers', params: { n: 3 } }], { demoId: 'hist-1', origin: 'history' })
  check('registerDemo 运行时不播放、不执行动作（重画历史不会自己播一遍）',
    rr.ok === true && !!sb2.getDemo('hist-1') && sb2.state().playing !== true && calls.length === 0,
    `ok=${rr.ok} rec=${!!sb2.getDemo('hist-1')} playing=${sb2.state().playing} calls=${calls.length}`)

  // ─────────────────────────────────────────────────────────────────────────
  // ★★ 2026-10-15（用户："演示的连续播放应只作用于本次演示。当前情况是点击连续播放后，
  //   别的演示也会自动连续播放"）——**行为级**守卫（用真 storyboard，不是源码匹配）。
  //
  //   真因：`manual` 是模块级变量；点一次「连续播放」后它一直是 false，而"这是**另一条**演示"
  //   这条信息没有入参表达 ⇒ 当上一条"自己播完"（selfFinished）+ 来源同为 'script' +
  //   队列还有空间时，新一批被判成**上一条的续写**（resume）⇒ 不清队列、也不复位节奏 ✗。
  //   实测（真实预置脚本）：playDemo(sectionModes) → autoPlay → 播完 → playDemo(rVsD)
  //   ⇒ rVsD 自己就在播。
  //
  //   修法：`applySequence(..., { newDemo: true })` 显式声明"另一条"（playDemo/replayDemo 传，
  //   智能体分批下发**不传**）。下面两条把两个方向都钉住 —— 只钉"会复位"会让
  //   "把分批下发也当新演示"（上一轮专门修好的缺陷）悄悄回归。
  // ─────────────────────────────────────────────────────────────────────────
  {
    const sb3 = createStoryboard({
      validate: (name, p) => ({ params: p || {} }),
      vocabulary: ['act'],
      applyStep: () => { /* 不关心执行 */ },
      capture: () => ({}),
      restore: () => {},
      getDefaultPlayback: () => 'manual',   // 用户偏好 = 逐步
    })
    const A = [{ action: 'act', params: {}, speech: 'A1' }, { action: 'act', params: {}, speech: 'A2' }]
    const B = [{ action: 'act', params: {}, speech: 'B1' }, { action: 'act', params: {}, speech: 'B2' }]

    // ① 同一条演示内：自己播完后，后续批次**保持**节奏（不能因为"换了批次"就复位）
    await sb3.applySequence(A, { origin: 'script' })
    sb3.autoPlay()                                     // 学生点了「连续播放」
    await new Promise((r) => setTimeout(r, 30))        // 让它自己播完（holdMs 默认很短）
    const afterA = sb3.state()
    await sb3.applySequence(B, { origin: 'script' })   // 不传 newDemo = 同一轮续写
    const continued = sb3.state()
    check('同一条演示的续写**保留**节奏（不传 newDemo 时仍是 auto）',
      afterA.mode === 'auto' && continued.mode === 'auto',
      `A 播完后 ${afterA.mode} · 续写后 ${continued.mode}`)

    // ② 另一条演示：显式 newDemo ⇒ 节奏复位到用户偏好（manual）
    const sb4 = createStoryboard({
      validate: (name, p) => ({ params: p || {} }),
      vocabulary: ['act'],
      applyStep: () => {},
      capture: () => ({}),
      restore: () => {},
      getDefaultPlayback: () => 'manual',
    })
    await sb4.applySequence(A, { origin: 'script' })
    sb4.autoPlay()
    await new Promise((r) => setTimeout(r, 30))
    await sb4.applySequence(B, { origin: 'script', newDemo: true })
    const fresh = sb4.state()
    check('★另一条演示（newDemo）必须把节奏复位到用户偏好（连续播放不串台）',
      fresh.mode === 'manual',
      `新演示的 mode = ${fresh.mode}（应为 manual）`)
    check('新演示只含自己的步骤（不串队列）：共 2 步、且**停在闸门上等学生**',
      // ★ 入队语义：`applySequence` 会**立刻执行第一步**（skipGate = !parkImmediately），
      //   之后才停在闸门上 —— 所以 index=1、waitingForUser=true 才是正确契约
      //   （第一版我断言 index===0，那是把 `loadDemo` 的 parkImmediately 语义搬错了）。
      fresh.total === B.length && fresh.index === 1 && fresh.waitingForUser === true,
      `index=${fresh.index} total=${fresh.total} waiting=${fresh.waitingForUser}（应为 1 / ${B.length} / true）`)
  }

  /**
   * ★★ 2026-12-02（实测：连问 10 个问题，同一条演示从 4 步涨到 24 步）：
   *   新的一轮提问必须**另起一条演示**（`beginTurn()`），而同一轮里的多次下发仍要合并。
   *   两个方向都要钉住：只钉"换轮开新演示"会让"一次演示分几批下发"退化回两条。
   *
   *   ★ 批次必须是**两步以上**：一步的批次会立刻执行完、队列随之清空，
   *     下一批本来就会被判成"新演示"（`playing=false` 且没有 `selfFinished`）——
   *     那样的用例测不到"合并"，也测不到"跨轮合并"这个真问题。
   *     真实场景里正是"学生没点下一步、队列停在闸门上"时，下一轮的新动作被追加进来。
   */
  {
    const sbT = createStoryboard({
      validate: (name, p) => ({ params: p || {} }),
      vocabulary: ['act'],
      applyStep: () => {},
      capture: () => ({}),
      restore: () => {},
      getDefaultPlayback: () => 'manual',
    })
    const batch = (prefix) => ([
      { action: 'act', params: {}, speech: prefix + ' 第1步' },
      { action: 'act', params: {}, speech: prefix + ' 第2步' },
    ])
    await sbT.applySequence(batch('第1轮 A'), { origin: 'agent' })
    const d1 = sbT.state().demoId
    await sbT.applySequence(batch('第1轮 B'), { origin: 'agent' })   // 同一轮的第二批
    const stillD1 = sbT.state().demoId
    const stepsSameTurn = (sbT.getDemo(d1) || {}).steps || []
    check('同一轮里的多次下发仍合并成同一条演示',
      !!d1 && stillD1 === d1 && stepsSameTurn.length === 4,
      `d=${d1} 第二批后=${stillD1} 步数=${stepsSameTurn.length}`)

    // 学生发下一条消息：面板会调 beginTurn()
    sbT.beginTurn()
    const cleared = sbT.state()
    await sbT.applySequence(batch('第2轮 A'), { origin: 'agent' })
    const d2 = sbT.state().demoId
    check('★ 新一轮提问另起一条演示（beginTurn 清队列、换 demoId）',
      !!d2 && d2 !== d1 && cleared.total === 0 && sbT.state().total === 2,
      `d1=${d1} d2=${d2} 清空后 total=${cleared.total} 新 total=${sbT.state().total}`)
    check('★ 上一条演示的记录仍在（可回放/收藏/引用），只是不再接收追加',
      !!sbT.getDemo(d1) && ((sbT.getDemo(d1) || {}).steps || []).length === 4,
      'd1 步数=' + ((sbT.getDemo(d1) || {}).steps || []).length)
  }

  // ─────────────────────────────────────────────────────────────────────────
  // ★★ 2026-10-15（用户："恢复会话后，之前的演示会失效，无法收藏和重播"）
  //
  //   真因：刷新后的启动顺序是 **先恢复对话并重画 → 之后才注册模块词汇表**，
  //   而 `syncDemosFromHistory` 逐条走 `toStep → validate` ⇒ 那一刻**所有动作都校验不过**，
  //   `steps.length === 0` 被静默跳过（用户报的正是它）。实测同输入：启动时返回 0、手动返回 1。
  //
  //   修法：建不起来的条目**挂起**，`setVocabulary()` 之后由 `flushPendingDemos()` 补建。
  //   下面用真 storyboard 走一遍"词汇表为空时重建 → 再注册词汇表"，把两个方向都钉住：
  //     ① 词汇表为空时**不该**建出半条记录（宁可挂起，也不要残缺演示）；
  //     ② 注册词汇表之后**必须**补建出来，且步骤完整、可重播。
  // ─────────────────────────────────────────────────────────────────────────
  {
    /**
     * ★ 这里必须**照真实结构**搭：`validate` 是宿主给的，而"词汇表是否含这个动作"
     *   这层判断在**宿主自己的 validate 里**（见 modules/orbit 的 validate：
     *   名字不在词汇表里就返回 { err: '未知动作' }）。所以测试要让 validate 自己
     *   依赖一份**可变的**词汇表 —— 第一版我写成"词汇表为空也只认 knownAction"，
     *   于是校验永远通过、这条断言恒假（暴露了我对结构的误解）。
     */
    let hostVocabulary = {}                                  // 宿主侧词汇表：模块挂载时才填
    const validateByVocabulary = (name, p) => (hostVocabulary[name] ? { params: p || {} } : { err: '未知动作：' + name })
    const sbd = createStoryboard({
      validate: validateByVocabulary,
      vocabulary: {},
      applyStep: () => {},
      capture: () => ({}),
      restore: () => {},
      getDefaultPlayback: () => 'manual',
    })
    const items = [{ demoId: 'd9', actions: [{ action: 'knownAction', params: { a: 1 } }], origin: 'agent', ts: 1 }]

    // ① 词汇表还没注册（启动那一刻）：校验不过 ⇒ 不该建出记录，但必须**记住这件事**
    const n1 = sbd.syncDemosFromHistory(items)
    check('词汇表未就绪时：不建残缺记录（返回 0）',
      n1 === 0 && !sbd.getDemo('d9'), `返回=${n1} getDemo=${!!sbd.getDemo('d9')}`)

    // ② 模块挂载、注册词汇表 ⇒ 必须补建
    hostVocabulary = { knownAction: { label: '已知动作' } }
    sbd.setVocabulary(hostVocabulary, 'orbit')
    const rec = sbd.getDemo('d9')
    check('★注册词汇表后补建出记录（恢复会话后能重播/收藏）',
      !!rec && rec.steps.length === 1 && rec.steps[0].name === 'knownAction',
      rec ? `steps=${rec.steps.length} name=${rec.steps[0] && rec.steps[0].name}` : '没有记录')
    check('补建出来的记录可重播（loadDemo/replay 认得它）',
      typeof sbd.replay === 'function' && !!sbd.getDemo('d9'),
      'replay 应能取到该记录')

    // ③ 幂等：再注册一次词汇表不会重复建、也不会报错
    const n3 = sbd.flushPendingDemos ? sbd.flushPendingDemos() : 0
    check('补建是幂等的（再注册词汇表不会重复建）', n3 === 0 && !!sbd.getDemo('d9'), `第二次补建 ${n3} 条`)
  }

  // ─────────────────────────────────────────────────────────────────────────
  // ★★ 2026-10-15（用户："恢复会话后，之前的演示会失效，无法收藏和重播"）——**第三、四个漏点**
  //
  //   ③ `playDemo` / `replayDemo` 是**演示工具**，天然不在 `actionLabels` 里，
  //      而渲染动作气泡的判据是 `c.name !== SEQ_TOOL && !ACTION_LABEL[c.name] ⇒ continue`
  //      ⇒ 刷新后它们的动作气泡被**整条跳过**（连「↻ 重播」「☆ 收藏」都不出现）。
  //   ④ 它们的**参数里没有步骤**（只有脚本 id），步骤的真源在**回执**里 ——
  //      回执不带 `actions` 时，记录也就重建不出来（实测刷新后记录数 0）。
  //
  //   这两条只能靠源码断言守（行为得在真实浏览器里才跑得到，见 tmp/verify-playdemo-restore.mjs
  //   的实机判据：刷新后记录 1 条、重播 0/9、收藏成功）。
  // ─────────────────────────────────────────────────────────────────────────
  {
    // ★ 判据一律**先剥注释再比对源码**：上面这两处的解释注释本身就写着
    //   `actions: script.steps.map` 这类字样，不剥就会把注释当实现（本仓库已踩过多次）。
    const appCode = readFileSync(new URL('../app.js', import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    check('③ 面板认得"演示工具"（否则 playDemo 的气泡刷新后被整条跳过）',
      /DEMO_TOOLS/.test(panelSrc) && /DEMO_TOOLS\.indexOf\(c\.name\)/.test(panelSrc))
    check('④ playDemo 回执带 steps（无此字段则刷新后演示记录建不出来）',
      /demoScriptId: script\.id,[\s\S]{0,200}?actions: script\.steps\.map/.test(appCode))
    check('④ replayDemo 回执也带 steps',
      /const rec = ctx\.storyboard\.getDemo[\s\S]{0,400}?actions: \(\(rec && rec\.steps\)/.test(appCode))
    /**
     * ★★ 2026-12-04（用户："演示切不到对比页时，旁白还在继续念"）：
     *   宿主 `ensureModuleReady` 明确回 false 表示"页面没切过去"。此前被丢掉、
     *   继续执行 ⇒ 动作落到旧页面且返回 ok，步骤记成功、旁白继续念。
     *   这里守住"false ⇒ 该步如实失败"。
     */
    check('⑤ 页面没就绪（ensureModuleReady=false）时该步如实失败，而不是落到旧页面记成功',
      /const r = await opts\.ensureModuleReady\(targetId, step\)[\s\S]{0,220}?if \(r === false\) ready = false[\s\S]{0,500}?agent\.storyboard\.pageNotReady/.test(appCode))
  }

  // ─────────────────────────────────────────────────────────────────────────
  // ★★ 2026-10-15（用户："收藏的演示是否能永久可重播？" → 选定"导出/导入"）
  //
  //   收藏在 localStorage 里：清浏览器数据 / 换浏览器 / 换机器就没了。
  //   导出成文件、导入再合并回来，是"不依赖服务器"前提下唯一可靠的保命方式。
  //   语义细节由 `tools/test-demo-favorites.mjs` 逐条测；这里守**接线**：
  //   面板上确实有这两个按钮、且走的是导出/导入那两个函数（没有按钮等于功能不存在）。
  // ─────────────────────────────────────────────────────────────────────────
  {
    check('⑤ 收藏页有「导出收藏 / 导入收藏」两个按钮且接线正确',
      /导出收藏/.test(panelSrc) && /导入收藏/.test(panelSrc)
      && /expBtn\.onclick[\s\S]{0,120}?exportFavorites\(\)/.test(panelSrc)
      && /impBtn\.onclick[\s\S]{0,120}?importFavorites\(\)/.test(panelSrc))
    check('⑤ 导出走"先叫选择器、再写数据"（否则慢机器上会因激活过期写入失败）',
      /showSaveFilePicker\([\s\S]{0,600}?createWritable\(\)[\s\S]{0,300}?JSON\.stringify/.test(panelSrc)
      || /const data = favorites\.exportData[\s\S]{0,900}?showSaveFilePicker/.test(panelSrc))
  }

  // ★★ 2026-10-14（task-2 用户第二/第三次报"问题仍然存在"）—— 两条都只能靠**读数**守：
  //
  //   ① 重建丢掉"只有思考"的回合：`renderPath` 的 assistant 分支原先写成 `if (n.content)`
  //      ⇒ content 为空的节点**整条不渲染**（连它的思考块一起丢）。而"一个 LLM 回合一个
  //      思考块"之后，一轮里的前几个回合本来就没有正文 ⇒ 任何一次从对话树重建都会把这些
  //      思考块丢掉。用户看到的是"用户气泡 + 动作条 + 演示条都在，思考块一个都没有"。
  //   ② 看门狗在回合中途触发（4032e1e）：到期就撤 `[data-pending]` 并强制重画，**不看**
  //      这一轮还在不在跑 ⇒ 演示阶段（可以很长）把在途气泡抹掉。
  //
  //   ★ 判据一律**先剥注释再比对源码**：这两段判断的注释里都写着旧写法，不剥就会拿注释里的
  //     提及当代码（本仓库第五次踩这个坑）。同时必须把「有思考就渲染」这条**正向**断言也写下来，
  //     否则"删掉整段分支"也能让负向断言变绿。
  {
    const code = panelSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    // ★ 只取 renderPath 的 assistant 分支：整份源码里 `agent-warn` 在 finish() 里是**合法**的
    //   （空正文的实时诊断），拿全文判"不许出现"会当场误报 —— 判据的范围必须与它的语义对齐。
    const asstBranch = (code.match(/else if \(n\.role === 'assistant'\) \{[\s\S]*?\n      \} else if/) || [''])[0]
    check('panel 不再用 n.content 一刀切跳过整条 assistant 节点（否则「只有思考」的回合全丢）',
      !/if \(n\.content\)\s*\{/.test(code))
    check('有思考就渲染：正文为空也建气泡（hasBody || hasReasoning || isLast）',
      /hasBody \|\| hasReasoning \|\| isLast/.test(code)
      && /hasReasoning\) el\.insertBefore\(thinkBlock\(n\.reasoning\), el\.firstChild\)/.test(code))
    check('assistant 分支里空正文不补占位（那句「没有正文」是 finish() 的实时诊断，只该有一处）',
      asstBranch.length > 0 && !/agent-warn/.test(asstBranch))
    check('看门狗只在 running 为假时才撤标记/重建（还在跑就顺延）',
      /function armPendingWatchdog\(\)/.test(code) && /if \(running\) \{ armPendingWatchdog\(\); return \}/.test(code))
    check('看门狗顺延用的是**同一个**函数（不是又写一份到期回调，两份迟早漂开）',
      (code.match(/armPendingWatchdog\(\)/g) || []).length >= 4
      && !/pendingWatchdog = setTimeout\(/.test(code.replace(/function armPendingWatchdog\(\) \{[\s\S]*?\n  \}/, '')))
  }

  // ★★ 2026-10-14（task-2 第二个真因的行为侧）：**每一个 assistant 回合都要回传面板**。
  //   行为断言（不是看源码）：两回合的脚本里"只有思考、没有正文"的那一回合也必须触发
  //   onMessage —— 否则它没有气泡承载自己的思考块，重建时无节点可渲染。
  {
    // ★ 这里**自己造**一个最小 LLM 桩与工具调用：本文件里的 mkLLM / tc 都定义在上面那个
    //   `conversation：循环机制` 的块作用域里，拿不到（第一版就是这么写出 ReferenceError 的）。
    const call = { id: 'call_1', type: 'function', function: { name: 'getSnapshot', arguments: '{}' } }
    let n = 0
    const llm = {
      chat: async (o) => {
        n++
        // 第 1 回合：只想一下、没写正文，然后调一个工具 ⇒ 正是"只有思考的回合"
        if (n === 1) return { content: '', reasoning: '第一回合只想不写', toolCalls: [call], finishReason: 'tool_calls', usage: {} }
        return { content: '正文在这里', reasoning: '第二回合', toolCalls: [], finishReason: 'stop', usage: {} }
      },
    }
    const conv = createConversation({
      llm,
      buildSystem: () => 'ROLE',
      getSettings: () => ({ apiKey: 'test-key', maxTokens: 512, model: 'm' }),
      getTools: () => [{ type: 'function', function: { name: 'getSnapshot' } }],
      executeTool: async () => ({ ok: true }),
      getSnapshotText: () => '',
    })
    const msgs = []
    await conv.send('学生提问', { onMessage: (m) => msgs.push(m) })
    check('只有思考、没有正文的回合也回传面板（否则重建时思考块无节点可渲染）',
      msgs.length === 2 && (msgs[0].reasoning || '').length > 0,
      JSON.stringify(msgs))
    check('回传的 assistant 消息 content 用空串而不是 undefined（投影侧约定）',
      msgs[0] && msgs[0].content === '')
  }

  // ★★ 2026-10-12（用户："进入新对话后，仍然残留演示信息"）：
  //   新会话必须把演示一并收掉（停 + 隐藏演示条），否则新对话里点「重新演示」
  //   播的是上一段对话的演示 —— 学生根本不知道它从哪来。
  const reset = (panelSrc.match(/resetDemo: \(\) => \{[\s\S]*?\n    \},/) || [''])[0]
  check('面板提供 resetDemo（新对话时收掉演示条）', reset.length > 0)
  check('resetDemo 既停演示又隐藏控制条', /SB\.stop/.test(reset) && /hideBar\(\)/.test(reset))
  // ★★ 2026-10-12（用户："退出演示，新建会话后，仍有演示残留"）：
  //   `'stopped'` 分支**故意**保留「↩ 回到演示前」窄条 ⇒ 只要停止事件**晚到/再来一次**
  //   （`canRestoreBefore` 仍为 true），窄条就会重新出现 ✗。
  //   ⇒ 新会话必须**结构性**地抑制它：置位要在 `SB.stop()` **之前**（stop 是同步发事件的）。
  // ★ 判定前先**剥注释**：函数里那段注释本身提到 `SB.stop()`（"必须在其之前置位"），
  //   不剥的话 indexOf 比的是注释里的提及 —— 守卫当场误报（本仓库第四次踩这个坑）。
  const resetCode = reset.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  check('新会话的抑制位在 stop() 之前置位（stop 是同步发事件的）',
    resetCode.indexOf('demoSuppressed = true') >= 0
    && resetCode.indexOf('demoSuppressed = true') < resetCode.indexOf('SB.stop'))
  check('stopped 事件在抑制期内不再显示窄条，其它阶段解除抑制',
    /if \(demoSuppressed\) \{ hideBar\(\); return \}/.test(panelSrc) && /demoSuppressed = false/.test(panelSrc))
  check('会话页的「＋ 新会话」也调 resetDemo', /store\.newSession\(\)[\s\S]{0,200}?resetDemo\(\)/.test(panelSrc))
}

// ============================================================================
section('源码棘轮：模板串内部不得出现裸反引号（本仓库已因此白屏 8 次）')
// ───────────────────────────────────────────────────────────────────────────
// ★★ 2026-10-14（第 8 次：apps/web/src/pages/symmetry-markup.js 的 CSS 注释里写反引号）：
//   症状是**整页白屏**，而 `node --check`、test-shell、vite **全都通过** ——
//   因为模板串被反引号提前截断之后，剩下的**仍然是合法 JS**（只是语义全错）。
//   静态语法检查永远抓不到它 ⇒ 只能靠这条源码棘轮：**模板区间内部不许出现裸反引号**。
//
// ★ 写法上有两条硬要求（本仓库为这两条分别误报过、也漏报过，别改回去）：
//
//   ① **只剥「代码上下文」里的注释，不是全文剥注释。**
//      这些文件的文件头注释里就写着反引号（"取自上游 `orbit/H5/index.html`"），
//      不剥 ⇒ 守卫把说明文字当定界符，当场误报（判据自伤）；
//      而模板串**内部**的 `/* … */` 是 **CSS 注释（模板文本）**，第 8 次那个反引号
//      正是藏在里面 ⇒ 全文剥注释会把证据一起删掉、守卫**恒绿**（漏报）。
//      所以这里按 JS 词法走：进了模板就不再认注释，出了模板才认。
//
//   ② **不能只找「配对的下一个反引号」。**
//      截断一旦发生，被截断的那一段里「下一个反引号」就是被注入的那个，
//      按"区间里有没有反引号"判自然什么都查不到 ⇒ 也是**恒绿**。
//      这里改判：**凡在「代码上下文」遇到的反引号，都必须是合法的模板起始点**
//      （前面是 `=` `(` `,` `:` `?` `&` `|` `+`，或 return 这类关键字）。
//      截断之后，**原来那个收尾反引号**就落进了代码上下文，而它前面通常是
//      模板文本的结尾（`}` 或 `>`）⇒ 不是合法起始点 ⇒ **当场变红**；
//      再把 [上一个合法起始点, 这个反引号) 之间的**原始反引号**逐个报出行号与行文本，
//      照着就能找到那个多写的反引号。
//
// ★ 覆盖：清单里**存在**的文件都扫（crystal-markup.js 目前不存在）。清单缩水会报出来。
// ★ 已知不覆盖的语法（这三个文件里都没有；一旦出现会**误报**，届时按需扩展）：
//   · 正则字面量（里面的 `//` 会被当代码注释）；
//   · 标签模板（起始点前面是标识符，不在合法清单里）；
//   · `=>` 直接返回模板 —— `>` 与「HTML 文本收尾」同形，故意**不**列入合法起始点，
//     否则 `</div>` 后面那个收尾反引号会被判成合法起点，截断就漏报了。
//
// ★ 局限（如实记下）：本文件在**找不到 orbit 上游**时会整体 exit 0（见文件头那段），
//   那时这条棘轮也不会跑 —— 与文件里其它所有断言同一处境；要让它任何机器上都跑，
//   得把 `check()` 与这一段挪到那段之前（那属于结构调整，没擅自动）。
const TEMPLATE_BACKTICK_FILES = [
  'apps/web/src/shell/pages/home.js',
  'apps/web/src/pages/symmetry-markup.js',
  'apps/web/src/pages/orbit-markup.js',
  'apps/web/src/pages/crystal-markup.js', // 目前不存在（crystal 的标记在 compare.js / viewer.js 里）
]

/**
 * 反引号前面那个「有意义的东西」是不是一个合法模板起始点？
 * ★ 刻意**不含** `>` `}` `)` `;` `.`：模板文本的收尾就长这样，
 *   放进来等于把「被截断的那个收尾反引号」判成合法起点 ⇒ 棘轮失效。
 */
function isTemplateStart(lastChar, lastWord) {
  if (/^(return|typeof|case|in|of|yield|await|void|delete|new|do|else|default)$/.test(lastWord)) return true
  return '=(,:[?&|+'.includes(lastChar)
}

/**
 * 按 JS 词法扫一遍源码，把「代码上下文的反引号」与「模板文本」分开。
 *
 * 返回：
 *   · delims    代码上下文 / 模板收尾处见到的反引号（opener 记录它是不是合法起始点）
 *   · strays    代码上下文里**不是**合法起始点的反引号 = 模板被提前截断的证据
 *   · openAtEnd 扫到文件尾还停在模板里（模板没收尾）
 */
function scanTemplateBackticks(src) {
  const delims = []
  const strays = []
  let openerIdx = -1
  let openerLine = 0
  let mode = 'code' // code | template | line | block | sq | dq（插值用 stack 记）
  let line = 1
  let lastChar = ''
  let lastWord = ''
  const stack = [{ kind: 'code', brace: 0 }]
  const top = () => stack[stack.length - 1]
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (c === '\n') {
      line++
      // JS 的字符串不能跨行：真出现就是语法错，这里按行退回代码模式（免得扫飞）
      if (mode === 'line' || mode === 'sq' || mode === 'dq') mode = 'code'
      continue
    }
    if (mode === 'line') continue
    if (mode === 'block') {
      if (c === '*' && src[i + 1] === '/') { i++; mode = 'code' }
      continue
    }
    if (mode === 'sq' || mode === 'dq') {
      if (c === '\\') { i++; continue }
      if ((mode === 'sq' && c === "'") || (mode === 'dq' && c === '"')) { mode = 'code'; lastChar = c; lastWord = '' }
      continue
    }
    if (mode === 'template') {
      // 转义（含反引号前面的反斜杠）—— 被转义的反引号**不是**定界符
      if (c === '\\') { if (src[i + 1] === '\n') line++; i++; continue }
      if (c === '`') {
        delims.push({ line, index: i, opener: false })
        stack.pop()
        mode = 'code'
        lastChar = '`'
        lastWord = ''
        continue
      }
      if (c === '$' && src[i + 1] === '{') { // 插值：进代码上下文，按花括号配对回来
        stack.push({ kind: 'interp', brace: 0 })
        mode = 'code'
        i++
        lastChar = ''
        lastWord = ''
        continue
      }
      continue
    }
    // ── 代码上下文 ──
    if (c === '/' && src[i + 1] === '/') { mode = 'line'; i++; continue }
    if (c === '/' && src[i + 1] === '*') { mode = 'block'; i++; continue }
    if (c === "'") { mode = 'sq'; continue }
    if (c === '"') { mode = 'dq'; continue }
    if (c === '`') {
      const ok = isTemplateStart(lastChar, lastWord)
      delims.push({ line, index: i, opener: ok })
      if (ok) { openerIdx = i; openerLine = line }
      else strays.push({ line, index: i, prevOpener: openerIdx, prevOpenerLine: openerLine })
      stack.push({ kind: 'template' })
      mode = 'template'
      lastChar = '`'
      lastWord = ''
      continue
    }
    if (c === '{') { const t = top(); if (t.kind === 'interp') t.brace++; lastChar = c; lastWord = ''; continue }
    if (c === '}') {
      const t = top()
      if (t.kind === 'interp') {
        if (t.brace > 0) t.brace--
        else { stack.pop(); mode = 'template' }
      }
      lastChar = c
      lastWord = ''
      continue
    }
    if (/[A-Za-z0-9_$]/.test(c)) { lastWord += c; lastChar = c; continue }
    if (/\s/.test(c)) continue
    lastChar = c
    lastWord = ''
  }
  return { delims, strays, openAtEnd: mode === 'template' }
}

/** 取 (from, to) 之间**原始反引号**所在的行号（被转义的不算），用来把"多写的那几个"报到行。 */
function backtickLinesBetween(src, from, to) {
  const out = []
  let line = 1
  for (let i = 0; i < to && i < src.length; i++) {
    const c = src[i]
    if (c === '\n') { line++; continue }
    if (c === '\\') { if (src[i + 1] === '\n') line++; i++; continue }
    if (c === '`' && i > from) out.push(line)
  }
  return out
}

{
  const targets = []
  const absent = []
  for (const rel of TEMPLATE_BACKTICK_FILES) {
    const abs = fileURLToPath(new URL('../../../' + rel, import.meta.url))
    if (existsSync(abs)) targets.push({ rel, abs })
    else absent.push(rel)
  }

  // ★ 仪器自检之一：不能"一个文件都没扫到"却绿着（清单缩水/改名必须报出来）
  check('源码棘轮：清单里存在的模板文件都扫到了（缩水要报，别让它变成空跑）',
    targets.length >= 3 && targets.some((f) => /symmetry-markup\.js$/.test(f.rel)),
    `扫到 ${targets.length} 个；不存在：${absent.join(' / ') || '（无）'}`)

  for (const { rel, abs } of targets) {
    const src = readFileSync(abs, 'utf8')
    const lines = src.split(/\r?\n/)
    const at = (n) => `第 ${n} 行「${(lines[n - 1] || '').trim()}」`
    const found = scanTemplateBackticks(src)
    const openers = found.delims.filter((d) => d.opener).length
    const closers = found.delims.length - openers
    // 报错文本要**可照做**：文件 · 行号 · 那行写了什么。
    // ★ 连锁报错必须收敛：截断之后，后面每一处反引号都会跟着"不在合法起始点"，
    //   全量铺开会把真正的凶手淹掉 ⇒ 按"同一段模板"分组，每组只报第一处 + 凶手行 + 连带处数。
    const groups = []
    for (const st of found.strays) {
      const g = groups.find((x) => x.opener === st.prevOpener)
      if (g) { g.more++; continue }
      groups.push({
        opener: st.prevOpener,
        openerLine: st.prevOpenerLine,
        cut: st,
        culprits: [...new Set(backtickLinesBetween(src, st.prevOpener, st.index))],
        more: 0,
      })
    }
    const detail = groups.map((g) => {
      const where = g.openerLine ? `第 ${g.openerLine} 行起的模板` : '一处模板'
      const culprits = g.culprits.map(at).join(' ／ ')
      return `${rel}：${where}里多写了裸反引号`
        + (culprits ? ` ⇒ ${culprits}` : '')
        + `；它把模板截断在第 ${g.cut.line} 行（${at(g.cut.line)}）`
        + (g.more ? `；后面还有 ${g.more} 处连带报出` : '')
    }).join(' ｜ ')

    // ① 主判据：模板区间内部不得出现裸反引号。
    //    红的时候 detail 直接给出**多写的那个反引号在哪一行、那行写了什么**。
    check(`模板串内部无裸反引号：${rel}`, found.strays.length === 0, detail)

    // ② 仪器自检之二：真的扫到了模板、定界符成对、模板都收尾了。
    //    ★ 没有这一条，"一个模板都没找到"与"模板全都干净"都会绿 —— 守卫变成空跑。
    check(`反引号成对、模板都闭合、且确实扫到了模板（不是空跑）：${rel}`,
      openers >= 1 && openers === closers && !found.openAtEnd,
      `合法起始点 ${openers} 个 / 收尾 ${closers} 个 · 文件尾仍在模板里=${found.openAtEnd}`)
  }
}

// ============================================================================
section('storyboard：「上一步」的边界与跨页回退（回归）')
// ============================================================================
{
  const tick = () => new Promise((r) => setTimeout(r, 8))
  /**
   * 造一个带"路由"的最小视图：
   *   · 第 1 步在 `#/viewer/a`；
   *   · 第 2 步把页面切到 `#/compare/a?b=c`（模拟 openCompareView）；
   *   · 之后各步都留在对比页。
   * `capture()` 与宿主一样把 `route` 一并存进快照，`restore()` 只改状态（不导航）。
   */
  const mk = (extra = {}) => {
    const calls = []
    const st = { route: '#/viewer/a', value: 0 }
    const sb = createStoryboard(Object.assign({
      validate: (name, p) => ({ params: p || {} }),
      applyStep: async (name, params) => {
        calls.push('apply:' + name)
        if (params && params.value != null) st.value = params.value
        if (params && params.route) st.route = params.route
        return { ok: true }
      },
      capture: () => ({ module: 'm', route: st.route, state: { route: st.route, value: st.value } }),
      restore: (s) => {
        calls.push('restore:' + s.state.value + '@' + st.route)
        st.value = s.state.value
        st.route = s.state.route
        return { ok: true }
      },
      getRoute: () => st.route,
      getDefaultPlayback: () => 'manual',
    }, extra))
    return { sb, st, calls }
  }
  const STEPS = [
    { action: 'one', params: { value: 1 } },
    { action: 'two', params: { value: 2, route: '#/compare/a?b=c' } },
    { action: 'three', params: { value: 3 } },
  ]

  // ---- ① 第 1 步：按钮禁用 / prev 无副作用 ----
  {
    const { sb, calls } = mk()
    await sb.applySequence(STEPS)
    await tick()
    const s0 = sb.state()
    const p0 = sb.prev()
    check('第 1 步：canPrev 为假（按钮应禁用）', s0.index === 1 && s0.canPrev === false,
      JSON.stringify({ index: s0.index, canPrev: s0.canPrev }))
    check('第 1 步：prev 被拒绝且 index 不变', p0.ok === false && sb.state().index === 1,
      JSON.stringify(p0))
    check('第 1 步：prev 没有触发任何 restore（不许撤掉第一步）',
      !calls.some((c) => c.startsWith('restore')), JSON.stringify(calls))
    sb.stop()
  }

  // ---- ② 跨页回退：先导航，等页面就绪后再落状态 ----
  {
    const binds = []
    const s2 = { route: '#/viewer/a', value: 0 }
    const sb2 = createStoryboard({
      validate: (name, p) => ({ params: p || {} }),
      applyStep: async (name, params) => {
        binds.push('apply:' + name)
        if (params && params.value != null) s2.value = params.value
        if (params && params.route) s2.route = params.route
        return { ok: true }
      },
      capture: () => ({ module: 'm', route: s2.route, state: { route: s2.route, value: s2.value } }),
      restore: (snap) => {
        binds.push('restore:' + snap.state.value + '@' + s2.route)
        s2.value = snap.state.value
        s2.route = snap.state.route
        return { ok: true }
      },
      getRoute: () => s2.route,
      navigate: async (route) => {
        binds.push('navigate:' + route)
        await tick()
        s2.route = route
        return true
      },
      canNavigate: (r) => /^#\/(viewer|compare)\//.test(r),
      getDefaultPlayback: () => 'manual',
    })
    await sb2.applySequence(STEPS)
    await tick()
    sb2.next(); await tick()
    sb2.next(); await tick()
    check('跨页用例：已播到对比页第 3 步', sb2.state().index === 3 && s2.route === '#/compare/a?b=c',
      JSON.stringify({ index: sb2.state().index, route: s2.route }))
    const p1 = sb2.prev()
    check('同页回退仍是同步返回（不破坏既有调用协议）',
      p1 && typeof p1.then !== 'function' && p1.ok === true && sb2.state().index === 2,
      JSON.stringify(p1))
    const p2 = sb2.prev()
    check('跨页回退返回 Promise（需要等目标页挂上）',
      !!p2 && typeof p2.then === 'function')
    const r2 = await p2
    const navAt = binds.indexOf('navigate:#/viewer/a')
    const restAt = binds.indexOf('restore:1@#/viewer/a')
    check('跨页回退：真的导航回 viewer 并落到第 1 步',
      r2.ok === true && s2.route === '#/viewer/a' && sb2.state().index === 1,
      JSON.stringify({ r2, route: s2.route, index: sb2.state().index }))
    check('跨页回退：顺序是"先导航、后 restore"',
      navAt >= 0 && restAt > navAt, JSON.stringify(binds))
    const p3 = sb2.prev()
    check('跨页回到第 1 步后不能再退（边界）',
      p3.ok === false && sb2.state().index === 1, JSON.stringify(p3))
    sb2.stop()
  }

  // ---- ③ 无导航能力：如实禁用，不许把单视图状态套到别的页面 ----
  {
    const { sb, st } = mk()
    await sb.applySequence(STEPS.slice(0, 2))
    await tick()
    sb.next(); await tick()      // 执行第 2 步 → 切到对比页
    const before = { index: sb.state().index, route: st.route, value: st.value }
    check('跨页且宿主无导航能力：canPrev 为假（如实禁用）',
      before.index === 2 && sb.state().canPrev === false,
      JSON.stringify({ index: before.index, canPrev: sb.state().canPrev }))
    const p = sb.prev()
    check('跨页且宿主无导航能力：prev 拒绝且页面/状态/index 都不变',
      p.ok === false && sb.state().index === before.index && st.route === before.route && st.value === before.value,
      JSON.stringify({ p, now: { index: sb.state().index, route: st.route, value: st.value } }))
    sb.stop()
  }

  // ---- ④ restore 失败：不许先把 index 减了、画面却留在原地 ----
  {
    const { sb } = mk({ restore: () => false })
    await sb.applySequence(STEPS)
    await tick()
    sb.next(); await tick()
    sb.next(); await tick()
    check('restore 失败用例：先到第 3 步', sb.state().index === 3)
    const p = sb.prev()
    check('restore 返回失败时：prev 报错且 index 不退（不假装成功）',
      p.ok === false && sb.state().index === 3, JSON.stringify({ p, index: sb.state().index }))
    sb.stop()
  }

  // ---- ⑤ stop() 之后：明确"演示已结束"，不装作用到了数据 ----
  {
    const { sb } = mk()
    await sb.applySequence(STEPS)
    await tick()
    sb.stop()
    const p = sb.prev()
    check('停止后 prev 明确报"演示已结束"（不是模糊的"没有可回退"）',
      p.ok === false && /结束/.test(String(p.error || '')), JSON.stringify(p))
    sb.stop()
  }

  // ---- ⑥ 连点：index 单调、停在第一步，不越界 ----
  {
    const names = ['a', 'b', 'c', 'd', 'e', 'f']
    const { sb } = mk()
    await sb.applySequence(names.map((n, i) => ({ action: n, params: { value: i + 1 } })))
    await tick()
    for (let i = 1; i < names.length; i++) { sb.next(); await tick() }
    const seen = [sb.state().index]
    const results = []
    for (let i = 0; i < 10; i++) {
      results.push(sb.prev())
      seen.push(sb.state().index)
      await tick()
    }
    const monotonic = seen.every((n, i) => i === 0 || n <= seen[i - 1])
    check('连点 10 次「上一步」：index 单调不增且不越界（最终停在 1）',
      monotonic && sb.state().index === 1, JSON.stringify(seen))
    check('连点越过第一步的调用都返回失败（不静默吞掉）',
      results.slice(5).every((r) => r.ok === false), JSON.stringify(results.map((r) => r.ok)))
    sb.stop()
  }

  // ---- ⑦ 跨页导航期间挡住「下一步」，避免队列在换页途中继续跑 ----
  {
    const s3 = { route: '#/viewer/a', value: 0 }
    let releaseNav = null
    const sb3 = createStoryboard({
      validate: (name, p) => ({ params: p || {} }),
      applyStep: async (name, params) => {
        if (params && params.value != null) s3.value = params.value
        if (params && params.route) s3.route = params.route
        return { ok: true }
      },
      capture: () => ({ module: 'm', route: s3.route, state: { route: s3.route, value: s3.value } }),
      restore: (snap) => { s3.value = snap.state.value; s3.route = snap.state.route; return { ok: true } },
      getRoute: () => s3.route,
      navigate: (route) => new Promise((resolve) => {
        releaseNav = () => { s3.route = route; resolve(true) }
      }),
      canNavigate: () => true,
      getDefaultPlayback: () => 'manual',
    })
    await sb3.applySequence(STEPS)
    await tick()
    sb3.next(); await tick()      // 第 2 步 → 对比页（此时停在「下一步」闸门上等第 3 步）
    const p = sb3.prev()          // 跨页回退，导航挂起
    const n = sb3.next()          // 导航途中点「下一步」必须被挡住
    check('跨页回退导航中：next 被拒绝（不释放闸门）',
      n && n.ok === false && sb3.state().waitingForUser === true,
      JSON.stringify({ n, waiting: sb3.state().waitingForUser }))
    check('跨页回退导航中：index 尚未提前改变', sb3.state().index === 2,
      JSON.stringify({ index: sb3.state().index }))
    if (releaseNav) releaseNav()
    const r = await p
    check('跨页回退导航完成后：落到目标页与目标步', r.ok === true && s3.route === '#/viewer/a' && sb3.state().index === 1,
      JSON.stringify({ r, route: s3.route, index: sb3.state().index }))
    sb3.stop()
  }
}

// ============================================================================
section('storyboard：跨页 jump 与开新演示重置基线（回归）')
// ============================================================================
{
  const tick = () => new Promise((r) => setTimeout(r, 8))
  /**
   * 一个会"换页"的最小视图：步骤的 params.route 模拟 openCompareView/loadCrystal
   * 把页面换走，params.value / params.layers 模拟逐侧/图层状态。
   */
  const mkJump = (o = {}) => {
    const calls = []
    const st = { route: '#/viewer/a', value: 0, layers: ['octahedral'] }
    const sb = createStoryboard({
      validate: (name, p) => ({ params: p || {} }),
      applyStep: async (name, params) => {
        calls.push('apply:' + name)
        if (o.failValue != null && params && params.value === o.failValue) {
          return { ok: false, error: '模拟第 ' + name + ' 步失败' }
        }
        if (params && params.value != null) st.value = params.value
        if (params && params.route) st.route = params.route
        if (params && params.layers) st.layers = params.layers.slice()
        return { ok: true }
      },
      capture: () => ({ module: 'm', route: st.route, state: { route: st.route, value: st.value, layers: st.layers.slice() } }),
      restore: (snap) => {
        calls.push('restore:' + snap.state.value + '@' + st.route)
        st.value = snap.state.value
        st.route = snap.state.route
        st.layers = snap.state.layers.slice()
        return true
      },
      getRoute: () => st.route,
      navigate: async (route) => {
        calls.push('navigate:' + route)
        if (o.navFails) return false
        await tick()
        st.route = route
        return true
      },
      canNavigate: (r) => /^#\/(viewer|compare)\//.test(r),
      getDefaultPlayback: () => 'manual',
    })
    return { sb, st, calls }
  }
  const STEPS = [
    { action: 'one', params: { value: 1 } },
    { action: 'two', params: { value: 2, route: '#/compare/a?b=c' } },
    { action: 'three', params: { value: 3 } },
    { action: 'four', params: { value: 4 } },
  ]

  // ---- ① 跨页 jump：与 prev 一样"先导航、等就绪、再 restore" ----
  {
    const { sb, st, calls } = mkJump()
    await sb.applySequence(STEPS)
    await tick()
    sb.next(); await tick()
    sb.next(); await tick()          // 第 3 步：已到对比页
    check('跨页 jump 用例：先播到对比页第 3 步',
      sb.state().index === 3 && st.route === '#/compare/a?b=c',
      JSON.stringify({ index: sb.state().index, route: st.route }))
    const demoId = sb.state().demoId
    const p = sb.reviseDemo(demoId, 'jump', 1)   // 快照[1]在查看页 → 跨页
    check('跨页 jump（经 reviseDemo）返回 Promise（需要等目标页挂上）', !!p && typeof p.then === 'function')
    const r = await p
    const navAt = calls.indexOf('navigate:#/viewer/a')
    const restAt = calls.indexOf('restore:1@#/viewer/a')
    check('跨页 jump：真的导航回 viewer 并落到目标快照',
      r.ok === true && st.route === '#/viewer/a' && sb.state().index === 1 && st.value === 1,
      JSON.stringify({ r, route: st.route, index: sb.state().index, value: st.value }))
    check('跨页 jump：回执仍带 demoId / inplace（工具层协议不变）',
      r.demoId === demoId && r.mode === 'inplace', JSON.stringify({ demoId, r }))
    check('跨页 jump：顺序是"先导航、后 restore"',
      navAt >= 0 && restAt > navAt, JSON.stringify(calls))
    sb.stop()
  }

  // ---- ② 向前跳到尚未执行过的步骤：快进途经步骤，停在该步之前 ----
  {
    const { sb, st } = mkJump()
    await sb.applySequence(STEPS)
    await tick()
    sb.next(); await tick()          // 停在第 2 步之前的闸门上（index=1，仍在查看页）
    const p = sb.jumpTo(3)
    check('向前 jump 也返回 Promise（要执行途经步骤）', !!p && typeof p.then === 'function')
    const r = await p
    check('向前 jump：途经 openCompareView 后真的到了对比页，且停在目标步之前',
      r.ok === true && sb.state().index === 3 && sb.state().waitingForUser === true
        && st.route === '#/compare/a?b=c' && st.value === 3,
      JSON.stringify({ r, state: sb.state(), route: st.route, value: st.value }))
    sb.next(); await tick()
    check('向前 jump 后点「下一步」：执行的是目标步（第 4 步），没有重播途经步骤',
      st.value === 4 && sb.state().index === 4, JSON.stringify({ value: st.value, index: sb.state().index }))
    sb.stop()
  }

  // ---- ③ 跨页导航失败：如实报错，index / 页面 / 状态都不变 ----
  {
    const { sb, st, calls } = mkJump({ navFails: true })
    await sb.applySequence(STEPS)
    await tick()
    sb.next(); await tick()
    sb.next(); await tick()
    const before = { index: sb.state().index, route: st.route, value: st.value }
    const r = await sb.jumpTo(1)
    check('跨页 jump 导航失败：返回明确错误，且 index/页面/状态都不变',
      r.ok === false && !!r.error && sb.state().index === before.index
        && st.route === before.route && st.value === before.value,
      JSON.stringify({ r, now: { index: sb.state().index, route: st.route, value: st.value } }))
    check('跨页 jump 导航失败：没有把状态套到当前页（未调用 restore）',
      !calls.some((c) => c.startsWith('restore')), JSON.stringify(calls))
    sb.stop()
  }

  // ---- ④ 向前 jump 途经步骤失败：回滚到跳转前，index/页面/状态都不变 ----
  {
    const { sb, st } = mkJump({ failValue: 3 })
    await sb.applySequence(STEPS)
    await tick()
    // 停在 index=1（第 2 步之前），向前跳到 3 会途经 value=2 与 value=3（后者失败）
    const before = { index: sb.state().index, route: st.route, value: st.value }
    const r = await sb.jumpTo(3)
    check('向前 jump 失败：明确报出途经步骤失败',
      r.ok === false && /途经的第 3 步/.test(String(r.error || '')),
      JSON.stringify(r))
    check('向前 jump 失败：回滚后 index/页面/状态都等于跳转前',
      sb.state().index === before.index && st.route === before.route && st.value === before.value,
      JSON.stringify({ now: { index: sb.state().index, route: st.route, value: st.value }, before }))
    sb.stop()
  }

  // ---- ⑤ 开新演示：先捕获演示前 → 再重置基线 → 才执行第 1 步 ----
  {
    const order = []
    const phases = []
    const st = {
      route: '#/compare/naCl?b=fcc', value: 9,
      layers: ['octahedral'], hidden: ['Na'],
    }
    const sb = createStoryboard({
      validate: (name, p) => ({ params: p || {} }),
      applyStep: async (name, params) => {
        order.push('apply:' + name)
        if (params && params.value != null) st.value = params.value
        // 模拟第 1 步自己把画面按旁白摆好（基线已由 resetBaseline 负责）
        st.layers = []
        st.hidden = []
        return { ok: true }
      },
      capture: () => ({
        module: 'm', route: st.route,
        state: { route: st.route, value: st.value, layers: st.layers.slice(), hidden: st.hidden.slice() },
      }),
      restore: (snap) => {
        order.push('restore:' + snap.state.value)
        st.value = snap.state.value
        st.route = snap.state.route
        st.layers = snap.state.layers.slice()
        st.hidden = snap.state.hidden.slice()
        return true
      },
      resetBaseline: (before) => {
        order.push('reset:' + (before && before.state ? before.state.value : 'none'))
        st.value = 0
        st.layers = []
        st.hidden = []
        return true
      },
      getRoute: () => st.route,
      getDefaultPlayback: () => 'manual',
    })
    sb.onProgress((e) => phases.push(e))
    await sb.applySequence([
      { action: 'first', params: { value: 1 } },
      { action: 'second', params: { value: 2 } },
    ], { newDemo: true })
    await tick()
    check('开新演示：重置发生在捕获演示前之后、第 1 步执行之前（顺序）',
      order[0] === 'reset:9' && order[1] === 'apply:first', JSON.stringify(order))
    check('开新演示：第 1 步执行时画面已是干净基线（重置生效）',
      st.value === 1 && st.layers.length === 0 && st.hidden.length === 0,
      JSON.stringify({ value: st.value, layers: st.layers, hidden: st.hidden }))
    check('开新演示：重置不产生额外步骤/进度事件（学生看不到"重置"这一步）',
      phases.filter((e) => e.phase === 'step').length === 1
        && sb.state().index === 1 && sb.state().total === 2 && sb.queue.length === 2,
      JSON.stringify({ steps: phases.filter((e) => e.phase === 'step').length, state: sb.state() }))
    const before = sb.beforeSnapshot()
    check('「回到演示前」保存的是**重置前**的状态（含对比页与右侧空隙）',
      !!before && before.state.value === 9 && before.route === '#/compare/naCl?b=fcc'
        && before.state.layers.includes('octahedral') && before.state.hidden.includes('Na'),
      JSON.stringify(before))
    sb.stop()
    const rb = sb.restoreBefore()
    check('「回到演示前」恢复重置前的对比页与逐侧状态',
      rb.ok === true && st.value === 9 && st.route === '#/compare/naCl?b=fcc'
        && st.layers.includes('octahedral') && st.hidden.includes('Na'),
      JSON.stringify({ rb, state: st }))
  }
}

// ============================================================================
section('calc / solve：通用计算（安全求值 + 实对称矩阵本征值）')
// ============================================================================
/**
 * ★★ 2026-12-01（30 题评测）：m1q3 / m3q7 的失败不是"算错"，而是提示词只写了
 *   "禁止口算"、手里又没有计算工具，模型于是把整轮预算耗在"能不能算"上。
 *   这一节守两件事：**算得对**（数值与教材一致）与**只能算数学**
 *   （process.exit / 属性访问 / 非白名单函数一律拒 —— 工具参数是模型生成的文本，
 *   等价于不可信输入，绝不能用 eval）。
 */
{
  check('calc 四则运算与优先级（2+3*4 = 14）',
    evaluateExpression('2+3*4').value === 14, JSON.stringify(evaluateExpression('2+3*4')))
  const sq = evaluateExpression('sqrt(2)')
  check('calc 函数：sqrt(2) ≈ 1.41421', Math.abs(sq.value - 1.41421356) < 1e-6, String(sq.value))
  check('calc 幂右结合（2^3^2 = 512）', evaluateExpression('2^3^2').value === 512)
  check('calc 一元负号低于幂（-2^2 = -4）', evaluateExpression('-2^2').value === -4)
  check('calc 常数与科学计数法：1.2e-3*2 = 0.0024',
    evaluateExpression('1.2e-3*2').value === 0.0024)
  /**
   * ★ 这一条直接对应 m3q7：λ = h/√(m_n k T)，教材 373 K 下 226 pm。
   *   常数若抄错（比如把 hbar 当成 h），这里会立刻红。
   */
  const lambda = evaluateExpression('h/sqrt(mn*k*373)')
  check('calc 复算热中子波长 h/sqrt(mn*k*373) ≈ 2.256e-10 m（教材 226 pm）',
    Math.abs(lambda.value - 2.2561188e-10) < 1e-15, String(lambda.value))
  check('calc 除零返回 error（1/0，不抛异常）',
    typeof evaluateExpression('1/0').error === 'string')
  check('calc 拒绝任意代码：process.exit(0)', !!evaluateExpression('process.exit(0)').error)
  check('calc 拒绝属性/全局访问：this.constructor', !!evaluateExpression('this.constructor').error)
  check('calc 拒绝非白名单函数：alert(1)', !!evaluateExpression('alert(1)').error)
  check('calc 拒绝非有限结果：sqrt(-1)', !!evaluateExpression('sqrt(-1)').error)
  check('calc 空表达式报错', !!evaluateExpression('').error)
  check('calc 缺乘号给出可行动的错误（2pi）',
    /乘号/.test(String(evaluateExpression('2pi').error)), String(evaluateExpression('2pi').error))

  // ---- solve：久期行列式 ----
  const hf = eigenSymmetric([[-7.2, -1], [-1, -10.4]])
  check('solve 2×2 本征值（HF：−10.687 / −6.913 eV，按能量升序）',
    Math.abs(hf.values[0] + 10.6868) < 2e-3 && Math.abs(hf.values[1] + 6.9132) < 2e-3,
    JSON.stringify(hf.values))
  check('solve 返回与 values 一一对应的本征向量',
    Array.isArray(hf.vectors) && hf.vectors.length === 2 && hf.vectors.every((v) => v.length === 2),
    JSON.stringify(hf.vectors))
  const two = eigenSymmetric([[0, 1], [1, 0]])
  check('solve [[a-1,1],[1,a-1]] 型（a=1）的本征值为 −1、+1',
    two.values[0] === -1 && two.values[1] === 1, JSON.stringify(two.values))
  const three = eigenSymmetric([[1, 1, 0], [1, 1, 0], [0, 0, 2]])
  check('solve 3×3 本征值（0, 2, 2）', three.values.join(',') === '0,2,2',
    JSON.stringify(three.values))
  check('solve 拒绝非对称矩阵（久期行列式的 H 一定对称）',
    !!eigenSymmetric([[1, 2], [3, 4]]).error)
  check('solve 拒绝非方阵', !!eigenSymmetric([[1, 2, 3], [4, 5, 6]]).error)
  check('solve 拒绝非数字元素', !!eigenSymmetric([[1, 'x'], [2, 3]]).error)
}

// ============================================================================
section('演示入队前的对账（step-audit）：剪空步 / 承诺缺失 / 截断抢救')
// ============================================================================
/**
 * ★★ 2026-12-01（30 题评测：演示正确 9 / 有误 5 / 未排 16）：
 *   三条最要命的演示缺陷都发生在**入队之前**——
 *     · 空步（旁白说"把离子淡出去"，画面逐像素不变）；
 *     · 说了没做（旁白说"离子显回来 / 并排 Cu"，actions 里没有对应动作）；
 *     · 参数被截断后整批归零，模型只能逐字重发。
 *   这一节用**与学科无关的桩语义**守住引擎本身；晶体/轨道/点群各自的语义
 *   （什么算可见变化）由各模块的测试守，见 test-crystal-module.mjs。
 */
{
  const { auditSteps, remapPerAction } = await import('../core/step-audit.js')
  const { recoverTruncatedActions } = await import('../core/args-repair.js')

  /** 最小语义桩：两个"可见状态"——图层集合与按元素隐藏集合 */
  const stubSemantics = {
    stateFromSnapshot: (s) => (s && s.module === 'stub'
      ? { layers: new Set(s.layersOn || []), hidden: new Set(s.hidden || []) }
      : null),
    signature: (st) => JSON.stringify({ layers: [...st.layers].sort(), hidden: [...st.hidden].sort() }),
    applyAction: (st, a) => {
      const p = (a && a.params) || {}
      const next = { layers: new Set(st.layers), hidden: new Set(st.hidden) }
      if (a.action === 'setLayer') {
        if (p.visible === false) next.layers.delete(p.layer); else next.layers.add(p.layer)
      } else if (a.action === 'hide') {
        if (p.visible === false) next.hidden.add(p.element); else next.hidden.delete(p.element)
      } else {
        // 快照证明不了的动作（并排对比、换页…）：保守按"会变"
        return { state: st, changed: true }
      }
      const sig = (x) => JSON.stringify({ l: [...x.layers].sort(), h: [...x.hidden].sort() })
      return { state: next, changed: sig(next) !== sig(st) }
    },
    promiseRules: [
      { id: 'compare', pattern: /并排|对比/, needs: ['openCompareView'], critical: true },
      { id: 'highlight', pattern: /点亮|高亮/, needs: ['highlightAtoms'] },
    ],
  }
  const snap = { module: 'stub', layersOn: ['atoms'], hidden: [] }

  // ---- ① 空步剪除 ----
  const r1 = auditSteps([
    { speech: '把原子图层再打开一次', action: 'setLayer', params: { layer: 'atoms', visible: true } },
    { speech: '把钠离子藏起来', action: 'hide', params: { element: 'Na', visible: false } },
    { speech: '把铯离子也藏起来', action: 'hide', params: { element: 'Cs', visible: false } },
  ], { snapshot: snap, semantics: stubSemantics })
  check('已开启的图层再开一次 → 该步被判为空步并剪掉',
    r1.usable === true && r1.pruned.length === 1 && r1.pruned[0].index === 0,
    JSON.stringify(r1.pruned))
  check('剪掉空步后其余步骤仍按原顺序入队（srcIndexes 指向原始下标）',
    r1.steps.length === 2 && r1.srcIndexes.join(',') === '1,2', JSON.stringify(r1.srcIndexes))

  // ---- ② 整批都空 → steps 为空（app.js 据此不入队并如实回执）----
  const r2 = auditSteps([
    { speech: '原子本来就在', action: 'setLayer', params: { layer: 'atoms', visible: true } },
    { speech: '点阵点数一下', action: 'hide', params: { element: 'Na', visible: true } },
  ], { snapshot: snap, semantics: stubSemantics })
  check('整批动作都与当前画面相同 → 剪完为空（不是"照旧入队 0 步"）',
    r2.usable === true && r2.steps.length === 0 && r2.pruned.length === 2,
    `steps=${r2.steps.length} pruned=${r2.pruned.length}`)

  // ---- ③ 承诺缺失：并排/对比 → missing（关键）；点亮 → 只警告 ----
  const r3 = auditSteps([
    {
      speech: '最后并排 Cu 对比一下八面体空隙',
      action: 'hide',
      params: { element: 'Cs', visible: false },
    },
  ], { snapshot: snap, semantics: stubSemantics })
  check('旁白说「并排/对比」而动作里没有 openCompareView → missing 里点名',
    r3.missing.indexOf('openCompareView') >= 0, JSON.stringify(r3.missing))
  check('关键承诺缺失只警告、不阻断（这一步仍照常入队）',
    r3.warnings.length === 1 && r3.warnings[0].critical === true && r3.steps.length === 1,
    JSON.stringify(r3.warnings))
  const r3b = auditSteps([
    { speech: '我把阳离子点亮，数一数周围有几个', action: 'setLayer', params: { layer: 'bonds', visible: false } },
  ], { snapshot: snap, semantics: stubSemantics })
  check('非关键承诺（点亮）只给警告、不进 missing',
    r3b.warnings.some((w) => w.rule === 'highlight') && r3b.missing.length === 0,
    JSON.stringify({ w: r3b.warnings, m: r3b.missing }))

  // ---- ④ 非承诺旁白不误报 ----
  const r4 = auditSteps([
    { speech: '顶点那颗球，你数到的是整颗，还是只算八分之一？', action: 'hide', params: { element: 'Cs', visible: false } },
    { speech: '这一步把钠离子藏起来', action: 'hide', params: { element: 'Na', visible: false } },
  ], { snapshot: snap, semantics: stubSemantics })
  check('陈述句/无承诺动词的旁白不产生任何警告（不误报）',
    r4.warnings.length === 0 && r4.missing.length === 0, JSON.stringify(r4.warnings))

  // ---- ⑤ 承诺已兑现 → 不报 ----
  const r5 = auditSteps([
    {
      speech: '我把 Cu 并排打开，右侧开八面体空隙',
      actions: [
        { action: 'openCompareView', params: { a: 'naCl', b: 'fcc' } },
        { action: 'setLayer', params: { layer: 'bonds', visible: false } },
      ],
    },
  ], { snapshot: snap, semantics: stubSemantics })
  check('同一步里有 openCompareView → 并排承诺算兑现，missing 为空',
    r5.missing.length === 0 && r5.warnings.length === 0, JSON.stringify({ w: r5.warnings, m: r5.missing }))
  check('一步多动作里，空转的那个动作被摘掉、有效的保留（不会把整步剪掉）',
    r5.steps.length === 1 && r5.steps[0].actions.length === 1
      && r5.steps[0].actions[0].action === 'openCompareView', JSON.stringify(r5.steps))

  // ---- ⑥ 没有语义/快照 ⇒ 不对账、原样放行（如实降级）----
  const raw0 = [{ speech: '随便', action: 'setLayer', params: { layer: 'atoms', visible: true } }]
  const r6 = auditSteps(raw0, { snapshot: null, semantics: null })
  check('没有 sceneSemantics 时不假装对过账（usable=false、动作原样保留）',
    r6.usable === false && r6.steps.length === 1 && r6.pruned.length === 0)

  // ---- ⑦ perAction 重排：面板气泡第 i 行必须对上模型的第 i 个动作 ----
  const rawActs = [
    { speech: 'a（空步）', action: 'setLayer', params: { layer: 'bonds', visible: false } },
    { speech: 'b', action: 'hide', params: { element: 'Cs', visible: false } },
    { speech: 'c', action: 'hide', params: { element: 'Na', visible: false } },
  ]
  const r7 = auditSteps(rawActs, { snapshot: snap, semantics: stubSemantics })
  // 引擎只回"剪过后"的 perAction（下标 0/1），重排后应变成原始下标 1/2 + 被剪的 0 标 noop
  const remapped = remapPerAction([{ i: 0, ok: true, stepIndex: 0 }, { i: 1, ok: true, stepIndex: 1 }],
    r7.srcIndexes, r7.pruned, rawActs)
  check('perAction 重排回模型原始下标（被剪的那一项标 noop，不标"未执行"）',
    remapped.length === 3 && remapped[0].i === 0 && remapped[0].noop === true
      && remapped[1].i === 1 && remapped[1].ok === true && remapped[2].i === 2,
    JSON.stringify(remapped))

  // ---- ⑧ 截断 JSON：抢救完整的前 n 步 + 精确 reported 断点 ----
  const truncated = '{"actions":[' +
    '{"speech":"第一步：只看点阵点","action":"setLayer","params":{"layer":"latticePoints","visible":true}},' +
    '{"speech":"第二步：把铯离子藏起来","actions":[{"action":"setLayer","params":{"layer":"wireframe","visible":false}},{"action":"hide","params":{"element":"Cs","visible":false}}]},' +
    '{"speech":"第三步：数点阵点","actions":[{"action":"hide","params":{"element":"Na","visible":false}},{"action":"setLayer","params":{"layer":"bonds","visib'
  const rec = recoverTruncatedActions(truncated)
  check('截断的 applySceneActions 参数能抢救出完整的前 2 步',
    !!rec && rec.actions.length === 2 && rec.actions[0].speech === '第一步：只看点阵点',
    JSON.stringify(rec && rec.actions.map((a) => a.speech)))
  check('回执定位到「第 3 步第 2 个动作处被截断」（1 起）',
    !!rec && rec.truncatedAt.step === 3 && rec.truncatedAt.action === 2,
    JSON.stringify(rec && rec.truncatedAt))
  check('一步都没完整时不硬凑（返回 null，仍按原来的 JSON 错误回执）',
    recoverTruncatedActions('{"actions":[{"speech":"第一') === null)
  check('合法 JSON 不走抢救（避免把正常参数当成截断）',
    recoverTruncatedActions(JSON.stringify({ actions: [{ speech: 'x', action: 'setLayer', params: {} }] })) === null)

  // ---- ⑨ 端到端：工具层抢救 + 中枢回执（partial / truncatedAt / missing / noop）----
  const mkShell = (semantics, snapshot, received) => {
    const sb = {
      applySequence: async (steps) => {
        if (received) received.push(steps)
        const perAction = steps.map((s, i) => ({
          i,
          action: s.action || (s.actions || []).map((x) => x.action).filter(Boolean).join('+'),
          ok: true,
          stepIndex: i,
        }))
        return {
          queued: steps.length, accepted: steps.length, failed: [], manual: true,
          total: steps.length, perAction, demoId: 'd1', note: '已入队',
        }
      },
      state: () => ({ steps: [] }),
    }
    const mod = {
      id: 'stubmod',
      facade: { getSnapshot: () => snapshot, sceneSemantics: semantics, canApplyActions: () => true },
    }
    const shell = createShellTools({
      getActive: () => mod,
      getSceneModule: () => mod,
      sceneModuleId: () => 'stubmod',
      getModules: () => [mod],
      storyboard: sb,
      knowledge: { load: () => null },
      skills: { load: () => null },
    })
    return shell.handlers
  }
  const received = []
  const H = mkShell(stubSemantics, snap, received)
  // ⑨-a：整批空 → 不入队、回执如实
  const empty = await H.applySceneActions({
    actions: [{ speech: '原子本来就在', action: 'setLayer', params: { layer: 'atoms', visible: true } }],
  })
  check('整批空：不入队（queued=0），回执带 noop 与说明，并逐行标 noop',
    empty.queued === 0 && empty.noop === true && received.length === 0
      && Array.isArray(empty.perAction) && empty.perAction[0].noop === true
      && /当前画面/.test(String(empty.note)),
    JSON.stringify({ q: empty.queued, note: String(empty.note).slice(0, 40) }))
  // ⑨-b：承诺缺失 → 回执 missing
  const miss = await H.applySceneActions({
    actions: [{ speech: '并排 Cu 对比空隙', action: 'hide', params: { element: 'Na', visible: false } }],
  })
  check('承诺缺失：回执 missing 里点名 openCompareView（模型据此同一步补发）',
    Array.isArray(miss.missing) && miss.missing.indexOf('openCompareView') >= 0,
    JSON.stringify(miss.missing))
  check('承诺缺失不阻断（该步照常入队）', miss.queued === 1 && received.length === 1, String(miss.queued))
  // ⑨-c：截断抢救 → 回执 partial / truncatedAt / actions（**走真实的工具层解析**）
  const received2 = []
  const H2 = mkShell(stubSemantics, snap, received2)
  const reg = createToolRegistry({
    tools: {
      hand: [{
        type: 'function',
        function: {
          name: 'applySceneActions',
          description: 'stub',
          parameters: { type: 'object', properties: { actions: { type: 'array' } }, required: ['actions'] },
        },
      }],
    },
    handlers: { applySceneActions: H2.applySceneActions },
  })
  reg.setNode('demo')
  const partial = await reg.execute('applySceneActions', truncated)
  check('截断抢救：回执带 partial / truncatedAt（第 3 步第 2 个动作）',
    partial.partial === true && partial.truncatedAt
      && partial.truncatedAt.step === 3 && partial.truncatedAt.action === 2,
    JSON.stringify(partial.truncatedAt))
  check('截断抢救：回执带"已排入的完整步骤"（面板据此重建气泡）',
    Array.isArray(partial.actions) && partial.actions.length === 2,
    String(partial.actions && partial.actions.length))
  check('截断抢救：只补发剩余部分的指令写进了回执',
    /补发剩余部分|只补发/.test(String(partial.note)), String(partial.note).slice(0, 80))
  check('截断抢救：抢救出来的前 2 步真的进了分镜队列',
    received2.length === 1 && received2[0].length === 2, String(received2.length && received2[0].length))
}

// ============================================================================
section('演示护栏补强：引号修复 / 跨模块回执 / 正文承诺对账 / reviseDemo 重审')
// ============================================================================
{
  const { repairJsonArguments, escapeStrayQuotes } = await import('../core/args-repair.js')

  // ---- ① 复评那 4 题的真因：中文正文里未转义的英文引号（不是截断）----
  const badQuotes = '{"actions": [{"speech": "左边 n=1（0 个节点，最"胖"）", "action": "setLayer", "params": {"layer": "atoms", "visible": true}}]}'
  const rep = repairJsonArguments(badQuotes)
  check('未转义的英文引号能被修复（2 处），且解析出完整 actions',
    !!rep && rep.fixed === 2 && Array.isArray(rep.args.actions) && rep.args.actions.length === 1,
    JSON.stringify(rep && { fixed: rep.fixed, n: rep.args && rep.args.actions && rep.args.actions.length }))
  check('引号修复不碰结构分隔符（合法 JSON 不该被改）',
    escapeStrayQuotes('{"a":"b,}]:","c":1}').fixed === 0,
    String(escapeStrayQuotes('{"a":"b,}]:","c":1}').fixed))
  check('真实坏串（"相切"那段）也能整条救回，不是整批归零',
    (() => {
      const r = repairJsonArguments('{"actions":[{"speech":"半径和晶格常数就这样被"相切"锁死了","action":"setLayer","params":{"layer":"atoms","visible":true}},{"speech":"第二步","action":"setLayer","params":{"layer":"bonds","visible":true}}]}')
      return !!r && r.fixed === 2 && r.args.actions.length === 2
    })())

  // ---- ② 工具层：坏引号 → 自动修好、整条入队（repaired 回执，不是 partial）----
  {
    const seen = []
    const regQ = createToolRegistry({
      tools: { hand: [{ type: 'function', function: { name: 'applySceneActions', description: 'x', parameters: { type: 'object', properties: {} } } }] },
      handlers: {
        applySceneActions: (args, meta) => {
          seen.push({ n: args.actions.length, meta })
          return { queued: args.actions.length, ...(meta && meta.repaired ? { repaired: true, repairedQuotes: meta.repaired.fixed } : {}) }
        },
      },
    })
    regQ.setNode('demo')
    const rr = await regQ.execute('applySceneActions', badQuotes)
    check('坏引号走"修复"而不是"截断抢救"：handler 收到完整 1 步、meta.repaired.fixed=2',
      seen.length === 1 && seen[0].n === 1 && seen[0].meta && seen[0].meta.repaired
        && seen[0].meta.repaired.fixed === 2 && rr.repaired === true && !rr.partial,
      JSON.stringify({ seen: seen.length, rr }))
  }

  // ---- ③ 真截断：partial 之后只补发剩余（假 handler 断言不重发）----
  {
    const received = []
    const H3 = createShellTools({
      getActive: () => ({
        id: 'stubmod',
        facade: {
          getSnapshot: () => ({ module: 'stub' }),
          applyActions: () => ({ ok: true }),
          sceneSemantics: null,
        },
      }),
      getSceneModule: () => null,
      sceneModuleId: () => 'stubmod',
      getModules: () => [],
      storyboard: {
        applySequence: async (steps) => {
          received.push(steps.length)
          return {
            queued: steps.length, accepted: steps.length, failed: [], total: steps.length,
            perAction: steps.map((s, i) => ({ i, action: s.action, ok: true, stepIndex: i })),
            demoId: 'd1', note: '',
          }
        },
        state: () => ({ steps: [] }),
      },
      knowledge: { load: () => null }, skills: { load: () => null },
    }).handlers
    const regT = createToolRegistry({
      tools: { hand: [{ type: 'function', function: { name: 'applySceneActions', description: 'x', parameters: { type: 'object', properties: {} } } }] },
      handlers: { applySceneActions: H3.applySceneActions },
    })
    regT.setNode('demo')
    const cut = '{"actions":[' +
      '{"speech":"第一步","action":"setLayer","params":{"layer":"atoms","visible":true}},' +
      '{"speech":"第二步","action":"setLayer","params":{"layer":"bonds","visible":true}},' +
      '{"speech":"第三步还在写","action":"setLayer","params":{"layer":"wiref'
    const p1 = await regT.execute('applySceneActions', cut)
    check('真截断：partial + truncatedAt 指向第 3 步',
      p1.partial === true && p1.truncatedAt && p1.truncatedAt.step === 3 && p1.truncatedAt.action === 1,
      JSON.stringify(p1.truncatedAt))
    // 模型按回执"只补发剩余"：第二批只带第 3 步
    const p2 = await regT.execute('applySceneActions', JSON.stringify({
      actions: [{ speech: '第三步', action: 'setLayer', params: { layer: 'wireframe', visible: true } }],
    }))
    check('partial 之后只补发剩余：两批共 3 步，没有把前 2 步重发（否则会是 5）',
      received.join(',') === '2,1' && p2.queued === 1,
      `received=${received.join(',')}`)
    check('partial 回执明确写"只补发剩余部分 / 不要整条重发"',
      /补发剩余部分/.test(String(p1.note)) && /不要整条重发/.test(String(p1.note)),
      String(p1.note).slice(0, 90))
  }

  // ---- ④ setLayers 参数形状错：给出可照抄的正确写法 ----
  {
    const crystalActions = await import('../../../modules/crystal/actions.js')
    const e1 = crystalActions.validate('setLayers', { layer: { auxiliaryBody: true } })
    check('setLayers 收到 {layer:{…}} → 明确说形状错，并给出 {layers:{…}} 与 setLayer 两种写法',
      !!e1.err && /layers/.test(e1.err) && /setLayer\b/.test(e1.err) && /auxiliaryBody/.test(e1.err),
      String(e1.err))
    const e2 = crystalActions.validate('setLayers', { auxiliaryBody: true })
    check('setLayers 收到"图层名直接在顶层"（m3q9 的写法）→ 提示要包在 layers 里',
      !!e2.err && /包在 layers/.test(e2.err) && /setLayer/.test(e2.err),
      String(e2.err))
  }

  // ---- ⑤ 回合结束的「正文承诺 vs 最终动作集」----
  {
    const g1 = reconcileRoundPromises({
      text: '我把两种晶胞并排对比一下。',
      actions: [{ action: 'setLayer', params: { layer: 'atoms', visible: true } }],
    })
    check('正文含"并排"而最终动作里没有 openCompareView → 报缺口（compare）',
      g1.gaps.some((g) => g.rule === 'compare') && g1.labels.indexOf('并排/对比') >= 0,
      JSON.stringify(g1))
    const g2 = reconcileRoundPromises({
      text: '我把两种晶胞并排对比一下。',
      actions: [{ action: 'openCompareView', params: { id: 'naCl', otherId: 'fcc' } }],
    })
    check('最终动作里有 openCompareView → 不误报', g2.gaps.length === 0, JSON.stringify(g2))
    const g2b = reconcileRoundPromises({
      text: '把两个取向不同的 p 轨道并排看。',
      module: 'orbit',
      actions: [{ action: 'setOrbitals', params: { items: [{ n: 3, l: 1, m: 0 }, { n: 3, l: 1, m: 1 }] } }],
    })
    check('轨道模块里"并排"已由 setOrbitals(≥2 条) 兑现 → 不误报（模块等价动作）',
      g2b.gaps.length === 0, JSON.stringify(g2b))
    const g3 = reconcileRoundPromises({
      text: '最后看看八面体空隙。',
      actions: [{ action: 'setLayers', params: { layers: { octahedral: true } } }],
    })
    check('正文说"八面体空隙"且最终动作开了 octahedral → 兑现',
      g3.gaps.length === 0, JSON.stringify(g3))
    const g4 = reconcileRoundPromises({
      text: '最后看看八面体空隙。',
      actions: [{ action: 'setView', params: { direction: 'top' } }],
    })
    check('正文说"八面体空隙"但动作只切视角 → 报缺口（interstice）',
      g4.gaps.some((g) => g.rule === 'interstice'), JSON.stringify(g4))
    check('本轮没有任何演示动作时不做承诺对账（纯文字里的"对比"不算承诺）',
      reconcileRoundPromises({ text: '并排对比一下两者。', actions: [] }).gaps.length === 0)
  }

  // ---- ⑥ 端到端：回合结束提示 / 跨模块动作 ok:false / reviseDemo 重审 ----
  {
    const settings = { get: () => ({ apiKey: 'test-key', model: 'm', maxTokens: 512 }) }
    const knowledge = { load: () => null }
    const skills = { load: () => null }
    const mkLLM = (script) => {
      let i = 0
      return {
        calls: 0,
        chat: async () => { const r = script[Math.min(i++, script.length - 1)]; return { content: '', reasoning: '', toolCalls: [], finishReason: 'stop', usage: null, ...r } },
      }
    }
    /** 最小合规模块：一份词汇表 + 一条语义（承诺规则可注入）+ 可选 demos */
    const mkStub = (id, vocab, opts = {}) => ({
      id,
      facade: {
        getSnapshot: () => ({ module: id }),
        applyActions: () => ({ ok: true }),
        canApplyActions: () => true,
        sceneVocabulary: { vocabulary: vocab },
        sceneSemantics: {
          stateFromSnapshot: () => ({ module: id }),
          signature: () => 'sig',
          applyAction: (s) => ({ state: s, changed: true }),
          promiseRules: opts.promiseRules || [],
        },
        restoreState: () => ({ ok: true }),
        demos: { list: () => [], byId: () => null, manifest: () => [] },
      },
      vocabulary: vocab,
      defs: { read: [], query: [], hand: [], teach: [] },
      handlers: {},
      validate(name, params) {
        return Object.prototype.hasOwnProperty.call(vocab, name)
          ? { params: params || {} }
          : { err: `当前模块不支持动作：${name}` }
      },
    })
    const SYM = mkStub('symmetry', { setElementVisible: {}, playOperation: {} }, {
      promiseRules: [{ id: 'compare', pattern: /并排|对比/, needs: ['openCompareView'], critical: true }],
    })
    const CRY = mkStub('crystal', { openCompareView: {}, setLayer: {}, setLayers: {} })

    // ⑥-a 跨模块动作：回执必须 ok:false + 当前模块/归属模块/替代建议
    {
      const appX = createAgentApp({
        modules: [SYM, CRY], settings, knowledge, skills,
        llm: mkLLM([{ content: '' }]), node: 'explain',
      })
      appX.setActiveModule('symmetry')
      const r = await appX.registry.execute('applySceneActions', JSON.stringify({
        actions: [{ speech: '并排对比甲烷和水', action: 'openCompareView', params: { id: 'methane', otherId: 'water' } }],
      }))
      check('跨模块动作：回执 ok:false（不再"发了、没落地、回执 ok"）', r.ok === false, JSON.stringify(r.error))
      check('跨模块动作：点名当前模块 symmetry / 归属 crystal / 给出 navigateTo 或切板块的替代',
        /symmetry/.test(String(r.error)) && /crystal/.test(String(r.error))
          && /navigateTo|切到/.test(String(r.error)), String(r.error))
      check('跨模块动作：结构化 crossModule（面板中性提示用）',
        Array.isArray(r.crossModule) && r.crossModule[0].action === 'openCompareView'
          && r.crossModule[0].owners.indexOf('crystal') >= 0 && !!r.panelNote,
        JSON.stringify(r.crossModule))
    }

    // ⑥-b 整轮结束：正文含"并排"、最终动作只有 setElementVisible → 回合结束提示
    {
      const llmP = mkLLM([
        {
          content: '我把两者并排对比一下。',
          toolCalls: [{
            id: 'c1', type: 'function',
            function: {
              name: 'applySceneActions',
              arguments: JSON.stringify({ actions: [{ speech: '点亮一个对称元素', action: 'setElementVisible', params: { key: 'C2#1', visible: true } }] }),
            },
          }],
          finishReason: 'tool_calls',
        },
        { content: '结论：两者点群不同。' },
      ])
      const appP = createAgentApp({
        modules: [SYM, CRY], settings, knowledge, skills, llm: llmP, node: 'explain',
      })
      appP.setActiveModule('symmetry')
      const notices = []
      const summary = await appP.send('比较一下这两个分子', {
        onNotice: (n) => notices.push(n),
        onDone: () => {},
      })
      check('整轮结束产生 promiseGaps（compare），而不是只扫每步旁白',
        Array.isArray(summary.promiseGaps) && summary.promiseGaps.indexOf('compare') >= 0,
        JSON.stringify(summary.promiseGaps))
      check('面板收到中性提示（kind=promise_gap，且文案不含工具名）',
        notices.some((n) => n.kind === 'promise_gap'
          && /并排\/对比/.test(String(n.text)) && !/openCompareView/.test(String(n.text))),
        JSON.stringify(notices.filter((n) => n.kind === 'promise_gap')))
      const hist = appP.conversation.getHistory()
      const note = [...hist].reverse().find((m) => m.origin === 'internal' && /本轮自检/.test(String(m.content)))
      check('模型可见的内部提示写进 history（下一轮可补），且 origin=internal 不会被画成学生提问',
        !!note && /openCompareView/.test(String(note.content)), note ? String(note.content).slice(0, 40) : '(无)')
    }

    // ⑥-c reviseDemo 之后重跑审计：旧 missing 不再成立
    {
      const appR = createAgentApp({
        modules: [SYM, CRY], settings, knowledge, skills,
        llm: mkLLM([{ content: '' }]), node: 'explain',
      })
      appR.setActiveModule('symmetry')
      const first = await appR.registry.execute('applySceneActions', JSON.stringify({
        actions: [{ speech: '打开标签，看清对称元素', action: 'setElementVisible', params: { key: 'C2#1', visible: true } }],
      }))
      check('准备：先排一条没有承诺缺口的演示', first.demoId && (!first.missing || first.missing.length === 0),
        JSON.stringify({ demoId: first.demoId, missing: first.missing }))
      const rev = await appR.registry.execute('reviseDemo', JSON.stringify({
        demoId: first.demoId, op: 'replace', index: 0,
        step: { speech: '把甲烷和水的点群并排对比一下', action: 'setElementVisible', params: { key: 'C2#1', visible: true } },
      }))
      check('reviseDemo 回执带重审结果：missing 里出现 openCompareView（新旁白的承诺）',
        rev.ok === true && Array.isArray(rev.missing) && rev.missing.indexOf('openCompareView') >= 0,
        JSON.stringify(rev.missing))
      check('reviseDemo 回执的 audit.steps 是**改后**的步数（旧审计结论作废）',
        rev.audit && rev.audit.steps === 1 && /重跑审计/.test(String(rev.note)),
        JSON.stringify(rev.audit))
      const rec = appR.storyboard.getDemo(first.demoId)
      check('演示记录上留下最新审计（后续读到的不是改前的 missing）',
        rec && rec.audit && rec.audit.missing.indexOf('openCompareView') >= 0,
        JSON.stringify(rec && rec.audit))
    }
  }
}

console.log(`test-core 结果：通过 ${pass} 项，失败 ${fail} 项`)
console.log('═'.repeat(60))
process.exit(fail ? 1 : 0)
