/**
 * app.js — 智能体装配：把「一个中枢 + N 个可插拔模块」拼成一个可运行的整体
 *
 * ★ 这一层解决的核心问题是**工具可见性**。有两个来源的工具：
 *   1. **中枢提供的**（模块无关）：getSnapshot / applySceneActions / listSceneActions /
 *      loadKnowledge / loadSkill —— 它们的语义与具体模块无关，由中枢实现一次，
 *      分派给"当前激活的模块"
 *   2. **模块提供的**（模块专属）：queryCrystal / listCrystals / queryOrbital …
 *      —— 只在**该模块被激活时**可见
 *
 *   这个划分不是风格选择，而是被两件事逼出来的：
 *     · 命名冲突：crystal 与 orbit 都有 `getSnapshot` 这个概念。若各模块自带，
 *       模型会看到两个同名工具（或被迫加前缀变成 crystal__getSnapshot 这种丑名字）
 *     · 注意力边界：把别的模块的工具一起摆出来，模型会答非所问地跨模块乱调。
 *       仅在 explain/compare 这类确实需要联动的节点上显式放开（见 B6b 约束 2）
 *
 *   ⚠️ 与重构计划 B6b 的一处偏差，需记明：B6b 写的是"工具名一律带模块前缀"。
 *      实际实现改为"中枢工具不带前缀 + 模块专属工具仅在激活时可见"——因为
 *      OpenAI 的 function name 只允许 [a-zA-Z0-9_-]，点号不合法，而下划线前缀
 *      会让名字变丑且对模型不友好。可见性隔离比名字前缀更能达到同一目的
 *      （防止误调），且不牺牲可读性。若将来确有跨模块同时可见的需要，
 *      再加 `模块id_工具名` 的前缀也不迟。
 *
 * ★ 本文件不碰 DOM：面板与视图由调用方注入。因此整条装配链路可以在 Node 里无头测试
 *   （见 tools/test-app.mjs）——那是唯一能证明"各层真的接上了"的办法。
 */
// ★ 注册本区字典（纯数据 ESM，副作用即 registerDict）——工具描述与提示词都要用它。
//   缺了它，t() 查不到键会**原样把键名当文案返回**（`agent.tool.noModule`），
//   而覆盖率守卫照样绿 —— 它只读字典文件里登记了哪些原文，不看谁 import 了它。
//   （其余调用 t() 的文件也各自 import 了字典，见 core/ 与 store/ 里的同一条注释。）
import './i18n.js'
import { t, i18n } from '../i18n/index.js'
import { createPerception } from './core/perception.js'
import { createStoryboard } from './core/storyboard.js'
import { createConversation, buildManifestText, composeSystemPrompt } from './core/conversation.js'
// ★ 2026-11-29：历史预算按"模型窗口"动态算（API 不提供窗口，见该模块头注释）
import { historyBudgetFor } from './core/context-budget.js'
import { createToolRegistry } from './core/tool-registry.js'
// ★ 通用计算（安全表达式求值 + 实对称矩阵本征值）。放在中枢而不是某个模块：
//   "把数值算对"与具体学科无关，轨道/对称/晶体三个模块都要用（见 core/calc.js 头注释）。
import { evaluateExpression, eigenSymmetric } from './core/calc.js'
// ★ 演示入队前的「旁白 ↔ 画面状态」对账（模块无关的流程；状态模型由各模块注入）
import { auditSteps, remapPerAction, promiseGaps } from './core/step-audit.js'
import { buildNodePrompt, listNodes, NODES, GRANT_CLASSES } from './nodes/constraints.js'
// ★ 契约已提升为独立包（packages/module-contract/），此处用固定深度的相对路径引用
//   ——不用 alias，是为了让 packages/ 被原样复制到下游镜像时这条路径依然成立。
import { assertModuleContract } from '../module-contract/index.js'

/**
 * 整轮结束时的「正文承诺 ↔ 最终动作集」对账规则。
 *
 * ★★ 2026-12-02（复评 Top4：`missing` 全轮 0 次）：
 *   现有的 `step-audit` 只扫**每一步的旁白**，而"并排/对比/八面体空隙"这类承诺
 *   大多写在**正文**里（m3q10 的"并排 Cu"/"右侧八面体"、m3q9 的"两种对角线
 *   同时打开"）⇒ 整轮下来一条缺口都报不出来。
 *   这里把规则词表收窄到**最会让学生去找画面的四个词**（并排/对比/八面体空隙/
 *   看看空隙），只在"本轮确实排过演示动作"时才查，避免把正文里的比喻也当成承诺。
 *
 * ★ 满足判据是**最终动作集**（不是某一步）：模型可以先在一步里开图层、再用
 *   reviseDemo 改掉；只要最终演示里真有 openCompareView / 八面体图层就算兑现。
 */
export const ROUND_PROMISE_RULES = [
  {
    id: 'compare',
    pattern: /并排|对比/,
    needs: ['openCompareView'],
    critical: true,
    report: 'openCompareView',
  },
  {
    id: 'interstice',
    pattern: /八面体空隙|看看空隙/,
    needs: ['setLayer', 'setLayers'],
    critical: true,
    report: 'octahedral',
    /** 空隙的满足条件要看参数：只开 octahedral 子层不够，还需要总开关或同批动作 */
    satisfied: (acts) => (Array.isArray(acts) ? acts : []).some((a) => {
      if (!a) return false
      if (a.action === 'octahedral') return true
      const p = a.params || {}
      if (a.action === 'setLayer') {
        return (p.layer === 'octahedral' || p.layer === 'tetrahedral' || p.layer === 'interstices')
          && p.visible !== false
      }
      if (a.action === 'setLayers') {
        const layers = p.layers || p
        return (layers.octahedral === true || layers.tetrahedral === true || layers.interstices === true)
      }
      return false
    }),
  },
]

/** 规则 id → 给模型/面板看的短语（走 i18n，中英各一条） */
function promiseLabel(ruleId) {
  if (ruleId === 'compare') return t('agent.promise.label.compare')
  if (ruleId === 'interstice') return t('agent.promise.label.interstice')
  return ruleId
}

/**
 * "并排/对比"在某个模块里**兑现**的判据。
 *
 * ★ 不能只认 `openCompareView`：轨道模块没有对比页，"把两个轨道并排画出来"
 *   就是一次 `setOrbitals({items:[…≥2]})`（m1q8 的演示正是这样做的）。
 *   只认对比页会把一次**已经做到**的并排报成缺口 —— 误报比漏报更伤信任。
 */
function compareSatisfied(acts, moduleId) {
  const list = Array.isArray(acts) ? acts : []
  if (list.some((a) => a && a.action === 'openCompareView')) return true
  if (moduleId === 'orbit') {
    return list.some((a) => a && a.action === 'setOrbitals'
      && a.params && Array.isArray(a.params.items) && a.params.items.length >= 2)
  }
  return false
}

/**
 * 对一次完整回合做「正文承诺 vs 最终动作集」对账。
 *
 * @param {Object} o
 * @param {string} [o.text]     本轮累计的 assistant 正文
 * @param {string[]} [o.speeches] 最终演示各步的旁白（reviseDemo 改过的也包括）
 * @param {Array} [o.actions]   最终真正入队的动作 [{action, params}]
 * @returns {{gaps:Array<{rule:string,label:string,action:string}>, labels:string[]}}
 *   `gaps` 为空 = 没有未兑现的承诺。**不阻断任何东西**，只用于回合结束的提示。
 */
export function reconcileRoundPromises(o = {}) {
  const actions = Array.isArray(o.actions) ? o.actions.filter((a) => a && a.action) : []
  const text = [String(o.text || '')].concat((o.speeches || []).map(String)).join('\n')
  if (!actions.length || !text.trim()) return { gaps: [], labels: [] }
  const rules = ROUND_PROMISE_RULES.map((r) => (r.id === 'compare'
    ? Object.assign({}, r, { satisfied: (acts) => compareSatisfied(acts, o.module) })
    : r))
  const found = promiseGaps(actions, text, rules, null)
  const labels = []
  for (const g of found) {
    const label = promiseLabel(g.rule)
    if (labels.indexOf(label) < 0) labels.push(label)
  }
  return {
    gaps: found.map((g) => ({ rule: g.rule, label: promiseLabel(g.rule), action: g.action })),
    labels,
  }
}

/**
 * 把各模块声明的路由拼成中枢的导航表（home 那条由中枢自己提供）。
 *
 * ★ 抽成模块级函数：`createShellTools`（生成工具 schema / 执行导航）与
 *   `createAgentApp`（分镜校验 navigateTo 动作）必须看到**同一张表** ——
 *   两处各拼一份，迟早出现"工具能跳、演示不能跳"的漂移。
 *
 * @param {Array} moduleList 活模块（含 facade.routes）
 * @returns {Array} [{ owner, target, label, params, hash, validate?, note? }]
 */
export function buildRouteList(moduleList) {
  const list = [{ owner: null, target: 'home', label: t('agent.tool.navigateTo.homeLabel'), params: {}, hash: () => '#/' }]
  for (const m of moduleList || []) {
    const rs = (m && m.facade && m.facade.routes) || []
    for (const r of rs) if (r && r.target) list.push(Object.assign({ owner: m.id }, r))
  }
  return list
}

/**
 * 校验并归一化 `navigateTo` 的参数（**工具与演示动作共用同一份规则**）。
 *
 * ★★ 2026-12-06（用户截图：演示第 8 步「回到 NaCl 查看页 + 重置图层」整组标红
 *   「未执行」，气泡里还印着 `target="crystal" crystalId="naCl"`）：
 *   真因是模型把 `navigateTo` 写进了 `applySceneActions` 的动作组，而它原先
 *   只是中枢的**工具**、不在任何模块的动作词汇表里 —— `makeStep` 校验时
 *   直接报「未知动作：navigateTo」，整组连执行都没执行（不是跨页校验失败）。
 *   ⇒ 现在把导航提升为**中枢级的场景动作**：`applySceneActions` 的一步里
 *     可以写 navigateTo（单独一步或与图层动作合成一步），由宿主先换页、
 *     再把同组的其余动作落到新页面上。
 *   ★ 参数规则只有这一份：工具 handler 与分镜校验都调它，避免"工具能过、
 *     演示不能过"或反过来的两套判据。
 *
 * @param {Object} p 原始参数 { target, [route.params] }
 * @param {Array} routes 模块声明的路由（含 home 那条）
 * @param {Function} idsOfRoute (route) => Set|null
 * @returns {{params:Object, route:Object, hash:string} | {err:string}}
 */
