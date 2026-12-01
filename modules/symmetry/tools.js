/**
 * tools.js — 分子对称性模块的专属工具（给模型用）
 *
 * ★ 与中枢工具的分工：中枢提供那些语义与模块无关的（getSnapshot / loadKnowledge /
 *   applySceneActions…）；本文件只提供**对称性专属**的查询能力。
 *
 * ★ 一条硬约定（CLAUDE.md §一.2）：**数值与符号一律程序算**。
 *   点群符号、对称元素清单、群阶——全部来自 `engine/pointGroup.js` 的识别结果，
 *   模型不得凭记忆回答（"水是 C2v"它当然知道，但"联苯是 D2h 还是 D2d"它未必，
 *   而这类判断正是本模块存在的意义）。
 */
// 错误串会原样进**模型上下文**（不经 DOM，扫描替换够不着）⇒ 必须走 t()/tr()。
import { t } from './i18n/index.js'
// ★★ 2026-12-01：特征标表从"数据文件"提升为**可调用工具**。
//   这三个函数只读 engine 里的 44 张真表，不猜、不背、不联网（见该文件头注释）。
import {
  characterTableFor, reduceRepresentation, selectionRuleFor,
} from './engine/characterTableTools.js'
// ★★ 2026-12-02（复评 m2q4）：两中心组合的**逐操作特征标**。
//   把"C₂ 下 p_x→−p_x"与"A、B 互换"两步符号分开算再相乘 —— m2q4 错就错在只算了后者。
import { combineOrbitals as computeOrbitalCombination, subscript } from './engine/orbitalCombination.js'

/**
 * 把结构化特征标表压成一段**给模型读的紧凑文本**。
 * ★ 为什么还要文本：模型对"竖着对齐的表"最熟（它见过的特征标表都是这个形状），
 *   纯 JSON 字段它得自己在脑子里重排一遍；两种一起给，引用时不易串行。
 */
function compactTableText(info) {
  const center = info.hasInversionCenter
    ? t('symmetry.chart.center.yes')
    : t('symmetry.chart.center.no')
  const lines = [t('symmetry.chart.head', {
    group: info.group,
    order: info.order == null ? '∞' : info.order,
    n: info.irreps.length,
    center,
  })]
  lines.push(t('symmetry.chart.classLine', {
    classes: info.classes.map((c) => c.label).join('  '),
  }))
  for (const ir of info.irreps) {
    const chars = ir.characters.map((c) => String(c).padStart(5)).join('')
    const basis = [ir.linear, ir.quadratic].filter(Boolean).join(' ; ')
    lines.push(`${ir.label.padEnd(6)}${chars}${basis ? '   | ' + basis : ''}`)
  }
  return lines.join('\n')
}

/**
 * 创建工具集。
 *
 * @param {Object} facade  createSymmetryFacade() 的返回值
 * @returns {{ defs: Object, handlers: Object }}  交给 createModule 的形状
 */
