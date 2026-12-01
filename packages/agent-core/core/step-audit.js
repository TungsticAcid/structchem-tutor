/**
 * step-audit.js — 演示入队前的「旁白 ↔ 画面状态」对账（模块无关）
 *
 * ---------------------------------------------------------------------------
 * 它解决的问题（30 题评测里最要命的一类"演示有误"）
 * ---------------------------------------------------------------------------
 * `applySceneActions` 原先只校验**动作参数**（名字合法、取值在域内），从不问一句
 * "这一步真的会改变画面吗"、"旁白说的那件事在这一步里做了吗"。实测后果：
 *   · 空步：m3q2 第 2 步「把两套离子的背景也淡出去」——当时点阵点图层本来就
 *     隐藏着原子，`setAtomVisibility` 前后画布**逐像素相同**，学生点了一下"下一步"，
 *     画面一动不动；
 *   · 说了没做：同一题第 4 步旁白「离子显回来」，actions 里只有
 *     `setLayers({latticePoints:false})`，没有 `setAtomVisibility(..., true)`——
 *     快照里 `hidden=["Cs","Cl"]` 一直没变，m3q10 的「并排 Cu / 打开八面体空隙」
 *     同样一次都没下发。
 *
 * 晶体模块的**预置视图**早就有这道护栏（`modules/crystal/quiz/preset-view.js` 的
 * `stateFromSnapshot` / `filterActionsForCurrent`），但它只服务「去看结构」那一条路，
 * 智能体现场编排的演示完全绕过了它。本文件把那套思路**提升为三模块通用**的一层：
 *   · 状态模型（怎么从快照读状态、某个动作会把状态改成什么、什么算"可见变化"）
 *     由**模块**提供（`facade.sceneSemantics`，见契约的可选项）；
 *   · 对账本身（逐步模拟、剪空步、查承诺）在这里实现一次，任何模块接入都自动获得。
 *
 * ---------------------------------------------------------------------------
 * 为什么是"模拟"而不是"执行后比对"
 * ---------------------------------------------------------------------------
 * 入队必须**在播放之前**完成：动作一旦真的落到视图上就撤不回来了（学生看到画面
 * 闪一下，然后演示条说"已排好 0 步"）。所以这里只读快照、在内存里模拟每一步，
 * 算出"这一步之后可见状态签名有没有变"。
 *
 * ---------------------------------------------------------------------------
 * 三条纪律（都有实测依据，别顺手改掉）
 * ---------------------------------------------------------------------------
 *   ① **模拟不了的保守处理**：语义模块不认识的动作（`openCompareView`、
 *      `setEquivalentOrigin`、`navigateTo`…）一律当作"会改变画面"——宁可留一个
 *      可能冗余的动作，也不要在没有依据时把学生的演示剪掉。同理，快照缺失、
 *      模块没提供语义、模拟抛异常，都原样放行（`usable:false`）。
 *   ② **只在"整步都不改变画面"时剪步**：一步里有 3 个动作、其中 1 个是空转，
 *      保留那一步、只把空转的那个动作摘掉（否则学生点一次"下一步"仍看到变化，
 *      却被记成"跳过"）。
 *   ③ **承诺检查不阻断**：旁白说了、动作里没有，只回给模型一条警告（关键承诺
 *      额外进 `missing`，模型据此在同一步补发）。绝不因为旁白措辞把一步拦下来——
 *      措辞是模型自由，误拦的代价比漏报大得多。
 */

/**
 * 一条"承诺规则"的形状：
 * @typedef {Object} PromiseRule
 * @property {string}  id        规则名（只用于回执与测试）
 * @property {RegExp}  pattern   命中旁白的正则（**不要带 g 标志**：它会记住 lastIndex）
 * @property {string[]} [needs]  满足条件所需的动作名之一
 * @property {Function} [satisfied] (actions, state) => boolean：需要看参数或**当前状态**时用它
 *   （如"打开空隙图层"：空隙子层还依赖总开关，总开关本来就开着才算真能看见）
 * @property {string} [report] 回执里"缺少什么"的写法（默认用 needs[0]）。
 *   有些承诺缺的不是"再发一个同名动作"，而是**动作里的一个必要参数**——
 *   例如"打开八面体空隙"缺的是总开关，报 `setLayer` 会让模型再发一次同样的子层动作。
 * @property {boolean} [critical] 关键承诺：缺失时进回执的 missing（模型应同一步补上）
 */

/**
 * 这句旁白命中了哪些"承诺"，而这一步的动作**没有**兑现。
 * @param {Array} actions 这一步的动作（**剪之前**的原始动作）
 * @param {string} speech 这一步的旁白
 * @param {PromiseRule[]} rules
 * @param {Object} [state] 这一步**之前**的可见状态（规则可据此判断"子层显示所需的前置是否已满足"）
 * @returns {Array<{rule:string, action:string, critical:boolean}>}
 */
