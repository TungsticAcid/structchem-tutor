/**
 * test-symmetry-module.mjs — 分子对称性模块的契约合规与行为测试
 *
 * 验证什么：
 *   ① 契约合规（assertModuleContract）—— 与晶体模块用**同一把尺子**
 *   ② `canApplyActions()` 恒真 —— 本模块是第一个"不依赖视图"的模块，这是它的定义性特征
 *   ③ 能感知：getSnapshot 报出当前分子与点群
 *   ④ 能驱动：applyActions 能换分子，且**非法 id 被拒绝**（取值域由程序把关）
 *   ⑤ 工具定义与执行**同源**（TOOLS 里声明的名字，handlers 里都有实现）——
 *      本仓库吃过"声明了却没实现"的亏（幽灵工具名），这条断言正是防它
 *
 * 运行：node modules/symmetry/tools/test-symmetry-module.mjs
 * 造红：node modules/symmetry/tools/test-symmetry-module.mjs --break
 */
import { createModule } from '../index.js'
import { assertModuleContract, REQUIRED_METHODS } from '../../../packages/module-contract/index.js'
// 示例分子的化学合理性检查要用它（见文件末那节）
import { EXAMPLES } from '../data/examples-index.js'
// 动画轴守卫要用它：点群识别 + 源码棘轮读文件
import { identifyPointGroup } from '../engine/pointGroup.js'
// ★ 白名单解析（"quiz/explain 两个节点都能用"这条要求要按**真实解析**验，而不是只看 query 类）
import { resolveTools } from '../../../packages/agent-core/nodes/constraints.js'
import { readFileSync } from 'node:fs'