export function createSymmetryTools(facade, opts = {}) {
  if (!facade) throw new Error('createSymmetryTools 需要 facade')

  const def = (name, description, properties, required) => ({
    type: 'function',
    function: {
      name, description,
      parameters: { type: 'object', properties: properties || {}, required: required || [] },
    },
  })

  const defs = {
    read: [],
    query: [
      def('listExamples',
        '列出内置的示例分子/晶体（id、名称、化学式）。学生要分析某个结构的对称性时，'
        + '先用它拿到合法的 id——**id 必须来自本工具的返回值，不可编造**。', {}),
      def('queryPointGroup',
        '识别某个结构的**点群**，并给出它全部对称元素（类型、阶数、方向）。'
        + '★ 若该结构是**晶体**（示例里的 NaCl / CsCl），返回的是**空间群**'
        + '（符号、编号、晶系、点群），因为晶体的周期性与分子不是一回事。'
        + '返回的一切都由程序算出，直接引用即可，**不要自己判断点群或空间群**。'
        + '省略 id 则用当前选中的那个。', {
        id: { type: 'string', description: '示例 id（来自 listExamples）；省略则用当前选中的' },
      }, []),
      /**
       * ★★ 2026-12-01：特征标表三件套。
       *   `query` 类授权 ⇒ **quiz 与 explain 两个节点都拿得到**（两者都有 query 授权），
       *   这正是要的：「读特征标表定 species」「约化」「判断 IR/Raman」既可能出现在讲解里，
       *   也可能出现在练习/判卷里。它们全是只读查询，没有副作用，不必再按角色收窄。
       *   ★ 不放进 hand：它们不动画面；也不改 descriptor 里的 hand 声明。
       */
      def('getCharacterTable',
        t('symmetry.tool.getCharacterTable.desc'), {
        group: { type: 'string', description: t('symmetry.tool.getCharacterTable.p.group') },
      }, ['group']),
      def('reduceRep',
        t('symmetry.tool.reduceRep.desc'), {
        group: { type: 'string', description: t('symmetry.tool.reduceRep.p.group') },
        characters: {
          type: 'array',
          items: { type: 'number' },
          description: t('symmetry.tool.reduceRep.p.characters'),
        },
      }, ['group', 'characters']),
      def('selectionRule',
        t('symmetry.tool.selectionRule.desc'), {
        group: { type: 'string', description: t('symmetry.tool.selectionRule.p.group') },
        mode: { type: 'string', enum: ['ir', 'raman'], description: t('symmetry.tool.selectionRule.p.mode') },
      }, ['group', 'mode']),
      def('combineOrbitals',
        t('symmetry.tool.combineOrbitals.desc'), {
        group: { type: 'string', description: t('symmetry.tool.combineOrbitals.p.group') },
        a: { type: 'string', description: t('symmetry.tool.combineOrbitals.p.a') },
        b: { type: 'string', description: t('symmetry.tool.combineOrbitals.p.b') },
        op: {
          type: 'string',
          enum: ['plus', 'minus'],
          description: t('symmetry.tool.combineOrbitals.p.op'),
        },
        axis: {
          type: 'string',
          enum: ['x', 'y', 'z'],
          description: t('symmetry.tool.combineOrbitals.p.axis'),
        },
      }, ['group', 'a', 'b', 'op']),
    ],
    hand: [],
    teach: [],
  }

  /** 特征标回执里带符号的数字：+1 / −1 / 0（避免读成 1 / -1 时丢了来源） */
  const fmtSign = (n) => (n === 0 ? '0' : (n < 0 ? '−' : '+') + Math.abs(n))

  /**
   * 两中心组合工具的错误码 → 可执行的改法。
   * ★ 不用"参数无效"这种笼统说法：模型据此能立刻换轴/换群/换轨道。
   */
  function combineError(r) {
    switch (r.error) {
      case 'noGroup':
        return { error: t('symmetry.chart.err.noGroup') }
      case 'unknownGroup':
        return { error: t('symmetry.chart.err.unknownGroup', { group: r.group, available: r.available.join(' / ') }) }
      case 'infiniteGroup':
        return { error: t('symmetry.chart.err.infinite', { group: r.group }) }
      case 'unsupportedGroup':
        return { error: t('symmetry.tool.combineOrbitals.err.unsupportedGroup', { group: r.group, supported: r.supported.join(' / ') }) }
      case 'badOrbital':
        return {
          error: t('symmetry.tool.combineOrbitals.err.badOrbital', {
            a: r.a, b: r.b, available: r.available.join(' / '),
          }),
        }
      case 'differentOrbitals':
        return { error: t('symmetry.tool.combineOrbitals.err.differentOrbitals', { a: r.a, b: r.b }) }
      case 'badOp':
        return { error: t('symmetry.tool.combineOrbitals.err.badOp', { op: r.op }) }
      case 'badAxis':
        return { error: t('symmetry.tool.combineOrbitals.err.badAxis', { axis: r.axis, available: r.available.join(' / ') }) }
      case 'notTwoCenter':
        return {
          error: t('symmetry.tool.combineOrbitals.err.notTwoCenter', {
            group: r.group, operation: r.operation, axis: r.axis,
          }),
        }
      case 'degenerateOrbital':
        return {
          error: t('symmetry.tool.combineOrbitals.err.degenerate', {
            orbital: r.orbital, group: r.group, operation: r.operation,
          }),
        }
      case 'notIrrep':
        return {
          error: t('symmetry.tool.combineOrbitals.err.notIrrep', {
            group: r.group, characters: r.characters.join(', '),
          }),
        }
      case 'pairReductionFailed':
        return { error: t('symmetry.tool.combineOrbitals.err.pairReduction', { reason: r.reason }) }
      case 'internalClassMismatch':
        return {
          error: t('symmetry.tool.combineOrbitals.err.classMismatch', {
            group: r.group, expected: r.expected.join(' / '), got: r.got.join(' / '),
          }),
        }
      default:
        return { error: t('symmetry.chart.err.unknown', { msg: String(r.error) }) }
    }
  }

  const handlers = {
    listExamples() {
      const list = facade.listExamples()
      return {
        count: list.length,
        examples: list,
        /**
         * ★ 这一段原先写的是 `note: PUZZLE_HINT` —— 而 `PUZZLE_HINT` **全仓库
         *   从来就没有定义过**（只在那一行被引用）。于是本工具每次调用都抛
         *   `ReferenceError: PUZZLE_HINT is not defined`，**自写下起就是坏的**。
         *
         *   为什么长期没人发现：同源断言（defs 里的名字都有 handler）**只保证
         *   "名字对得上"，不保证"调得动"**。而此前没有任何测试真的调用过这个工具。
         *   现在 test-symmetry-module 里有一条"每个 handler 都调得动"的断言守着这类事。
         */
        note: 'id 必须来自本返回值，不可编造。'
          + '注意 kind：molecule 用点群识别，crystal（NaCl / CsCl）用空间群识别——'
          + '晶体是无限周期结构，没有分子点群，两者不是一回事。',
      }
    },
    /**
     * ★ 本处理器是 **async**：晶体分支要等 WASM 空间群分析。
     *   工具执行链（tool-registry.execute → conversation 的 await executeTool）
     *   本就 await 返回值，所以这里返回 Promise 无需改动上游。
     */
    async queryPointGroup(p) {
      const id = (p && p.id) || null

      // ---- 晶体分支：点群对晶体没有意义，要答的是**空间群** ----
      if (facade.isCrystal(id)) {
        const c = await facade.identifyCrystal(id)
        if (c.error) return { error: c.error }
        return {
          id: c.id,
          title: c.title,
          kind: 'crystal',
          spaceGroup: c.spaceGroupSymbol,
          spaceGroupNumber: c.spaceGroupNumber,
          pointGroup: c.pointGroup,
          crystalSystem: c.crystalSystem,
          pearsonSymbol: c.pearsonSymbol,
          elementCount: c.elementCount,
          elements: c.elements,
          note: '晶体走**空间群**（描述无限周期结构），而不是分子点群（描述有限的分子骨架）。'
            + '空间群编号与符号由 spglib 从晶胞算出，可直接引用。'
            + '讲解时注意区分：点群是空间群去掉平移成分之后剩下的那部分。',
        }
      }

      // ---- 分子分支（原样）----
      const r = facade.identify(id)
      if (!r) {
        return {
          error: id
            ? t('sym.err.unknownExampleStrict', { id })
            : t('sym.err.noSelection'),
        }
      }
      return {
        id: r.id,
        title: r.title,
        kind: 'molecule',
        pointGroup: r.symbol,
        pointGroupName: r.name,
        elementCount: r.elements.length,
        elements: r.elements.map((e) => ({
          label: e.label,
          type: e.type,
          order: e.order,
          axis: e.axis,
        })),
        // ★ 对称元素的**稳定 key**：`setElementVisible` / `playOperation` 要用它指认
        //   "哪一个"。没有它，模型只能去猜数组下标——而下标换结构就变意思。
        elementKeys: (facade.listSymmetryElements ? facade.listSymmetryElements() : []).map((e) => ({
          key: e.key, label: e.label, type: e.type, defaultVisible: e.defaultVisible,
        })),
        // ★ 原子 key：`selectAtom` 要用它指认"哪个原子"。选中后页面会显示
        //   等价原子与稳定化子——那是对称性最直观的一课。
        atoms: facade.listAtoms ? facade.listAtoms() : [],
        note: '点群符号与对称元素清单均由程序识别所得，可直接引用。'
          + '要让画面动起来，用 applySceneActions 下发动作，元素/原子的 key 就取上面的 '
          + 'elementKeys / atoms —— **不要自己编造 key**。'
          + '若要向学生解释「为什么是这个点群」，可结合 elements 里各元素的类型与方向来讲。',
      }
    },

    /**
     * 特征标表（44 个群，数据来自 engine/characterTables.js）。
     * 返回结构化字段 + 一段紧凑文本；模型引用时以这里为准，不要背表。
     */
    getCharacterTable(p) {
      const group = (p && p.group) || ''
      if (!group) return { error: t('symmetry.chart.err.noGroup') }
      const info = characterTableFor(group)
      if (info.error) {
        return {
          error: t('symmetry.chart.err.unknownGroup', {
            group, available: info.available.join(' / '),
          }),
        }
      }
      return {
        group: info.group,
        order: info.order,
        classCount: info.classes.length,
        classes: info.classes,
        irreps: info.irreps,
        // 「可约表示基」：x/y/z 与旋转各属于哪个不可约表示；二次型按不可约表示列出
        coordinates: info.coordinates,
        rotations: info.rotations,
        quadratic: info.quadratic,
        quadraticByFunction: info.quadraticByFunction,
        hasInversionCenter: info.hasInversionCenter,
        compact: compactTableText(info),
        note: t('symmetry.chart.note.table'),
      }
    },

    /**
     * 约化可约表示：n_i = (1/h)Σ_C g_C·χ(C)·χ_i(C)。
     * ★ 类的大小（g_C）直接从类名读（`2C3` → 2），不需要模型自己乘；
     *   characters 的顺序必须与 getCharacterTable 返回的 classes 一致。
     */
    reduceRep(p) {
      const group = (p && p.group) || ''
      if (!group) return { error: t('symmetry.chart.err.noGroup') }
      const r = reduceRepresentation(group, p && p.characters)
      if (r.error) {
        if (r.error === 'unknownGroup') {
          return { error: t('symmetry.chart.err.unknownGroup', { group, available: r.available.join(' / ') }) }
        }
        if (r.error === 'infiniteGroup') {
          return { error: t('symmetry.chart.err.infinite', { group: r.group }) }
        }
        if (r.error === 'badLength') {
          return {
            error: t('symmetry.chart.err.badLength', {
              expected: r.expected, got: r.got, classes: r.classes.join('  '),
            }),
          }
        }
        if (r.error === 'badCharacters') {
          return { error: t('symmetry.chart.err.badCharacters', { index: r.index || 1 }) }
        }
        return { error: t('symmetry.chart.err.unknown', { msg: r.error }) }
      }
      return {
        group: r.group,
        order: r.order,
        decomposition: r.decomposition,
        all: r.all,
        // ★ valid=false 表示这组特征标不是该群的合法表示（长度对但数值不对）：
        //   回执如实标出来，而不是把小数硬凑成整数让模型以为算对了。
        valid: r.valid,
        totalDim: r.totalDim,
        note: r.valid
          ? t('symmetry.chart.note.reduce', { order: r.order })
          : t('symmetry.chart.note.invalid'),
      }
    },

    /**
     * 红外 / 拉曼活性。
     * ★ 返回的是**该群**的全部活性不可约表示；题目若给了振动 species
     *   （如 BF₃ 的 A₁′ + 2E′ + A₂″），请与它取交集再作答 —— 回执里也有这句提醒。
     */
    selectionRule(p) {
      const group = (p && p.group) || ''
      if (!group) return { error: t('symmetry.chart.err.noGroup') }
      const r = selectionRuleFor(group, p && p.mode)
      if (r.error) {
        if (r.error === 'unknownGroup') {
          return { error: t('symmetry.chart.err.unknownGroup', { group, available: r.available.join(' / ') }) }
        }
        if (r.error === 'badMode') {
          return { error: t('symmetry.chart.err.badMode', { got: r.got }) }
        }
        return { error: t('symmetry.chart.err.unknown', { msg: r.error }) }
      }
      return {
        group: r.group,
        mode: r.mode,
        active: r.active,
        inactive: r.inactive,
        hasInversionCenter: r.hasInversionCenter,
        mutualExclusionApplies: r.mutualExclusionApplies,
        note: r.mode === 'ir' ? t('symmetry.chart.note.ir') : t('symmetry.chart.note.raman'),
        exclusionNote: r.mutualExclusionApplies
          ? t('symmetry.chart.note.mutualYes')
          : t('symmetry.chart.note.mutualNo'),
      }
    },

    /**
     * 两中心组合 ψ_A ± ψ_B：逐操作给出「轨道翻号 × 中心互换」两个来源，
     * 再与特征标表逐行比对得到 species。
     * ★ 这是 m2q4 的"程序给答案"入口：模型只需读回执，不需要自己判 A₂/B₁。
     */
    combineOrbitals(p) {
      const r = computeOrbitalCombination(p || {})
      if (r.error) return combineError(r)
      const steps = r.steps.map((s) => {
        const swapText = s.swapsCenters
          ? t('symmetry.tool.combineOrbitals.swapYes')
          : t('symmetry.tool.combineOrbitals.swapNo')
        const extra = (r.op === 'minus' && s.swapsCenters)
          ? t('symmetry.tool.combineOrbitals.minusSwap')
          : ''
        return {
          ...s,
          detail: t('symmetry.tool.combineOrbitals.step', {
            op: s.op,
            orbitalImage: s.orbitalImage,
            swap: swapText,
            extra,
            equation: s.equation,
          }),
        }
      })
      const chars = r.characters.map(fmtSign).join(', ')
      const alternativesText = r.alternatives
        .map((x) => `${x.orbital}: + → ${x.plus}; − → ${x.minus}`)
        .join('; ')
      return {
        ...r,
        steps,
        alternativesText,
        conclusion: t('symmetry.tool.combineOrbitals.conclusion', {
          combo: r.combo,
          group: subscript(r.group),
          irrep: subscript(r.irrep),
          chars,
        }),
        summary: t('symmetry.tool.combineOrbitals.summary', {
          combo: r.combo,
          group: subscript(r.group),
          irrep: subscript(r.irrep),
          chars,
          pairChars: r.pairCharacters.map(fmtSign).join(', '),
          pairReduction: r.pairReduction.text,
        }),
        note: t('symmetry.tool.combineOrbitals.note'),
        convention: t('symmetry.tool.combineOrbitals.convention'),
        defaultNote: (r.a !== r.defaultOrbital && r.defaultIrrep)
          ? t('symmetry.tool.combineOrbitals.defaultNote', {
            a: r.a,
            defaultOrbital: r.defaultOrbital,
            defaultIrrep: subscript(r.defaultIrrep),
            combo: r.combo,
          })
          : '',
      }
    },
  }

  // ---------------------------------------------------------------------------
  // 教学类工具（**注入后才存在**）
  // ---------------------------------------------------------------------------
  /**
   * ★★ 2026-10-12（用户第 7 条：「点群观鉴的练习部分套用轨道视界的流程」）：
   *   轨道的教学工具是"注入 quiz/diagnosis/mastery 才注册"（未注入则**如实为空**，
   *   而不是给模型一个调不动的名字）。这里照同一套写：
   *     · `generateQuestion` —— 出题（题目与答案都由 core/question-engine.js 算，模型不参与）
   *     · `explainConcept`   —— 取该知识点的知识条目 id（讲什么、依据哪几条）
   *     · `recommendNext`    —— 按学情推荐下一个知识点
   *     · `updateMastery`    —— 学生口头答对/答错时记一笔（卡片式作答是本地自动记的）
   */
  const quiz = opts.quiz
  const mastery = opts.mastery

  /**
   * ★ 出题回执的**唯一出口**：经引擎的 `toModelView` 抹掉答案。
   *
   * 为什么必须有这一道：工具返回值会作为 `role:'tool'` 消息回灌给模型
   *   （见 agent-core/core/conversation.js），模型**必然读到**。而引擎的题目对象里
   *   带着 `answerIndex` 与 `explanation` —— 原样返回等于把答案与解析摊在模型眼前，
   *   工具描述里那句"返回的题目**不含答案**"就成了假话。
   *
   * ★ 引擎没有 `toModelView` 时**宁可不出题**，也不原样返回：
   *   少一个功能可以补，泄一次题学生会把它当标准答案记住。
   */
  function safeQuestion(qz, q) {
    if (!q || q.error) return q
    if (typeof qz.toModelView !== 'function') return { error: t('symmetry.tool.err.noModelView') }
    return qz.toModelView(q)
  }

  if (quiz) {
    defs.teach.push(
      def('generateQuestion', () => t('symmetry.tool.generateQuestion.desc'), {
        knowledgePoint: { type: 'string',
          description: () => t('symmetry.tool.generateQuestion.p.knowledgePoint') },
        difficulty: { type: 'string',
          description: () => t('symmetry.tool.generateQuestion.p.difficulty') },
        exclude: { type: 'array', items: { type: 'string' },
          description: () => t('symmetry.tool.generateQuestion.p.exclude') },
      }, ['knowledgePoint']),
      def('explainConcept', () => t('symmetry.tool.explainConcept.desc'), {
        knowledgePoint: { type: 'string' },
      }, ['knowledgePoint']),
      def('recommendNext', () => t('symmetry.tool.recommendNext.desc'), {
        count: { type: 'number', description: () => t('symmetry.tool.recommendNext.p.count') },
      }, []),
      def('updateMastery', () => t('symmetry.tool.updateMastery.desc'), {
        knowledgePoint: { type: 'string' },
        correct: { type: 'boolean', description: () => t('symmetry.tool.updateMastery.p.correct') },
      }, ['knowledgePoint', 'correct']),
    )

    handlers.generateQuestion = (p) => {
      const kp = p && p.knowledgePoint
      if (!kp) return { error: t('symmetry.tool.err.kpRequired') }
      const fn = quiz.askQuestion || quiz.generate
      if (typeof fn !== 'function') return { error: t('symmetry.tool.err.noQuiz') }
      return safeQuestion(quiz, fn.call(quiz, kp, p && p.difficulty, p && p.exclude))
    }
    handlers.explainConcept = (p) => {
      const kp = p && p.knowledgePoint
      if (!kp) return { error: t('symmetry.tool.err.kpRequired') }
      if (typeof quiz.explain !== 'function') return { error: t('symmetry.tool.err.noQuiz') }
      return quiz.explain(kp)
    }
    handlers.recommendNext = (p) => {
      if (typeof quiz.recommend !== 'function') return { error: t('symmetry.tool.err.noQuiz') }
      return quiz.recommend(p && p.count)
    }
    handlers.updateMastery = (p) => {
      const kp = p && p.knowledgePoint
      if (!kp) return { error: t('symmetry.tool.err.kpRequired') }
      if (!mastery || typeof mastery.update !== 'function') return { error: t('symmetry.tool.err.noMastery') }
      return mastery.update(kp, p && p.correct ? 1 : -1)
    }
  }

  return { defs, handlers }
}

export default createSymmetryTools