export function promiseGaps(actions, speech, rules, state) {
  const text = String(speech || '')
  if (!text || !Array.isArray(rules) || !rules.length) return []
  const acts = (Array.isArray(actions) ? actions : []).filter((a) => a && a.action)
  const gaps = []
  for (const rule of rules) {
    if (!rule || !(rule.pattern instanceof RegExp)) continue
    let hit = false
    try { hit = rule.pattern.test(text) } catch (e) { hit = false }
    if (!hit) continue
    let ok = false
    try {
      if (typeof rule.satisfied === 'function') ok = !!rule.satisfied(acts, state)
      else ok = acts.some((a) => (rule.needs || []).indexOf(a.action) >= 0)
    } catch (e) {
      // 判定函数自己出错 ⇒ 当作"已兑现"，不因为一条规则写错就误报模型
      ok = true
    }
    if (ok) continue
    gaps.push({
      rule: rule.id || 'promise',
      // 回执里给的是**动作名**（模型据此补发）；规则可以用 report 写得更具体
      //（例如空隙缺的是总开关参数，不是"再发一个 setLayer"）
      action: rule.report || (rule.needs && rule.needs[0]) || rule.id || 'promise',
      critical: !!rule.critical,
    })
  }
  return gaps
}

/** 取签名；语义出错时返回 null（调用方据此退回"不剪"） */
function safeSignature(sem, state) {
  try {
    const s = sem.signature(state)
    return typeof s === 'string' ? s : JSON.stringify(s)
  } catch (e) {
    return null
  }
}

/**
 * 对一批即将入队的演示步骤做对账。
 *
 * @param {Array} steps 形如 `[{action, params, speech}]` 或 `[{actions:[…], speech}]`
 * @param {Object} opts
 * @param {Object} opts.snapshot   当前模块快照（`facade.getSnapshot()`）
 * @param {Object} opts.semantics  当前模块的状态语义（`facade.sceneSemantics`）：
 *   `{ stateFromSnapshot(snapshot), signature(state), applyAction(state, action) → {state, changed}, promiseRules? }`
 * @returns {{
 *   steps: Array,           // 剪过空步之后**要入队**的步骤（保留原对象或浅拷贝）
 *   srcIndexes: number[],   // 每个保留步骤在**输入数组**里的下标（回执定位用）
 *   pruned: Array<{index:number, speech:string}>,
 *   missing: string[],      // 关键承诺缺口（动作名，去重）
 *   warnings: Array<{index:number, rule:string, action:string, critical:boolean, speech:string}>,
 *   cleaned: number,        // 步骤内被摘掉的空转动作数
 *   usable: boolean,        // 是否真的做了对账（false = 没有语义/快照，全部原样放行）
 * }}
 */