let pass = 0
let fail = 0
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`) }
}

const BREAK = process.argv.includes('--break')

const mod = createModule({ initialId: 'water' })
const facade = mod.facade

console.log('【① 契约合规】')
{
  const r = assertModuleContract(facade, { label: mod.id })
  check('模块提供全部必需方法', r.ok === true, r.missingRequired.join(','))
  check('必需方法里含 canApplyActions（契约三件套）',
    REQUIRED_METHODS.map((m) => m.name).includes('canApplyActions'))
  check('provide 清单覆盖了全部被检查的方法', r.present.length > 0)
  check('无告警（onAction 缺失等）', r.warnings.filter((w) => !/restoreState/.test(w)).length === 0,
    JSON.stringify(r.warnings))
}

console.log('\n【①b 演示对账语义（sceneSemantics）：中枢剪空步/查承诺靠它】')
{
  const sem = facade.sceneSemantics
  check('facade 提供 sceneSemantics', !!sem && typeof sem.stateFromSnapshot === 'function'
    && Array.isArray(sem.promiseRules))
  const snap = facade.getSnapshot()
  const st = sem.stateFromSnapshot(snap)
  check('本模块快照能读成可见状态', !!st && typeof sem.signature(st) === 'string')
  check('别的模块的快照不套用本模块语义（返回 null）',
    sem.stateFromSnapshot({ module: 'crystal', layersOn: [] }) === null)
  const again = sem.applyAction(st, { action: 'setAtomLabelsVisible', params: { visible: snap.showAtomLabels } })
  check('把已经是的开关再设一次 → changed:false（空步可被剪掉）', again.changed === false,
    JSON.stringify(again.changed))
  const flip = sem.applyAction(st, { action: 'setAtomLabelsVisible', params: { visible: !snap.showAtomLabels } })
  check('真正改开关 → changed:true', flip.changed === true)
}

console.log('\n【② canApplyActions 恒真（本模块的定义性特征）】')
{
  const v = BREAK ? false : facade.canApplyActions()
  check('★ 恒返回 true —— 纯计算模块不依赖视图', v === true, String(v))
  // 用晶体模块做**对照**：它的 canApplyActions 依赖视图就绪，两者语义不同
  check('返回值是布尔而非对象（契约要求 boolean）', typeof facade.canApplyActions() === 'boolean')
}

console.log('\n【③ 能感知：快照报出当前分子与点群】')
{
  const s = facade.getSnapshot()
  check('快照带模块标识', s.module === 'symmetry', s.module)
  check('快照带当前分子', !!s.example && s.example.id === 'water', JSON.stringify(s.example))
  check('★ 点群由程序算出（不是模型编的）', s.pointGroup === 'C2v', String(s.pointGroup))
  check('对称元素清单非空', s.symmetryElementCount > 0, String(s.symmetryElementCount))
  check('快照里的字段名都在 perception.fieldLabels 里（否则痕迹不可读）', (() => {
    const labels = facade.perception.fieldLabels
    return Object.keys(labels).every((k) => k in s)
  })(), JSON.stringify(Object.keys(s)))
}

console.log('\n【④ 能驱动：换分子 + 取值域把关】')
{
  const ok = facade.applyActions([{ action: 'loadExample', params: { id: 'benzene' } }])
  check('applyActions 接受合法 id', ok.ok === true, JSON.stringify(ok.failed))
  check('状态确实变了（快照跟着走）', facade.getSnapshot().example.id === 'benzene')
  check('★ 点群重算（苯是 D6h）', facade.getSnapshot().pointGroup === 'D6h',
    facade.getSnapshot().pointGroup)

  const bad = facade.applyActions([{ action: 'loadExample', params: { id: '不存在的分子' } }])
  check('非法 id 被拒绝', bad.ok === false, JSON.stringify(bad.failed))
  check('拒绝时说明了原因与可用值',
    !!(bad.failed[0] && /未知示例/.test(bad.failed[0].error)), JSON.stringify(bad.failed))
  check('拒绝后状态**没有**被污染', facade.getSnapshot().example.id === 'benzene')

  const unknown = facade.applyActions([{ action: 'flyToMoon', params: {} }])
  check('未知动作被拒绝', unknown.ok === false)
}

console.log('\n【⑤ 工具定义与执行同源】')
{
  const declared = Object.values(mod.defs).flat().map((d) => d.function.name).sort()
  const implemented = Object.keys(mod.handlers).sort()
  check('defs 的每个名字都在 handlers 里实现',
    declared.every((n) => implemented.includes(n)),
    declared.filter((n) => !implemented.includes(n)).join(','))
  check('handlers 里没有未声明的孤儿',
    implemented.every((n) => declared.includes(n)),
    implemented.filter((n) => !declared.includes(n)).join(','))

  // ★ 同源断言只保证"名字对得上"，**不保证"调得动"**。
  //   listExamples 就是因为引用了一个从未定义的 PUZZLE_HINT，
  //   每次调用都抛 ReferenceError，而**长期无人发现**——本文件此前从不调用它。
  //   这里用空参数把每个工具都调一遍：允许返回 {error:…}（正常的取值域拒绝），
  //   只断言**不抛异常**。空参数是最容易触发"未定义变量/字段访问"的输入。
  {
    const threw = []
    for (const [name, fn] of Object.entries(mod.handlers)) {
      try { await fn({}) } catch (e) { threw.push(`${name}: ${e.message}`) }
    }
    check('★ 每个工具用空参数调用都不抛异常（允许返回 error 字段，不允许崩）',
      threw.length === 0, threw.join(' | '))
  }

  // 真跑一次工具，确认返回值里带着程序算出的点群。
  // ★ queryPointGroup 现在是 **async**（晶体分支要等 WASM 空间群分析），
  //   所以这里必须 await —— 忘了 await 不会抛错，只会让断言看到 Promise，
  //   症状表现为"点群是 undefined"，很容易被误读成"识别坏了"。
  const r = await mod.handlers.queryPointGroup({ id: 'methane' })
  check('queryPointGroup 返回点群符号', r.pointGroup === 'Td', JSON.stringify(r.pointGroup))
  check('返回对称元素清单', Array.isArray(r.elements) && r.elements.length > 0)
  check('分子示例的 kind 标为 molecule', r.kind === 'molecule', String(r.kind))
  check('非法 id 时工具报错而非抛异常',
    !!(await mod.handlers.queryPointGroup({ id: '没有这个' })).error)
}

console.log('\n【⑤-b 特征标表三件套（数据在仓库里，模型不该再背表）】')
/**
 * ★★ 2026-12-01（30 题评测）：模块二 #4/#5/#8/#9/#10 五题此前全靠模型背特征标表
 *   —— 本次背对了，但回答里自己写着"特征标表数值不在知识库正文里"，不可依赖。
 *   这一节守的是**教材结论**，不是"函数能跑"：
 *     · T_d 表能取到，x/y/z 基属于 T₂；
 *     · CH₄ 的 4 个 σ 键（特征标 4,1,0,0,2）约化为 A₁ + T₂；
 *     · C₃v 的 {4,1,0} 约化为 A₁+A₂+E（与 m2q9 同一组数）；
 *     · BF₃ 的 IR/Raman 活性与教材一致，且 D₃h 无 i ⇒ 互斥规则不适用。
 */
{
  const td = mod.handlers.getCharacterTable({ group: 'Td' })
  check('getCharacterTable 能取到 T_d 表（群阶 24）',
    td.group === 'Td' && td.order === 24, JSON.stringify({ group: td.group, order: td.order }))
  check('T_d 有 5 个不可约表示（A₁/A₂/E/T₁/T₂）', td.irreps.length === 5, String(td.irreps.length))
  check('★ T_d 的 x、y、z 基都属于 T₂（中心原子 p 轨道与 T₂ SALC 匹配）',
    td.coordinates.x === 'T2' && td.coordinates.y === 'T2' && td.coordinates.z === 'T2',
    JSON.stringify(td.coordinates))
  check('T_d 无对称中心 i（互斥规则不适用）', td.hasInversionCenter === false)
  check('紧凑文本含群符号与类名（给模型读的那一段）',
    /Td/.test(td.compact) && /8C3/.test(td.compact) && /σd/.test(td.compact))
  check('群符号归一：t_d / D₃h 都能查到',
    mod.handlers.getCharacterTable({ group: 't_d' }).group === 'Td'
    && mod.handlers.getCharacterTable({ group: 'D₃h' }).group === 'D3h')

  // ---- CH₄ 的 4 个 σ 键：T_d 下 (E,8C3,3C2,6S4,6σd) = (4,1,0,0,2) ----
  const ch4 = mod.handlers.reduceRep({ group: 'Td', characters: [4, 1, 0, 0, 2] })
  check('★ CH₄ 的 4 个 σ 键约化为 A₁ + T₂（教材结论）',
    ch4.valid === true && ch4.decomposition.map((x) => x.label).sort().join('+') === 'A1+T2',
    JSON.stringify(ch4.decomposition))
  check('约化自检：totalDim = 4 = χ(E)', ch4.totalDim === 4, String(ch4.totalDim))

  // ---- C₃v 的 {4,1,0}：A₁ + A₂ + E（评测 m2q9 的同一组数）----
  const c3v = mod.handlers.reduceRep({ group: 'C3v', characters: [4, 1, 0] })
  check('★ C₃v {4,1,0} 约化为 A₁ + A₂ + E',
    c3v.decomposition.map((x) => `${x.label}:${x.n}`).sort().join(',') === 'A1:1,A2:1,E:1',
    JSON.stringify(c3v.decomposition))

  // ---- BF₃（D₃h）的 6 个简正振动：A₁′ + 2E′ + A₂″ ----
  const ir = mod.handlers.selectionRule({ group: 'D3h', mode: 'ir' })
  const ram = mod.handlers.selectionRule({ group: 'D3h', mode: 'raman' })
  const bf3Modes = new Set(["A1'", "E'", "A2''"])
  const irHit = ir.active.map((x) => x.label).filter((l) => bf3Modes.has(l))
  const ramHit = ram.active.map((x) => x.label).filter((l) => bf3Modes.has(l))
  check('★ BF₃ 的 IR 活性（与题给 species 取交集）= A₂″ + 2E′',
    irHit.length === 2 && irHit.includes("A2''") && irHit.includes("E'")
    && !irHit.includes("A1'"), irHit.join(','))
  check('★ BF₃ 的 Raman 活性（与题给 species 取交集）= A₁′ + 2E′',
    ramHit.length === 2 && ramHit.includes("A1'") && ramHit.includes("E'")
    && !ramHit.includes("A2''"), ramHit.join(','))
  check('★ D₃h 无对称中心 i ⇒ 互斥规则不适用（E′ 同时红外与拉曼）',
    ir.mutualExclusionApplies === false && ir.hasInversionCenter === false
    && /没有对称中心/.test(ir.exclusionNote),
    ir.exclusionNote)
  check('D₃h 的 E″ 在群层面是拉曼活性（带 xz/yz 二次型），只是不在 BF₃ 的 6 个模式里',
    ram.active.some((x) => x.label === 'E\'\'')
    && !bf3Modes.has('E\'\''), ram.active.map((x) => x.label).join(','))

  // ---- 有 i 的对照：O_h ----
  const ohIr = mod.handlers.selectionRule({ group: 'Oh', mode: 'ir' })
  const ohRam = mod.handlers.selectionRule({ group: 'Oh', mode: 'raman' })
  check('★ O_h 有 i ⇒ 互斥规则适用：IR 只有 T₁u，Raman 全是 g 表示',
    ohIr.mutualExclusionApplies === true
    && ohIr.active.map((x) => x.label).join(',') === 'T1u'
    && ohRam.active.length > 0 && ohRam.active.every((x) => x.parity === 'g'),
    JSON.stringify({ ir: ohIr.active, ram: ohRam.active }))

  // ---- 取值域与诚实性 ----
  check('未知群给出可用清单',
    /没有这个点群/.test(String(mod.handlers.getCharacterTable({ group: 'Xx' }).error)))
  check('characters 长度不符时报错并给出类顺序',
    /个数/.test(String(mod.handlers.reduceRep({ group: 'C3v', characters: [1] }).error)))
  check('mode 非法时如实报错',
    /ir 或 raman/.test(String(mod.handlers.selectionRule({ group: 'C2v', mode: 'nmr' }).error)))
  check('★ 非法表示不硬凑整数（valid=false）',
    mod.handlers.reduceRep({ group: 'C3v', characters: [1, 0, 0] }).valid === false)
  check('三件套都在 query 类（quiz / explain 都有 query 授权 ⇒ 两个节点都能用）',
    ['getCharacterTable', 'reduceRep', 'selectionRule']
      .every((n) => mod.defs.query.some((d) => d.function.name === n)))
  /**
   * ★ 上面那条只证明"工具在 query 类里"；这里再走一遍**真实的白名单解析**
   *   （与 createAgentApp 的 buildRegistry 同一条路径），证明 quiz 与 explain
   *   两个节点**确实解析得到**它们 —— 用户明确要求"quiz/explain 都能用"。
   */
  {
    const names = Object.fromEntries(['read', 'query', 'hand', 'teach']
      .map((c) => [c, (mod.defs[c] || []).map((d) => d.function.name)]))
    const trio = ['getCharacterTable', 'reduceRep', 'selectionRule']
    const quizNames = resolveTools('quiz', names, mod.roles)
    const explainNames = resolveTools('explain', names, mod.roles)
    check('quiz 节点解析出特征标表三件套（练习/判卷也能查表）',
      trio.every((n) => quizNames.includes(n)), quizNames.join(','))
    check('explain 节点解析出特征标表三件套（讲解能查表）',
      trio.every((n) => explainNames.includes(n)), explainNames.join(','))
  }
}

console.log('\n【⑥ 晶体示例走空间群（此前答出来的是假的"ERR"）】')
{
  // ---- 未注入分析器：必须如实说"未接入"，且**不给任何假的点群符号** ----
  const bare = await mod.handlers.queryPointGroup({ id: 'nacl' })
  check('未注入空间群分析器时，晶体示例如实回「未接入」',
    !!(bare.error && /未接入/.test(bare.error)), JSON.stringify(bare).slice(0, 120))
  check('★ 不会返回一个假的点群符号（此前是 symbol:"ERR"，模型会把它当真）',
    bare.pointGroup == null && bare.spaceGroup == null, JSON.stringify(bare.pointGroup))

  // ---- 注入了分析器：走空间群，返回编号/符号/晶系/点群 ----
  const withSG = createModule({
    initialId: 'water',
    spaceGroup: async () => ({
      number: 225, hmSymbol: 'Fm-3m', pointGroup: 'm-3m',
      crystalSystem: 'cubic', pearsonSymbol: 'cF8',
      operations: [{ type: 'identity' }],
    }),
    operationsToElements: () => [{ type: 'identity', order: 1, label: 'E' }],
  })
  const r2 = await withSG.handlers.queryPointGroup({ id: 'nacl' })
  check('注入后返回空间群符号与编号',
    r2.spaceGroup === 'Fm-3m' && r2.spaceGroupNumber === 225, JSON.stringify(r2).slice(0, 140))
  check('返回晶系与点群（晶体的点群 = 空间群去掉平移成分）',
    r2.crystalSystem === 'cubic' && r2.pointGroup === 'm-3m')
  check('kind 标为 crystal（模型据此知道该用晶体的讲法）', r2.kind === 'crystal', String(r2.kind))
  check('分子示例不受影响，仍走点群识别',
    (await withSG.handlers.queryPointGroup({ id: 'water' })).kind === 'molecule')

  // ---- listExamples 必须把晶体标出来 ----
  const list = withSG.handlers.listExamples()
  const nacl = list.examples.find((e) => e.id === 'nacl')
  check('★ listExamples 把晶体标为 kind=crystal（此前 kind 恒为 molecule，模型看不出区别）',
    !!nacl && nacl.kind === 'crystal', JSON.stringify(nacl))
  check('分子仍标为 molecule',
    list.examples.find((e) => e.id === 'water').kind === 'molecule')
  check('两种 kind 都在清单里出现（26 分子 + 2 晶体）',
    list.examples.filter((e) => e.kind === 'crystal').length === 2,
    String(list.examples.filter((e) => e.kind === 'crystal').length))
}

console.log('\n【⑦ 显示状态：模型可驱动（此前这些功能只有页面上的复选框能用）】')
{
  /**
   * ★ 本节的每一条在加动作之前**都会红**：那时 VOCAB 只有 `loadExample`，
   *   `applyOne` 的 default 直接抛"未实现的动作"，页面上那 20 多项功能
   *   全是页面闭包里的局部变量，模型一个都改不动。
   */
  const f2 = createModule({ initialId: 'water' }).facade
  const keys = f2.listSymmetryElements().map((e) => e.key)

  check('发布了对称元素的稳定 key（形如 C2#1，不是数组下标）',
    keys.length > 0 && keys.every((k) => /^[A-Za-z][A-Za-z0-9_]*#\d+$/.test(k)), keys.join(','))
  // ★ 判据要写"意图"，而不是一条随手定的正则：
  //   ① 稳定 —— 同一个分子上、同一类元素的第 n 个，换成另一个分子后
  //      "第 n 个"仍指同一类里的同一个位置（数组下标做不到这点，见 §3.1 的说明）；
  //   ② 可数 —— 每类从 #1 连续编号，不重不漏，否则模型拿到 `sigma_v#7` 却只有 3 个。
  //   原先只写了 `^[A-Za-z]+\d*#\d+$`，把细分后的 `sigma_v#1` 判成了不合格 ——
  //   而下划线是 `refineSymmetryElements` 给 σ 分类（σh/σv/σd）后的正常 type 名。
  {
    const byType = new Map()
    for (const k of keys) {
      const [t, n] = k.split('#')
      if (!byType.has(t)) byType.set(t, [])
      byType.get(t).push(Number(n))
    }
    let bad = []
    for (const [t, ns] of byType) {
      const sorted = ns.slice().sort((a, b) => a - b)
      for (let i = 0; i < sorted.length; i++) if (sorted[i] !== i + 1) bad.push(`${t}: ${ns.join(',')}`)
    }
    check('每类 key 的序号从 1 连续编号（不重不漏）', bad.length === 0, bad.join(' | '))
    check('key 不重复', new Set(keys).size === keys.length)
  }
  // ★ 针对 2026-10-01 那个 bug 的回归守卫：**门面必须发布细分后的 key**。
  //   门面原先只做 `identifyPointGroup`，而页面还多做一步 `refineSymmetryElements`
  //   —— 细分前 σ 的 type 全是 `sigma`、细分后才分成 `sigma_h`/`sigma_v`/`sigma_d`。
  //   于是门面发布的 `sigma#1..7` 在页面的元素清单里**一个都不存在**：
  //   苯的 7 个反映面既点不动也播不了（`findIndex` 恒为 −1），而且不报任何错。
  //   这条断言直指根因：有 σ 的分子上，**不许**出现裸 `sigma` 这类 key。
  {
    const bare = []
    for (const id of ['benzene', 'water', 'ammonia', 'naphthalene']) {
      const fx = createModule({ initialId: id }).facade
      for (const e of fx.listSymmetryElements()) {
        if (/^(sigma|σ)#/.test(e.key)) bare.push(`${id}:${e.key}`)
      }
    }
    check('σ 的 key 已按 σh/σv/σd 细分（与页面共用同一条细分管线）',
      bare.length === 0, bare.join(','))
  }

  check('setSymmetryVisible 改得动状态',
    f2.applyActions([{ action: 'setSymmetryVisible', params: { visible: false } }]).ok
    && f2.getSnapshot().showSymmetry === false)
  check('setLabelsVisible 改得动状态',
    f2.applyActions([{ action: 'setLabelsVisible', params: { visible: true } }]).ok
    && f2.getSnapshot().showLabels === true)
  check('setAuxVisible / setAtomLabelsVisible 改得动状态',
    f2.applyActions([
      { action: 'setAuxVisible', params: { visible: true } },
      { action: 'setAtomLabelsVisible', params: { visible: true } },
    ]).ok && f2.getSnapshot().showAux === true && f2.getSnapshot().showAtomLabels === true)

  // ★ 注意：隐藏集**不是**从空开始——它按"默认显隐策略"初始化
  //   （有主轴的点群默认只显示主轴）。所以这里测的是"能不能改"，而不是"初始为空"。
  {
    const st = f2.getSnapshot()
    const k0 = keys[0]
    f2.applyActions([{ action: 'setElementVisible', params: { key: k0, visible: false } }])
    const afterHide = f2.getSnapshot().hiddenElements.split(',').filter(Boolean)
    check('setElementVisible(false) 把 key 放进隐藏集', afterHide.includes(k0), afterHide.join(','))
    f2.applyActions([{ action: 'setElementVisible', params: { key: k0, visible: true } }])
    const afterShow = f2.getSnapshot().hiddenElements.split(',').filter(Boolean)
    check('setElementVisible(true) 把它从隐藏集里去掉', !afterShow.includes(k0), afterShow.join(','))
    check('初始隐藏集来自「默认显隐策略」（有主轴的群默认只显示主轴）',
      st.hiddenElements.length > 0 || st.symmetryElementCount <= 1,
      `点群 ${st.pointGroup}：隐藏 ${st.hiddenElements || '（无）'}`)
  }
  check('setAllElementsVisible(true) 一键全显（hidden 归空）',
    f2.applyActions([{ action: 'setAllElementsVisible', params: { visible: true } }]).ok
    && f2.getSnapshot().hiddenElements === '')

  // 播放：token 必须变——同一个 key 连播两次时 playingKey 不变，只有 token 变
  {
    const before = f2.getSnapshot().playToken
    f2.applyActions([{ action: 'playOperation', params: { key: keys[0] } }])
    const s1 = f2.getSnapshot()
    f2.applyActions([{ action: 'playOperation', params: { key: keys[0] } }])
    const s2 = f2.getSnapshot()
    check('playOperation 记录 playingKey 且**每次递增 token**（页面据此防回声）',
      s1.playingKey === keys[0] && s1.playToken > before && s2.playToken > s1.playToken,
      `${before} → ${s1.playToken} → ${s2.playToken}`)
    check('notePlaybackDone 用**当前** token 才收尾（过期回执被忽略）', (() => {
      const okStale = f2.notePlaybackDone(s2.playToken - 1) === false
      const okNow = f2.notePlaybackDone(s2.playToken) === true
      return okStale && okNow && f2.getSnapshot().playingKey === null
    })())
    check('stopAnimation 也会让 playingKey 归空',
      f2.applyActions([{ action: 'stopAnimation', params: {} }]).ok
      && f2.getSnapshot().playingKey === null)
  }

  check('selectAtom 可选中、可用 null 取消',
    (() => {
      const atomKeys = f2.listAtoms().map((a) => a.key)
      return atomKeys.length > 0
        && f2.applyActions([{ action: 'selectAtom', params: { key: atomKeys[0] } }]).ok
        && f2.getSnapshot().selectedAtomKey === atomKeys[0]
        && f2.applyActions([{ action: 'selectAtom', params: { key: null } }]).ok
        && f2.getSnapshot().selectedAtomKey === null
    })(), JSON.stringify(f2.listAtoms().slice(0, 3)))
  check('★ 编造的原子 key 被拒（key 必须来自 listAtoms）',
    !f2.applyActions([{ action: 'selectAtom', params: { key: 'H#99' } }]).ok)
  check("setLanguage 只接受 'zh' / 'en'",
    f2.applyActions([{ action: 'setLanguage', params: { lang: 'en' } }]).ok
    && f2.getSnapshot().language === 'en'
    && !f2.applyActions([{ action: 'setLanguage', params: { lang: 'fr' } }]).ok)

  // 取值域：编造的 key 必须被拒**且给出可用值**（模型据此改对，而不是瞎试）
  {
    const bad = f2.applyActions([{ action: 'setElementVisible', params: { key: '不存在#9', visible: false } }])
    check('编造的元素 key 被拒', !bad.ok)
    check('拒绝时列出可用 key',
      !!bad.failed[0] && String(bad.failed[0].error).includes(keys[0]), (bad.failed[0] || {}).error)
    check('非布尔的 visible 被拒',
      !f2.applyActions([{ action: 'setSymmetryVisible', params: { visible: 'yes' } }]).ok)
  }

  // 换结构后：隐藏集必须**换成本结构自己的默认策略**，不能留着上一个结构的 key
  {
    const f3 = createModule({ initialId: 'water' }).facade
    const k3 = f3.listSymmetryElements().map((e) => e.key)
    f3.applyActions([{ action: 'setAllElementsVisible', params: { visible: true } }])   // 先全显
    f3.applyActions([{ action: 'selectAtom', params: { key: 'O#1' } }])
    f3.applyActions([{ action: 'playOperation', params: { key: k3[0] } }])
    f3.applyActions([{ action: 'loadExample', params: { id: 'benzene' } }])
    const s = f3.getSnapshot()
    const nowKeys = new Set(f3.listSymmetryElements().map((e) => e.key))
    const stale = s.hiddenElements.split(',').filter(Boolean).filter((k) => !nowKeys.has(k))
    check('换分子后隐藏集里没有「上一个结构才有的 key」（脏状态）',
      stale.length === 0, stale.join(','))
    check('换分子后隐藏集重置为新结构的**默认策略**（不是简单清空）',
      s.hiddenElements.length > 0, s.hiddenElements)
    check('换分子后选中原子与播放状态归零',
      s.playingKey === null && s.selectedAtomKey === null,
      JSON.stringify({ playing: s.playingKey, sel: s.selectedAtomKey }))
  }

  // 感知字段对账（键必须是快照里真实存在的字段名）
  {
    const f4 = createModule({ initialId: 'water' }).facade
    const snap = f4.getSnapshot()
    const missing = Object.keys(f4.perception.fieldLabels).filter((k) => !(k in snap))
    check('perception.fieldLabels 的每个键都在快照里真实存在',
      missing.length === 0, '快照里没有：' + missing.join(','))
  }

  // 每个动作都得有 label/group/desc（给模型看的清单靠它们）
  {
    const f5 = createModule({ initialId: 'water' }).facade
    const acts = f5.vocabulary ? Object.entries(f5.vocabulary()) : []
    check(`词汇表有 ${acts.length} 个动作（原先只有 1 个）`, acts.length >= 10, String(acts.length))
    check('每个动作都有 label / group / desc',
      acts.every(([, v]) => v.label && v.group && v.desc),
      acts.filter(([, v]) => !(v.label && v.group && v.desc)).map(([k]) => k).join(','))
  }
}