export function validateNavigationParams(p, routes, idsOfRoute) {
  const list = routes || []
  const target = (p && p.target) || ''
  const route = list.find((r) => r && r.target === target)
  if (!route) {
    return {
      err: t('agent.tool.navigateTo.unknownTarget', {
        target: target || t('agent.tool.navigateTo.unknownTargetEmpty'),
        list: [...new Set(list.map((r) => r && r.target).filter(Boolean))].join(' / '),
      }),
    }
  }
  const ids = typeof idsOfRoute === 'function' ? idsOfRoute(route) : null
  const out = { target }
  for (const [name, spec] of Object.entries(route.params || {})) {
    const v = p && p[name]
    if (!v) return { err: t('agent.tool.navigateTo.needParam', { target, name }) }
    if (spec && spec.kind === 'id' && ids && !ids.has(v)) {
      return { err: t('agent.tool.navigateTo.unknownId', { id: v }) }
    }
    out[name] = v
  }
  // 跨参数约束（如"两个对象不能相同"）由 route 自己表达——中枢不猜
  if (typeof route.validate === 'function') {
    const bad = route.validate(out)
    if (bad) return { err: bad }
  }
  let hash = null
  try { hash = typeof route.hash === 'function' ? route.hash(out) : null } catch (e) { hash = null }
  if (!hash) return { err: t('agent.tool.navigateTo.incomplete', { target }) }
  return { params: out, route, hash }
}

/**
 * 中枢提供的模块无关工具。
 *
 * @param {Object} ctx
 * @param {Function} ctx.getActive    () => 当前模块的 { facade } （可为 null）
 * @param {Object}   ctx.storyboard   core/storyboard 的实例
 * @param {Object}   ctx.knowledge    knowledge 目录（core/catalog）
 * @param {Object}   ctx.skills       skills 目录（core/catalog）
 */