export function auditSteps(steps, opts = {}) {
  const raw = Array.isArray(steps) ? steps : []
  const result = {
    steps: raw.slice(),
    srcIndexes: raw.map((_, i) => i),
    pruned: [],
    missing: [],
    warnings: [],
    cleaned: 0,
    usable: false,
  }
  const sem = opts.semantics
  if (!sem || typeof sem.stateFromSnapshot !== 'function'
    || typeof sem.applyAction !== 'function' || typeof sem.signature !== 'function') {
    return result
  }
  let state
  try { state = sem.stateFromSnapshot(opts.snapshot) } catch (e) { state = null }
  if (!state) return result
  result.usable = true

  const kept = []
  const srcIndexes = []
  const rules = Array.isArray(sem.promiseRules) ? sem.promiseRules : []

  /**
   * ★★ 2026-12-02：**只查承诺、不剪步**的模式（`promisesOnly`）。
   *
   * 谁需要它：`reviseDemo` 改完之后要重跑一次审计 —— 但那时演示已经播过/正在播，
   * 用"当前快照"去模拟"这些步骤会不会改变画面"只会把已播的步骤全判成空步。
   * 真正会因 steps 变化而失效的结论只有**承诺缺口**（旧 missing 不再成立），
   * 所以这里只重算 warnings/missing，steps/pruned/cleaned 原样返回。
   */
  if (opts.promisesOnly) {
    for (let i = 0; i < raw.length; i++) {
      const step = raw[i] || {}
      const group = (Array.isArray(step.actions) && step.actions.length) ? step.actions : [step]
      for (const gap of promiseGaps(group, step.speech, rules, state)) {
        result.warnings.push({
          index: i, rule: gap.rule, action: gap.action, critical: gap.critical,
          speech: String(step.speech || ''),
        })
        if (gap.critical && result.missing.indexOf(gap.action) < 0) result.missing.push(gap.action)
      }
    }
    return result
  }

  for (let i = 0; i < raw.length; i++) {
    const step = raw[i] || {}
    const group = (Array.isArray(step.actions) && step.actions.length) ? step.actions : [step]

    // ---- ① 承诺检查（用**剪之前**的动作：旁白说的是模型的意图）----
    for (const gap of promiseGaps(group, step.speech, rules, state)) {
      result.warnings.push({
        index: i, rule: gap.rule, action: gap.action, critical: gap.critical,
        speech: String(step.speech || ''),
      })
      if (gap.critical && result.missing.indexOf(gap.action) < 0) result.missing.push(gap.action)
    }

    // ---- ② 逐步模拟：算出这步之后可见状态变没变 ----
    const before = safeSignature(sem, state)
    let cur = state
    const effective = []
    let simulated = true
    let anyChanged = false
    for (const a of group) {
      let r
      try { r = sem.applyAction(cur, a) } catch (e) { simulated = false; break }
      if (!r || r.state === undefined) { simulated = false; break }
      cur = r.state
      if (r.changed !== false) { effective.push(a); anyChanged = true }
    }
    // 模拟不了（语义不认识这个动作 / 语义自己抛错）⇒ 保守保留整步
    if (!simulated) {
      kept.push(step)
      srcIndexes.push(i)
      continue
    }
    const after = safeSignature(sem, cur)
    /**
     * ★ 判据是**"有没有动作报告自己改变了画面" 或 "状态签名真的变了"**。
     *   只看签名会误剪掉"语义改不了签名"的动作（如 `openCompareView` 换页：
     *   它不在快照字段里，但学生一定看得见）；只看 changed 标记又会把
     *   "语义说会变、其实没变"的步留下。两者取或，且**任何一项为真都保留**——
     *   剪错的代价（演示少一步）远大于多留一步。
     */
    const changed = anyChanged || !((before === null || after === null) || before === after)

    if (!changed && group.length) {
      // 整步零变化 ⇒ 从入队序列里剪掉，并在回执里如实说出"与当前画面相同"
      result.pruned.push({ index: i, speech: String(step.speech || '') })
      continue
    }

    state = cur
    let out = step
    if (effective.length !== group.length) {
      result.cleaned += group.length - effective.length
      out = (Array.isArray(step.actions) && group.length)
        ? Object.assign({}, step, { actions: effective })
        : effective[0]
    }
    kept.push(out)
    srcIndexes.push(i)
  }

  result.steps = kept
  result.srcIndexes = srcIndexes
  return result
}

/**
 * 把 `applySequence` 回执里的 `perAction` 对齐回**模型原始数组**。
 *
 * 为什么必须重排：`perAction[i]` 的含义是"模型给的第 i 个动作"，面板靠它给
 * 气泡第 i 行挂「引用第 N 步」。对账剪掉空步之后，回执里的下标是按**剪过的**
 * 数组编的；不重排的话，学生点第 3 行，引用到的是演示的第 2 步（甚至越界）。
 *
 * @param {Array} perAction   storyboard 回执（下标针对**剪过的**数组）
 * @param {number[]} srcIndexes 剪过的第 j 项在原始数组里的下标
 * @param {Array} pruned     `auditSteps` 的 pruned（原始下标）
 * @param {Array} rawActions 模型原始的 actions（取动作名/旁白用）
 * @returns {Array} 下标针对**原始数组**的 perAction（含被剪掉的项，带 `noop:true`）
 */
export function remapPerAction(perAction, srcIndexes, pruned, rawActions) {
  const out = []
  const list = Array.isArray(perAction) ? perAction : []
  for (const pa of list) {
    if (!pa) continue
    const src = (srcIndexes && srcIndexes[pa.i] != null) ? srcIndexes[pa.i] : pa.i
    out.push(Object.assign({}, pa, { i: src }))
  }
  for (const p of (Array.isArray(pruned) ? pruned : [])) {
    const step = (rawActions || [])[p.index] || {}
    const name = step.action || (Array.isArray(step.actions)
      ? step.actions.map((x) => x && x.action).filter(Boolean).join('+')
      : '')
    // ★ 不写 `ok:false`：这不是"被拒"，是"画面本来就是这样"——两种状态在界面上
    //   必须长得不一样（一个标红说未执行，一个用中性提示说已略过）。
    out.push({ i: p.index, action: name, noop: true })
  }
  out.sort((a, b) => a.i - b.i)
  return out
}

export default { auditSteps, remapPerAction }