// ============================================================================
// 示例分子的**化学合理性**（坐标本身对不对）
// ============================================================================
{
  /**
   * ★ 这一节守的是一次实测踩到的坑：三苯甲烷的坐标把三个苯环都接反了 ——
   *   环的对位碳落在中心碳上（0.10 Å），本该成键的异位碳在 2.90 Å 外。
   *   **画面看起来仍是"三苯甲烷"**，点群识别也照样给 C3（因为错得"对称"），
   *   所以既没有报错、也没有任何既有断言变红。
   *
   *   判据是**化学常识**，不是"和某个基线比"：
   *     · 没有两个原子重叠（最短间距 ≥ 0.9 Å）
   *     · 每个 H 恰好连一个重原子
   *     · 每个重原子至少有一个近邻（不飘着）
   *     · 每个原子不超配（按元素的常见键长设阈值）
   */
  const el = (a) => a.element || a.el || a.symbol
  const dist = (a, b) => Math.hypot(a.xyz[0] - b.xyz[0], a.xyz[1] - b.xyz[1], a.xyz[2] - b.xyz[2])
  /**
   * 成键判据：两原子的**共价半径之和 + 0.45 Å** 之内算挨着。
   * ★ 为什么不用「按元素定一个固定阈值」：那样 Xe–F（1.935 Å）会卡在阈值边上被判成"飘着"，
   *   而 SF₆ / IF₅ / 二茂铁 / Co(en)₃ 这些**本来就是高配位**的也会被误判。
   *   按半径成对判就不会：Xe–F 的判据是 2.42、Fe–C 是 2.53。
   */
  const R_COV = { H: 0.31, B: 0.84, C: 0.76, N: 0.71, O: 0.66, F: 0.57, P: 1.07,
    S: 1.05, Cl: 1.02, Br: 1.20, I: 1.39, Xe: 1.40, Fe: 1.32, Co: 1.26 }
  const bonded = (a, b, d) => d <= (R_COV[a] || 0.9) + (R_COV[b] || 0.9) + 0.45

  const overlap = []
  const loneH = []
  const floating = []
  let mols = 0

  for (const ex of EXAMPLES) {
    if (ex.category !== 'molecule' || !ex.structure || !ex.structure.atoms) continue
    mols++
    const A = ex.structure.atoms
    const E = A.map(el)
    for (let i = 0; i < A.length; i++) {
      for (let j = i + 1; j < A.length; j++) {
        const d = dist(A[i], A[j])
        if (d < 0.9) overlap.push(`${ex.id}: ${E[i]}${i}–${E[j]}${j} = ${d.toFixed(3)} Å`)
      }
    }
    for (let i = 0; i < A.length; i++) {
      let n = 0
      for (let j = 0; j < A.length; j++) {
        if (i !== j && bonded(E[i], E[j], dist(A[i], A[j]))) n++
      }
      if (E[i] === 'H') {
        let heavy = 0
        for (let j = 0; j < A.length; j++) {
          if (i !== j && E[j] !== 'H' && dist(A[i], A[j]) <= 1.35) heavy++
        }
        if (heavy !== 1) loneH.push(`${ex.id}: H${i} 的重原子邻居数 = ${heavy}`)
      } else {
        if (n === 0) floating.push(`${ex.id}: ${E[i]}${i} 没有任何成键邻居`)
      }
    }
  }

  check(`扫了 ${mols} 个分子示例`, mols > 20, String(mols))
  check('没有原子重叠（最短间距 ≥ 0.9 Å）', overlap.length === 0, overlap.slice(0, 4).join('；'))
  check('每个 H 恰好连一个重原子', loneH.length === 0, loneH.slice(0, 4).join('；'))
  check('没有飘着的重原子', floating.length === 0, floating.slice(0, 4).join('；'))

  // ★ 2026-10-18：三乙二胺合钴 [Co(en)3]3+ —— 按 `D3-CoIIIen3.gjf` 的组成/连接重构
  //   为 37 原子的严格 D3 模型（原先是 19 原子示意图；GJF 原始坐标判群 C1、有硬接触）。
  //   这里钉住"组成、点群、键长、无 H···H 硬接触"四条，防止退回示意结构或抄坏坐标。
  {
    const ex = EXAMPLES.find((e) => e.id === 'coen3')
    check('coen3 示例存在', !!ex)
    if (ex) {
      const A = ex.structure.atoms
      const cnt = {}
      for (const a of A) cnt[el(a)] = (cnt[el(a)] || 0) + 1
      check('★ 三乙二胺合钴：37 个原子（CoC6N6H24，含全部 24 个 H，不再是 19 原子示意图）',
        A.length === 37 && cnt.Co === 1 && cnt.C === 6 && cnt.N === 6 && cnt.H === 24,
        JSON.stringify(cnt))
      const pg = identifyPointGroup(ex.structure).symbol
      check('★ 三乙二胺合钴：程序算出 D3（与 GJF 标注一致）', pg === 'D3', pg)
      const coN = A.slice(1).filter((a) => el(a) === 'N').map((a) => dist(A[0], a))
      check('三乙二胺合钴：6 根 Co–N 均为 1.96 Å（八面体配位）',
        coN.length === 6 && coN.every((d) => Math.abs(d - 1.96) < 0.02),
        coN.map((d) => d.toFixed(3)).join(','))
      // 键长按"元素对 + 距离窗口"统计：C–C×3、N–C×6、N–H×12、C–H×12
      const countPair = (e1, e2, target) => {
        let n = 0
        for (let i = 0; i < A.length; i++) {
          for (let j = i + 1; j < A.length; j++) {
            const p = el(A[i]), q = el(A[j])
            if (!((p === e1 && q === e2) || (p === e2 && q === e1))) continue
            if (Math.abs(dist(A[i], A[j]) - target) < 0.02) n++
          }
        }
        return n
      }
      check('三乙二胺合钴：en 配体键长（C–C 3 / N–C 6 / N–H 12 / C–H 12）全部按参数生成',
        countPair('C', 'C', 1.53) === 3 && countPair('N', 'C', 1.48) === 6
        && countPair('N', 'H', 1.02) === 12 && countPair('C', 'H', 1.09) === 12,
        `C-C=${countPair('C', 'C', 1.53)} N-C=${countPair('N', 'C', 1.48)} `
        + `N-H=${countPair('N', 'H', 1.02)} C-H=${countPair('C', 'H', 1.09)}`)
      // 非键 H···H：手工坐标/坏坐标常在这里撞在一起。
      // ★ 判据要排除**同碳/同氮上的偕二氢**（CH₂ 的 H–C–H≈107° ⇒ H···H≈1.75 Å 是正常的），
      //   只统计"重原子邻居不同"的 H 对；否则会把正常四面体构型当成硬接触（实测踩过：
      //   按全部 H–H 对算会得到 1.64 Å 的假红）。
      const heavyOf = (i) => {
        let best = -1, bd = 1.35
        for (let j = 0; j < A.length; j++) {
          if (el(A[j]) === 'H') continue
          const d = dist(A[i], A[j])
          if (d <= bd) { bd = d; best = j }
        }
        return best
      }
      let minHH = Infinity, minPair = ''
      for (let i = 0; i < A.length; i++) {
        if (el(A[i]) !== 'H') continue
        for (let j = i + 1; j < A.length; j++) {
          if (el(A[j]) !== 'H') continue
          if (heavyOf(i) === heavyOf(j)) continue   // 偕二氢不算非键
          const d = dist(A[i], A[j])
          if (d < minHH) { minHH = d; minPair = `H${i}–H${j}` }
        }
      }
      check('三乙二胺合钴：非键 H···H ≥ 2.0 Å（排除偕二氢；无氢-氢硬接触）',
        minHH >= 2.0, `${minHH.toFixed(3)} ${minPair}`)
    }
  }

  // ★ 按参数生成的示例，键长必须是**构造出来的**那个值（而不是"差不多"）
  {
    const tpm = EXAMPLES.find((e) => e.id === 'triphenylmethane')
    if (tpm) {
      const A = tpm.structure.atoms
      const dIpso = dist(A[0], A[2])
      check('三苯甲烷：中心–异位 = 1.52 Å（手敲那份是 2.90）',
        Math.abs(dIpso - 1.52) < 0.01, dIpso.toFixed(3))
      check('三苯甲烷：中心–对位 ≈ 4.24 Å（环朝外长，不是反过来）',
        Math.abs(dist(A[0], A[5]) - 4.24) < 0.05, dist(A[0], A[5]).toFixed(3))
    }
    const s8 = EXAMPLES.find((e) => e.id === 's8')
    if (s8) {
      const A = s8.structure.atoms
      const L = dist(A[0], A[1])
      check('环八硫：S–S = 2.06 Å（手敲那份是 2.354）', Math.abs(L - 2.06) < 0.01, L.toFixed(3))
    }
    check('碗烯已撤下（坐标错乱且理想化模型下无法重建）',
      !EXAMPLES.some((e) => e.id === 'corannulene'))
  }
}