export function createShellTools(ctx) {
  const def = (name, description, properties, required) => ({
    type: 'function',
    function: { name, description, parameters: { type: 'object', properties: properties || {}, required: required || [] } },
  })

  // ---------------------------------------------------------------------------
  // 中枢工具的子集**由当前模块的能力决定**
  // ---------------------------------------------------------------------------
  // ★ 为什么不是"全给，缺能力时报错"：模型看得见却调不动，会浪费一整轮
  //   （它调用、拿到错误、再想办法）；而"这个工具压根不出现"是结构性的——
  //   与 CLAUDE.md §一.1「约束靠白名单，不靠提示词劝说」同一个道理。
  //   故：模块没提供 demos → 四个演示工具不存在；没提供 listIds → navigateTo 不存在。
  const demos = ctx.demos || null
  const canDeclareIntent = typeof ctx.onIntent === 'function'

  // ---------------------------------------------------------------------------
  // 导航：由各模块**声明自己的路由**，中枢据此派生 schema 与跳转
  // ---------------------------------------------------------------------------
  /**
   * ★ 为什么不再看 `listIds` 决定"能不能导航"：那让导航能力取决于
   *   "某个模块碰巧实现了 listIds"。**orbit 没有**（它的 id 空间是 n/l/m，不是字符串清单），
   *   于是文本路由一旦把 activeId 切到 orbit，`navigateTo` 就**整个消失**——
   *   模型想带学生去看某个轨道时，手里根本没有那个工具。
   *
   * ★ 为什么取**所有模块**路由的并集、而不是当前模块的：跨模块跳转本来就是跨模块的事。
   *   在首页时 activeModule 是 crystal，但学生问"水是什么点群"要跳 `#/symmetry`。
   *   （动作 `applySceneActions` 相反——它**只作用于当前模块**，两者的边界不能混。）
   */
  const shellModules = typeof ctx.getModules === 'function' ? ctx.getModules() : []
  const routeList = buildRouteList(shellModules)
  const routeTargets = [...new Set(routeList.map((r) => r.target))]
  const canNavigate = routeTargets.length > 0
  /** 派生给模型的参数 schema（各 route 声明的参数取并集） */
  const routeParamProps = {}
  for (const r of routeList) {
    for (const [name, spec] of Object.entries(r.params || {})) {
      if (!routeParamProps[name]) {
        routeParamProps[name] = { type: 'string', description: (spec && spec.desc) || '' }
      }
    }
  }
  /** 该 route 所属模块的 id 清单（校验 kind:'id' 的参数）；该模块没有就跳过校验 */
  function idsOfRoute(route) {
    const owner = shellModules.find((m) => m.id === route.owner)
    const f = owner && owner.facade
    if (!f || typeof f.listIds !== 'function') return null
    try { return new Set(f.listIds()) } catch (e) { return null }
  }

  const defs = {
    read: [
      def('getSnapshot', t('agent.tool.getSnapshot.desc')),
    ],
    query: [
      def('listSceneActions', t('agent.tool.listSceneActions.desc'), {}),
      def('loadKnowledge', t('agent.tool.loadKnowledge.desc'), {
        id: { type: 'string', description: t('agent.tool.loadKnowledge.id') },
      }, ['id']),
      def('loadSkill', t('agent.tool.loadSkill.desc'), {
        name: { type: 'string', description: t('agent.tool.loadSkill.name') },
      }, ['name']),
      /**
       * ★★ 2026-12-01（30 题评测：m1q3 / m3q7 卡在"没有计算工具、又禁止口算"上）：
       *   两个**只读**的通用计算工具。它们进 query 类（不是 hand）：
       *     · explain 节点有 query 授权 → 讲解时随时能算；
       *     · route / proactive 也拿得到 —— 只读工具没有任何副作用，给它们无害；
       *     · quiz 节点虽然也有 query 授权，但**在 constraints 里被 deny**：
       *       出题节点能算就等于能自答（与 queryCrystal 被 deny 同一条理由）。
       */
      def('calc', t('agent.tool.calc.desc'), {
        expr: { type: 'string', description: t('agent.tool.calc.expr') },
        unit: { type: 'string', description: t('agent.tool.calc.unit') },
      }, ['expr']),
      def('solve', t('agent.tool.solve.desc'), {
        matrix: {
          type: 'array',
          description: t('agent.tool.solve.matrix'),
          items: { type: 'array', items: { type: 'number' } },
        },
      }, ['matrix']),
      // 演示脚本由**模块**提供（见契约的 demos 字段）；模块没提供则本工具不存在
      ...(demos ? [def('listDemos', t('agent.tool.listDemos.desc'), {})] : []),
      /**
       * ★ `declareIntent` 在所有节点可见（它属于 query 类），这是**必要**的：
       *   运行时**唯一的节点切换通路**就是它 —— 任何一个节点里的模型都可能需要请求切换
       *   （例如学生出题途中问别的）。把它收窄到少数节点，`quiz` 节点就**再也切不出去**。
       *
       * 那"模型自己切节点提权"怎么办？靠**时序**而不是能力表：对话循环在执行一批
       *   `tool_calls` 之前冻结白名单快照，同一批里改节点**不生效**
       *   （见 core/tool-registry.js 的 `freezeRound`）。所以"先 declareIntent 切到 demo、
       *   紧接着调 applySceneActions"仍被拒；模型只能**下一批**用新节点的工具 ——
       *   那本来就是设计内的正常流转（route 节点存在的意义）。
       *
       * `canDeclareIntent` 控制"这个壳要不要注册它"（不具备该能力时**如实为空**）。
       */
      ...(canDeclareIntent ? [def('declareIntent', t('agent.tool.declareIntent.desc'), {
        intent: { type: 'string', description: t('agent.tool.declareIntent.intent', { nodes: listNodes().join(' / ') }) },
        confidence: { type: 'number', description: t('agent.tool.declareIntent.confidence') },
        slots: { type: 'object', description: t('agent.tool.declareIntent.slots') },
      }, ['intent', 'confidence'])] : []),
    ],
    hand: [
      def('applySceneActions', t('agent.tool.applySceneActions.desc'), {
        actions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              action: { type: 'string', description: t('agent.tool.applySceneActions.action') },
              params: { type: 'object' },
              // ★ 一步多动作：同一教学瞬间的「切晶体 + 关图层 + 切视角」合成一次点击。
              actions: {
                type: 'array',
                description: t('agent.tool.applySceneActions.group'),
                items: {
                  type: 'object',
                  properties: {
                    action: { type: 'string' },
                    params: { type: 'object' },
                  },
                  required: ['action'],
                },
              },
              speech: { type: 'string', description: t('agent.tool.applySceneActions.speech') },
            },
            required: ['speech'],
          },
        },
      }, ['actions']),
      /**
       * ★ 导航能力（仅在模块提供 listIds 时存在）。
       *
       * 为什么必需：**首页（或对比页）上没有三维视图**，于是 applySceneActions 会失败
       * （工具层会明确报"当前没有可驱动的视图"）。但学生完全可能在首页提问
       * ——"讲讲 NaCl"——此时智能体应当能**带他过去**，而不是只能说"请你自己打开"。
       *
       * 与 applySceneActions 的区别：动作词汇表描述的是"**当前视图内**的操作"，
       * 而"跳到另一个页面"超出了这个范畴，故它是一个独立**工具**而非动作。
       */
      ...(canNavigate ? [def('navigateTo', t('agent.tool.navigateTo.desc'), {
        // ★ schema 从各模块声明的 routes **派生**（原先这里是硬编码的晶体语义：
        //   target 只有 home/crystal/compare、参数写死叫 crystalId——接第二个模块就失效）
        target: { type: 'string', enum: routeTargets, description: t('agent.tool.navigateTo.target') },
        ...routeParamProps,
      }, ['target'])] : []),
      // ---- 演示工具（脚本来自模块，播放能力在中枢）----
      ...(demos ? [
        def('playDemo', t('agent.tool.playDemo.desc'), {
          id: { type: 'string', description: t('agent.tool.playDemo.id') },
        }, ['id']),
        def('replayDemo', t('agent.tool.replayDemo.desc'), {
          demoId: { type: 'string', description: t('agent.tool.replayDemo.demoId') },
        }, []),
        def('reviseDemo', t('agent.tool.reviseDemo.desc'), {
          op: {
            type: 'string', enum: ['replace', 'insert', 'remove', 'jump'],
            description: t('agent.tool.reviseDemo.op'),
          },
          demoId: { type: 'string', description: t('agent.tool.reviseDemo.demoId') },
          index: { type: 'number', description: t('agent.tool.reviseDemo.index') },
          step: {
            type: 'object',
            description: t('agent.tool.reviseDemo.step'),
            properties: {
              action: { type: 'string' },
              params: { type: 'object' },
              speech: { type: 'string' },
            },
          },
        }, ['op', 'index']),
      ] : []),
    ],
    teach: [],
  }

  /** 取当前激活模块；没有则返回一个信息明确的错误结果 */
  function active() {
    const a = typeof ctx.getActive === 'function' ? ctx.getActive() : null
    if (a && a.facade) return a
    /**
     * ★★ 2026-10-08：当前没有活跃模块时（用户在门户页），回落到宿主记的
     *   **最近一个场景模块**。
     *
     *   为什么需要：用户在轨道页组好一组动作、思考期间点了「回门户」，
     *   此刻 activeId 已是 null —— 只按"此刻的模块"办，模型拿到的是
     *   "没有活跃模块"，那一轮的动作全部作废（用户报的就是这个）。
     *   而"他刚刚在哪个板块"宿主一直知道（离开该模块时记下来）。
     *   ★ 只读工具与动作都走这一条：模型说"当前在轨道视界"时，看到的就该是
     *     轨道的快照，而不是"什么都没打开"。
     */
    const fb = typeof ctx.getSceneModule === 'function' ? ctx.getSceneModule() : null
    return fb && fb.facade ? fb : null
  }
  const noModule = { error: t('agent.tool.noModule') }

  /**
   * 把"这一批真的进/改了演示的动作"记进本轮日志（`ctx.recordActions`）。
   * 只用于**回合结束**的「正文承诺 vs 最终动作集」对账（见 reconcileRoundPromises）：
   * 校验失败的动作不能算兑现，所以调用方只在成功后传进来。
   */
  function logStepActions(steps) {
    if (typeof ctx.recordActions !== 'function') return
    const out = []
    for (const s of (Array.isArray(steps) ? steps : [])) {
      if (!s) continue
      const group = (Array.isArray(s.actions) && s.actions.length) ? s.actions : [s]
      for (const a of group) {
        const name = a && (a.action || a.name)
        if (name) out.push({ action: name, params: a.params || {}, speech: s.speech })
      }
    }
    if (out.length) {
      try { ctx.recordActions(out) } catch (e) { /* 记录失败不影响动作本身 */ }
    }
  }

  /**
   * 「这个动作/快照该属于哪个模块」：当前模块优先，其次宿主记的最近一个场景模块。
   * ★ 由 createAgentApp 注入（它才知道 activeId 与宿主回落值）；缺省时退回 getActive。
   */
  function sceneModuleId() {
    try {
      if (typeof ctx.sceneModuleId === 'function') {
        const id = ctx.sceneModuleId()
        if (id) return id
      }
    } catch (e) { /* 宿主回调异常：按"没有"处理，不要因此炸掉整轮 */ }
    const a = typeof ctx.getActive === 'function' ? ctx.getActive() : null
    return (a && a.id) || null
  }

  const handlers = {
    getSnapshot() {
      const a = active()
      if (!a) return noModule
      return { snapshot: a.facade.getSnapshot(), 演示播放: ctx.storyboard.state() }
    },
    listSceneActions() {
      const a = active()
      if (!a) return noModule
      return { actions: a.facade.sceneVocabulary.list(), layerNotes: a.facade.sceneVocabulary.layerNotes }
    },
    loadKnowledge(p) {
      const k = ctx.knowledge.load(p && p.id)
      return k || { error: t('agent.tool.loadKnowledge.notFound', { id: p && p.id }) }
    },
    loadSkill(p) {
      const s = ctx.skills.load(p && p.name)
      return s || { error: t('agent.tool.loadSkill.notFound', { name: p && p.name }) }
    },
    /**
     * 通用计算器。★★ 这里**不拼表达式、不做单位换算**，只把 (expr, unit) 交给
     * core/calc.js 的安全求值器 —— 所有校验都在那边，工具层只负责回执形状。
     * ★ 返回里带 expression（模型原式）与 unit：模型下一轮写正文时可以直接引用，
     *   不必从历史里回翻参数（真机上它常把 unit 写丢）。
     */
    calc(p) {
      const expr = p && p.expr
      const r = evaluateExpression(expr)
      if (r.error) return { error: r.error }
      return {
        expression: String(expr),
        value: r.value,
        unit: (p && p.unit) || null,
        note: t('agent.tool.calc.note'),
      }
    },
    /**
     * 实对称矩阵本征值。★ 向量按行返回（每个本征向量一行），与 values 一一对应；
     * 符号任意 —— 回执里明说，免得模型把 ±v 当成两组不同答案。
     */
    solve(p) {
      const r = eigenSymmetric(p && p.matrix)
      if (r.error) return { error: r.error }
      return {
        values: r.values,
        vectors: r.vectors,
        order: t('agent.tool.solve.order'),
      }
    },
    async applySceneActions(p, meta) {
      const a = active()
      if (!a) return noModule
      // 校验由模块自己负责（它才知道参数取值范围），队列由分镜引擎负责。
      // 工具层**只做转发**——否则回退/快照/闸门都要再实现一遍。
      const actions = (p && p.actions) || []
      /**
       * ★★ 2026-12-01（30 题评测：演示正确 9 / 有误 5 / 未排 16，其中"说了没做"
       *   与"空步"是最要命的两类）：入队前先做一次「旁白 ↔ 画面状态」对账。
       *
       * 为什么必须在**入队前**：动作落到视图上就收不回来了。这里只读快照、
       * 在内存里模拟每一步（`facade.sceneSemantics` 提供状态模型），
       *   · 整步零变化 → 从序列里剪掉，并在回执里如实说"与当前画面相同"；
       *   · 旁白承诺了、动作里没有 → 不阻断，但回执给出 `missing` / 警告。
       * 模块没提供 sceneSemantics、快照缺失、或对账自己抛错时**原样放行**——
       * 如实的降级，绝不假装"已经对过账"。
       */
      let audit = null
      try {
        audit = auditSteps(actions, {
          snapshot: typeof a.facade.getSnapshot === 'function' ? a.facade.getSnapshot() : null,
          semantics: a.facade.sceneSemantics,
        })
      } catch (e) { audit = null }
      const audited = !!(audit && audit.usable)
      const kept = audited ? audit.steps : actions
      const recovered = (meta && meta.recovered) ? meta.recovered : null

      /** 回执里给模型/面板的"对账说明"（只有真发生了才写，避免噪声） */
      const auditNotes = []
      if (audited && audit.cleaned) {
        auditNotes.push(t('agent.audit.cleanedNote', { n: audit.cleaned }))
      }
      if (audited && audit.pruned.length) {
        auditNotes.push(t('agent.audit.prunedNote', {
          n: audit.pruned.length,
          steps: audit.pruned.map((x) => x.index + 1).join('/'),
          kept: kept.length,
        }))
      }
      for (const w of (audited ? audit.warnings : [])) {
        auditNotes.push(t('agent.audit.promiseNote', {
          step: w.index + 1,
          speech: String(w.speech || '').slice(0, 40),
          action: w.action,
          critical: w.critical ? t('agent.audit.criticalSuffix') : '',
        }))
      }
      if (recovered) {
        auditNotes.push(recovered.truncatedAt
          ? t('agent.tool.applySceneActions.partial', {
            step: recovered.truncatedAt.step,
            action: recovered.truncatedAt.action,
            kept: kept.length,
          })
          : t('agent.tool.applySceneActions.partialEnd', { kept: kept.length }))
      }
      /**
       * ★★ 2026-12-02：参数里有未转义的英文双引号（`最"胖"` 一类），
       *   工具层已经**整条修好**再入队（不是截断，也不丢步骤）。回执必须说一声，
       *   否则模型会以为原样的写法没问题、下次照写。
       */
      const repaired = (meta && meta.repaired) ? meta.repaired : null
      if (repaired) {
        auditNotes.push(t('agent.tool.applySceneActions.repaired', { n: repaired.fixed }))
      }

      /**
       * 整批都是"与当前画面相同"的动作 ⇒ **不入队**，如实回执。
       * ★ 不能只是 `applySequence([])` 了事：那样回执只说"排好 0 步"，
       *   模型会以为是自己参数写错，下一轮照抄重发（评测里正是这么循环的）。
       */
      if (audited && !kept.length && actions.length) {
        return {
          queued: 0,
          accepted: 0,
          failed: [],
          totalSteps: 0,
          skipped: audit.pruned.length,
          cleaned: audit.cleaned,
          missing: audit.missing,
          noop: true,
          perAction: remapPerAction([], [], audit.pruned, actions),
          // 参数本来就被截断过：这一段也要如实带出去，否则模型以为"整条都发成功了"
          ...(recovered ? {
            partial: true,
            truncatedAt: recovered.truncatedAt,
            actions: kept,
          } : {}),
          note: t('agent.audit.allNoop', { n: actions.length }) + ' '
            + t('agent.tool.applySceneActions.hint'),
        }
      }

      /**
       * ★★ 整批绑定到**下发时所在的模块**（用户报：思考中切回门户 ⇒ 动作请求失败）。
       *   以前步骤不带模块，播放时只能拿"此刻的模块"去套 —— 用户一切板块就套错，
       *   或者因为模块页面卸载而回一句"不在页面上"，整轮以失败收场。
       *   ★ 用 sceneModuleId() 而不是 activeId：用户在门户页时 activeId 为 null，
       *     但动作仍然属于他刚离开的那个模块（宿主记着"最近一个场景模块"）。
       */
      const r = await ctx.storyboard.applySequence(kept, { module: sceneModuleId() })
      /**
       * ★ `perAction` 的下标必须与**面板显示的那份动作清单**对齐：
       *   · 正常情况：面板显示模型原始参数 ⇒ 重排回原始下标（剪掉的步也在里面）；
       *   · 参数被截断（partial）：面板显示回执里的 `actions`（抢救入队的那一批）
       *     ⇒ 直接沿用分镜的受理表，它天然与入队批次一一对应。
       */
      const perAction = (audited && !recovered)
        ? remapPerAction(r.perAction, audit.srcIndexes, audit.pruned, actions)
        : r.perAction
      /**
       * ★★ 2026-12-02（复评 Top4：m2q3 在 symmetry 里发 `openCompareView`，
       *   该动作只在 crystal 实现 → 未落地，但回执里没有 `ok:false`，模型以为成功）：
       *   校验失败**必须**顶到回执顶层，并指名"当前模块 / 动作归哪个模块 / 怎么改"。
       *   只留在 `failed[]` 里等于静默：模型看到 queued=2 就继续往下讲了。
       */
      const failedList = Array.isArray(r.failed) ? r.failed : []
      const cross = failedList.filter((f) => f && f.crossModule).map((f) => f.crossModule)
      const failErrors = failedList.map((f) => (f && f.error) || '').filter(Boolean)
      const uniqErrors = failErrors.filter((e, i) => failErrors.indexOf(e) === i)
      /**
       * 只把**真的入队**的动作记进本轮日志（供回合结束的承诺对账）：
       * 校验失败的（含跨模块）不能算兑现 —— 那正是 m2q3 的漏洞。
       */
      if (typeof ctx.recordActions === 'function') {
        const badIdx = new Set(failedList.map((f) => f && f.i).filter((x) => x != null))
        const accepted = []
        kept.forEach((step, i) => {
          if (badIdx.has(i)) return
          const group = (Array.isArray(step.actions) && step.actions.length) ? step.actions : [step]
          for (const ga of group) {
            if (ga && ga.action) accepted.push({ action: ga.action, params: ga.params || {}, speech: step.speech })
          }
        })
        try { ctx.recordActions(accepted) } catch (e) { /* 记录失败不影响动作本身 */ }
      }
      return {
        /**
         * ★ 只要有一步被拒（参数错 / 动作不属于本模块），就不是"全部成功"。
         *   `ok:false` 让面板与模型都看得见；错误文本直接可操作。
         */
        ...(failedList.length ? {
          ok: false,
          error: uniqErrors.join(' ') || t('agent.sb.execFailed'),
        } : {}),
        ...(cross.length ? {
          crossModule: cross,
          panelNote: t('agent.storyboard.actionOtherModulePanel', { n: cross.length }),
        } : {}),
        queued: r.queued || 0,
        accepted: r.accepted || 0,
        failed: r.failed,
        overflow: r.overflow,
        manual: r.manual,
        totalSteps: r.total,
        /**
         * ★★ 2026-10-13（用户："演示的收藏、回放，应该在这里"）：
         *
         *   这一层原先只转发**计数**，把 `demoId`（以及 `perAction`）**丢了** ✗ ——
         *   而面板的动作气泡是靠 `demoId` 才在底部挂「↻ 重播这个演示」「☆ 收藏」、
         *   逐行挂「引用」的（见 ui/panel.js 的 enrichActionBubble）。
         *   ⇒ 后果：**从动作气泡进入的演示永远没有这三个入口** ✗
         *     （用户先前说"演示动作无法收藏"，这是其中一半原因；另一半是气泡折叠不易发现）。
         *   ★ 演示的"可寻址 / 可收藏 / 可回放"整条链都指着这个 id，必须原样带出去。
         *     （playDemo / replayDemo 两条路一直是带 `demoId` 的，只有这里漏了 —— 典型的
         *      "同类处理器只改了一处"。）
         */
        demoId: r.demoId,
        perAction,
        /** 对账结果：剪了几步、摘了几个空转动作、关键承诺缺了什么（并排/对比 → openCompareView） */
        ...(audited ? { skipped: audit.pruned.length, cleaned: audit.cleaned, missing: audit.missing } : {}),
        /** 参数被截断后抢救入队的那一批（面板据此重建气泡与演示记录） */
        ...(recovered ? {
          partial: true,
          truncatedAt: recovered.truncatedAt,
          actions: kept,
        } : {}),
        note: [r.note, t('agent.tool.applySceneActions.hint')]
          .concat(auditNotes).filter(Boolean).join(' '),
        ...(repaired ? { repaired: true, repairedQuotes: repaired.fixed, actions: kept } : {}),
      }
    },

    // ---- 意图声明（只在 route / explain 节点可见）----
    /**
     * 声明意图的实际记录由 createAgentApp 提供（它持有 pendingIntent 与切换节点的能力）。
     * 工具层只转发——否则"低置信度忽略"、"回退到讲解节点"这些规则要写两遍。
     */
    declareIntent(p) {
      if (typeof ctx.onIntent !== 'function') {
        return { error: t('agent.tool.declareIntent.unsupported') }
      }
      return ctx.onIntent(p)
    },

    // ---- 预置演示（零 token：内容事先编排好，播放不花额度）----
    //    脚本由**模块**提供（ctx.demos），播放能力在中枢（分镜队列）——见契约的 demos 字段。
    listDemos() {
      const list = demos.manifest()
      return {
        count: list.length,
        demos: list,
        note: t('agent.tool.listDemos.note'),
      }
    },

    async playDemo(p) {
      const id = p && p.id
      const script = demos.byId(id)
      if (!script) {
        return { error: t('agent.tool.playDemo.notFound', { id, list: demos.list().map((d) => d.id).join(' / ') }) }
      }
      const a = active()
      if (!a) return noModule
      // ★ 与 applySceneActions 同样的前置检查——入队成功 ≠ 播放成功：
      //   不查的话模型会以为演示已开始，而画面上什么都没动。
      //   判据用契约的 canApplyActions()，**不是**猜快照里的某个字段——
      //   后者正是"中枢退化成晶体中枢"的根源（见契约里该方法的 why）。
      // ★ 演示脚本属于**当前活跃的模块**：模块页面没挂时先请宿主把它叫回来
      //   （与 applyStep 同一条通路），否则会直接回一句"没有三维视图"。
      /**
       * ★★ 2026-11-27（用户：在晶典在线库页说"氯化钠的结构"，演示跳不到 NaCl）：
       *   库页没有三维视图，但晶体模块的 `canApplyActions()` 仍返回真（它把
       *   "视图代理存在"误当成"视图已挂载"）。只在 `!canApplyActions()` 时叫页面，
       *   就会直接带着库页去播 `loadCrystal`，第一条动作报"没有可驱动的三维视图"。
       *   ⇒ 这里改成：有宿主就先把**首步**交给它——首步是 `loadCrystal` 时，
       *     宿主据此直接打开对应查看页，而不是只回到模块首页。
       */
      if (typeof ctx.ensureModuleReady === 'function') {
        try {
          const first = script.steps && script.steps[0]
          const ready = await ctx.ensureModuleReady(sceneModuleId(), first)
          if (!ready) return { error: t('agent.tool.playDemo.noView') }
        } catch (e) {
          return { error: t('agent.tool.playDemo.noView') }
        }
      } else if (typeof a.facade.canApplyActions === 'function' && !a.facade.canApplyActions()) {
        return { error: t('agent.tool.playDemo.noView') }
      }
      // origin='script'：让演示记录能区分"预置脚本回放"与"智能体现场编排"
      // ★★ 2026-10-15（用户："连续播放应只作用于本次演示"）：
      //   这里必须显式声明 `newDemo: true`。否则当上一条演示"自己播完"（selfFinished）、
      //   来源同为 'script'、队列还有空间时，这一批会被判成**上一条的续写**（resume）——
      //   既不清队列也不复位节奏，于是上一条点的「连续播放」被带进这条新演示 ✗。
      //   实测：playDemo(sectionModes) → 连播 → 播完 → playDemo(rVsD) ⇒ 新演示自己在播。
      const r = await ctx.storyboard.applySequence(
        script.steps.map((s) => Object.assign({}, s)),
        /**
         * ★★ 2026-12-05：`label` 必须带上（= 脚本标题）。否则演示记录只能从首条旁白截 28 字
         *   当标题，于是「重播演示：…」显示的是半句旁白，而不是这条演示的名字。
         *   记录里的 label 也是收藏列表与重播回执的标题来源。
         */
        { origin: 'script', module: sceneModuleId(), newDemo: true, label: script.title },
      )
      logStepActions(script.steps)
      return {
        ok: true,
        // ★ 两个 id 别混：`demoScriptId` 是**脚本**（nacl-6，固定不变），
        //   `demoId` 是本次的**分镜记录**（d1、d2…，回放时要用它）。
        demoScriptId: script.id,
        demoId: r.demoId,
        title: script.title,
        totalSteps: r.total,
        failed: r.failed,
        /**
         * ★★ 2026-10-15（用户："恢复会话后，之前的演示会失效，无法收藏和重播"）：
         *   回执里**必须带上步骤清单**。理由：刷新后重建演示记录只能靠对话存档，
         *   而 `playDemo` 的参数里只有脚本 id —— 面板拿不到步骤 ⇒ 记录建不出来
         *   （实测：刷新后记录数 0，界面上的「↻ 重播」「☆ 收藏」点了没反应）。
         *   ★ 与 `applySceneActions` 的回执口径一致（它也带 `perAction`），
         *     而且这份步骤是**当时真正播的那一份**，比拿脚本 id 回头查更可靠
         *     （脚本将来改了，历史记录仍然能原样重播）。
         */
        actions: script.steps.map((s) => ({
          action: s.action, params: s.params, actions: s.actions,
          speech: s.speech, module: s.module || null,
        })),
        note: t('agent.tool.playDemo.note', { title: script.title, total: r.total, demoId: r.demoId }),
      }
    },

    replayDemo(p) {
      const r = ctx.storyboard.replay(p && p.demoId)
      if (!r || !r.ok) return { ok: false, error: (r && r.error) || t('agent.tool.replayDemo.none') }
      /**
       * ★ 与 playDemo 同样带上步骤（见那里的说明）：重播也是一条"历史里放过的演示"，
       *   刷新后要能重建出来。
       */
      const rec = ctx.storyboard.getDemo ? ctx.storyboard.getDemo(r.demoId) : null
      logStepActions((rec && rec.steps) || [])
      return {
        ok: true,
        demoId: r.demoId,
        totalSteps: r.total,
        title: (rec && rec.label) || '',
        actions: ((rec && rec.steps) || []).map((s) => ({
          action: s.name, params: s.params, actions: s.actions,
          speech: s.speech, module: s.module || null,
        })),
        note: t('agent.tool.replayDemo.note', { demoId: r.demoId, total: r.total }),
      }
    },

    /**
     * 修订某一条演示（replace / insert / remove / jump）。
     * ★ 工具层只做转发与回执润色——两条路径的分流、快照链的保全、快进重播
     *   都在 storyboard 里，在这里重实现一遍必然漂移。
     * ★★ 2026-12-05：`op:'jump'` 可能是异步的（跨页要先导航等页面挂上；向前跳要快进
     *   途经步骤）。`registry.execute` 会 await handler，所以这里也 await，绝不把
     *   "还没完成的跳转"当成成功回执发给模型。
     */
    async reviseDemo(p) {
      const a = active()
      if (!a) return noModule
      const r = await ctx.storyboard.reviseDemo(
        (p && p.demoId != null && p.demoId !== '') ? p.demoId : null,
        p && p.op,
        p && p.index,
        (p && p.step) || {},
      )
      if (!r || !r.ok) return { ok: false, error: (r && r.error) || t('agent.tool.reviseDemo.failed') }
      /**
       * ★★ 2026-12-02（复评 Top4：m3q9 两次 reviseDemo 之后"两种对角线同时打开"
       *   那一步被改掉，但旧的审计结论还留着）：steps 变了，旧的 missing/空步结论
       *   就不再成立 ⇒ 改完**立刻重跑一次该演示的审计**（只查承诺，不剪步：
       *   演示已经播过/正在播，用当前快照模拟"画面变没变"只会把已播步骤全判成空步）。
       *   `missing` 直接进回执顶层，模型下一句就知道还要不要补。
       */
      let reaudit = null
      const rec = ctx.storyboard.getDemo ? ctx.storyboard.getDemo(r.demoId) : null
      if (rec && rec.steps && rec.steps.length && a.facade && a.facade.sceneSemantics) {
        try {
          reaudit = auditSteps(
            rec.steps.map((s) => ({
              actions: (Array.isArray(s.actions) && s.actions.length)
                ? s.actions
                : [{ action: s.name, params: s.params }],
              speech: s.speech,
            })),
            {
              snapshot: typeof a.facade.getSnapshot === 'function' ? a.facade.getSnapshot() : null,
              semantics: a.facade.sceneSemantics,
              promisesOnly: true,
            },
          )
        } catch (e) { reaudit = null }
      }
      if (reaudit && reaudit.usable) {
        rec.audit = {
          steps: rec.steps.length,
          missing: reaudit.missing,
          warnings: reaudit.warnings.length,
          at: Date.now(),
        }
      }
      // 演示内容变了 ⇒ 本轮"最终动作集"要按改后的这份重记（供回合结束对账）
      logStepActions((rec && rec.steps) || [])
      const noteParts = [r.mode === 'reload'
        ? t('agent.tool.reviseDemo.noteReload', { step: r.resumedAt })
        : t('agent.tool.reviseDemo.noteInplace')]
      if (reaudit && reaudit.usable) {
        noteParts.push(reaudit.missing.length
          ? t('agent.tool.reviseDemo.reauditMissing', { steps: rec.steps.length, missing: reaudit.missing.join(' / ') })
          : t('agent.tool.reviseDemo.reauditOk', { steps: rec.steps.length }))
      }
      return Object.assign(r, {
        note: noteParts.filter(Boolean).join(' '),
        ...(reaudit && reaudit.usable ? {
          missing: reaudit.missing,
          audit: rec.audit,
        } : {}),
      })
    },

    /**
     * 导航到指定页面/视图。
     *
     * ★ 只改 `location.hash`——路由与页面的创建交给宿主的路由器自己做
     *   （那才是它们的分内事；在这里手工 new 页面会绕过 unmount、泄漏资源）。
     * ★ id 的合法性由**模块**的 `listIds()` 校验（CLAUDE.md §一.2：数值一律程序算，
     *   模型不得编造 id）。中枢不猜 id 空间。
     */
    navigateTo(p) {
      if (typeof window === 'undefined' || !window.location) {
        return { error: t('agent.tool.navigateTo.noEnv') }
      }
      /**
       * ★ 校验统一走 `validateNavigationParams`（与分镜里的 navigateTo 动作同一份）。
       *   id 的合法性由**模块**的 `listIds()` 校验（CLAUDE.md §一.2：数值一律程序算，
       *   模型不得编造 id）。中枢不猜 id 空间。
       */
      const v = validateNavigationParams(p, routeList, idsOfRoute)
      if (v.err) return { error: v.err }
      window.location.hash = v.hash
      return {
        ok: true,
        note: v.route.note || t('agent.tool.navigateTo.opened', { label: v.route.label || v.route.target }),
      }
    },
  }

  return { defs, handlers }
}

