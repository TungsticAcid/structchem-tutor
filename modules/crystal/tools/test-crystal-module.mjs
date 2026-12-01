/**
 * test-crystal-module.mjs —— 晶体模块门面的验证
 *
 * 运行：node modules/crystal/tools/test-crystal-module.mjs
 *
 * ★ 用**桩视图**驱动，不 import 真实的 ViewerCanvas（那要 three.js 与 DOM）。
 *   门面刻意设计成通过参数接收 view，就是为了这件事。
 *
 * 重点守三类容易做错的地方：
 *   1. 状态必须**现读视图**，不能自己维护副本（否则与页面控件改动的实际画面漂移）
 *   2. onAction 必须支持**多订阅**（crystal 自己的 `_events` 是单槽位，会互相顶掉）
 *   3. 参数越界与编造 id 必须被**程序拒绝**，而不是靠提示词约束
 */
import { createCrystalFacade } from '../facade.js'
import { createComparePageAdapter } from '../adapters/compare-page-adapter.js'
import { createCatalog } from '../../../packages/agent-core/core/catalog.js'
import { registerCrystalSkills } from '../skills.js'
import { readFileSync } from 'node:fs'
import { validate, listActions, LAYER_PROPS, describeAction } from '../actions.js'
import { buildPresetView, buildQuestionView, stepsAreEffectful } from '../quiz/preset-view.js'
// ★ 演示入队前的对账：引擎在中枢、状态语义在本模块（scene-state.js）。
//   这里用**真实**的语义（不是桩），守住"晶体里什么算看得见的变化"这套判据。
import { auditSteps } from '../../../packages/agent-core/core/step-audit.js'
import { i18n } from '../i18n-live.js'
import { assertModuleContract } from '../../../packages/module-contract/index.js'
// ★ 模块名要**对着 descriptor 断言**，而不是在测试里再抄一份字面量：
//   抄一份的下场是"改名字要改两处"，而漏掉一处的表现是测试红得莫名其妙
//   （本轮：模块名按参赛配图从「晶体结构」改成「晶典在线」，这条断言就是唯一被它打红的地方）。
//   真正的判据是**门户上只有一个名字** —— 也就是 descriptor 与实现一致。
import crystalDescriptor from '../../../packages/agent-core/registry/descriptors/crystal.js'
// ★ 逐元素配色的周期表布局：位置表与元素表是两份数据，必须在本测试里对账
import elementsData from '../../../packages/crystal-view/data/elements.js'
import { PERIODIC_POS, PERIODIC_COLS, PERIODIC_ROWS, PERIODIC_GAP_ROW } from '../periodic-layout.js'
import { elementColorItems } from '../settings-visual.js'
// ★「裁剪 ⇒ 按 CPK 建模」的唯一裁决（建模 / 面板 / 对比页共用）。
//   纯函数、零依赖，所以这里能直接 import 真身，不用抄一份期望值。
import { resolveEffectiveModelType } from '../../../packages/crystal-view/lib/model-mode.js'
// ★ 对比页「联动」时该抄哪些相机字段的纯规则（本轮用户报"旋转后两侧大小不一致"）
import { linkedViewPatch, commonFrustumSize } from '../../../packages/crystal-view/lib/view-sync.js'