// ---------------------------------------------------------------------------
// 稳定化子：无限群（C∞v / D∞h）必须走封闭形式
//
// ★ 用户报「C∞v 群原子的稳定化子是否应包含 C∞v」——应该，而原先算成了 Cs：
//   `generateGroupOperations` 对 order===Infinity 的 C∞ 轴一个群元都不产生，
//   而 ∞σᵥ 只给一个代表面 ⇒ 只能在被截断的有限集合里筛，HCN 三个原子都得到 {E, σᵥ}。
//   这几条就是钉住正确答案的回归断言（同时锁住有限群别被改坏）。
// ---------------------------------------------------------------------------
{
  const { generateSymmetryElements } = await import('../engine/symmetryElementGenerator.js')
  const { generateGroupOperations, stabilizer } = await import('../engine/groupOperations.js')
  const stabOf = (id, index) => {
    const ex = EXAMPLES.find((e) => e.id === id)
    if (!ex) return null
    const atoms = ex.structure.atoms
    const els = generateSymmetryElements(ex.structure).elements
    const ops = generateGroupOperations(atoms, els)
    return stabilizer(atoms, ops, index, els)
  }
  const h0 = stabOf('hcn', 0)
  check('HCN（C∞v）轴上原子的稳定化子是整个 C∞v（阶 ∞）',
    !!h0 && h0.symbol === 'C∞v' && h0.count === Infinity, h0 && (h0.symbol + '/' + h0.count))
  const h1 = stabOf('hcn', 1)
  check('HCN 的末端原子同样是 C∞v（不是 Cs）',
    !!h1 && h1.symbol === 'C∞v' && h1.infinite === true, h1 && h1.symbol)
  const c0 = stabOf('co2', 0)
  check('CO₂（D∞h）中心原子的稳定化子是 D∞h',
    !!c0 && c0.symbol === 'D∞h', c0 && c0.symbol)
  const c1 = stabOf('co2', 1)
  check('CO₂ 末端原子的稳定化子是 C∞v（σh/i 把它映到另一个原子上）',
    !!c1 && c1.symbol === 'C∞v', c1 && c1.symbol)
  // 有限群回归：别被无限群那条分支带坏
  const w0 = stabOf('water', 0)
  const w1 = stabOf('water', 1)
  check('H₂O 的 O 仍是 C2v（4 个操作）', !!w0 && w0.names.length === 4 && !w0.infinite, w0 && String(w0.count))
  check('H₂O 的 H 仍是 Cs（2 个操作）', !!w1 && w1.names.length === 2 && !w1.infinite, w1 && String(w1.count))
}