/**
 * 已经报过的降级签名（`模块id|缺失键,…`）。
 * ★ 放在模块作用域而非 createAgentApp 内：宿主可能反复装配，
 *   同一条降级只该说一遍（见 createAgentApp 里的上报处）。
 */
const HOST_DEGRADE_REPORTED = new Set()

/**
 * 装配整个智能体应用。
 *
 * @param {Object}   opts
 * @param {Array}    opts.modules      [{ id, facade, defs, handlers, catalog? }]
 *                                     facade 见 packages/module-contract/index.js；
 *                                     defs/handlers 由模块的 tools.js 提供
 * @param {Object}   opts.settings    ui-kit 的 settings store
 * @param {Object}   opts.llm         core/llm-client
 * @param {Object}   opts.knowledge   knowledge 目录（core/catalog 实例）
 * @param {Object}   opts.skills      skills 目录
 * @param {Object}   [opts.panel]     面板（core/ui/panel）；无头测试可不给
 * @param {string}   [opts.node]      初始决策节点（默认 explain）
 * @param {Object}   [opts.prompts]   { role, moduleRoles: { [id]: string } }
 * @param {Function} [opts.onActiveChange] (moduleId|null) => void
 */
export function createAgentApp(opts = {}) {
  const settings = opts.settings
  const llm = opts.llm
  if (!settings) throw new Error('createAgentApp 需要 opts.settings')
  if (!llm) throw new Error('createAgentApp 需要 opts.llm')

  const modules = new Map((opts.modules || []).map((m) => [m.id, m]))

  /**
   * 学情模型（可选）。
   *
   * ★ 它由宿主注入（`modules/crystal/store/mastery.js` 之类的实现），中枢只把它
   *   **并进感知快照**——这样模型每轮都知道"哪些知识点已掌握、哪些反复出错"，
   *   出题与讲解才有针对性。此前学情只在模块内部用于"推荐下一题"，
   *   模型是在完全不了解学生底细的情况下出题的。
   *
   * ★ 中枢**不实现它、也不规定它的形状**：只要求有一个 `summary()` 返回可序列化的
   *   概况。学情的存储与规则是学科相关的事，属于模块。
   */
  const mastery = opts.mastery || null

  // ---------------------------------------------------------------------------
  // 契约强制校验 —— 缺必需方法就拒绝启动
  // ---------------------------------------------------------------------------
  // ★ 为什么必须在**装配期**校验，而不是只在各模块的测试里：
  //   "我注册了模块、却什么都驱动不了"这类坑，写在测试里是拦不住的——
  //   它只在"这个模块恰好没跑测试"或"新宿主忘了接某条通路"时显形。
  //   放在这里，任何宿主、任何调用路径都无法绕过（包括将来的 apps/crystal 独立壳），
  //   而且**第二个模块接进来时会自动发现缺什么**，不依赖任何人记得去查。
  //   本文件的集成测试第一版就踩过同类坑（注册了模块却看不到工具）。
  //
  // ★ 校验两条边，但**调用点不同**（别在这一层找 assertHostProvides）：
  //   · 模块**提供**的（assertModuleContract）—— 缺必需方法即拒绝启动，就在下面这个循环里
  //   · 宿主**提供**的（enforceHostRequirements）—— 在各模块自己的 `createModule` 里。
  //     放那儿是因为"宿主"的接口面正是在那里交出去的，而且模块要装进**两个**宿主
  //     （统一壳 apps/web 与它自己的独立页）——写在这一层只能覆盖前者。
  //     所以走到这里时，必需项早就在更早的地方被拦下了；这里只做**降级上报**：
  //     模块如实记下的"宿主少给了哪几样可选能力"（hostReport.degraded）值得打出来，
  //     否则"少给"就等于"永远不查"——那正是本仓库反复踩的那类坑。
  const contractReport = []
  for (const m of modules.values()) {
    const r = assertModuleContract(m.facade, { label: m.id })
    contractReport.push(r)
    if (!r.ok) {
      throw new Error(
        `模块 ${m.id} 不符合模块契约，缺少必需方法：${r.missingRequired.join('、')}\n`
        + `  契约见 packages/module-contract/index.js\n`
        + `  该模块已提供：${r.present.join('、') || '（无）'}`,
      )
    }
    for (const w of r.warnings) console.warn(`[contract] ${m.id}: ${w}`)

    // onAction 冒烟：契约要求它**返回取消函数**，否则订阅无法取消、回调会持续累积。
    // ★ 这是个可运行时验证的事实，比静态猜"函数声明了几个参数"可靠得多
    //   （后者与"是否单槽位"没有因果关系，必然误报——见契约文件里的说明）。
    if (typeof m.facade.onAction === 'function') {
      try {
        const off = m.facade.onAction(() => {})
        if (typeof off !== 'function') {
          console.warn(`[contract] ${m.id}: onAction 没有返回取消函数`
            + '——订阅将无法取消、持续累积（契约明确要求返回 off()）')
        } else {
          off()   // 立刻取消，不在装配阶段留下副作用
        }
      } catch (e) {
        console.warn(`[contract] ${m.id}: onAction 订阅时抛错：${(e && e.message) || e}`)
      }
    }
  }

  // 降级上报：一行一个模块，只在**真的少了东西**时出现。
  // ★ 刻意用 warn 而不是静默：独立页与统一壳的能力差异，应当一眼看得见。
  //   但也不抛错——可选能力缺失是设计好的降级（工具如实回"未接入"），不是故障。
  // ★ 同一进程内**每种降级只报一次**：宿主可能反复装配（测试里尤其如此——
  //   9 次装配就会打出 9 行一模一样的告警）。重复告警不是"更醒目"，
  //   而是把真问题淹掉；本仓库刚为这一点退役过一条守卫（见 check-shared-data.mjs）。
  for (const m of modules.values()) {
    const d = m.hostReport && m.hostReport.degraded
    if (!d || !d.length) continue
    const sig = m.id + '|' + d.join(',')
    if (HOST_DEGRADE_REPORTED.has(sig)) continue
    HOST_DEGRADE_REPORTED.add(sig)
    console.warn(`[host] 模块 ${m.id} 缺少可选能力：${d.join('、')}`
      + '（相应工具将如实不存在，见 modules/' + m.id + '/host-requirements.js）')
  }

  const knowledge = opts.knowledge
  const skills = opts.skills
  /**
   * 当前激活的模块。
   * ★ 默认取第一个注册的模块：单模块部署不该强制调用方先显式激活一次
   *   （否则"我注册了模块却什么工具都看不到"是个很容易踩的坑——本文件的集成测试
   *   第一版就踩了）。null 表示"刻意不激活"，此时模块专属工具全部不可见。
   */
  let activeId = (opts.modules && opts.modules.length) ? opts.modules[0].id : null
  let node = opts.node || 'explain'

  // ---------------------------------------------------------------------------
  // 分镜引擎：回退靠快照，不靠反向执行（动作带副作用）
  // ---------------------------------------------------------------------------
  /** 分镜里 `navigateTo` 动作要用到的路由表 / id 校验（与 shell 工具同一份） */
  const sceneRoutes = () => buildRouteList([...modules.values()])
  const sceneIdsOfRoute = (route) => {
    const owner = modules.get(route.owner)
    const f = owner && owner.facade
    if (!f || typeof f.listIds !== 'function') return null
    try { return new Set(f.listIds()) } catch (e) { return null }
  }
  /**
   * 某个动作名**归哪些模块**（各模块词汇表里查）。
   *
   * ★★ 2026-12-02（复评 Top4：m2q3 在 symmetry 里发 `openCompareView`，该动作只在
   *   crystal 实现）：跨模块非法动作原先只报一句"当前模块不支持动作：X"，
   *   模型不知道 X 属于哪、也不知道该切板块还是换动作 ⇒ 只能整条重发或放弃。
   *   这里把"归谁"算出来，回执就能给出**可操作的替代**。
   */
  function actionOwners(name) {
    const owners = []
    for (const m of modules.values()) {
      const vocab = m.vocabulary
        || (m.facade && m.facade.sceneVocabulary && m.facade.sceneVocabulary.vocabulary)
        || {}
      if (Object.prototype.hasOwnProperty.call(vocab, name)) owners.push(m.id)
    }
    return owners
  }

  const storyboard = createStoryboard({
    vocabulary: {},                       // 由 setActiveModule 换成当前模块的词汇表
    /**
     * ★★ 2026-10-08：校验按**步骤自己的模块**来（第三个参数）。
     *
     *   以前只按"此刻的 activeId"校验，于是"在轨道页组好的动作、切到晶体页再回放"
     *   会拿晶体的词汇表去套轨道的动作 → 报"不支持的动作"，甚至同名动作**悄悄落到
     *   另一个模块**上。现在步骤自带 module（见 storyboard.js 的 toStep/applySequence）。
     */
    validate: (name, params, moduleId) => {
      /**
       * ★★ 2026-12-06：`navigateTo` 现在也是**可入队的场景动作**（见
       *   validateNavigationParams 的说明）。校验放在模块之前：它不属于任何
       *   模块的动作词汇表，但确实是"演示的一步"。
       *   ★ 只允许**当前模块自己的路由**（含 home）：一步跨到别的模块再执行
       *     本模块的图层动作，语义上说不通，也会让"绑定到下发布模块"的步骤落错页。
       */
      if (name === 'navigateTo') {
        const v = validateNavigationParams(params, sceneRoutes(), sceneIdsOfRoute)
        if (v.err) return { err: v.err }
        const owner = v.route.owner
        const cur = moduleId || sceneModuleId()
        if (owner && cur && owner !== cur) {
          return { err: t('agent.tool.navigateTo.actionCrossModule', { owner, target: v.route.target }) }
        }
        return { params: v.params }
      }
      const m = modules.get(moduleId || sceneModuleId())
      if (!m || !m.validate) return { err: t('agent.storyboard.unsupportedAction', { name }) }
      const r = m.validate(name, params)
      if (r && r.err) {
        /**
         * ★★ 跨模块非法动作：不再只说"本模块不支持"。
         *   给出（当前模块、归属模块、替代做法）三件事，并带上结构化 `crossModule`，
         *   让工具回执能置 `ok:false`（绝不能"发了、没落地、回执 ok"）。
         */
        const owners = actionOwners(name).filter((id) => id !== m.id)
        if (owners.length) {
          const cross = { action: name, current: m.id, owners }
          return {
            err: t('agent.storyboard.actionOtherModule', {
              name, current: m.id, owners: owners.join(' / '), owner: owners[0],
            }),
            crossModule: cross,
          }
        }
      }
      return r
    },
    /**
     * 执行一步。
     *
     * ★★ 这里修的是用户报的「在思考中时返回主界面，会导致动作请求失败」：
     *   动作属于模块 X，而用户已经切走（甚至回到门户），X 的页面卸载后
     *   `facade.canApplyActions()` 为假，`applyActions` 只会回一句"不在页面上"。
     *   现在先请宿主 `ensureModuleReady(id)` **把那个模块的页面叫回来**（切路由 + 等运行时挂上），
     *   再执行 —— 学生看到的才是"智能体说要改的那个画面"。
     *   宿主没提供这个能力时保持原样（如实失败，不假装成功）。
     */
    applyStep: async (name, params, step) => {
      const targetId = (step && step.module) || sceneModuleId()
      let m = modules.get(targetId)
      if (!m) return { ok: false, error: t('agent.storyboard.noModule') }
      const notReady = () => !!(m.facade && typeof m.facade.canApplyActions === 'function' && !m.facade.canApplyActions())
      /**
       * 一步可以带多个动作（storyboard 的 `actions` 分组）。把整组交给模块，
       * 模块的 applyActions 会按顺序执行并保留"哪些成功/失败"的信息。
       */
      const acts = (step && Array.isArray(step.actions) && step.actions.length)
        ? step.actions
        : [{ action: name, params }]
      /**
       * ★★ 2026-12-06：一步里可以带 `navigateTo`（见 validateNavigationParams）。
       *   它是**中枢级**动作：由宿主在 `ensureModuleReady` 里先换页并等目标页挂上，
       *   其余动作再由模块落到新页面上。这里把它从交给 facade 的动作里摘掉——
       *   模块的动作词汇表里没有它（也不该有：换页不是晶体的知识）。
       */
      const navActs = acts.filter((a) => a && a.action === 'navigateTo')
      const restActs = navActs.length ? acts.filter((a) => !(a && a.action === 'navigateTo')) : acts
      /**
       * ★★ 2026-11-27（用户："在晶体库问对比，没有跳转"）：
       *   原先只有组里出现 `loadCrystal` 才叫宿主把页面叫起来。而 `openCompareView`、
       *   `setLayer`、`setView` 这些**同样落在三维视图上**的动作被漏掉了：库页没有视图，
       *   它们必然失败，而且失败只写进事后账本、学生与模型都看不出来。
       *   ⇒ 现在**每一步都先问宿主**："这个模块的页面能受理这一步吗？"——
       *     宿主就绪时立即返回 true（几乎零成本），需要导航时由它按 step 的内容决定目标页。
       *   ★ "哪种动作需要什么页面"是宿主知识，中枢不该硬编码 action 名字（这正是
       *     上一版把 loadCrystal 写死、于是漏掉 openCompareView 的原因）。
       */
      if (typeof opts.ensureModuleReady === 'function') {
        let ready = true
        try {
          // ★ `false` 是宿主的明确回答："页面没切过去"。
          const r = await opts.ensureModuleReady(targetId, step)
          if (r === false) ready = false
        } catch (e) { /* 宿主失败：按原样继续，下面会如实报错 */ }
        if (!ready) {
          /**
           * ★★ 2026-12-04（用户："演示切不到对比页时，旁白还在继续念"）：
           *   宿主明确回 false 表示"页面没就绪"。此前这里把返回值丢掉、继续执行，
           *   于是动作可能落到**旧页面**上并返回 ok —— 画面没换、步骤却记成功，
           *   旁白自然继续念。现在如实失败，面板会标「未执行」。
           */
          return { ok: false, error: t('agent.storyboard.pageNotReady') }
        }
        m = modules.get(targetId) || m
      }
      // 整步只有导航：页面已就绪（ensureModuleReady 成功）即是执行成功，
      // 没有要交给模块的动作。★ 不能把 navigateTo 交给 facade —— 它会报未知动作。
      if (!restActs.length) return { ok: true }
      const r = m.facade.applyActions(restActs)
      return r.ok ? { ok: true } : { ok: false, error: (r.failed[0] || {}).error || t('agent.sb.execFailed') }
    },
    capture: () => {
      const m = modules.get(activeId)
      if (!m || !m.facade.getSnapshot) return null
      /**
       * ★ 带上当前路由。**「回到演示前」在别的页面上点的时候**要靠它先把页面换回去：
       *   演示常常把学生从库页带到查看页/对比页，之后他退回库页再点「↩ 回到演示前」，
       *   若只在"此刻的页面"上还原，动作会落到没有视图的页面上而整批失败。
       *   面板读的正是 `snap.route`（见 panel.js 的回退按钮），缺了它那次跳转就是空操作。
       */
      const route = (typeof window !== 'undefined' && window.location)
        ? String(window.location.hash || '') : ''
      return { module: activeId, route, state: m.facade.getSnapshot() }
    },
    restore: (snap) => {
      if (!snap) return false
      const m = modules.get(snap.module)
      if (!m || !m.facade) return false
      // ★ 契约的 restoreState：**模块自己知道怎么还原自己**。
      //   中枢此前是"尽力恢复"——逐项枚举晶体的 13 个图层名（ALL_LAYERS）、
      //   5 个动作名与外观字段。那是把模块的内部结构抄了一份进通用核，
      //   接第二个模块时还得再抄一份轨道专属的，而且抄的过程会漏
      //   （晶体线已因此丢过视角与外观两次）。现已下移到模块。
      //
      // ★ 未提供 restoreState 时**禁用**回退能力（返回 false），而不是退回猜。
      //   这是刻意的选择：降级路径永远不会被发现是错的（它"看起来在工作"），
      //   而禁用路径第一天就会有人报"上一步点不了"。
      if (typeof m.facade.restoreState !== 'function') return false
      try {
        const r = m.facade.restoreState(snap.state)
        return !!(r && r.ok)
      } catch (e) {
        return false
      }
    },
    getDefaultPlayback: () => (settings.get().playback === 'auto' ? 'auto' : 'manual'),
    /**
     * ★★ 2026-12-05（用户："从已打开的对比页直接播下一条演示，会继承上一段的逐侧状态"）：
     *   开新演示前，请**模块自己**把画面重置到干净基线。
     *   为什么放在模块：哪些图层算干净、对比页要逐侧重置、模型/外观/自动旋转的初始值
     *   都是模块知识；中枢若在这里枚举，接第二个模块就得再抄一遍（本仓库反复踩过）。
     *   ★ 返回 true/false 只用于 trace：重置失败也继续播第 1 步（否则学生会卡在
     *     "演示点了没反应"），但账本里留痕，便于排查"首屏仍不干净"。
     */
    resetBaseline: (beforeSnap) => {
      const id = (beforeSnap && beforeSnap.module) || activeId
      const m = modules.get(id)
      if (!m || !m.facade) return false
      // 模块尚未提供该能力：视为"没有需要重置的东西"，不阻塞演示
      if (typeof m.facade.resetBaseline !== 'function') return true
      try {
        const r = m.facade.resetBaseline()
        return !!(r && (typeof r === 'object' ? r.ok !== false : r))
      } catch (e) {
        return false
      }
    },
    /**
     * ★★ 2026-12-05（用户："演示打开对比模式后，点「上一步」回不到非对比模式"）：
     *   快照里一直带着 `route`（见下面的 capture），但 `restore` 只还原视图、**不换页**。
     *   跨页演示（nacl-share-count 第 6 步、nacl-cu-voids 第 1 步）退到"跨页之前"时，
     *   页面停在对比页，而落下去的是查看页快照 ⇒ 单视图状态被套到两侧。
     *   ⇒ 由宿主提供三件事（它们都依赖宿主的路由/页面知识，中枢不该硬编码）：
     *     · `getRoute()`              此刻落在哪条路由；
     *     · `ensureSnapshotRoute(route)` 切到该路由并**等目标页挂上**（返回 Promise<boolean>）；
     *     · `canNavigateSnapshot(route)` 同步判断该路由是否可回退。
     *   未提供时 storyboard 退回旧行为（只还原状态），并**禁用**跨页那一步的回退。
     */
    getRoute: typeof opts.getRoute === 'function'
      ? () => opts.getRoute()
      : undefined,
    navigate: typeof opts.ensureSnapshotRoute === 'function'
      ? (route) => opts.ensureSnapshotRoute(route)
      : undefined,
    canNavigate: typeof opts.canNavigateSnapshot === 'function'
      ? (route) => opts.canNavigateSnapshot(route)
      : undefined,
  })

  /**
   * 「这个动作/快照该属于哪个模块」：
   *   当前模块优先；没有时用宿主记的**最近一个场景模块**（用户切回门户也还能继续改画面）。
   * ★ 函数声明（会提升）：上面的 active() 在定义处就引用它，而 `modules`/`activeId`
   *   要到下面才初始化 —— 只要**调用**发生在装配之后就没问题（都是运行时调用）。
   */
  function sceneModuleId() {
    if (activeId) return activeId
    try {
      if (typeof ctx.sceneModuleFallback === 'function') {
        const id = ctx.sceneModuleFallback()
        return (id && modules.has(id)) ? id : null
      }
    } catch (e) { /* 宿主没提供或抛错：当作没有 */ }
    return null
  }

  function sceneModule() {
    const id = sceneModuleId()
    return id ? (modules.get(id) || null) : null
  }

  // ---------------------------------------------------------------------------
  // 感知：轮询当前模块的快照做差分（零侵入：模块不必改自己的事件处理）
  // ---------------------------------------------------------------------------
  /**
   * 按**当前激活模块**构造感知层。
   *
   * ★ 必须随模块重建，不能只创建一次然后 reset：
   *   `fieldLabels` / `dwellFields` / `describeState` 在 createPerception 里是
   *   **创建时捕获**的（只有 `formatCompact` 是每次调用时从 opts 读），
   *   而这三样都是模块自己的（它的快照字段名、它有教学意义的停留字段）。
   *   切换模块只 reset 的话，第二个模块的痕迹仍会套着第一个模块的标签——
   *   表现为 orbit 的交互被标成"切换晶体"，而且**不报错**。
   *
   * ★ 配置来自模块契约的 `perception` 字段（此前写死在这个装配函数里，
   *   中枢于是成了"晶体中枢"：接第二个模块还得再写一份轨道专属的）。
   */
  function makePerception() {
    const m = modules.get(activeId)
    const cfg = (m && m.facade && m.facade.perception) || {}
    return createPerception(Object.assign({
      getState: () => {
        const mm = modules.get(activeId)
        const snap = mm ? mm.facade.getSnapshot() : { module: activeId }
        // ★ 学情并进快照（浅拷贝后再挂，不改模块自己返回的那个对象）。
        //   感知层对字段做**深度结构比较**（见 core/perception.js 的 eq），
        //   所以只要 summary() 的结果结构稳定，就不会被误判成"每轮都在变"。
        //   加不进去也不该影响感知——故 try/catch 兜住，失败即当作没有学情。
        if (mastery && typeof mastery.summary === 'function') {
          try {
            return Object.assign({}, snap, { mastery: mastery.summary() })
          } catch (e) { /* 学情摘要失败：如实降级为"没有学情"，而不是让感知整个挂掉 */ }
        }
        return snap
      },
      describeState: (s) => s,
    }, cfg))
  }
  let perception = makePerception()
  /** 是否已 start（切换模块时若已启动，新实例要接着启） */
  let started = false

  // ---------------------------------------------------------------------------
  // 工具注册表：每次按当前节点+当前模块重新裁决
  // ---------------------------------------------------------------------------
  /**
   * 处理模型的意图声明（`declareIntent` 工具）。
   *
   * ★ 为什么让意图走**工具参数**而不是让模型吐一段 JSON 文本：
   *   解析自由文本是脆的——模型会加代码块、加解释、加中文引号、漏引号，
   *   而解析失败时只能静默降级，连"它到底想说什么"都拿不到。
   *   做成工具参数后，意图就是结构化数据，参数校验由 schema 保证。
   *
   * ★ 低于阈值**保持原节点**，而不是勉强切过去：切错节点的代价是那一轮的工具集
   *   全错（比如切到 quiz 就丢掉了 applySceneActions，讲解落不到画面上）。
   */
  function handleIntent(p) {
    const intent = p && p.intent
    const confidence = Number(p && p.confidence)
    if (!intent || !NODES[intent]) {
      return { error: t('agent.intent.unknownNode', { intent, list: listNodes().join(' / ') }) }
    }
    if (!(confidence >= 0.6)) {
      return { ok: true, ignored: true, node, note: t('agent.intent.lowConfidence', { confidence, node }) }
    }
    if (intent === node) return { ok: true, node, note: t('agent.intent.same', { node }) }
    setNode(intent)
    return { ok: true, node: intent, note: t('agent.intent.switched', { intent }) }
  }

  /**
   * 中枢工具集。**随模块重建**——因为它的子集由**模块能力**决定
   * （模块没提供 demos，那四个演示工具就不存在；没提供 listIds，就没有 navigateTo）。
   * 见 createShellTools 里的说明：模型看得见却调不动，会白白浪费一轮。
   */
  /**
   * 本轮**最终真正入队/保留**的动作（跨 applySceneActions / reviseDemo / playDemo）。
   *
   * ★★ 2026-12-02（复评 Top4）：正文里的承诺只扫"每步旁白"是查不到的 ——
   *   需要一个"整轮视角"的动作集。这里由各动作工具在**成功之后**回报，
   *   回合结束时交给 `reconcileRoundPromises` 对账。校验失败的不会被记进来
   *   （那正是"说了没做"要抓的形态）。
   */
  const roundActions = []
  function recordRoundActions(list) {
    for (const a of (Array.isArray(list) ? list : [])) {
      if (a && a.action) roundActions.push(a)
    }
  }

  /**
   * 回合结束的对账：把结果做成**模型可见的内部消息** + **面板可见的中性提示**。
   * ★ 不阻断、不重发、不改演示：模型下一轮自己决定补动作还是改措辞。
   */
  function finishRoundPromises(text) {
    if (!roundActions.length) return null
    const r = reconcileRoundPromises({
      text,
      module: sceneModuleId(),
      speeches: roundActions.map((a) => a.speech).filter(Boolean),
      actions: roundActions,
    })
    if (!r.gaps.length) return null
    const list = r.labels.join('、')
    return {
      gaps: r.gaps.map((g) => g.rule),
      note: t('agent.promise.gapNote', { list }),
      notices: [{ kind: 'promise_gap', text: t('agent.promise.gapPanel', { list }) }],
    }
  }

  function makeShell() {
    const m = modules.get(activeId)
    return createShellTools({
      getActive: () => modules.get(activeId),
      /**
       * ★ 2026-10-08：**没有活跃模块时**该把动作/快照算到哪个模块头上。
       *   `sceneModuleId()` 会用宿主记的"最近一个场景模块"（用户切回门户后仍然有效）。
       *   getActive 仍然只报"此刻真正活跃的模块"——两者的区别要保留：
       *   提示词/工具集该按前者，而"继续改画面"该按后者。
       */
      sceneModuleId: () => sceneModuleId(),
      getSceneModule: () => sceneModule(),
      // 导航要**所有模块**的路由（跨模块跳转本来就是跨模块的事），
      // 而 applySceneActions 只作用于当前模块——两者的边界不能混。
      getModules: () => [...modules.values()],
      storyboard, knowledge, skills,
      demos: (m && m.facade && m.facade.demos) || null,
      onIntent: handleIntent,
      // ★ 回合结束对账用的"最终动作集"：各动作工具成功后回报（见 recordRoundActions）
      recordActions: recordRoundActions,
      // ★ 播放动作前"把目标模块的页面叫回来"的能力由宿主提供（见 ensureModuleReady 的注释）
      ensureModuleReady: typeof opts.ensureModuleReady === 'function' ? opts.ensureModuleReady : null,
    })
  }
  let shell = makeShell()

  function buildRegistry() {
    const m = modules.get(activeId)
    const toolsByClass = {}
    // ★ 用共享常量而不是就地写死这四个字面量：漏一个的症状是"工具**静默消失**"
    //   （见 constraints.js 的 GRANT_CLASSES 说明）。
    for (const cls of GRANT_CLASSES) {
      toolsByClass[cls] = [].concat(
        (shell.defs[cls] || []),
        m && m.defs ? (m.defs[cls] || []) : [],
      )
    }
    const handlers = Object.assign({}, shell.handlers, (m && m.handlers) || {})
    const reg = createToolRegistry({
      tools: toolsByClass,
      handlers,
      // ★ 角色映射必须跟着**当前模块**走：它把"节点要什么意图"绑到"本模块的工具名"。
      //   漏传的症状是静默的——节点索要"出题"时拿不到本模块的出题工具，
      //   而没有任何东西会报错（详见 constraints.js 的 ROLE_SPEC 说明）。
      roles: (m && m.roles) || {},
      // ★ 装上"声明与实现脱节"的探针：白名单允许、但本模块**没有实现**的名字，
      //   在开发时当场报出来。
      //   ★ 此前 `onMissing` 只有测试在传，生产装配**从来不传** —— 于是那类偏差
      //     在运行时**完全静默**，只能靠离线跑 selftest 才发现（而 selftest 用的是自己的桩）。
      onMissing: (miss, node) => {
        if (typeof console !== 'undefined' && console.warn) {
          console.warn(`[chem-agent] 节点 ${node} 允许、但本模块未实现的工具：${miss.join(', ')}`)
        }
      },
    })
    reg.setNode(node)
    return reg
  }
  let registry = buildRegistry()

  /**
   * 换语言后**重建中枢工具**。
   *
   * ★ 为什么必需：工具描述与参数说明是 `createShellTools()` 那一刻调 `t()` 定下来的
   *   （`def()` 把结果写进定义对象），而 `registry.definitions()` 每一轮都把这些
   *   **同一批对象**原样发给模型。不重建的话，切成英文之后模型收到的仍是中文描述——
   *   这正是"守卫绿了、运行时其实没生效"的那一类。
   * ★ 只重建中枢工具与注册表：分镜队列、感知层、对话历史都不受影响
   *   （换语言不该打断正在播的演示，也不该丢上下文）。
   */
  const offLangChange = i18n.onChange(() => {
    try {
      shell = makeShell()
      registry = buildRegistry()
    } catch (e) { /* 重建失败不该影响语言切换本身 */ }
  })

  // ---------------------------------------------------------------------------
  // 对话循环
  // ---------------------------------------------------------------------------
  const conversation = createConversation({
    llm,
    getSettings: () => settings.get(),
    getTools: () => registry.definitions(),
    executeTool: (name, argsJson) => registry.execute(name, argsJson),
    // ★ 执行一批 tool_calls 的前后冻结 / 解冻白名单快照（见 core/tool-registry.js 的
    //   `freezeRound` 说明）：同一批里"先切节点、再调用新节点才有的工具"因此不成立。
    //   两个回调都读**当前**的 `registry` —— 用户中途"回门户"会把它整个重建，
    //   闭包住旧那个会让冻结落在没人用的对象上。
    beginToolRound: () => registry.freezeRound(),
    endToolRound: () => registry.endRound(),
    /**
     * ★★ 2026-12-02（复评 Top4）：**整轮结束**时做一次"正文承诺 vs 最终动作集"对账。
     *   放在对话循环里（而不是 app.send 之后）有两个原因：
     *     ① 内部提示能写进 history，模型下一轮真的看得见（"下一轮可补"）；
     *     ② summary 在 onDone 之前成型，面板能在同一回合的收尾里显示中性提示。
     */
    onRoundEnd: ({ text }) => finishRoundPromises(text),
    getSnapshotText: () => (activeId ? perception.toCompactText() : ''),
    /**
     * ★★ 2026-11-29：历史预算**按模型窗口动态算**（原先写死 24000）。
     *   API 拿不到窗口（`/v1/models` 只有 id/object/created/owned_by），
     *   所以走"型号表 + 设置里可覆盖"，见 core/context-budget.js。
     *   传**函数**而不是数值：学生换了模型/输出上限，下一轮就按新预算压缩。
     */
    maxHistoryTokens: () => {
      const s = settings.get() || {}
      return historyBudgetFor(s.model, { maxTokens: s.maxTokens, override: s.contextWindow })
    },
    buildSystem: () => {
      const m = modules.get(activeId)
      const manifest = buildManifestText({ knowledge, skills })
      const roleParts = [
        opts.prompts && opts.prompts.role,
        m && opts.prompts && opts.prompts.moduleRoles ? opts.prompts.moduleRoles[m.id] : (m && m.roleHint),
      ].filter(Boolean).join('\n\n')
      return composeSystemPrompt({
        role: roleParts,
        manifest,
        nodePrompt: buildNodePrompt(node),
      })
    },
    onAbort: () => storyboard.stop('abort'),
  })

  /**
   * 激活一个模块。
   * ★ 切换时必须重建工具注册表与分镜词汇表——否则模型仍会看到上一个模块的工具，
   *   而动作也会被送去上一个模块校验。
   */
  function setActiveModule(id) {
    if (id != null && !modules.has(id)) throw new Error(`未注册的模块：${id}`)
    if (activeId === id) return activeId
    /**
     * ★★ 2026-10-08：**只在"真的换到另一个模块"时中止在播演示**。
     *
     *   原先无条件 `stop()`，而它在下面这条路上是错的：
     *     用户在轨道页组好动作 → 思考期间点「回门户」（activeId=null）
     *     → 动作播放时宿主把轨道页**叫回来** → 路由挂载会再调 setActiveModule('orbit')
     *     → 这里的 stop() 把**正要播的那条队列清空**（generation 也推进），
     *       结果只剩第一步能执行，其余全没了，而界面上看不出原因。
     *   `id == null`（回门户）同样不清：队列属于轨道，用户回来时接着播才对。
     *   真的是"轨道→晶体"这种换板块时，该停 —— 那正是这句注释原本的意图。
     */
    const queueModule = typeof storyboard.currentModule === 'function' ? storyboard.currentModule() : null
    if (id != null && id !== queueModule) storyboard.stop('setActiveModule')
    activeId = id
    const m = modules.get(id)
    // ★ 把模块归属一并传下去：setVocabulary 内部也只在"真换了板块"时停队列
    //   （否则"把页面叫回来"这一步会清空正要播的队列，见那边的说明）。
    storyboard.setVocabulary ? storyboard.setVocabulary((m && m.vocabulary) || {}, id) : null
    // ★ 感知层**随模块重建**（配置是模块自己的，见 makePerception 的说明）。
    //   先停旧的再建新的——否则旧实例的轮询定时器会继续跑，
    //   把上一个模块的状态写进一个已经没人读的对象里。
    try { perception.stop() } catch (e) { /* 未启动时 stop 可能抛，忽略 */ }
    perception = makePerception()
    if (started) perception.start()
    shell = makeShell()          // 中枢工具的子集随模块能力变（演示、导航）
    registry = buildRegistry()
    if (typeof opts.onActiveChange === 'function') opts.onActiveChange(id)
    return activeId
  }

  /**
   * 按用户这句话的内容，自动切到合适的模块。
   *
   * ★ 为什么需要它：模块原来**只靠 URL** 激活（各路由自己 setActiveModule）。
   *   而首页 `.on('/')` 不设任何模块，`activeId` 就停在"第一个注册的模块"（晶体）——
   *   于是用户在首页问"水分子是什么点群"，模型手里拿的**是晶体的工具**，
   *   `registry/modules.js` 里那个 `routeByText()` 虽然早就写好，却**零运行时调用方**。
   *   这正是"智能体只在晶体下工作"的直接原因。
   *
   * ★ 宿主可以（也应当）注入 `shouldAutoRoute` 把这件事**限制在无模块的页面上**：
   *   一旦 URL 已经把用户带到某个模块的页面上，模块归属就该由 URL 说了算——
   *   否则在 `#/orbit` 上问一句"NaCl 的配位数"会切到 crystal，
   *   而 view-registry 里注册的还是 orbit 的视图，动作会落到空气上。
   *
   * ★ 放在中枢而不是壳里包一层 send：放这里才能被 test-app 直接测到。
   *   放壳里的话这段逻辑在 Node 里不可测——"接线断了没人知道"的老问题会重现。
   */
  function maybeAutoRoute(text) {
    if (typeof opts.routeByText !== 'function') return null
    if (typeof opts.shouldAutoRoute === 'function' && !opts.shouldAutoRoute()) return null
    let hits = []
    try { hits = opts.routeByText(text) || [] } catch (e) { return null }
    if (!hits.length) return null                 // 没命中 → 保持当前模块，不瞎切
    const best = hits[0]
    if (!best || !best.module || best.module === activeId) return null
    if (!modules.has(best.module)) return null
    setActiveModule(best.module)
    return best
  }

  /** 切换决策节点（会重新裁决工具白名单） */
  function setNode(n) {
    node = n
    registry.setNode(n)
    return registry.available()
  }

  return {
    // ---- 生命周期 ----
    start() { started = true; perception.start() },
    stop() {
      started = false
      perception.stop()
      storyboard.stop()
      conversation.stop()
      // 退订语言变更（否则反复装配的宿主会积下一串没人再用的回调与注册表）
      try { offLangChange() } catch (e) { /* 忽略 */ }
    },
    // ---- 模块与节点 ----
    setActiveModule, setNode,
    get activeModule() { return activeId },
    get node() { return node },
    listModules: () => [...modules.keys()],
    // ---- 对外接口 ----
    send: (text, handlers) => {
      // ★ 先按这句话的内容决定该在哪个模块下回答，再进入对话循环。
      //   宿主可用 shouldAutoRoute 把自动路由限定在"没有模块归属的页面"上（见函数说明）。
      maybeAutoRoute(text)
      // ★ 本轮动作日志按轮清零：对账只该看这一轮真正排过的演示
      roundActions.length = 0
      return conversation.send(text, handlers)
    },
    getTools: () => registry.available(),
    get registry() { return registry },
    // ★ 用 getter 而不是值捕获：感知层会在切模块时**重建**（配置是模块自己的），
    //   值捕获会让外部一直握着第一个模块的那个实例。
    get perception() { return perception },
    storyboard, conversation,
    /**
     * 各模块的契约合规实况（装配时已算过，此处只读返回）。
     * ★ 供实机调试把手与"各模块接入进度"展示用：
     *   `window.__chemAgent.app.contractReport()` 一眼看到谁缺什么。
     *   它同时也是"注册表那套骨架真正生效"的证据之一。
     */
    contractReport: () => contractReport,
    /** 供测试与调试：当前会发给模型的工具定义 */
    toolDefs: () => registry.definitions(),
  }
}

// ★ 这里原本有一个 `ALL_LAYERS` 常量（晶体的 13 个图层名），供 restore 时逐个关闭
//   未开的图层。它是"把模块内部结构抄进通用核"的直接证据——接第二个模块时
//   还得再抄一份轨道专属的清单，而且抄的过程会漏。
//   现已下移到模块：`modules/crystal/facade.js` 的 restoreState 用模块自己的
//   动词汇表（LAYER_PROPS）遍历，从结构上不可能抄漏。中枢不再认识任何模块的字段。

export default createAgentApp