let pass = 0
let fail = 0
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`) }
}
function section(t) { console.log(`\n【${t}】`) }

/** 桩视图：行为对齐 ViewerCanvas 的相关接口，并记录收到的 setProps 调用 */
function mkView(init = {}) {
  const props = Object.assign({
    crystalId: 'fcc', showAtoms: true, showWireframe: true, showInterstices: false,
    showOctahedral: false, showTetrahedral: false, showSymmetry: false, showBonds: false,
    showAxes: false, showAuxiliaryBody: false, showAuxiliaryFace: false,
    showAtomLabels: false, showHydrogenBonds: false, showLatticePoints: false,
    atomVisibility: {}, atomScale: 1.0, stickRadius: 0.08, cellDisplayMode: 'conventional', opacity: 0,
  }, init)
  const listeners = {}
  const calls = []
  const container = {
    addEventListener: (n, fn) => { (listeners[n] = listeners[n] || []).push(fn) },
    removeEventListener: () => {},
    querySelector: () => null,
  }
  return {
    props, calls, listeners,
    canvas: { toDataURL: () => 'data:image/png;base64,STUB' },
    getProps: () => ({ ...props, atomVisibility: { ...props.atomVisibility } }),
    setProps: (patch) => { calls.push(patch); Object.assign(props, patch) },
    getViewState: () => Object.assign({
      theta: 0.7854, phi: 0.9553, radius: 42,
      thetaDeg: 0, phiDeg: 0, autoRotate: false, autoRotateSpeed: 12,
    }, props.__viewState || {}),
    setView: (d) => { calls.push({ setView: d }) },
    resetView: () => { calls.push({ resetView: true }) },
    /** 任意角度 / 自动旋转（门面会把动作落到这两个方法上） */
    setRotation: (angles, opts) => { calls.push({ setRotation: angles, opts }) },
    setAutoRotate: (on, speed, opts) => { calls.push({ setAutoRotate: on, speed, opts }) },
    getContainer: () => container,
    /** 模拟"用户在页面上自己动了控件" */
    userChanges: (patch) => Object.assign(props, patch),
    /** 模拟视图派发自定义事件 */
    fire: (name, detail) => (listeners[name] || []).forEach((fn) => fn({ detail })),
  }
}

const CATALOG = [
  { id: 'fcc', name: 'Cu型晶体', formula: 'Cu', crystalSystem: 'cubic', category: 'metal', subtitle: 'A1立方最密堆积(FCC)', systemName: '立方晶系' },
  { id: 'naCl', name: 'NaCl(岩盐)型', formula: 'NaCl', crystalSystem: 'cubic', category: 'ionic', subtitle: '', systemName: '立方晶系' },
]

// ============================================================================
section('契约合规')
// ============================================================================
{
  let threw = ''
  try { createCrystalFacade({}) } catch (e) { threw = e.message }
  check('缺 view 时明确报错', /view/.test(threw), threw)

  const badView = { setProps: () => {} }
  try { createCrystalFacade({ view: badView }) } catch (e) { threw = e.message }
  check('view 缺必要方法时明确报错（并指名缺哪个）', /getProps/.test(threw), threw)

  const view = mkView()
  const F = createCrystalFacade({ view, catalog: CATALOG })
  const r = assertModuleContract(F, { label: 'crystal' })
  check('门面通过模块契约校验（必需方法齐备）', r.ok === true, r.missingRequired.join(','))
  check('缺 highlightAtoms 被报为缺失（而非假装支持）', r.missing.includes('highlightAtoms'), r.missing.join(','))
  check('门面 id/title 与 descriptor 一致（门户上只有一个名字）',
    F.id === crystalDescriptor.id && F.title === crystalDescriptor.title,
    `facade="${F.title}" descriptor="${crystalDescriptor.title}"`)
}

// ============================================================================
section('getSnapshot：必须现读视图，不能维护副本')
// ============================================================================
{
  const view = mkView()
  const F = createCrystalFacade({
    view, catalog: CATALOG,
    loadData: (id) => (id === 'fcc' ? { formula: 'Cu', atoms: [{ element: 'Cu', positions: [[0, 0, 0], [0.5, 0.5, 0], [0.5, 0, 0.5], [0, 0.5, 0.5]] }] } : null),
  })
  const s1 = F.getSnapshot()
  check('带上晶体元信息（名称/化学式/晶系）',
    s1.crystal && s1.crystal.name === 'Cu型晶体' && s1.crystal.formula === 'Cu' && s1.crystal.crystalSystem === 'cubic')
  check('图层只列开着的', s1.layersOn.includes('atoms') && s1.layersOn.includes('wireframe') && !s1.layersOn.includes('octahedral'))
  check('带上原子数与元素（用于「这个晶胞里有几个原子」这类问题）',
    s1.atoms && s1.atoms[0].element === 'Cu' && s1.atoms[0].count === 4)
  check('带上视角状态', !!s1.view && typeof s1.view.theta === 'number')
  check('惯用晶胞有说明', /惯用晶胞/.test(s1.cellDisplayModeNote))

  // ★ 关键：用户在页面上自己改了图层 → 门面必须立刻反映（而不是拿着旧副本）
  view.userChanges({ showOctahedral: true, crystalId: 'naCl', opacity: 0.9 })
  const s2 = F.getSnapshot()
  check('用户在页面上改动后，快照立刻反映（无副本漂移）',
    s2.layersOn.includes('octahedral') && s2.crystal.id === 'naCl',
    JSON.stringify({ layers: s2.layersOn, id: s2.crystal.id }))
  check('快照带上透明度（否则「回到演示前」/重播无法恢复 90%）',
    s2.opacity === 0.9, String(s2.opacity))
  check('切到原胞时的说明会变', (() => {
    view.userChanges({ cellDisplayMode: 'primitive' })
    return /原胞/.test(F.getSnapshot().cellDisplayModeNote)
  })())

  // 空隙总开关关着时单列出来（否则 octal/tetra 为真却看不见，容易被误读）
  view.userChanges({ showInterstices: false, showOctahedral: true })
  check('空隙总开关单独标明（避免「以为开着其实看不见」）',
    F.getSnapshot().intersticesMasterOn === false)
}

// ============================================================================
section('applyActions：校验在前、落到视图在后')
// ============================================================================
{
  const view = mkView()
  const F = createCrystalFacade({ view, catalog: CATALOG })

  const ok1 = F.applyActions([{ action: 'setLayer', params: { layer: 'octahedral', visible: true } }])
  check('合法动作被应用', ok1.ok === true && ok1.applied.length === 1)
  check('动作真的落到了视图（setProps 收到了对应属性）',
    view.props.showOctahedral === true, JSON.stringify(view.calls))

  const bad1 = F.applyActions([{ action: 'setLayer', params: { layer: '不存在的层' } }])
  check('未知图层被拒（带可用值提示）', bad1.ok === false && /未知图层/.test(bad1.failed[0].error))
  const bad2 = F.applyActions([{ action: 'loadCrystal', params: { crystalId: '编造的id' } }])
  check('编造的晶体 id 被拒（descriptor 明令禁止编造 id）',
    bad2.ok === false && /不可编造|未知晶体/.test(bad2.failed[0].error))

  // ★ 空隙能力守卫：NaCl 没有 octahedral 数据，不能打开；同一批切到 fcc 后可以。
  const viewN = mkView()
  viewN.props.crystalId = 'naCl'
  const FN = createCrystalFacade({
    view: viewN,
    catalog: CATALOG,
    loadData: (id) => (id === 'fcc'
      ? { interstices: { octahedral: { positions: [[0.5, 0.5, 0.5]] }, tetrahedral: { positions: [] } } }
      : id === 'naCl' ? {} : null),
  })
  const voidBad = FN.applyActions([{ action: 'setLayer', params: { layer: 'octahedral', visible: true } }])
  check('NaCl 上打开八面体空隙被拒（不是静默空白）',
    voidBad.ok === false && /八面体|对比|Cu/.test(voidBad.failed[0].error), JSON.stringify(voidBad))
  const voidOk = FN.applyActions([
    { action: 'loadCrystal', params: { crystalId: 'fcc' } },
    { action: 'setLayers', params: { layers: { interstices: true, octahedral: true } } },
  ])
  check('同一批先切到 fcc 再开八面体空隙则允许（按目标晶体判能力）',
    voidOk.ok === true && viewN.props.showOctahedral === true, JSON.stringify(voidOk))

  /**
   * ★★ 2026-11-27（用户：库页问「NaCl 和 CsCl 的配位环境有什么不同」，没有跳转）：
   *   库页没有"当前晶体"，只给 b 的话左边无从确定。动作层新增可选 `a`；
   *   两个 id 都给才可能从库页直接对比。另外"宿主已导航到同一对比页"时必须幂等。
   */
  {
    const calls = []
    const viewC = mkView()
    viewC.props.crystalId = ''
    viewC.openCompareWith = (b) => calls.push(b)
    const FC = createCrystalFacade({ view: viewC, catalog: CATALOG, loadData: () => ({}) })
    const ok = FC.applyActions([{ action: 'openCompareView', params: { a: 'naCl', b: 'fcc' } }])
    check('库页上带 a、b 的对比动作被受理并落到视图', ok.ok === true && calls[0] === 'fcc', JSON.stringify(ok))
    const same = FC.applyActions([{ action: 'openCompareView', params: { a: 'naCl', b: 'naCl' } }])
    check('a 与 b 相同的对比被拒（不是跳到左右一样的页面）',
      same.ok === false && /相同/.test(same.failed[0].error), JSON.stringify(same))

    // 幂等：宿主可能已经按这一步导航到同一个对比页，动作不该再"开一次"（对比页会拒绝）
    const viewD = mkView()
    viewD.props.crystalId = 'naCl'
    viewD.props.crystalIdB = 'fcc'
    let opened = 0
    viewD.openCompareWith = () => { opened++ }
    const FD = createCrystalFacade({ view: viewD, catalog: CATALOG, loadData: () => ({}) })
    const again = FD.applyActions([{ action: 'openCompareView', params: { a: 'naCl', b: 'fcc' } }])
    check('已停在目标对比页时动作是幂等的（宿主已导航，就不再重复 openCompareWith）',
      again.ok === true && opened === 0, `ok=${again.ok} opened=${opened}`)

    /**
     * ★★ 2026-12-04（用户："演示播到 openCompareView 那一步没进对比页"）：
     *   查看页只有 `crystalId`、没有 `crystalIdB`。原判据把"没有右侧"误当成
     *   "已经在对比了"⇒ 直接 return、页面不跳，分镜却记成功。
     *   这条守卫钉住：只有左侧 id 时**必须**真的调用 openCompareWith。
     */
    const viewOnlyA = mkView()
    viewOnlyA.props.crystalId = 'naCl'
    let openedFromViewer = 0
    viewOnlyA.openCompareWith = (b) => { openedFromViewer++; viewOnlyA.lastB = b }
    const FOnlyA = createCrystalFacade({ view: viewOnlyA, catalog: CATALOG, loadData: () => ({}) })
    const fromViewer = FOnlyA.applyActions([{ action: 'openCompareView', params: { a: 'naCl', b: 'fcc' } }])
    check('查看页（只有左侧晶体）上 openCompareView 必须真的开对比，不能被误判成幂等',
      fromViewer.ok === true && openedFromViewer === 1 && viewOnlyA.lastB === 'fcc',
      `ok=${fromViewer.ok} opened=${openedFromViewer} b=${viewOnlyA.lastB}`)
  }

  /**
   * ★★ 2026-11-27（用户："对比模式下点「回到演示前」提示恢复未生效"）：
   *   对比页是两块晶体，图层逐侧独立 —— 快照必须逐侧记录、还原也必须逐侧回设；
   *   通用动作串只会把两侧都按左侧重置，而对比页只接受部分属性 ⇒ 整批失败。
   *   另外：**从库页开始的演示**（快照里没有晶体）没有视图可还原，应如实返回 ok。
   */
  {
    const applied = []
    const viewE = mkView()
    viewE.props.crystalId = 'naCl'
    viewE.props.crystalIdB = 'fcc'
    viewE.props.sides = {
      left: { crystalId: 'naCl', showBonds: true, showOctahedral: false },
      right: { crystalId: 'fcc', showBonds: false, showOctahedral: true, showInterstices: true },
    }
    viewE.applySideProps = (side, patch) => { applied.push({ side, patch }); return true }
    const FE = createCrystalFacade({ view: viewE, catalog: CATALOG, loadData: () => ({}) })
    const snapE = FE.getSnapshot()
    check('对比页快照带逐侧状态（否则左右两块晶体无法完整还原）',
      !!snapE.compareSides && !!snapE.compareSides.left && !!snapE.compareSides.right)

    const rE = FE.restoreState(snapE)
    check('对比页的「回到演示前」逐侧回设两侧（不是都按左侧来）',
      rE.ok === true && applied.filter((a) => a.side === 'right').length === 1
        && applied.filter((a) => a.side === 'left').length === 1,
      JSON.stringify({ ok: rE.ok, sides: applied.map((a) => a.side) }))

    const rBlank = FE.restoreState({ module: 'crystal', crystal: null, layersOn: [] })
    check('从库页开始的演示：还原返回成功（那一页没有视图状态可还原）',
      rBlank.ok === true, JSON.stringify(rBlank))
  }

  /**
   * ★★ 2026-12-05：「上一步」在对比页的逐侧回退还有两处静默丢失：
   *   ① `sideSnapshot.rotation` 是 `{thetaDeg, phiDeg}`，而 `setRotation` 认 `{theta, phi}`，
   *      原样透传 ⇒ 两侧晶体角度都回不去（右侧尤其明显：左侧还有顶层 viewState 兜底）；
   *   ② 逐侧只记了 rotation/autoRotate，**完整相机状态**只有左侧那份进了快照顶层，
   *      右侧相机在回退后停在当前角度/缩放。
   *   这两条都不报错，只是两侧不再对称 —— 用真视图的调用参数钉住。
   */
  {
    const calls = []
    const viewC = mkView()
    viewC.props.crystalId = 'naCl'
    viewC.props.crystalIdB = 'fcc'
    viewC.props.sides = {
      left: { crystalId: 'naCl', rotation: { thetaDeg: 30, phiDeg: 10 }, autoRotate: false, viewState: { theta: 0.3, phi: 0.4, radius: 20 } },
      right: { crystalId: 'fcc', rotation: { thetaDeg: 120, phiDeg: 60 }, autoRotate: true, autoRotateSpeed: 18, viewState: { theta: 1.2, phi: 0.7, radius: 25 } },
    }
    viewC.applySideProps = () => true
    viewC.setSideViewState = (side, state) => { calls.push({ k: 'sideViewState', side, state }); return true }
    viewC.setViewState = (state) => { calls.push({ k: 'viewState', state }); return true }
    const FC = createCrystalFacade({ view: viewC, catalog: CATALOG, loadData: () => ({}) })
    const snapC = FC.getSnapshot()
    check('对比页快照逐侧带完整相机状态（否则右侧相机回不去）',
      !!snapC.compareSides.left.viewState && !!snapC.compareSides.right.viewState)
    const rC = FC.restoreState(snapC)
    const rots = viewC.calls.filter((c) => c.setRotation)
    const sideVs = calls.filter((c) => c.k === 'sideViewState')
    check('逐侧 rotation 被换算成 setRotation 的 theta/phi（不是原样透传 thetaDeg/phiDeg）',
      rC.ok === true && rots.length === 2
        && rots.some((c) => c.opts && c.opts.side === 'left' && c.setRotation.theta === 30 && c.setRotation.phi === 10)
        && rots.some((c) => c.opts && c.opts.side === 'right' && c.setRotation.theta === 120 && c.setRotation.phi === 60),
      JSON.stringify(rots))
    check('逐侧相机状态经 setSideViewState 回设（左右各一次）',
      sideVs.length === 2 && sideVs.some((c) => c.side === 'left') && sideVs.some((c) => c.side === 'right'),
      JSON.stringify(sideVs))
  }

  // ★ 切晶体是换一张干净底图：不继承点阵点/特殊图层/90% 透明度
  view.userChanges({ showLatticePoints: true, opacity: 0.9, showOctahedral: true })
  F.applyActions([{ action: 'loadCrystal', params: { crystalId: 'fcc' } }])
  check('loadCrystal 清掉上一画面的特殊图层（点阵点/八面体）',
    view.props.showLatticePoints === false && view.props.showOctahedral === false,
    JSON.stringify({ lp: view.props.showLatticePoints, oct: view.props.showOctahedral }))
  check('loadCrystal 把透明度恢复为 0（避免演示后一直几乎看不见）',
    view.props.opacity === 0, String(view.props.opacity))
  const bad3 = F.applyActions([{ action: '根本不存在' }])
  check('未知动作被拒', bad3.ok === false && /未知动作/.test(bad3.failed[0].error))

  // 一批里既有合法又有非法：合法的照做，非法的单独报错（不整批回滚）
  const mix = F.applyActions([
    { action: 'setLayers', params: { layers: { atoms: true, bonds: true } } },
    { action: 'setView', params: { direction: '不存在的方向' } },
  ])
  check('混合批次：合法项生效、非法项单独报错',
    mix.applied.length === 1 && mix.failed.length === 1 && view.props.showBonds === true)

  check('setLayers 批量落到视图', view.props.showAtoms === true && view.props.showBonds === true)

  // setAtomVisibility 必须与已有记录合并，而不是整体覆盖
  view.userChanges({ atomVisibility: { Na: true, Cl: true } })
  F.applyActions([{ action: 'setAtomVisibility', params: { element: 'Cl', visible: false } }])
  check('setAtomVisibility 与已有记录合并（不覆盖其它元素）',
    view.props.atomVisibility.Na === true && view.props.atomVisibility.Cl === false,
    JSON.stringify(view.props.atomVisibility))

  // 外观越界被夹紧
  F.applyActions([{ action: 'setAppearance', params: { atomScale: 99 } }])
  check('外观参数越界被夹到上限（程序夹紧，不靠提示词）', view.props.atomScale === 2.0, String(view.props.atomScale))
  F.applyActions([{ action: 'setAppearance', params: { opacity: -5 } }])
  check('负值被夹到下限', view.props.opacity === 0)
  check('纯非数值被拒', F.applyActions([{ action: 'setAppearance', params: {} }]).ok === false)
  const tooTransparent = F.applyActions([{ action: 'setAppearance', params: { opacity: 0.9 } }])
  check('模型把透明度调到 90% 会被拒（否则后续画面几乎不可见）',
    tooTransparent.ok === false && /透明度/.test(tooTransparent.failed[0].error), JSON.stringify(tooTransparent))
  const safeTransparent = F.applyActions([{ action: 'setAppearance', params: { opacity: 0.5 } }])
  check('演示可用 50% 透明度', safeTransparent.ok === true && view.props.opacity === 0.5)

  // 视角与复位
  F.applyActions([{ action: 'setView', params: { direction: 'iso' } }])
  check('setView 落到视图', view.calls.some((c) => c.setView === 'iso'))
  F.applyActions([{ action: 'resetView', params: {} }])
  check('resetView 落到视图', view.calls.some((c) => c.resetView === true))
}

// ============================================================================
section('onAction：必须支持多订阅（crystal 自身的 _events 是单槽位）')
// ============================================================================
{
  const view = mkView()
  const F = createCrystalFacade({ view, catalog: CATALOG })
  const got1 = []
  const got2 = []
  const off1 = F.onAction((e) => got1.push(e.type))
  F.onAction((e) => got2.push(e.type))
  check('onAction 返回取消函数', typeof off1 === 'function')

  view.fire('viewstatechange', { theta: 1 })
  check('★ 两个订阅者都收到（不是单槽位互相顶掉）',
    got1.length === 1 && got2.length === 1, `got1=${JSON.stringify(got1)} got2=${JSON.stringify(got2)}`)

  off1()
  view.fire('loaded', { crystalId: 'fcc' })
  check('取消订阅后不再收到，另一个仍收到', got1.length === 1 && got2.length === 2)

  view.fire('atomTap', { element: 'Na' })
  check('原子拾取事件也转发（用于「点哪个原子」这类追问）', got2.includes('atomTap'))
  check('非函数订阅者被安全忽略', typeof F.onAction(null) === 'function')
}

// ============================================================================
section('其余契约方法')
// ============================================================================
{
  const view = mkView()
  const F = createCrystalFacade({ view, catalog: CATALOG })

  check('sceneVocabulary 可列出全部动作', F.sceneVocabulary.list().length === listActions().length)
  check('sceneVocabulary 的 list 带可选值（模型不必猜枚举）',
    F.sceneVocabulary.list().find((a) => a.action === 'setView').options.length === 4)
  check('图层说明齐备（每个图层都有教学含义）',
    Object.keys(LAYER_PROPS).every((k) => !!F.sceneVocabulary.layerNotes[k]))
  // ★ 界面按钮不该显示 atoms / hydrogenBonds 这种键名——用户看不懂。
  //   这条断言保证"新增图层却忘了加中文标签"会当场失败。
  {
    const { LAYER_LABELS, VIEW_LABELS, VIEW_DIRECTIONS } = await import('../actions.js')
    const noLabel = Object.keys(LAYER_PROPS).filter((k) => !LAYER_LABELS[k])
    check('每个图层都有中文短标签（按钮不显示英文键名）', noLabel.length === 0, noLabel.join(','))
    check('每个视角方向都有中文短标签',
      VIEW_DIRECTIONS.every((d) => !!VIEW_LABELS[d]), VIEW_DIRECTIONS.filter((d) => !VIEW_LABELS[d]).join(','))
    check('图层短标签与教学含义说明分工清楚（短标签更短）',
      Object.keys(LAYER_PROPS).every((k) => LAYER_LABELS[k].length <= 6))
    /**
     * ★★ 2026-12-02（用户："统一成「点阵型式」"）：图层标签必须与**界面上那个开关**
     *   的写法一致，否则学生听到「打开点阵点」却找不到按钮。这几个是用户点名过的。
     *   ★ 判据取自上游图层面板的文案（crystal-view/components/layer-control.js），
     *     不是凭印象写的。
     */
    const PANEL_WORDING = {
      latticePoints: '点阵型式',
      axes: '坐标轴',
      auxiliaryBody: '体对角线',
      auxiliaryFace: '面对角线',
      atoms: '原子',
      bonds: '化学键',
      octahedral: '八面体空隙',
      tetrahedral: '四面体空隙',
    }
    const mismatch = Object.entries(PANEL_WORDING).filter(([k, v]) => LAYER_LABELS[k] !== v)
    check('★ 图层标签与图层面板上的写法一致（学生要能对上按钮）',
      mismatch.length === 0,
      mismatch.map(([k, v]) => `${k}: 期望「${v}」实际「${LAYER_LABELS[k]}」`).join('；'))
  }

  const st = F.settings
  check('settings 是声明式 schema（可直接喂 settings-popup）',
    Array.isArray(st) && st.every((f) => f.key && f.type))
  check('settings 覆盖三个外观参数与晶胞模式',
    ['atomScale', 'stickRadius', 'opacity', 'cellDisplayMode'].every((k) => st.some((f) => f.key === k)))

  check('exportViewPNG 有画布时返回 dataURL', /^data:image/.test(F.exportViewPNG()))
  const noCanvas = mkView()
  delete noCanvas.canvas
  check('无画布时返回 null（不抛异常）', createCrystalFacade({ view: noCanvas, catalog: CATALOG }).exportViewPNG() === null)

  check('detailOf 取晶体元信息', F.detailOf('naCl').formula === 'NaCl' && F.detailOf('zzz') === null)
  check('crystalIds 列出全部 id', F.crystalIds().length === 2)
  check('门面自带 validate（工具层可复用，不必再实现一份）',
    F.validate('setView', { direction: 'top' }).params.direction === 'top')
}

// ============================================================================
section('动作气泡：参数要说人话（不出现图层键名 / 原始 JSON）')
// ============================================================================
/**
 * ★★ 2026-12-02（用户："动作气泡也改一下"）：
 *   气泡原先把参数按 `k=v` 直接打出来，界面上是
 *   `批量切换图层（layers={"atoms":true,"bonds":false,…}）`——键名、原始 JSON、
 *   还把**没被改动**的 false 项一并列出。这里守两件事：
 *     ① 常见动作必须给出人话（图层名带"图层"、晶体用显示名、视角用中文）；
 *     ② **任何**动作的返回都不得包含 `=`、`{`、`[` 这些"原始参数"的痕迹——
 *        将来新增动作若忘了格式化，只要它落回默认渲染就一定要返回 null，
 *        而不是半格式化（那种最容易被当成"已经改好了"）。
 */
{
  const { describeAction, VOCAB, LAYER_PROPS } = await import('../actions.js')
  const nameOf = (id) => ({ fcc: 'Cu 型晶体', naCl: 'NaCl(岩盐)型' }[id] || '')
  const opts = { crystalName: nameOf }

  const layersText = describeAction('setLayers', { layers: { atoms: true, wireframe: true, auxiliaryBody: false } }, opts)
  check('setLayers → 说清开了哪几层、关了哪几层',
    /打开原子图层、晶胞线框图层/.test(layersText) && /关闭体对角线图层/.test(layersText),
    layersText)
  check('★ setLayers 的文案里没有图层键名',
    !/\b(atoms|wireframe|auxiliaryBody)\b/.test(layersText), layersText)
  check('★ setLayers 的文案里没有原始 JSON / 等号',
    !/[={}[\]]|true|false/.test(layersText), layersText)

  const loadText = describeAction('loadCrystal', { crystalId: 'naCl' }, opts)
  check('loadCrystal 用晶体显示名（不是 naCl 这种 id）',
    loadText.includes('NaCl(岩盐)型') && !loadText.includes('naCl'), loadText)

  const viewText = describeAction('setView', { direction: 'iso' }, opts)
  check('setView 用中文视角名（不是 iso）', /等轴/.test(viewText) && !/\biso\b/.test(viewText), viewText)

  check('highlightAtoms 说"高亮 Na、Cl"',
    /高亮 Na、Cl/.test(describeAction('highlightAtoms', { elements: ['Na', 'Cl'] }, opts)))
  check('setAtomVisibility 说"隐藏 Cl"',
    /隐藏 Cl/.test(describeAction('setAtomVisibility', { element: 'Cl', visible: false }, opts)))
  check('setCellDisplayMode 用"惯用晶胞/原胞"',
    /原胞/.test(describeAction('setCellDisplayMode', { mode: 'primitive' }, opts)))
  check('setAppearance 用"透明度 0.4"（不是 opacity=0.4）',
    /透明度 0\.4/.test(describeAction('setAppearance', { opacity: 0.4 }, opts))
    && !/opacity/.test(describeAction('setAppearance', { opacity: 0.4 }, opts)))

  // 完全没格式化的动作必须返回 null：让面板回退到「标签（k=v）」，
  // 而不是返回半句人话（那会让人以为参数已经被翻译过了）
  check('setEquivalentOrigin 没有专门文案 → 返回 null（交给面板默认渲染）',
    describeAction('setEquivalentOrigin', { origin: 'Cl' }, opts) === null)

  // 全动作扫描：返回非空的必须干净；返回 null 的必须真的"没法说人话"
  const dirty = []
  const SAMPLE = {
    loadCrystal: { crystalId: 'fcc' },
    setLayer: { layer: 'atoms', visible: false },
    setLayers: { layers: { octahedral: true, interstices: true } },
    resetLayers: {},
    setView: { direction: 'front' },
    resetView: {},
    setRotation: { theta: 45, phi: 30 },
    setAutoRotate: { on: true, speed: 15 },
    setCellDisplayMode: { mode: 'conventional' },
    setAtomVisibility: { element: 'Na', visible: true },
    setAppearance: { atomScale: 1.2 },
    highlightAtoms: { elements: ['Na'] },
    openCompareView: { a: 'naCl', b: 'fcc' },
    setEquivalentOrigin: {},
  }
  for (const k of Object.keys(VOCAB)) {
    const out = describeAction(k, SAMPLE[k] || {}, opts)
    if (out == null) continue
    if (/[={}[\]]|true|false/.test(out)) dirty.push(k + ' → ' + out)
    for (const id of Object.keys(LAYER_PROPS)) {
      if (new RegExp('\\b' + id + '\\b').test(out)) dirty.push(k + ' → ' + out)
    }
  }
  check('★ 所有动作的文案都不含原始参数（键名/JSON/布尔值）', dirty.length === 0, dirty.slice(0, 3).join(' | '))
}

// ============================================================================
section('任意角度旋转 / 自动旋转（校验 clamp、人话、快照、逐侧）')
// ============================================================================
/**
 * ★ 2026-12：用户要"自动旋转 + AI 任意角度"。
 *   这里守四件事，都是"不报错但会让人以为功能没做"的类型：
 *     ① 越界角度必须**程序化**归一/夹紧（theta 725→5，phi 210→180，speed 100→60）；
 *     ② 非数值/缺参数必须**拒绝**，不能悄悄按 0 处理；
 *     ③ 动作气泡要说人话（水平 45°、倾斜 30° / 开启（15°/秒）），不能落回原始参数；
 *     ④ 快照必须带 rotation / autoRotate，否则模型看不到自己设过的角度。
 */
{
  const r1 = validate('setRotation', { theta: 725, phi: 210 })
  check('setRotation：theta 归一到 [0,360)、phi 夹到 [0,180]',
    !r1.err && Math.abs(r1.params.theta - 5) < 1e-9 && r1.params.phi === 180,
    JSON.stringify(r1))
  const rNeg = validate('setRotation', { theta: -45, phi: -10 })
  check('setRotation：负角也归一/夹紧（-45→315，-10→0）',
    !rNeg.err && rNeg.params.theta === 315 && rNeg.params.phi === 0, JSON.stringify(rNeg))
  check('setRotation：缺 phi 被拒（不允许"只转一半"）',
    !!validate('setRotation', { theta: 45 }).err)
  check('setRotation：非数值被拒',
    !!validate('setRotation', { theta: 'abc', phi: 30 }).err)

  const a1 = validate('setAutoRotate', { on: true, speed: 100 })
  check('setAutoRotate：speed 越界夹到 60', !a1.err && a1.params.speed === 60, JSON.stringify(a1))
  const a2 = validate('setAutoRotate', { on: true, speed: 1 })
  check('setAutoRotate：speed 越界夹到 2', !a2.err && a2.params.speed === 2, JSON.stringify(a2))
  const a3 = validate('setAutoRotate', { on: false })
  check('setAutoRotate：speed 可省略，只带 on', !a3.err && a3.params.on === false && a3.params.speed === undefined,
    JSON.stringify(a3))
  check('setAutoRotate：on 不是布尔值时拒绝',
    !!validate('setAutoRotate', { on: 'yes' }).err)

  const rotText = describeAction('setRotation', { theta: 45, phi: 30 })
  check('setRotation 的人话是「转到指定角度（水平 45°、倾斜 30°）」',
    /转到指定角度/.test(rotText) && /水平 45°/.test(rotText) && /倾斜 30°/.test(rotText)
      && !/theta|phi|=/.test(rotText), rotText)
  const autoText = describeAction('setAutoRotate', { on: true, speed: 15 })
  check('setAutoRotate 的人话是「自动旋转（开启（15°/秒））」',
    /自动旋转/.test(autoText) && /开启/.test(autoText) && /15°\/秒/.test(autoText)
      && !/speed|=/.test(autoText), autoText)
  check('setAutoRotate 关闭时说「关闭」',
    /自动旋转/.test(describeAction('setAutoRotate', { on: false }))
      && /关闭/.test(describeAction('setAutoRotate', { on: false })))

  const view = mkView({
    __viewState: { thetaDeg: 45, phiDeg: 30, autoRotate: true, autoRotateSpeed: 15 },
  })
  const F = createCrystalFacade({ view, catalog: CATALOG })
  const rr = F.applyActions([{ action: 'setRotation', params: { theta: 45, phi: 30 } }])
  check('setRotation 落到视图的专用方法（不是 setProps）',
    rr.ok === true && view.calls.some((c) => c.setRotation && c.setRotation.theta === 45 && c.setRotation.phi === 30),
    JSON.stringify(rr))
  const ra = F.applyActions([{ action: 'setAutoRotate', params: { on: true, speed: 15 } }])
  check('setAutoRotate 落到视图的专用方法并带 speed',
    ra.ok === true && view.calls.some((c) => c.setAutoRotate === true && c.speed === 15),
    JSON.stringify(ra))
  const rrSide = F.applyActions([{ action: 'setRotation', params: { theta: 200, phi: 120, side: 'right' } }])
  check('setRotation 的 side 传到视图 opts（对比页据此只转右侧）',
    rrSide.ok === true && view.calls.some((c) => c.setRotation && c.opts && c.opts.side === 'right'),
    JSON.stringify(view.calls.slice(-2)))

  const snap = F.getSnapshot()
  check('快照带 rotation（thetaDeg/phiDeg）',
    snap.rotation && snap.rotation.thetaDeg === 45 && snap.rotation.phiDeg === 30,
    JSON.stringify(snap.rotation))
  check('快照带 autoRotate 与速度',
    snap.autoRotate === true && snap.autoRotateSpeed === 15,
    JSON.stringify({ autoRotate: snap.autoRotate, speed: snap.autoRotateSpeed }))

  // 对比页：逐侧动作必须只落到指定一侧
  const rotations = []
  const autos = []
  const fakeCompare = {
    _leftCanvas: null,
    getViewProps: () => ({ crystalId: 'naCl', sides: {} }),
    applyIntent: () => {},
    applySideProps: () => {},
    applyRotation: (side, angles) => { rotations.push({ side, angles }); return true },
    applyAutoRotate: (side, on, speed) => { autos.push({ side, on, speed }); return true },
    openCompareWith: () => {},
  }
  const cad = createComparePageAdapter(fakeCompare)
  cad.setRotation({ theta: 200, phi: 120 }, { side: 'right' })
  check('对比页 setRotation(side:right) 只调用右侧',
    rotations.length === 1 && rotations[0].side === 'right'
      && rotations[0].angles.theta === 200 && rotations[0].angles.phi === 120,
    JSON.stringify(rotations))
  cad.setAutoRotate(true, 15, { side: 'left' })
  check('对比页 setAutoRotate(side:left) 只调用左侧',
    autos.length === 1 && autos[0].side === 'left' && autos[0].on === true && autos[0].speed === 15,
    JSON.stringify(autos))
  rotations.length = 0
  cad.setRotation({ theta: 45, phi: 30 })
  check('对比页 setRotation 不带 side 时默认 both', rotations.length === 1 && rotations[0].side === 'both',
    JSON.stringify(rotations))
}

// ============================================================================
section('动作词汇表本身')
// ============================================================================
{
  const acts = listActions()
  check('每个动作都有 group/desc/params', acts.every((a) => a.group && a.desc && a.params !== undefined))
  check('动作名不重复', new Set(acts.map((a) => a.action)).size === acts.length)
  check('validate 对空参数给出明确 err（而非抛异常）',
    typeof validate('setView', {}).err === 'string')
  check('validate 未传 ctx 时不校验 id 存在性（宽松模式，供非 agent 场景用）',
    validate('loadCrystal', { crystalId: '任意' }).params.crystalId === '任意')
}

// ============================================================================
section('逐元素配色的周期表布局（位置表与元素表必须逐符号咬合）')
// ============================================================================
{
  // ★ 为什么守这个：位置表（`periodic-layout.js`）与元素表是**两份数据**，
  //   漏一个符号的表现是"周期表上凭空少一个格子"——不报错，也不会有人想到是位置表。
  //   反过来，位置表里多出来的符号会画出一个**点不动的空格子**。
  const items = elementColorItems()
  const syms = Object.keys(elementsData)
  check('元素表是 103 个元素（H…Lr）', syms.length === 103, String(syms.length))
  const missing = syms.filter((s) => !PERIODIC_POS[s])
  check('每个元素都能在周期表上定位（无遗漏）', missing.length === 0, missing.join(','))
  const extra = Object.keys(PERIODIC_POS).filter((s) => !syms.includes(s))
  check('位置表里没有元素表之外的符号', extra.length === 0, extra.join(','))

  const seen = new Set()
  let bad = 0
  for (const s of syms) {
    const p = PERIODIC_POS[s]
    if (!p || p[0] < 1 || p[0] > PERIODIC_ROWS || p[1] < 1 || p[1] > PERIODIC_COLS) { bad++; continue }
    const k = p[0] + ':' + p[1]
    if (seen.has(k)) bad++
    seen.add(k)
  }
  check('行列都在范围内且无两个元素抢同一格', bad === 0, `异常 ${bad} 个`)
  check('f 区下挂两行、主表留出空隙行',
    PERIODIC_GAP_ROW === 8 && PERIODIC_POS.La[0] === 6 && PERIODIC_POS.Ce[0] === 9
    && PERIODIC_POS.Ac[0] === 7 && PERIODIC_POS.Th[0] === 10)
  check('镧系/锕系各 14 个元素',
    syms.filter((s) => PERIODIC_POS[s][0] === 9).length === 14
    && syms.filter((s) => PERIODIC_POS[s][0] === 10).length === 14)

  check('配色项带上了周期表要用的 name/period/group',
    items.length === 103
    && items.every((it) => it.period >= 1 && it.group >= 1 && typeof it.name === 'string'))
  check('配色项按原子序数排序（周期表的阅读顺序）',
    items.every((it, i) => i === 0 || it.order >= items[i - 1].order))
  // 氢是近白色底 —— 弹层要据此给深色字（readableOn），这里只保证这一格真的存在
  const h = items.find((it) => it.key === 'H')
  check('氢在 (1,1)', !!h && h.period === 1 && h.group === 1)
}

// ============================================================================
// 主动提示的规则必须看**能力**，不能只看"停留久"
//
// ★★ 2026-10-12（用户报："CaF₂ 没空隙图层，不用在看 CaF₂ 时提醒"）：
//   那条规则原先只判 `crystal.id` 存在 + 停留 > 45s ⇒ **在任何晶体上**都会建议
//   "打开空隙图层"，而空隙只有最密堆积（fcc/hcp）才有数据 —— 在 CaF₂ / NaCl 上
//   打开了什么都没有 ✗。这里直接调**真实规则**，把两边行为都钉住。
// ============================================================================
{
  const { default: crystalDesc } = await import('../../../packages/agent-core/registry/descriptors/crystal.js')
  const rule = (crystalDesc.proactiveRules || []).find((r) => r.id === 'crystal-idle-structure')
  check('晶体描述符里有「停留久 → 建议空隙图层」这条规则', !!rule)
  if (rule) {
    const idle = { idleMs: 60000, recentActions: [] }
    check('CaF₂（无空隙层）不提示',
      rule.check(idle, { crystal: { id: 'caf2' }, intersticesAvailable: false }) === false)
    check('Cu 型 fcc（有空隙层）会提示',
      rule.check(idle, { crystal: { id: 'fcc' }, intersticesAvailable: true }) === true)
    check('拿不到能力字段时宁可不提示',
      rule.check(idle, { crystal: { id: 'fcc' } }) === false)
    check('有空隙层但刚操作过不提示',
      rule.check({ idleMs: 60000, recentActions: [1, 2, 3] }, { crystal: { id: 'fcc' }, intersticesAvailable: true }) === false)
  }
  // 快照必须**发布**这个能力字段：规则靠它判断，缺了这个字段就等于永远不提示。
  // ★ 用本文件已有的 mkView（它满足门面的完整视图契约），不要另造一个残缺的假 view。
  const fNo = createCrystalFacade({ view: mkView({ showIntersticeControl: false }) })
  check('页面说没有空隙层时，快照里 intersticesAvailable = false',
    fNo.getSnapshot().intersticesAvailable === false, JSON.stringify(fNo.getSnapshot().intersticesAvailable))
  const fYes = createCrystalFacade({ view: mkView({ showIntersticeControl: true }) })
  check('页面说有空隙层时，快照里 intersticesAvailable = true',
    fYes.getSnapshot().intersticesAvailable === true, JSON.stringify(fYes.getSnapshot().intersticesAvailable))
}

// ============================================================================
// 控制面板的颜色必须**随主题**（用户要求），且不得再出现写死的深色字面量
//
// ★★ 2026-10-12（用户："控制面板颜色随界面风格变化"）：
//   这块面板原先是**恒深色**（写死 rgba(30,30,50,.95) + 一片 rgba(255,255,255,x)），
//   浅色主题下它是一整块黑，与界面不一致 ✗。
//   改法：表面与文字一律走主题令牌（--card/--card-2/--text/--text-dim/--line/--line-soft/--accent），
//   并把原值留在 fallback 位（独立 H5 页没有令牌，外观逐字不变）。
//   本守卫钉住"不许再写死"：任何 `color:`/`background:` 的值里出现裸的
//   rgba(255,255,255,…) 都算违约 —— 允许的形式只有 `var(--x, rgba(255,255,255,…))`。
//   ★ 每个图层自己的语义色（--toggle-color）**不在**此列：那是数据语义，不该随主题漂。
// ============================================================================
{
  const lcSrc = readFileSync(new URL('../../../packages/crystal-view/components/layer-control.js', import.meta.url), 'utf8')
  const bare = []
  for (const line of lcSrc.split('\n')) {
    const t = line.trim()
    if (!/^(color|background)\s*:/.test(t)) continue
    if (!/rgba\(255,\s*255,\s*255/.test(t)) continue
    // 合法形式：值里先出现 var(--…, rgba(255,255,255,…))；非法：直接以 rgba 起头
    if (!/var\(--[a-z0-9-]+,\s*rgba\(255,\s*255,\s*255/.test(t) && !/linear-gradient\([^)]*var\(--/.test(t)) bare.push(t.slice(0, 70))
  }
  check('控制面板没有写死的浅色字面量（必须包在主题令牌的 fallback 位里）', bare.length === 0, bare.join(' ｜ '))
  check('面板表面走主题令牌（--card / --text）',
    /background:\s*var\(--card,/.test(lcSrc) && /color:\s*var\(--text,/.test(lcSrc))

  // ─────────────────────────────────────────────────────────────────────────
  // 原子标签必须**能被原子球遮挡**（用户："原子标签应可被原子球遮挡"）
  //
  // ★★ 2026-10-12：原先 SpriteMaterial 写的是 `depthTest: false` ⇒ 标签永远画在
  //   所有原子之上 ✗（后面的 Na 标签会盖在挡着它的 Cl 球上）。
  //   打开深度测试后还必须把标签从**原子中心**朝相机挪出自己那颗球，
  //   否则一开深度测试标签会被自己吃掉 ✗（两件事必须同时成立）。
  // ─────────────────────────────────────────────────────────────────────────
  const sbSrc = readFileSync(new URL('../../../packages/crystal-view/lib/scene-builder.js', import.meta.url), 'utf8')
  // ★ 剥注释再判：我在注释里引用了**旧写法** `depthTest: false` 做说明，
  //   不剥的话棘轮会扫到注释里的它并报红（本仓库第三次踩这个坑，前两次是
  //   tokens.css 的 prefers-color-scheme 与 viewer-canvas 的旧复位写法）。
  const sbCode = sbSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/^\s*\*.*$/gm, '')
  const labelFn = (sbCode.match(/function buildAtomLabels\([\s\S]*?\n\}/) || [''])[0]
  check('原子标签开启深度测试（可被球遮挡）',
    /depthTest:\s*true/.test(labelFn) && !/depthTest:\s*false/.test(labelFn))
  check('标签每帧朝相机挪出自己那颗球（否则会被自己吃掉）',
    /_labelOffset/.test(labelFn) && /onBeforeRender/.test(labelFn) && /getWorldDirection/.test(labelFn))
  check('偏移量按原子半径取（各元素球大小不同）',
    /atomGroup\.radius \|\| 1\.0\) \* sizeFactor \* atomScale/.test(labelFn))
}

// ============================================================================
// 能力判据（空隙图层 / 氢键 / 分子晶体）取自晶体数据 —— 只此一处
//
// ★★ 2026-10-12（用户："没空隙显示功能的结构，设置中就不要显示空隙显示了；
//   有氢键的结构，设置中也应可控制氢键的显隐"）：
//   查看页原先用写死的白名单 ['fcc','hcp']，对比页原先**无条件**显示空隙项、
//   氢键项还用**左侧**晶体的标志 ✗ ⇒ 抽到 capabilities.js 一处判。
//   守卫连"嵌套 vs 顶层"这个坑一起钉住：数据里是 interstices.octahedral（嵌套），
//   第一版按顶层判，结果连 fcc 都被判成"没有空隙图层"✗（正例当场抓到）。
// ============================================================================
{
  const { crystalCaps, hasIntersticeData } = await import('../capabilities.js')
  const fcc = { interstices: { octahedral: { positions: [] }, tetrahedral: { positions: [] } } }
  const ice = { atoms: [{ element: 'O' }], hydrogenBonds: [{ a: 1 }] }
  const naCl = { atoms: [{ element: 'Na' }, { element: 'Cl' }] }
  check('最密堆积有空隙图层（嵌套写法）', hasIntersticeData('fcc', fcc) === true)
  check('旧式顶层写法也认（数据搬家不静默失效）', hasIntersticeData('x', { octahedral: {} }) === true)
  check('NaCl / 冰没有空隙图层', hasIntersticeData('naCl', naCl) === false && hasIntersticeData('ice', ice) === false)
  check('氢键能力来自数据（冰有、NaCl 没有）',
    crystalCaps('ice', ice).hydrogenBonds === true && crystalCaps('naCl', naCl).hydrogenBonds === false)
  check('分子晶体按 id 判定（CO2/I2 是分子晶体但不含氢键）',
    crystalCaps('co2', {}).molecular === true && crystalCaps('i2', {}).molecular === true && crystalCaps('naCl', {}).molecular === false)
}

// ============================================================================
// 晶典在线：**双击复位**（用户要求）
//
// ★★ 2026-10-12：这条其实是"半接线"—— 宿主页（apps/web/src/pages/compare.js 的 _onResetView）
//   早就把 `resetview` 事件接好了，注释里甚至写着"联动模式下双击一侧时同步重置另一侧"，
//   但**画布从来没绑过 dblclick** ✗ ⇒ 那段逻辑永远跑不到。
//   守卫两件事：① 画布绑了 dblclick；② 处理里**既 resetView() 又派发 resetview**
//   （少了后半句，对比页的联动同步就断了；少了前半句，双击就没作用）。
// ============================================================================
{
  const vcSrc = readFileSync(new URL('../../../packages/crystal-view/components/viewer-canvas.js', import.meta.url), 'utf8')
  check('画布绑定了 dblclick', /addEventListener\('dblclick'/.test(vcSrc))
  const dbl = (vcSrc.match(/this\._onDblClick = \(e\) => \{[\s\S]{0,400}?\n    \}/) || [''])[0]
  check('双击里既复位又派发 resetview（宿主靠它做联动同步）',
    /this\.resetView\(\)/.test(dbl) && /_triggerEvent\('resetview'\)/.test(dbl), dbl.replace(/\s+/g, ' ').slice(0, 90))
}

// ============================================================================
// 默认**不做垂直偏移**（用户："晶体中心应该在剩余空白中心，之前改成偏上了，该回去"）
//
// ★★ 2026-10-12：这里曾有个写死的 `DEFAULT_PAN_Y_FACTOR = 0.12`，注释是
//   "晶体偏上，避开底部控制面板" —— 底部浮层时代的补偿。现在画布本身已经避开面板
//   （桌面：面板在左侧；窄屏：画布高度让出面板那一条）⇒ 再上移 12% 就是**双重补偿**，
//   实测结构中心比画布中心高约 9%（窄屏）/13%（查看页旧布局）✗。
//   ★ 判据：要"避开某块 UI"就让**画布**避开它；不要在相机上加与 UI 尺寸无关的魔数。
// ============================================================================
{
  const vcSrc = readFileSync(new URL('../../../packages/crystal-view/components/viewer-canvas.js', import.meta.url), 'utf8')
  check('默认垂直偏移因子为 0（结构居中于剩余可见区）', /const DEFAULT_PAN_Y_FACTOR = 0\b/.test(vcSrc))
  check('默认平移偏移确实按该因子算（改因子也生效）', /_getDefaultPanOffset\(radius\)[\s\S]{0,120}?DEFAULT_PAN_Y_FACTOR/.test(vcSrc))
}

// ============================================================================
// 双击复位 = 回到**进入时的原视角**（用户："对比模式中，双击应该恢复到原本视角（图1），
// 而不是现在的双击变小（图2）"）
//
// ★★ 2026-10-12：进入时的视角是**按晶体拟合**的（radius≈19 / frustum≈17），而 resetView()
//   原先回到写死的 `DEFAULT_RADIUS = 35` 与 `× 1.2` 的 frustum ✗ ⇒ "复位"变成"缩小"。
//   修法：拟合时记下原视角（_captureHomeView），复位时回到它；frustum 按**当前**宽高比重算
//   （面板开合 / 布局切换会改宽高比，记死数字会在那时错位）。
//   守卫钉三件事：① resetView 用 _homeView；② 拟合路径确实记了 _homeView；
//   ③ frustum 走共用式子 _applyFrustumFor（旧的两处 `× 1.2` 一个字面量都不许留）。
// ============================================================================
{
  const vcSrc = readFileSync(new URL('../../../packages/crystal-view/components/viewer-canvas.js', import.meta.url), 'utf8')
  // ★ 剥注释再判：第一版没剥，而我在注释里引用了那段**旧写法**做说明，
  //   棘轮当场扫到注释里的它并报红（与 tokens.css 的 prefers-color-scheme 那次同一个坑）。
  const vcCode = vcSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/^\s*\*.*$/gm, '')
  const reset = (vcCode.match(/resetView\(\) \{[\s\S]{0,900}?\n  \}/) || [''])[0]
  check('复位回到记录的原视角（_homeView），而不是写死的 DEFAULT_RADIUS',
    /_homeView/.test(reset) && !/DEFAULT_RADIUS\)/.test(reset.replace(/home\.radius/g, '')))
  check('拟合路径记下了原视角（_captureHomeView 被调用）', /this\._captureHomeView\(/.test(vcCode))
  check('frustum 走共用式子 _applyFrustumFor（拟合与复位各一处）',
    (vcCode.match(/_applyFrustumFor\(/g) || []).length >= 2 && !/DEFAULT_RADIUS \* 1\.2/.test(vcCode))
}

// ============================================================================
// 对比页「联动」= 姿态同步、缩放**只在滚轮/复位时**同步
//
// ★★ 2026-12-06（用户："对比模式两侧大小不一致，手动旋转后变糟"）：
//   根因是旧实现把整份 viewState 抄给另一侧，而旋转事件里也带着 frustumSize
//   ⇒ 旋转一次就改掉另一侧的缩放。这条守卫直接钉住**纯规则**：
//     · rotate/pan/auto 的补丁里绝不能出现 frustumSize / radius；
//     · zoom 的补丁必须带 frustumSize；
//     · 两侧初始视景体统一取较大值（同一晶胞边长 ⇒ 同样像素长度）。
// ============================================================================
{
  const state = {
    theta: 0.7854, phi: 0.9553, radius: 20.9666, frustumSize: 23.2515,
    panOffset: { x: 1, y: 2, z: 0 }, target: { x: 0, y: 0, z: 0 },
    crystalQuat: { x: 0.1, y: 0.2, z: 0.3, w: 0.9 },
    thetaDeg: 30, phiDeg: 15, autoRotate: false, autoRotateSpeed: 12,
  }
  const rot = linkedViewPatch(state, 'rotate')
  check('★ 旋转联动只抄姿态：不带 frustumSize', rot && rot.frustumSize === undefined, JSON.stringify(rot))
  check('★ 旋转联动只抄姿态：不带 radius（相机距离也不该被改写）', rot && rot.radius === undefined, JSON.stringify(rot))
  check('旋转联动确实抄了晶体朝向与角度',
    !!rot && rot.thetaDeg === 30 && !!rot.crystalQuat && !!rot.panOffset, JSON.stringify(rot))
  const pan = linkedViewPatch(state, 'pan')
  check('平移联动只抄姿态（同样不动缩放）', !!pan && pan.frustumSize === undefined && pan.radius === undefined)
  const zoom = linkedViewPatch(state, 'zoom')
  check('★ 滚轮缩放联动抄 frustumSize（两侧一起放大/缩小）',
    !!zoom && zoom.frustumSize === 23.2515 && zoom.thetaDeg === undefined, JSON.stringify(zoom))
  const reset = linkedViewPatch(state, 'reset')
  check('双击复位/预置视角是整份同步（含缩放，两侧一起回去）',
    !!reset && reset.frustumSize === 23.2515 && reset.radius === 20.9666)
  check('★ 两侧初始视景体统一取较大值（同一缩放才可比）', commonFrustumSize(15.3593, 23.2515) === 23.2515)
  check('两侧视景体本来就相同时不重复改动', commonFrustumSize(23.2515, 23.2515) === null)
}

// ============================================================================
// 抬起鼠标时：**先复位拖拽状态，再做可能抛异常的事**
//
// ★★ 2026-10-12（用户："对比模式点击原子，没触发原子信息弹窗，反而使得鼠标一动晶体就跟着旋转"）：
//   `_onMouseUp` 原先"先射线检测、后 ms.isDown = false"，而检测会触发宿主 atomTap 回调；
//   宿主一抛异常（对比页调了宿主里不存在的 window.wx ✗），复位那行就被跳过 ⇒
//   拖拽状态永远停在"按下" ⇒ 此后不按键、只移动鼠标画面也跟着转 ✗。
//   守卫钉两条：① 复位在检测**之前**；② 检测包在 try/catch 里（坏回调不许卡死交互）。
// ============================================================================
{
  const vcSrc2 = readFileSync(new URL('../../../packages/crystal-view/components/viewer-canvas.js', import.meta.url), 'utf8')
  const up = (vcSrc2.match(/_onMouseUp\(e\) \{[\s\S]*?\n  \}/) || [''])[0]
  const iReset = up.indexOf('ms.isDown = false')
  const iHit = up.indexOf('_hitTest(')
  check('抬起时先复位拖拽状态、再射线检测（顺序反了会被宿主异常卡死）',
    iReset >= 0 && iHit >= 0 && iReset < iHit, `reset@${iReset} hit@${iHit}`)
  check('射线检测（会触发宿主回调）包在 try/catch 里',
    /_hitTest\([\s\S]{0,200}?\} catch/.test(up) || /try \{\s*\n\s*this\._hitTest/.test(up))
}

// ============================================================================
// ---------------------------------------------------------------------------
console.log('【⑨ 晶胞裁剪 + 逐侧操作】')
// ---------------------------------------------------------------------------
{
  const v = validate('setLayer', { layer: 'partialAtoms', visible: true })
  check('晶胞裁剪是合法图层（side 默认 both）',
    !!v && !v.err && v.params.layer === 'partialAtoms' && v.params.side === 'both', JSON.stringify(v))

  const view = mkView()
  const F = createCrystalFacade({ view, catalog: CATALOG })
  const r = F.applyActions([{ action: 'setLayer', params: { layer: 'partialAtoms', visible: true } }])
  check('setLayer(partialAtoms) 下发成功', !!r && r.ok !== false, JSON.stringify(r).slice(0, 120))
  check('视图收到 partialAtoms=true（viewer 早已实现该属性）', view.props.partialAtoms === true)
  check('快照的 layersOn 如实反映晶胞裁剪', F.getSnapshot().layersOn.indexOf('partialAtoms') >= 0,
    JSON.stringify(F.getSnapshot().layersOn))

  const view2 = mkView()
  const F2 = createCrystalFacade({ view: view2, catalog: CATALOG })
  const seen = []
  view2.setProps = (patch, opts) => { seen.push({ patch, opts }) }
  F2.applyActions([{ action: 'setLayer', params: { layer: 'octahedral', visible: true, side: 'right' } }])
  check('★ side 被传到 setProps 第二参（对比页据此只改右侧）',
    seen.length === 1 && seen[0].opts && seen[0].opts.side === 'right', JSON.stringify(seen))

  const bad = validate('setLayer', { layer: 'atoms', visible: true, side: 'middle' })
  check('非法 side（middle）被拒绝，而不是静默当 both', !!bad && !!bad.err, JSON.stringify(bad))

  const applied = []
  const fakePage = {
    _leftCanvas: null,
    getViewProps: () => ({ crystalId: 'naCl', sides: null }),
    applyIntent: () => {},
    applySideProps: (side, patch) => { applied.push({ side, patch }); return true },
    openCompareWith: () => {},
  }
  const ad = createComparePageAdapter(fakePage)
  ad.setProps({ showOctahedral: true }, { side: 'right' })
  check('对比页 side=right → 只改右侧', applied.length === 1 && applied[0].side === 'right', JSON.stringify(applied))
  applied.length = 0
  ad.setProps({ partialAtoms: true }, { side: 'left' })
  check('对比页 side=left 时晶胞裁剪只作用左侧',
    applied.length === 1 && applied[0].side === 'left' && applied[0].patch.partialAtoms === true, JSON.stringify(applied))
  applied.length = 0
  ad.setProps({ showOctahedral: true })
  check('不带 side 时仍然两侧同改（向后兼容）', applied.length === 2, JSON.stringify(applied))

  /**
   * ★★ 2026-12-04（用户："演示跨到对比页后，后面两步 setAppearance 没执行"）：
   *   `side` 是动作层的跨动作参数，不属于视图属性。它若混进 patch，会被对比页
   *   "未知字段一律抛错"拦下（错误文本：对比页暂不支持动作参数 side）。
   *   这里钉住：适配器遇到 patch 里的 side 必须**忽略**，外观字段照常下发。
   */
  applied.length = 0
  let threw = false
  try {
    ad.setProps({ atomScale: 0.55, side: 'both' }, { side: 'both' })
  } catch (e) { threw = true }
  check('对比页忽略混进 patch 的 side（不再报"暂不支持 side"）',
    !threw && applied.length === 2 && applied[0].patch.atomScale === 0.55
      && !Object.prototype.hasOwnProperty.call(applied[0].patch, 'side'),
    JSON.stringify({ threw, applied }))

  // 门面侧同样不能把 side 混进外观 patch
  {
    const viewA = mkView()
    const seenA = []
    viewA.setProps = (patch, opts) => { seenA.push({ patch, opts }) }
    const FA = createCrystalFacade({ view: viewA, catalog: CATALOG })
    FA.applyActions([{ action: 'setAppearance', params: { atomScale: 0.55, side: 'left' } }])
    check('setAppearance 只下发表观字段，side 走第二参',
      seenA.length === 1 && seenA[0].patch.atomScale === 0.55
        && !Object.prototype.hasOwnProperty.call(seenA[0].patch, 'side')
        && seenA[0].opts && seenA[0].opts.side === 'left',
      JSON.stringify(seenA))
  }

  /**
   * ★★ 2026-12-04（用户："标签会被球壳挡住，却不会被晶胞裁剪截面挡住" /
   *   "先把 Cl⁻ 隐去之后仍然出现薄片"）：两条都是"可见性只处理了原子"。
   *   Node 侧没有 OffscreenCanvas，无法真的建标签纹理，故这里用源码守卫钉住
   *   三处必须同时成立的结构：
   *     ① 标签的**共享** SpriteMaterial 被并入 atomsGroup.clipMaterials（不是每个 sprite 一份）；
   *     ② cap 带 `_element`，可见性层才能按元素隐藏它；
   *     ③ viewer 的 `_updateVisibility` 真的遍历了 clipCaps。
   */
  {
    const sbSrc = readFileSync(new URL('../../../packages/crystal-view/lib/scene-builder.js', import.meta.url), 'utf8')
    const sbCode = sbSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    check('标签共享材质并入 clipMaterials（受同一套裁剪平面）',
      /group\.userData\.materials\s*=\s*elementMaterials/.test(sbCode)
        && /clipMaterials\.push\(\.\.\.Object\.values\(groups\.atomLabels\.userData\.materials\)\)/.test(sbCode))
    check('标签材质是在 applyWorldClipPlanes 之前并入的（否则第一轮没有平面）',
      sbCode.indexOf('Object.values(groups.atomLabels.userData.materials)')
        < sbCode.indexOf('applyWorldClipPlanes(groups.atoms, crystalRoot, THREE)'))
    check('cap Mesh 带 _element（可见性层据此按元素隐藏）',
      /capMesh\._element\s*=\s*atomGroup\.element/.test(sbCode))

    const vcSrc = readFileSync(new URL('../../../packages/crystal-view/components/viewer-canvas.js', import.meta.url), 'utf8')
    const vcCode = vcSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    check('viewer 可见性层遍历 clipCaps 并按 _element 裁决',
      /s\.groups\.clipCaps[\s\S]{0,700}?clipCaps\.traverse\([\s\S]{0,300}?child\._element/.test(vcCode))
  }
}

// ============================================================================
// 对比题的**节点权限**：quiz 节点要拿到它，且不能因此拿到判卷能力
//
// ★★ 2026-11-29：`quizGen` 角色从"一个工具名"扩成"一组工具名"
//   （generateQuiz + generateCompareQuiz），`resolveTools` 相应支持数组。
//   这条守卫钉两件事：
//     ① 数组真的被解析成**两个**工具（不是被当成一个名字加进去、静默失效）；
//     ② 「quiz 节点不能判卷」这条**没有被顺带放开** —— 这是加任何出题工具时
//        最容易踩坏的一条（把 grants 加上 teach 就全松了）。
// ============================================================================
{
  const { createModule: createCrystalModule } = await import('../index.js')
  const { resolveTools } = await import('../../../packages/agent-core/nodes/constraints.js')
  // 与壳的实际接法同形（见 selftest.moduleBuilt）：注入 quiz 才会挂 teach 类工具。
  // 这里只需要**构造**，不需要真的出题，故引擎用空壳、compute 用同形桩。
  const mod = createCrystalModule({
    view: mkView(),
    catalog: CATALOG,
    loadData: (id) => ({ id, name: id, formula: id, lattice: {} }),
    quiz: {},
    compute: {
      cellVolume: () => 1,
      atomCount: () => 1,
      computeDensity: () => ({ density: 1 }),
      nearestSameAtomDistance: () => ({ distance: 1 }),
    },
  })
  const defsByClass = {}
  for (const [cls, list] of Object.entries(mod.defs)) {
    defsByClass[cls] = (list || []).map((d) => d.function.name)
  }
  const toolsFor = (node) => resolveTools(node, defsByClass, mod.roles)
  const quizTools = toolsFor('quiz')
  check('★ quiz 节点看得到普通出题工具 generateQuiz',
    quizTools.includes('generateQuiz'), quizTools.join(','))
  check('★ quiz 节点看得到对比题工具 generateCompareQuiz（角色绑了一组工具，数组被逐个解析）',
    quizTools.includes('generateCompareQuiz'), quizTools.join(','))
  check('★ quiz 节点**看不到** checkAnswer（出题节点不能判卷这条没被放开）',
    !quizTools.includes('checkAnswer'), quizTools.join(','))
  check('★ quiz 节点也看不到诊断/变式/学情（它们仍属 grade 节点）',
    ['diagnoseError', 'generateVariant', 'recordLearningEvent', 'startFeynmanCheck', 'evaluateFeynman', 'recommendNext']
      .every((n) => !quizTools.includes(n)), quizTools.join(','))

  const gradeTools = toolsFor('grade')
  check('grade 节点仍拿得到 checkAnswer（角色数组改动没有误伤判卷）',
    gradeTools.includes('checkAnswer'), gradeTools.join(','))
  check('grade 节点仍被 deny 掉自由操控（applySceneActions 不在其工具里）',
    !gradeTools.includes('applySceneActions'), gradeTools.join(','))
}

// ============================================================================
section('晶胞裁剪 ⇒ 实际模型（CPK）')
// ============================================================================
{
  /**
   * ★ 2026-12-03（用户："裁剪打开后仍是小球 + 断杆，面板还高亮球棍"）：
   *   「裁剪时按 CPK 建模」这条规则必须只有**一个**裁决点 —— 建模、面板高亮、
   *   对比页模型选择器都读它。这里守的就是这条规则本身：
   *   · 裁剪开着 ⇒ 不管用户选的是球棍还是 CPK，实际建模都是 cpk；
   *   · 裁剪关掉 ⇒ 原样回到用户的选择（**不能**把用户的选择改成 cpk）。
   *   球棍的球只有真实半径的 0.3 倍，切开就是小薄片，所以裁剪时**必须**是 CPK。
   */
  check('裁剪开 + 用户选球棍 ⇒ 实际 CPK',
    resolveEffectiveModelType(true, 'ballStick') === 'cpk')
  check('裁剪开 + 用户选 CPK ⇒ 实际 CPK',
    resolveEffectiveModelType(true, 'cpk') === 'cpk')
  check('裁剪关 + 用户选球棍 ⇒ 回到球棍（不污染用户选择）',
    resolveEffectiveModelType(false, 'ballStick') === 'ballStick')
  check('裁剪关 + 用户选 CPK ⇒ 仍是 CPK',
    resolveEffectiveModelType(false, 'cpk') === 'cpk')
  check('裁剪关 + 模型缺省 ⇒ 球棍',
    resolveEffectiveModelType(false, undefined) === 'ballStick')
}

// ---------------------------------------------------------------------------
console.log('【⑩ 学科专属技能：数原子 / 讲空隙】')
// ---------------------------------------------------------------------------
{
  const cat = createCatalog({ key: 'name' })
  const added = registerCrystalSkills(cat)
  check('技能装得进目录', added >= 1, String(added))
  const sk = cat.load('countAtoms')
  check('countAtoms 技能存在', !!sk, JSON.stringify(cat.ids()))
  check('标题/说明是文案而不是 i18n 键名',
    !!sk && !String(sk.title).startsWith('crystal.t.') && !String(sk.desc).startsWith('crystal.t.'),
    sk && String(sk.title))
  check('步骤是数组且够细（>=6 步）', !!sk && Array.isArray(sk.steps) && sk.steps.length >= 6,
    sk && sk.steps && sk.steps.length)
  check('步骤里明确要求"主动并排 Cu"（不依赖学生点名）',
    !!sk && sk.steps.some((x) => /并排|openCompareView/.test(String(x))))
  check('步骤里合入了晶胞裁剪（1/8）',
    !!sk && sk.steps.some((x) => /裁剪|partialAtoms/.test(String(x))))
  check('技能提醒不许报总数',
    !!sk && Array.isArray(sk.cautions) && sk.cautions.some((x) => /总数|4\s*\+\s*4/.test(String(x))),
    sk && sk.cautions)
  // 幂等：重复注册不报错、条数不翻倍
  registerCrystalSkills(cat)
  check('重复注册是幂等的', cat.count() === 1, String(cat.count()))
}

// ============================================================================
section('预置视图护栏：每一步都必须真的改变可见状态')
// ============================================================================
{
  /**
   * ★★ 2026-12-06（用户实测："「去看结构」第 2 步旁白说要转一下，画面完全没变"）：
   *
   *   缺陷有两层：
   *     ① `buildQuestionView` 最后一步固定 `setView iso`，而查看页默认就是 iso
   *        ⇒ 永远空转；旁白却写着"慢慢转一下"（动作与旁白不一致）。
   *     ② `buildPresetView` 也会下发"已经开着的图层 / 已经在的视角"。
   *
   *   本段用**假当前快照**守住两件事：
   *     · 传入 `current` 时，生成的每一步都至少改变一个可见状态；
   *     · 旁白不再出现"慢慢转 / slowly"这类与 setView 不对应的话。
   *   这是回归断言：以后往模板里加动作时，若又写出"与当前相同"的一步，这里会红。
   */
  const iso = { theta: Math.PI / 4, phi: Math.atan(Math.sqrt(2)) }
  /** 与 C2 的目标状态**完全一致**：NaCl、干净基线图层、iso、旋转 0 */
  const snapReady = {
    crystal: { id: 'naCl' },
    layersOn: ['atoms', 'wireframe', 'axes'],
    intersticesMasterOn: false,
    opacity: 0, atomScale: 1, stickRadius: 0.08, cellDisplayMode: 'conventional',
    hiddenElements: [], highlightElements: null,
    view: iso, rotation: { thetaDeg: 0, phiDeg: 0 }, autoRotate: false,
  }
  /** 真实查看页默认：化学键 / 氢键也开着 ⇒ loadCrystal 会真的清掉它们 */
  const snapDefault = Object.assign({}, snapReady, {
    layersOn: ['atoms', 'bonds', 'wireframe', 'axes', 'hydrogenBonds'],
  })
  /** 已经转过 35°/22°：setRotation 必须再换一个角度，不能发同一个角度 */
  const snapRotated = Object.assign({}, snapReady, {
    rotation: { thetaDeg: 35, phiDeg: 22 },
  })

  const KPS = ['crystal:C1', 'crystal:C2', 'crystal:C3', 'crystal:C4',
    'crystal:C5', 'crystal:C6', 'crystal:C7', 'crystal:C8']

  let badSteps = []
  let badSpeech = []
  for (const current of [snapReady, snapDefault, snapRotated]) {
    for (const kp of KPS) {
      const pv = buildPresetView(kp, { crystalId: 'naCl', current })
      if (!stepsAreEffectful(current, pv.actions)) badSteps.push(kp + '/' + current.layersOn.length)
      for (const step of pv.actions) {
        const speech = String(step.speech || '')
        if (/慢慢转|slowly/i.test(speech)) badSpeech.push(kp + ' → ' + speech)
        for (const a of (step.actions || [step])) {
          if (a.action === 'setRotation' && !/[0-9]/.test(speech)) {
            badSpeech.push(kp + '（setRotation 的旁白没说角度）→ ' + speech)
          }
        }
      }
    }
    const qv = buildQuestionView('crystal:C2', { crystalId: 'naCl', current })
    if (!stepsAreEffectful(current, qv.actions)) badSteps.push('questionView/' + current.layersOn.length)
    for (const step of qv.actions) {
      if (/慢慢转|slowly/i.test(String(step.speech || ''))) badSpeech.push('questionView → ' + step.speech)
    }
  }
  check('★ 预置视图（buildPresetView）每一步都至少改变一个可见状态（三种当前快照）',
    !badSteps.some((x) => !x.startsWith('questionView')), badSteps.slice(0, 4).join(' | '))
  check('★ 题境视图（buildQuestionView）每一步都至少改变一个可见状态',
    !badSteps.some((x) => x.startsWith('questionView')), badSteps.filter((x) => x.startsWith('questionView')).join(' | '))
  check('★ 旁白不再出现"慢慢转 / slowly"，且 setRotation 的旁白给出角度',
    badSpeech.length === 0, badSpeech.slice(0, 3).join(' | '))

  // 画面已经完全是 C2 的目标状态：准备步骤全部该被剪掉，只剩"真的转一下"
  const ready = buildPresetView('crystal:C2', { crystalId: 'naCl', current: snapReady })
  check('★ 已经 iso + 图层就位时，准备步骤被整步剪掉（C2 由 2 步降为 1 步）',
    ready.actions.length === 1, JSON.stringify(ready.actions.map((s) => s.actions ? s.actions.map((a) => a.action) : s.action)))
  const only = ready.actions[0] || {}
  check('★ 剪完仍保留的唯一步是 setRotation（不是空转的 setView）',
    only.action === 'setRotation' && only.params && only.params.theta !== 0,
    JSON.stringify(only))
  check('★ 该角度与当前不同（theta 35° / phi 22°）',
    only.params && only.params.theta === 35 && only.params.phi === 22, JSON.stringify(only.params))

  // 题境视图：最后一步必须是真的 setRotation（旧实现固定 setView iso，永远空转）
  const qvReady = buildQuestionView('crystal:C2', { crystalId: 'naCl', current: snapReady })
  const qvLast = qvReady.actions[qvReady.actions.length - 1] || {}
  const qvLastAct = qvLast.action || ((qvLast.actions || [])[0] || {}).action
  check('★ 题境视图最后一步是 setRotation（不是固定的 setView iso）',
    qvLastAct === 'setRotation', JSON.stringify(qvReady.actions.map((s) => s.action || (s.actions || []).map((a) => a.action))))

  // 已经转到 35°/22° 时，不能原样再发一次同一个角度
  const rotated = buildPresetView('crystal:C2', { crystalId: 'naCl', current: snapRotated })
  const rotStep = (rotated.actions.find((s) => s.action === 'setRotation') || {}).params
  check('★ 当前已经是 35°/22° 时，会再换一个角度（不是同角空转）',
    !!rotStep && rotStep.theta !== 35, JSON.stringify(rotStep))

  // 真实默认画面（化学键开着）：第 1 步确实有变化（loadCrystal 清掉化学键），不是空步
  const dft = buildPresetView('crystal:C2', { crystalId: 'naCl', current: snapDefault })
  check('★ 默认画面（化学键开着）下 C2 的第 1 步保留 loadCrystal（它会真的关掉化学键）',
    dft.actions.length === 2 && dft.actions[0].actions
      && dft.actions[0].actions.some((a) => a.action === 'loadCrystal'),
    JSON.stringify(dft.actions.map((s) => s.actions ? s.actions.map((a) => a.action) : s.action)))

  // 英文界面：同一套动作，旁白必须是英文且同样不提"slowly"
  const oldLang = i18n.lang
  try {
    i18n.setLang('en')
    const en = buildPresetView('crystal:C2', { crystalId: 'naCl', current: snapReady })
    const enSpeech = String((en.actions[0] || {}).speech || '')
    check('★ 英文界面下旁白也随动作换成英文（不残留中文"慢慢转"）',
      /turn/i.test(enSpeech) && !/慢慢转/.test(enSpeech), enSpeech)
  } finally {
    i18n.setLang(oldLang)
  }
}

// ============================================================================
section('演示对账（sceneSemantics）：空步剪除 / 承诺缺失 / 无承诺不误报')
// ============================================================================
/**
 * ★★ 2026-12-01（30 题评测 P0-1 / P0-2 / P0-3）：
 *   这一节用**真实的晶体状态语义**复现评测里那三个典型错误，并证明对账能拦住：
 *     · m3q2 第 2 步：点阵点图层本来就隐藏着原子 → `setAtomVisibility` 是空步；
 *     · m3q2 第 4 步：旁白「离子显回来」，动作里只有 `setLayers` → 承诺缺失；
 *     · m3q10 第 4 步：「点亮」有 `highlightAtoms` → 不该报。
 *   判据（什么算可见变化）与「去看结构」的护栏同源（modules/crystal/scene-state.js）。
 */
{
  const view = mkView()
  const F = createCrystalFacade({ view, catalog: CATALOG })
  check('facade 提供 sceneSemantics（中枢据此对账；缺了就只能如实降级）',
    !!F.sceneSemantics && typeof F.sceneSemantics.stateFromSnapshot === 'function'
      && typeof F.sceneSemantics.applyAction === 'function'
      && Array.isArray(F.sceneSemantics.promiseRules))

  // m3q2 第 2 步的画面：CsCl + 点阵点图层（原子被它强制隐藏），两种离子都已设为不可见
  const snapLattice = {
    module: 'crystal',
    crystal: { id: 'csCl' },
    layersOn: ['wireframe', 'axes', 'latticePoints'],
    intersticesMasterOn: false,
    opacity: 0, atomScale: 1, stickRadius: 0.08, cellDisplayMode: 'conventional',
    hiddenElements: ['Cs', 'Cl'], highlightElements: null,
    view: { theta: Math.PI / 4, phi: Math.atan(Math.sqrt(2)) },
    rotation: { thetaDeg: 0, phiDeg: 0 }, autoRotate: false,
  }
  const empty = auditSteps([{
    speech: '把两套离子的背景也淡出去，画面里只剩点阵点',
    actions: [
      { action: 'setAtomVisibility', params: { element: 'Cs', visible: false } },
      { action: 'setAtomVisibility', params: { element: 'Cl', visible: false } },
    ],
  }], { snapshot: snapLattice, semantics: F.sceneSemantics })
  check('★ m3q2 第 2 步（原子已隐藏时再设一次不可见）被判为空步并剪掉',
    empty.usable === true && empty.steps.length === 0 && empty.pruned.length === 1,
    `steps=${empty.steps.length} pruned=${empty.pruned.length}`)

  // m3q2 第 4 步：旁白承诺"离子显回来"，动作里没有 setAtomVisibility(...,true)
  const showAgain = auditSteps([{
    speech: '把点阵点撤掉、离子显回来：现在再看体心那颗，它是整颗落在胞内的。',
    actions: [{ action: 'setLayers', params: { layers: { latticePoints: false, atoms: true } } }],
  }], { snapshot: snapLattice, semantics: F.sceneSemantics })
  check('★ m3q2 第 4 步：旁白说「离子显回来」但缺 setAtomVisibility → 给出警告（点名补什么）',
    showAgain.warnings.some((w) => w.rule === 'showAgain' && w.action === 'setAtomVisibility'),
    JSON.stringify(showAgain.warnings))
  check('★ 该步本身仍有可见变化（撤掉点阵点），所以照常入队、不误剪',
    showAgain.steps.length === 1, JSON.stringify(showAgain.steps))
  check('「显回来」不是关键承诺：只警告，不阻断（missing 为空）',
    showAgain.missing.length === 0, JSON.stringify(showAgain.missing))

  // m3q10 第 4 步：旁白"点亮" + highlightAtoms → 已兑现，不该报
  const snapVoid = {
    module: 'crystal',
    crystal: { id: 'naCl' },
    layersOn: ['atoms', 'wireframe', 'axes'],
    intersticesMasterOn: false,
    opacity: 0, atomScale: 1, stickRadius: 0.08, cellDisplayMode: 'conventional',
    hiddenElements: ['Cl'], highlightElements: null,
    view: { theta: Math.PI / 4, phi: Math.atan(Math.sqrt(2)) },
    rotation: { thetaDeg: 0, phiDeg: 0 }, autoRotate: false,
  }
  const lit = auditSteps([{
    speech: '两类离子都恢复，我把阳离子点亮——紧挨着几个异号离子，是 6 个。',
    actions: [
      { action: 'setAtomVisibility', params: { element: 'Na', visible: true } },
      { action: 'highlightAtoms', params: { elements: ['Na'] } },
    ],
  }], { snapshot: snapVoid, semantics: F.sceneSemantics })
  check('★ m3q10 第 4 步「点亮」有 highlightAtoms → 承诺已兑现、零警告',
    lit.warnings.length === 0 && lit.missing.length === 0,
    JSON.stringify({ w: lit.warnings, m: lit.missing }))

  // m3q10 / m3q9 的并排承诺：有 openCompareView 才算兑现
  const compareOk = auditSteps([{
    speech: '把 Cu 并排打开，右边开八面体空隙',
    actions: [
      { action: 'openCompareView', params: { a: 'naCl', b: 'fcc' } },
      { action: 'setLayers', params: { layers: { interstices: true, octahedral: true } } },
    ],
  }], { snapshot: snapVoid, semantics: F.sceneSemantics })
  check('★ 并排承诺 + openCompareView → 不报 missing',
    compareOk.missing.length === 0 && compareOk.warnings.length === 0,
    JSON.stringify({ w: compareOk.warnings, m: compareOk.missing }))
  const compareMiss = auditSteps([{
    speech: '我把阳离子和 Cu 型并排放在一起看',
    actions: [{ action: 'highlightAtoms', params: { elements: ['Na'] } }],
  }], { snapshot: snapVoid, semantics: F.sceneSemantics })
  check('★ 并排承诺 + 没有 openCompareView → missing 点名 openCompareView（关键承诺）',
    compareMiss.missing.indexOf('openCompareView') >= 0,
    JSON.stringify(compareMiss.missing))

  // 非承诺旁白（陈述句 / 计数方法）不该被误报
  const plain = auditSteps([{
    speech: '顶点那颗球你数到的是整颗还是 1/8？棱上是 1/4，面心是一半。',
    actions: [{ action: 'setLayers', params: { layers: { partialAtoms: true } } }],
  }], { snapshot: snapVoid, semantics: F.sceneSemantics })
  check('★ 陈述句旁白（无承诺动词）零警告（不误报）',
    plain.warnings.length === 0 && plain.missing.length === 0,
    JSON.stringify(plain.warnings))

  /**
   * ★★ 2026-12-01（重跑实测的残留缺陷）：模型最后一步说"我把它的正八面体空隙标出来"，
   *   动作只有 `setLayer(octahedral:true)`，而**空隙总开关没开**——
   *   快照里 `intersticesMasterOn=false`，画面上一颗空隙标记都不会出现。
   *   承诺的兑现条件必须是"总开关真的开着"，不是"动作里出现过空隙图层"。
   */
  const voidsOnly = [{
    speech: '右边并排一块 Cu 型晶体，我把它的正八面体空隙标出来给你看。',
    actions: [
      { action: 'openCompareView', params: { a: 'naCl', b: 'fcc' } },
      { action: 'setLayer', params: { layer: 'octahedral', visible: true } },
    ],
  }]
  const voidsNoMaster = auditSteps(voidsOnly, { snapshot: snapVoid, semantics: F.sceneSemantics })
  check('★ 只开 octahedral、总开关没开 → 空隙承诺判为未兑现，且点名缺的是**总开关**',
    voidsNoMaster.warnings.some((w) => w.rule === 'interstice' && /interstices/.test(w.action)),
    JSON.stringify(voidsNoMaster.warnings))
  check('★ 该步仍有存储变化（并排换了页面），所以保留、不当作空步剪掉',
    voidsNoMaster.steps.length === 1, String(voidsNoMaster.steps.length))
  const snapVoidMasterOn = Object.assign({}, snapVoid, {
    layersOn: ['atoms', 'wireframe', 'axes', 'interstices'],
    intersticesMasterOn: true,
  })
  const voidsWithMaster = auditSteps(voidsOnly, { snapshot: snapVoidMasterOn, semantics: F.sceneSemantics })
  check('★ 总开关本来就开着时，只开 octahedral 也算兑现（不误报）',
    voidsWithMaster.warnings.length === 0, JSON.stringify(voidsWithMaster.warnings))

  /**
   * ★★ 2026-12-01（重跑实测的误报）：最初"点阵点 / 点阵型式"两个词单独成规则，
   *   于是「再数一遍点阵点」「面上多出了点阵点」这类陈述句也被判成"承诺打开点阵图层"，
   *   模型收到警告后真的用 reviseDemo 补了一个 `setLayer(latticePoints:true)`——
   *   而那个图层本来就开着，补进去的是空动作。误报会**改变本来正确的演示**。
   */
  const countLattice = auditSteps([{
    speech: '现在换成体积更小的那种胞，再数一遍点阵点：它只剩 1 个了，这才是素单位。',
    actions: [{ action: 'setCellDisplayMode', params: { mode: 'primitive' } }],
  }], { snapshot: snapVoid, semantics: F.sceneSemantics })
  check('★ 陈述句「再数一遍点阵点」不误报（不逼模型去补空动作）',
    countLattice.warnings.length === 0 && countLattice.missing.length === 0,
    JSON.stringify(countLattice.warnings))
  const openLattice = auditSteps([{
    speech: '先把点阵点单独亮出来：数一数它占了哪些位置。',
    actions: [{ action: 'setLayer', params: { layer: 'latticePoints', visible: true } }],
  }], { snapshot: snapVoid, semantics: F.sceneSemantics })
  check('「把点阵点亮出来」+ setLayer(latticePoints) → 承诺已兑现、零警告',
    openLattice.warnings.length === 0 && openLattice.steps.length === 1,
    JSON.stringify(openLattice.warnings))

  // 全空：同一晶体 + 干净基线上的 loadCrystal / resetLayers / setView iso 都是空步
  const snapReady2 = {
    module: 'crystal',
    crystal: { id: 'csCl' },
    layersOn: ['atoms', 'wireframe', 'axes'],
    intersticesMasterOn: false,
    opacity: 0, atomScale: 1, stickRadius: 0.08, cellDisplayMode: 'conventional',
    hiddenElements: [], highlightElements: null,
    view: { theta: Math.PI / 4, phi: Math.atan(Math.sqrt(2)) },
    rotation: { thetaDeg: 0, phiDeg: 0 }, autoRotate: false,
  }
  const allEmpty = auditSteps([{
    speech: '再放一次同样的基线',
    actions: [
      { action: 'loadCrystal', params: { crystalId: 'csCl' } },
      { action: 'resetLayers', params: {} },
      { action: 'setView', params: { direction: 'iso' } },
    ],
  }], { snapshot: snapReady2, semantics: F.sceneSemantics })
  check('★ 同一晶体 + 干净基线 + 已在 iso：整批（切晶体/重置图层/切 iso）被判空，一步都不入队',
    allEmpty.steps.length === 0 && allEmpty.pruned.length === 1,
    `steps=${allEmpty.steps.length} pruned=${allEmpty.pruned.length}`)

  /**
   * ★★ 2026-12-02（历史 m3q9 参数回放）：`setLayers` 参数形状错
   *   （图层名直接放在 params 顶层）如果被模拟成"无变化"，整步会在入队前被剪掉，
   *   于是 validate 里那条可照抄的形状提示**永远发不出去**。这里守住"形状认不出来
   *   就保守当成会变"——宁可多留一步，也要让错误回到模型眼前。
   */
  const badShape = auditSteps([{
    speech: '两种对角线同时打开',
    action: 'setLayers',
    params: { auxiliaryBody: true, auxiliaryFace: true },
  }], { snapshot: snapReady2, semantics: F.sceneSemantics })
  check('形状错的 setLayers 不被当空步剪掉（否则形状提示永远发不出去）',
    badShape.steps.length === 1 && badShape.pruned.length === 0,
    `steps=${badShape.steps.length} pruned=${badShape.pruned.length}`)
}

console.log(`\n${'═'.repeat(60)}`)
console.log(`test-crystal-module 结果：通过 ${pass} 项，失败 ${fail} 项`)
console.log('═'.repeat(60))
process.exit(fail ? 1 : 0)