// ───────────────────────────────────────────────────────────────────────────
// 动画轴必须与"画出来的那根"一致（用户实测缺陷）
//
// ★★ 用户报："点群观鉴对称操作动画与其对称元素不匹配，比如甲烷的 C₂(1)，
//   动画是绕着 C₂(2) 在转"。真因：动画用的是**共轭轴** C·A·C⁻¹（C = 分子组
//   当前累计矩阵），而对称元素固定画在原始坐标系 ⇒ 从第二轮播放起就绕着
//   另一根画出来的轴转。下面用真实的甲烷元素把这条场景钉住：
//   先播 C₃(1)（120°，把 x̂ 映到 ŷ）之后，旧的共轭做法给 C₂(1) 的轴正好是
//   **C₂(2) 的轴**（0,1,0）；而现在必须仍是 C₂(1) 自己的轴（1,0,0）。
// ───────────────────────────────────────────────────────────────────────────
{
  const { operationAxisFor } = await import('../render/animation.js')
  const { opMatrixAt, isRigidMatrix } = await import('../render/animation.js')
  const THREE = await import('three')
  const near = (v, want) => Math.abs(v.x - want[0]) < 1e-6
    && Math.abs(v.y - want[1]) < 1e-6 && Math.abs(v.z - want[2]) < 1e-6

  // ─────────────────────────────────────────────────────────────────────────
  // ★★ 2026-10-14（用户："一个动作播放一半时，被另一个动作打断，会出现 bug —— 分子被压扁了"）：
  //
  //   反射/反演的插值在**中途会退化**（t=0.5 时沿法向那一维被压成 0，反演更是一个零矩阵）✗
  //   —— 当画面看没问题，但"被打断后要烘焙下来的姿态"就成了退化矩阵，分子从此永久压扁。
  //   兜底是"烘焙前验刚体性，不刚体就补完（t=1）"，而这条兜底**依赖**一个性质：
  //   **t=1 的矩阵一定是刚体**（那才是真正的对称操作）—— 下面就把这条性质钉住，
  //   连"中途确实退化"一起记录（有它才能证明兜底不是多余的）。
  // ─────────────────────────────────────────────────────────────────────────
  {
    const z = new THREE.Vector3(0, 0, 1)
    const cases = [['rotate', 4], ['reflect', 4], ['invert', 4], ['improper', 4]]
    for (const [type] of cases) {
      check(`${type}：t=1 的矩阵是刚体（"补完"这条兜底才有意义）`,
        isRigidMatrix(opMatrixAt(1, type, z, 4, 1, 0.5)))
      check(`${type}：t=0 的矩阵是恒等（刚体）`,
        isRigidMatrix(opMatrixAt(0, type, z, 4, 1, 0.5)))
    }
    check('记录成因：反射 t=0.5 本就退化（压扁的来源）',
      !isRigidMatrix(opMatrixAt(0.5, 'reflect', z, 4, 1, 0.5)))
    check('记录成因：反演 t=0.5 是零矩阵（更彻底）',
      !isRigidMatrix(opMatrixAt(0.5, 'invert', z, 4, 1, 0.5)))
    check('旋转全程都是刚体（所以「保留当前朝向」那条行为可以照旧）',
      [0.1, 0.25, 0.5, 0.75, 0.9].every((t) => isRigidMatrix(opMatrixAt(t, 'rotate', z, 4, 1, 0.5))))
  }
  const methaneEls = identifyPointGroup(
    EXAMPLES.find((e) => e.id === 'methane').structure).elements
  const c2_1 = methaneEls[0], c2_2 = methaneEls[1], c3_1 = methaneEls[3]

  check('甲烷 C₂(1) 的轴是 x̂', near(operationAxisFor(c2_1), [1, 0, 0]))
  check('甲烷 C₂(2) 的轴是 ŷ', near(operationAxisFor(c2_2), [0, 1, 0]))

  // 复现旧做法的错：共轭 C·A·C⁻¹（这里 C = 先播过的 C₃(1)）
  const C = new THREE.Matrix4().makeRotationAxis(operationAxisFor(c3_1), 2 * Math.PI / 3)
  const conj = operationAxisFor(c2_1).clone().applyMatrix4(C).normalize()
  check('（记录旧缺陷）先播 C₃(1) 后，共轭会给 C₂(1) 用 C₂(2) 的轴',
    near(conj, [0, 1, 0]), conj.toArray().map((v) => v.toFixed(2)).join(','))

  // 现在的约定：**不接受累计矩阵**，永远是元素自己的轴
  check('现在：C₂(1) 的轴不受「之前播过什么」影响，仍是 x̂',
    near(operationAxisFor(c2_1), [1, 0, 0]))
  check('现在：C₂(2) 的轴不受影响，仍是 ŷ',
    near(operationAxisFor(c2_2), [0, 1, 0]))
  check('operationAxisFor 只认元素（不接矩阵参数）——签名即约定',
    operationAxisFor.length === 1, String(operationAxisFor.length))

  // 终态：新做法 = B·C（模块文件头写的"过渡到 B·A"）；旧做法 = C·B（顺序反了）
  const B = new THREE.Matrix4().makeRotationAxis(operationAxisFor(c2_1), Math.PI)
  const newFinal = B.clone().multiply(C)
  const oldFinal = new THREE.Matrix4().makeRotationAxis(conj, Math.PI).multiply(C)
  const same = newFinal.elements.every((v, i) => Math.abs(v - oldFinal.elements[i]) < 1e-9)
  check('新旧终态确实不同（旧做法真的转错了轴）', !same)

  // ★ 源码棘轮：不许再把累计矩阵"共轭"回动画轴（本仓库对"同一个坑再踩一次"用棘轮）
  const src = readFileSync(new URL('../render/animation.js', import.meta.url), 'utf8')
  check('animation.js 不再对轴做 applyMatrix4（共轭）',
    !/applyMatrix4\(\s*cMat\s*\)/.test(src) && !/\bdetC\b/.test(src))
}

// ───────────────────────────────────────────────────────────────────────────
// ∞ 只属于真正无穷多的族（用户贴图报："氨分子这里显示有问题"）
//
// ★★ 氨是 C₃ᵥ，只有 3 个 σᵥ，清单却写成「∞σᵥ ×3」——∞ 与 ×3 自相矛盾，
//   还把"有限个"讲成了"无穷多个"。真因：加前缀那一支写成 `g.type === 'sigma_v'`
//   而漏了 `isInfiniteElement` 判断 —— 可 `sigma_v` 这个类型是 **Cₙᵥ 与线型分子共用**的
//   （C₃ᵥ 的三个镜面正是竖直面）⇒ 所有 Cₙᵥ 的 σᵥ 都被加上 ∞。
//   守卫就用这两条**通用不变量**：
//     ① 群符号里没有 ∞ 的群，任何元素的**个数**都不是无穷（计数列不出现 ×∞）；
//     ② 名字里的 ∞ 只能是符号本身（C∞ / S∞ 的"阶无穷"）—— 不许把"个数"塞进名字，
//        否则会出现「∞C₂ ×∞」这种读不通的行（用户问"这是啥意思"）。
//   第二轮的更正（同一处）：`C∞` / `S∞` 是**一根**无穷阶轴 ⇒ 计数必须是 ×1，
//   原先 `isInfiniteElement('C∞') === true` 把它们写成了「C∞ ×∞」（把"阶"当"个数"）。
// ───────────────────────────────────────────────────────────────────────────
{
  const { isInfiniteFamily, infiniteFamilyNotation } = await import('../ui/info.js')
  const probe = createModule({ initialId: 'water' })
  const finiteBad = []
  const linearBad = []
  for (const ex of EXAMPLES) {
    probe.facade.applyActions([{ action: 'loadExample', params: { id: ex.id } }])
    const snap = probe.facade.getSnapshot()
    const els = probe.facade.listSymmetryElements()
    const symbol = String(snap.pointGroup || '')
    const linear = symbol.includes('∞')   // C∞v / D∞h
    for (const ty of new Set(els.map((e) => e.type))) {
      if (!linear && isInfiniteFamily(ty, els)) finiteBad.push(`${ex.id}(${symbol}).${ty}`)
      // 名字里的 ∞ 只能是符号本身的 C∞ / S∞；其余类型都不许带 ∞ 记号
      if (ty !== 'C∞' && ty !== 'S∞' && infiniteFamilyNotation(ty, els).includes('∞') && !linear) {
        finiteBad.push(`记号 ${ex.id}(${symbol}).${ty}`)
      }
    }
    if (linear) {
      for (const ty of ['sigma_v', 'C2']) {
        if (els.some((e) => e.type === ty) && !isInfiniteFamily(ty, els)) {
          linearBad.push(`${ex.id}(${symbol}).${ty} 应为无穷多`)
        }
      }
      // ★ C∞ / S∞：一根无穷**阶**的轴 ⇒ 不是无穷多根
      for (const ty of ['C∞', 'S∞']) {
        if (els.some((e) => e.type === ty) && isInfiniteFamily(ty, els)) {
          linearBad.push(`${ex.id}(${symbol}).${ty} 被当成了"无穷多根"`)
        }
      }
    }
  }
  check('有限群里任何元素都不是「无穷多个」（含 C₃ᵥ 的 σᵥ）', finiteBad.length === 0, finiteBad.slice(0, 5).join(', '))
  check('线型群里 σᵥ / C₂′ 是无穷多、C∞ / S∞ 是「一根」', linearBad.length === 0, linearBad.slice(0, 5).join(', '))

  // 直接钉住用户那条：氨 = C3v，σᵥ 三个、不许有 ∞
  probe.facade.applyActions([{ action: 'loadExample', params: { id: 'ammonia' } }])
  const nh3 = probe.facade.listSymmetryElements()
  const nh3Sigma = nh3.filter((e) => e.type === 'sigma_v')
  check('氨的 σᵥ 个数是 3（有限个）', nh3Sigma.length === 3, String(nh3Sigma.length))
  check('氨的 σᵥ 计数是 ×3 而不是 ×∞', !isInfiniteFamily('sigma_v', nh3))
  check('氨里没有任何「无穷多」的族', nh3.every((e) => !isInfiniteFamily(e.type, nh3)))

  // 线型群：σᵥ 记 ×∞ 并给出特征标表写法；C∞ / S∞ 记 ×1 且不给 ∞ 记号
  probe.facade.applyActions([{ action: 'loadExample', params: { id: 'co2' } }])
  const co2 = probe.facade.listSymmetryElements()
  check('D∞h 的 C₂′ 是无穷多（计数 ×∞）', isInfiniteFamily('C2', co2))
  check('D∞h 的 σᵥ 是无穷多（计数 ×∞）', isInfiniteFamily('sigma_v', co2))
  check('C∞ 是「一根」（计数 ×1，不是 ×∞）', !isInfiniteFamily('C∞', co2))
  check('S∞ 是「一根」（计数 ×1，不是 ×∞）', !isInfiniteFamily('S∞', co2))
  check('σh 与 i 在 D∞h 里各只有一个（不算无穷多）',
    !isInfiniteFamily('sigma_h', co2) && !isInfiniteFamily('i', co2))
  check('特征标表写法：σᵥ → ∞σᵥ、C₂ → ∞C₂′、C∞ → 无（符号自带 ∞）',
    infiniteFamilyNotation('sigma_v', co2) === '∞σᵥ'
    && infiniteFamilyNotation('C2', co2) === '∞C₂′'
    && infiniteFamilyNotation('C∞', co2) === '')
}

// ───────────────────────────────────────────────────────────────────────────
// 每个对称元素类型都要有 `elem.*` 译文（缺键不会报错，只会在界面上露出原始键）
//
// ★ 实机在 CO₂ 的 S∞ 行 tooltip 里抓到 `elem.S∞` —— 因为缺键时 `t()` 原样返回键名。
//   这类"漏一个键"靠 check-i18n 抓不到（键是**拼**出来的，不是字面量），只能在这里守。
// ───────────────────────────────────────────────────────────────────────────
{
  const { t: symT } = await import('../i18n/index.js')
  const probe = createModule({ initialId: 'water' })
  const missing = []
  for (const ex of EXAMPLES) {
    probe.facade.applyActions([{ action: 'loadExample', params: { id: ex.id } }])
    for (const e of probe.facade.listSymmetryElements()) {
      if (symT('elem.' + e.type) === 'elem.' + e.type) missing.push(`${ex.id}:${e.type}`)
    }
  }
  check('所有出现过的对称元素类型都有 elem.* 译文（不缺键）',
    missing.length === 0, [...new Set(missing)].slice(0, 6).join(', '))
  check('S∞（D∞h 里出现）有译文', symT('elem.S∞') !== 'elem.S∞')
}

// ───────────────────────────────────────────────────────────────────────────
// 立体描述符 E / Z 用斜体（用户："Z，E需要斜体"）
//
// ★ IUPAC：描述符**字母**斜体、位次与括号正体（(2E,4Z)-… ⇒ (2<i>E</i>,4<i>Z</i>)-…）。
//   只在"整个括号都是描述符"时才动手，否则化学式括号 (CH₃)₂ 会被误斜体。
// ───────────────────────────────────────────────────────────────────────────
{
  const { formatStereodescriptors: f } = await import('../ui/info.js')
  check('(E)- 描述符：字母斜体、括号与位次正体',
    f('(E)-1,2-二氯乙烯') === '(<i>E</i>)-1,2-二氯乙烯', f('(E)-1,2-二氯乙烯'))
  check('(Z)- 同样处理', f('(Z)-1,2-二氯乙烯') === '(<i>Z</i>)-1,2-二氯乙烯')
  check('(2E,4Z)- 两个位次都只斜字母',
    f('(2E,4Z)-己二烯') === '(2<i>E</i>,4<i>Z</i>)-己二烯', f('(2E,4Z)-己二烯'))
  check('化学式括号不被误斜体', f('(CH₃)₂C=CH₂') === '(CH₃)₂C=CH₂')
  check('无描述符的名字原样返回', f('1,2-二氯乙烯') === '1,2-二氯乙烯' && f('水') === '水')
  check('英文名同样处理', f('(E)-1,2-Dichloroethene') === '(<i>E</i>)-1,2-Dichloroethene')
  const dce = EXAMPLES.find((e) => /^[（(][EZ]/.test(e.title))
  check('示例库里带 E/Z 的名字确实会被斜体化',
    !!dce && f(dce.title).includes('<i>E</i>'), dce && dce.title)
}

// ───────────────────────────────────────────────────────────────────────────
// σ 的下标（用户："d需要下标"）
//
// ★ Unicode 里**没有下标 d**（只有 ᵥ ₕ 这类），所以 σd 只能用 <sub>；
//   而引擎给 σᵥ 的已经是 Unicode 下标字符 —— 两条路径都要正确、且不能互相干扰。
// ★ 规则放在 `formatBasisFunctions`（对称符号/基函数的唯一格式化入口），
//   于是清单组头、逐项标签、特征标表类名一起生效。
// ───────────────────────────────────────────────────────────────────────────
{
  const { formatBasisFunctions: F, formatSymmetrySymbol, formatIrrepLabel, formatGroupSymbol } = await import('../i18n/index.js')
  check('σd(1) → σ<sub>d</sub>(1)（甲烷的镜面标签）', F('σd(1)') === 'σ<sub>d</sub>(1)', F('σd(1)'))
  check('组头 σd → σ<sub>d</sub>', F('σd') === 'σ<sub>d</sub>')
  check('ASCII 写法的 σh / σv 同样加下标', F('σh') === 'σ<sub>h</sub>' && F('σv') === 'σ<sub>v</sub>')
  check('已是 Unicode 下标的 σᵥ 不被重复处理',
    F('σᵥ(xz)') === 'σᵥ(<i>x</i><i>z</i>)', F('σᵥ(xz)'))
  check('原来的 x/y/z 斜体与 Rx 规则不受影响',
    F('x²-y²') === '<i>x</i>²-<i>y</i>²' && F('Rz') === '<i>R</i><sub><i>z</i></sub>')
}

// ───────────────────────────────────────────────────────────────────────────
// 对称元素 / 特征标表里的 Schönflies 记号：主字母斜体、下标正体、坐标斜体
//
// ★★ 2026-10-12（用户："对称元素里的 C 需要斜体吗"、"还有特征标表"）：
//   群符号与不可约表示早就斜体，而**对称元素行**（走 formatBasisFunctions，只管坐标）
//   与**特征标表列头**（走局部 formatClassSymbol，只管下标）都不是斜体 ✗
//   ⇒ 同一页里同一个 C 一处斜体一处正体。现在统一走 formatSymmetrySymbol。
//   ★ 顺序陷阱：这个函数内部第一步会**转义 HTML**，所以下标/斜体标签只能在它之后加 ——
//     先插 `<sub>` 会被转义成 `&lt;sub&gt;` 直接显示出来（实测踩到过）✗。
// ───────────────────────────────────────────────────────────────────────────
{
  // ★ 每个块自己 import：上面那个块里的 const 出了块就没了（第一版就栽在这里）
  const { formatSymmetrySymbol: S, formatIrrepLabel, formatGroupSymbol } = await import('../i18n/index.js')
  check('对称元素：主字母斜体 + 下标正体（C₂ → <i>C</i>₂）', S('C₂') === '<i>C</i>₂' && S('S₄') === '<i>S</i>₄')
  check('对称元素：σ 斜体、下标正体、括号里坐标斜体',
    S('σv(xz)') === '<i>σ</i><sub>v</sub>(<i>x</i><i>z</i>)' && S('σᵥ(yz)') === '<i>σ</i>ᵥ(<i>y</i><i>z</i>)')
  check('特征标表列头：系数正体、主字母斜体、下标正体（8C3 → 8<i>C</i><sub>3</sub>）',
    S('8C3') === '8<i>C</i><sub>3</sub>' && S('6S4') === '6<i>S</i><sub>4</sub>' && S('6σd') === '6<i>σ</i><sub>d</sub>')
  check('恒等操作与反演中心斜体（E / i）', S('E') === '<i>E</i>' && S('i') === '<i>i</i>')
  check('无穷轴不吞 ∞（C∞ → <i>C</i>∞）', S('C∞') === '<i>C</i>∞' && S('D∞h') === '<i>D</i>∞h')
  check('坐标斜体规则仍然生效（x²-y²）', S('x²-y²') === '<i>x</i>²-<i>y</i>²')
  check('不会把标签转义掉（不得出现 &lt;sub&gt;）', !/&lt;|&gt;/.test(S('8C3')))
  check('空下标不再输出空标签（E 这类单字母）',
    !/<sub><\/sub>/.test(formatIrrepLabel('E')) && !/<sub><\/sub>/.test(formatGroupSymbol('E')))
}

// ───────────────────────────────────────────────────────────────────────────
// 对称操作动画：影子不可拾取 + 选中原子时**冻结**当前朝向
//
// ★★ 2026-10-11（用户："NH3 在经过 C3 操作后，点击的 H 原子和突出显示的 H 原子会不一致"）：
//   两个各自独立的缺陷叠在一起：
//   ① 影子是 `group.clone(true)` 出来的 —— three 的 clone **连 userData 一起复制** ✗
//      ⇒ 影子带着 `userData.atomIndex`，射线拾取只认这个字段 ⇒ 会命中影子（停在操作前的位置）
//      ⇒ 返回的是"操作前在那儿的原子"的索引，而那颗原子已经转走了 ✗。
//   ② 选中原子原先调 `stopAnimation()`，而它是**完整复位**（`setMatrix(1)`）✗ ——
//      在动画**进行中**点中的原子，是在**转过的朝向**下命中的；紧接着分子被复位
//      ⇒ 高亮留在那颗原子上、可它已经转到别处 ⇒ "点一个 H、亮在另一个 H 上" ✓。
//      改：选中走 `freezeAnimation()`（停在当前朝向）。
// ───────────────────────────────────────────────────────────────────────────
{
  const animSrc = readFileSync(new URL('../render/animation.js', import.meta.url), 'utf8')
  const viewSrc = readFileSync(new URL('../render/viewer.js', import.meta.url), 'utf8')
  const pageSrc = readFileSync(new URL('../../../apps/web/src/pages/symmetry.js', import.meta.url), 'utf8')
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/^\s*\*.*$/gm, '')
  const ghostFn = (strip(animSrc).match(/function cloneGhost\([\s\S]*?\n\}/) || [''])[0]
  check('影子摘掉拾取标记（clone 会复制 userData.atomIndex）',
    /delete o\.userData\.atomIndex/.test(ghostFn) && /userData\.ghost = true/.test(ghostFn))
  check('拾取时跳过影子（交互判据两处都写，单处不够稳）',
    /!o\.userData\.ghost/.test(strip(viewSrc)))
  check('导出 freezeAnimation（冻结当前朝向，不复位）',
    /export function freezeAnimation\(\) \{ closeProgressOnly\(\) \}/.test(strip(animSrc)))
  const selectFn = (strip(pageSrc).match(/function selectAtom\(index\) \{[\s\S]*?\n  \}/) || [''])[0]
  check('选中原子走 freezeAnimation（否则画面会跳回原位、亮点错位）',
    /freezeAnimation\(\)/.test(selectFn) && !/[^e]stopAnimation\(\)/.test(selectFn))
}

// ───────────────────────────────────────────────────────────────────────────
// 同类对称元素「全选」（用户："支持对同类对称元素全选"）
//
// 组头加一个同选复选框（这一类不止一个时才显示）：一下把 σᵥ(1)(2)(3) 一起勾上/取消。
// ★ 两个容易做错的地方都在这里钉住：
//   ① 勾选态必须**跟着模块状态**走（原先只有 3D 画面跟、复选框停在建 DOM 时的初值 ✗）；
//   ② 同步时**不能读 `el.key`** —— 那份元素对象没有 key，key 住在页面 items 上，
//      必须由页面提供"索引 → key"的映射（第一版就错在这里：状态改了、勾选框纹丝不动）。
// ───────────────────────────────────────────────────────────────────────────
{
  const infoSrc = readFileSync(new URL('../ui/info.js', import.meta.url), 'utf8')
  const pageSrc3 = readFileSync(new URL('../../../apps/web/src/pages/symmetry.js', import.meta.url), 'utf8')
  const strip3 = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/^\s*\*.*$/gm, '')
  const info = strip3(infoSrc)
  const page3 = strip3(pageSrc3)
  check('组头有同选复选框，且**每一行都占这一格**（×1 的行也一样，否则整列对不齐）',
    /elem-group-cb/.test(info) && !/if \(items\.length > 1\)/.test(info)
    && /header\.append\(groupCb, dot, nameSpan, count, arrow\)/.test(info))
  check('同选走的是**同一批个体动作**（每个个体一次 onToggle，没有第二条真源）',
    /for \(const \{ index \} of items\)[\s\S]{0,90}?callbacks\.onToggle\(index, on\)/.test(info))
  check('组头三态：全勾 / 全不勾 / 半选',
    /groupCb\.indeterminate = checked > 0 && checked < childCbs\.length/.test(info))
  check('勾选态跟状态同步：syncVisibility 收 hidden，页面给出索引→key 映射',
    /syncVisibility\(hidden, keyOfIndex\)/.test(info) && /currentInfoApi\.syncVisibility\(hidden, \(i\) =>/.test(page3))
  check('同步不读 el.key（那份对象没有 key，必须由页面给映射）',
    !/g\.items\[k\]\.el\.key/.test(info) && /keyOfIndex\(idx\)/.test(info))
  // ★★ 2026-10-14（用户："现在只有 C₃ 有（▶），σ 之前有，现在没了"）：
  //   ▶ 的显隐规则是"仅勾选的行显示"，但它原先只在建行时与子勾选框自己的 change 里算过 ✗ ——
  //   从**模块状态**灌回勾选态的那条路（syncers）只改 checked、不碰 ▶
  //   ⇒ NH₃ 的 σᵥ 默认隐藏、建行时 ▶ 被藏起来，之后无论怎么勾选都再也不出现。
  //   判据：两条路必须调**同一份**子行同步函数。
  check('状态同步也要更新子行 ▶ 的显隐（否则 σ 的播放按钮永远不出现）',
    /childRowSync\.push\(setPlayVisible\)/.test(info) && /if \(childRowSync\[k\]\) childRowSync\[k\]\(\)/.test(info))

  // ★★ 2026-10-14（用户："重播演示，没有回到演示前状态"）：
  //   宿主 `agent-core/app.js` 的 restore 是**刻意**"模块未实现 restoreState 就禁用"的
  //   （注释：降级路径永远不会被发现是错的）—— 而对称模块此前**没有**它 ✗
  //   ⇒ 本模块的演示根本没有可回的"演示前"：`↩ 回到演示前` 报"恢复失败"、
  //      `replay()` 的"先恢复再播"也无从落地（设置类步骤变成空操作）。
  //   守卫：必须导出 restoreState，且它**翻译成动作**再套用（不另立真源）。
  const facadeSrc = readFileSync(new URL('../facade.js', import.meta.url), 'utf8')
  const facadeCode = strip3(facadeSrc)
  check('对称门面实现契约的 restoreState（否则「回到演示前」永远失败）',
    /restoreState\(state\) \{/.test(facadeCode))
  check('restoreState 把快照翻译成一串本模块动作（与正常操作同一条通路）',
    /acts\.push\(\{ action: 'loadExample'/.test(facadeCode) && /this\.applyActions\(acts\)/.test(facadeCode)
    && /hiddenElements/.test(facadeCode))
}

// ───────────────────────────────────────────────────────────────────────────
// 跨挂载的 DOM 缓存必须能重绑（用户报"退出再进入会自动播一次动画"时抓到的两个坑）
//
// ★ 坑①：页面把模块的 `playToken` 当"事件计数"用，而 `lastPlayToken` 是页面局部变量
//   （每次挂载从 -1 起）⇒ 重新进入的第一次渲染必判"有新请求" ⇒ 自动重播。
//   修法写在页面侧（卸载清记录 + 挂载对齐），这里用源码棘轮钉住"对齐要在挂载时"。
// ★ 坑②：`animation.js` 的控件是**一次性绑定**的模块级单例，路由换页后 DOM 重建，
//   它仍指着上一份已卸载的节点 ⇒ 动画照跑、进度条却永不出现（实测确认）。
//   修法：ensureControls 里先看缓存节点 `isConnected`，不在了就重绑。
// ───────────────────────────────────────────────────────────────────────────
{
  const animSrc = readFileSync(new URL('../render/animation.js', import.meta.url), 'utf8')
  const pageSrc = readFileSync(new URL('../../../apps/web/src/pages/symmetry.js', import.meta.url), 'utf8')
  check('animation.js 的控件绑定带 isConnected 检查（跨挂载能重绑）',
    /isConnected/.test(animSrc))
  check('页面在**挂载时**对齐播放计数（而不是在第一次渲染里）',
    /lastPlayToken = t0/.test(pageSrc) && !/playTokenSynced/.test(pageSrc))
  check('页面卸载时清掉模块里的播放记录（stopAnimation）',
    /unmount\(\)[\s\S]{0,400}stopAnimation/.test(pageSrc))
}

// ───────────────────────────────────────────────────────────────────────────
// ⑨ combineOrbitals：两中心 ψ_A ± ψ_B 的**逐操作**特征标（m2q4 的修复）
//
// ★ 教材判据：C₂ᵥ、两个 O 的 2p_x（x ⊥ 分子平面）、ψ_A − ψ_B → A₂。
//   错解 B₁ 的根因是只算了"A、B 互换"，漏了 C₂ 下 p_x → −p_x。这里把
//   C₂ 那一步的 orbitalSign / swapsCenters / combinationSign **三个数**都钉住，
//   避免"结论对但过程还是错的"这种假绿。
// ───────────────────────────────────────────────────────────────────────────
console.log('\n【⑨ combineOrbitals：两中心 ψ_A ± ψ_B 的逐操作特征标】')
{
  const C = (p) => mod.handlers.combineOrbitals(p)

  const pxMinus = C({ group: 'C2v', a: 'p_x', b: 'p_x', op: 'minus' })
  check('★ C₂ᵥ 中 p_x 的差组合 ψ_A − ψ_B → A₂（教材 a₂，不是 B₁）',
    pxMinus.irrep === 'A2', pxMinus.irrep)
  check('A₂ 的特征标 = (1, 1, −1, −1)',
    JSON.stringify(pxMinus.characters) === '[1,1,-1,-1]', JSON.stringify(pxMinus.characters))
  check('★ C₂ 那一步：p_x → −p_x（orbitalSign=−1）且 A、B 互换（swapsCenters=true）'
    + ' ⇒ 合成 χ = (−1)×(−1) = +1',
    (() => {
      const s = (pxMinus.steps || []).find((x) => x.op === 'C2')
      return !!s && s.orbitalSign === -1 && s.swapsCenters === true && s.combinationSign === 1
    })(),
    JSON.stringify((pxMinus.steps || []).find((x) => x.op === 'C2')))
  check('逐操作明细都带 detail（写出变换后的轨道与符号来源，学生能看懂翻号）',
    (pxMinus.steps || []).length === 4
    && pxMinus.steps.every((s) => typeof s.detail === 'string' && /p_x/.test(s.detail)),
    (pxMinus.steps || []).map((s) => s.detail).join(' | ').slice(0, 180))
  check('★ 两中心对 Γ = (2, 0, 0, −2) → A₂ ⊕ B₁（与题解的约化一致）',
    JSON.stringify(pxMinus.pairCharacters) === '[2,0,0,-2]'
    && pxMinus.pairReduction.text === 'A2 + B1',
    JSON.stringify(pxMinus.pairCharacters) + ' → ' + pxMinus.pairReduction.text)
  check('一句话结论：ψ_A − ψ_B 属 A₂',
    /ψ_A − ψ_B/.test(String(pxMinus.conclusion)) && /A₂/.test(String(pxMinus.conclusion)),
    pxMinus.conclusion)
  check('与 getCharacterTable 的 A₂ 行逐项一致（不是另一张表）', (() => {
    const t = mod.handlers.getCharacterTable({ group: 'C2v' })
    const row = (t.irreps || []).find((r) => r.label === 'A2')
    return !!row && JSON.stringify(row.characters) === JSON.stringify(pxMinus.characters)
  })())

  const pxPlus = C({ group: 'C2v', a: 'p_x', b: 'p_x', op: 'plus' })
  check('p_x 的加组合 ψ_A + ψ_B → B₁（差组合的配对项）',
    pxPlus.irrep === 'B1', pxPlus.irrep)
  check('加组合特征标 = (1, −1, 1, −1)',
    JSON.stringify(pxPlus.characters) === '[1,-1,1,-1]', JSON.stringify(pxPlus.characters))

  // H₂O 的 b₁ / b₂ 示例：O 的 2p_x 是 b₁；两个 H 的 1s 差组合是 b₂
  const pxSingle = C({ group: 'C2v', a: 'p_x', b: 'p_x', op: 'minus' })
  check('H₂O 示例：O 的 2p_x 单条轨道属 b₁', pxSingle.orbitalIrrep === 'B1', pxSingle.orbitalIrrep)
  const sMinus = C({ group: 'C2v', a: 's', b: 's', op: 'minus' })
  check('H₂O 示例：两个 H 1s 的差组合属 b₂', sMinus.irrep === 'B2', sMinus.irrep)
  const sPlus = C({ group: 'C2v', a: 's', b: 's', op: 'plus' })
  check('H₂O 示例：两个 H 1s 的加组合属 a₁', sPlus.irrep === 'A1', sPlus.irrep)
  check('p_y 单条轨道属 b₂', C({ group: 'C2v', a: 'p_y', b: 'p_y', op: 'minus' }).orbitalIrrep === 'B2')
  check('p_z 单条轨道属 a₁', C({ group: 'C2v', a: 'p_z', b: 'p_z', op: 'minus' }).orbitalIrrep === 'A1')

  // 取向对照表：题目只说"p 轨道"时，p_x / p_y / p_z 的差组合并不相同
  check('★ 返回 alternatives：p_x → A₂、p_y → A₁、p_z → B₂（防止把三种取向混成一个答案）',
    (() => {
      const alt = Object.fromEntries((pxMinus.alternatives || []).map((x) => [x.orbital, x]))
      return alt.p_x && alt.p_x.minus === 'A2' && alt.p_y && alt.p_y.minus === 'A1'
        && alt.p_z && alt.p_z.minus === 'B2'
    })(),
    JSON.stringify(pxMinus.alternatives))

  // 若模型错取了 p_z，回执必须把"教材默认是 p_x → A₂"顶到它眼前
  const pzMinus = C({ group: 'C2v', a: 'p_z', b: 'p_z', op: 'minus' })
  check('★ 取错取向时 defaultNote 会指回教材默认 p_x → A₂（防止把 B₂ 当最终答案）',
    /p_x/.test(String(pzMinus.defaultNote)) && /A₂/.test(String(pzMinus.defaultNote)),
    pzMinus.defaultNote)

  // 另一个群：C2h 下 p_x 的差组合 → Ag（C2 与 i 都交换中心，符号两次相消）
  const c2h = C({ group: 'C2h', a: 'p_x', b: 'p_x', op: 'minus' })
  check('C₂ₕ 下 p_x 差组合 → Ag（跨群仍与特征标表对齐）', c2h.irrep === 'Ag', c2h.irrep)

  // 非法输入
  check('非法群返回 error', !!C({ group: 'Xx', a: 'p_x', b: 'p_x', op: 'minus' }).error)
  check('非法轨道返回 error', !!C({ group: 'C2v', a: 'q', b: 'q', op: 'minus' }).error)
  check('a、b 不同种轨道返回 error', !!C({ group: 'C2v', a: 's', b: 'p_x', op: 'minus' }).error)
  check('非法 op 返回 error', !!C({ group: 'C2v', a: 'p_x', b: 'p_x', op: 'times' }).error)
  check('非阿贝尔群（Td）如实报"不支持"，并提示改用 reduceRep', (() => {
    const e = String(C({ group: 'Td', a: 'p_x', b: 'p_x', op: 'minus' }).error || '')
    return /reduceRep/.test(e)
  })())

  // 授权：query 类，quiz/grade 按名字 deny
  const names = Object.fromEntries(['read', 'query', 'hand', 'teach']
    .map((c) => [c, (mod.defs[c] || []).map((d) => d.function.name)]))
  check('combineOrbitals 在 symmetry 的 query 类里（explain 可用）',
    names.query.includes('combineOrbitals'))
  const quizNames = resolveTools('quiz', names, mod.roles)
  const gradeNames = resolveTools('grade', names, mod.roles)
  const explainNames = resolveTools('explain', names, mod.roles)
  check('quiz 节点拿不到 combineOrbitals（能算 = 能自答）',
    !quizNames.includes('combineOrbitals'), quizNames.join(','))
  check('grade 节点拿不到 combineOrbitals（判卷不能现场算答案）',
    !gradeNames.includes('combineOrbitals'), gradeNames.join(','))
  check('explain 节点拿得到 combineOrbitals（讲解时可核对 species）',
    explainNames.includes('combineOrbitals'), explainNames.join(','))
}

console.log(`\n通过 ${pass}/${pass + fail}`)
if (BREAK && fail === 0) {
  console.error('⚠ 造红模式下竟然全过——说明断言没有真的在检查')
}
process.exit(fail > 0 ? 1 : 0)
