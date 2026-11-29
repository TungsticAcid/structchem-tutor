/**
 * ui.js — 出题与判分的**界面**：题目卡、反馈卡、「去看结构」
 *
 * 它接在面板与引擎之间：
 *   模型调 generateQuiz → 工具结果里带题目 → 本模块渲染题目卡（4 个大按钮）
 *   学生点选项 → **直接调本地的 checkAnswer**（不经模型）→ 渲染反馈卡
 *   「去看结构」→ 把 presetView 的动作序列下发到分镜队列
 *
 * ★ 三处刻意的设计：
 *
 *   ① **选项点击不经模型**：判定本来就是纯本地的（`quiz/check` 只比较下标）。
 *      绕一圈发给模型再等它回应，既慢又引入不确定性，还可能被它"顺手"说出答案。
 *      这里直接 `module.handlers.checkAnswer(...)`——**与模型调的是同一个函数**，
 *      但省掉一次往返。
 *
 *   ② **卡片的类名复用 panel.css 里已有的**（`.agent-q` / `.agent-opt` / `.agent-fb` /
 *      `.agent-goto`）。这些样式是从参考实现的 panel.css 原样保留的，本仓库无需新写
 *      CSS——只需补齐与类名对应的 JS 渲染。这也避免了"新写一套样式与面板主题打架"。
 *
 *   ③ **`addCard` 返回元素引用**，不用 `querySelector` 回找。参考实现用
 *      `.agent-msg.assistant:last-of-type` 找回卡片元素，一旦模型在同一轮又插了
 *      一条 assistant 消息，四个按钮就全绑不上，而页面不报错。
 */

import { t, tr } from '../i18n-live.js'
import { judgmentFor, shortFor } from './data/practice-questions.js'
import { filterActionsForCurrent } from './preset-view.js'

/** HTML 转义（题干与选项都可能含学生可读的化学式，但绝不能让其破坏结构） */
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * 练习判定结果的**匿名计数**。
 * ★ 模块不认识统计服务：只派发一个 DOM 事件，由宿主（apps/web）决定是否上报。
 *   这样模块仍能独立运行（Node 单测里没有 window，直接跳过）。
 * ★ detail 里刻意没有题干、选项、答案文本，只有模块、题型与对错。
 */
function emitQuizSubmit(detail) {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function'
      && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent('chem-agent:quiz-submit', { detail }))
    }
  } catch (e) { /* 统计失败不影响答题 */ }
}

/**
 * @param {Object} deps
 * @param {Object} deps.panel   面板（需有 addCard / renderRich / addChip）
 * @param {Object} deps.app     智能体（取 storyboard、setNode）
 * @param {Object} deps.module  晶体模块（handlers.checkAnswer）
 * @param {Object} [deps.quiz]  出题引擎（取 _bank 读题干，用于「去看结构」时补上下文）
 */
export function createQuizUI(deps = {}) {
  const panel = deps.panel
  const app = deps.app
  const module_ = deps.module
  if (!panel || !app || !module_) throw new Error('createQuizUI 需要 panel / app / module')

  /**
   * 当前画面快照（`facade.getSnapshot()`）。
   * ★ `presetView` 是**出题时**构造的数据，构造时还不知道学生点「去看结构」那一刻
   *   画面停在哪里；所以护栏必须在**下发前**再跑一次（见 gotoStructure）。
   *   取不到快照时返回 null —— 护栏会原样保留动作（宁可多一步，也不要误剪）。
   */
  function currentSnapshot() {
    try {
      /**
       * `deps.module` 是模块包（`{ facade, handlers, … }`），不是门面本身：
       * 快照在 `module_.facade.getSnapshot()`。也兼容直接传门面的调用方。
       */
      const f = (module_ && module_.facade) || module_
      return f && typeof f.getSnapshot === 'function' ? f.getSnapshot() : null
    } catch (e) {
      return null
    }
  }

  /** 尚未作答的题：questionId → 模型视图（题干、选项、presetView） */
  const pending = new Map()
  /** 已渲染的题目卡数量（练习入口用它判断"这一轮模型有没有真的出题"） */
  let renderedCards = 0
  /** 已渲染过反馈卡、避免重复渲染 */
  const answered = new Set()
  /** 最近一道题的题型/晶体（宿主兜底出题用，见 renderQuestion 的说明） */
  let lastMeta = null

  /**
   * ★★ 2026-11-27（用户："未作答又点一次练习，题目卡不在最下方"）：
   *
   *   `generateQuiz` 是模型回合中的工具结果，题目卡会在**助手正文还没流完**时就
   *   append 到消息区；随后同一轮的正文气泡继续追加在卡片下面 ⇒ 视觉上题目卡
   *   被夹在中间，不在最下方。这里记下"本轮渲染的卡片"，等 onDone（正文流完、
   *   对话重画完成）再把它移到消息区末尾。
   *
   *   ★ 只移动**本轮**这张卡：上一轮的题目卡仍按时间顺序留在上面，不能一起搬。
   */
  let turnCard = null
  function addCard(html, cls) {
    const card = panel.addCard(html, cls)
    turnCard = card
    return card
  }

  /**
   * 拦截工具结果：识别出题与判分，渲染对应卡片。
   * 由 assemble.js 包装 send 时调用（见那里的说明）。
   */
  function handleToolResult(info) {
    if (!info || !info.result) return
    const { name, result } = info
    if (result.error) return

    /**
     * ★ 两种出题工具都渲染**同一张**题目卡（`generateCompareQuiz` 的返回形状与
     *   `generateQuiz` 完全一致：id / stem / options / questionView）。
     *   ★ 判据只认"返回体长得像一道题"，不认工具名以外的东西；把名字列在这里，
     *     是因为工具结果没有统一的题目标记，而白名单漏一个新名字的表现是
     *     **学生看不到题卡**（不报错）—— 加工具时必须同时改这里。
     */
    if ((name === 'generateQuiz' || name === 'generateCompareQuiz')
      && result.id && Array.isArray(result.options)) {
      /**
       * ★ 计数：练习入口靠它判断"这一轮到底出没出题卡"。
       *   模型有时不调 generateQuiz（实测：它自己把题干与选项写成一段文字），
       *   于是卡片不出现、答案还可能被写进正文 —— 宿主需要在那一轮结束后**直接调工具兜底**
       *   （用户要求"出练习应 Function Calling"）。
       */
      renderedCards += 1
      renderQuestion(result)
    } else if (name === 'checkAnswer' && result.answerText !== undefined) {
      renderFeedback(result)
    }
  }

  /** 渲染题目卡（固定的 4 个大按钮，无需输入——移动端可点击作答） */
  function renderQuestion(q) {
    pending.set(q.id, q)
    /**
     * ★★ 2026-11-28（真机：模型在 quiz 节点里有时**不调 generateQuiz**，只回一句
     *   "题目马上来"，学生拿不到卡）：记住刚出过的题型与晶体，宿主的兜底就能
     *   "照着一道同类题"直接出卡（与练习入口的兜底同一条思路）。
     */
    lastMeta = { kp: q.kp || '', crystalId: q.crystalId || '', topic: q.topic || '', difficulty: q.difficulty || '' }
    const kpLabel = String(q.kp || '').replace(/^crystal:/, '')
    const meta = [kpLabel, q.difficulty, q.crystalId].filter(Boolean).join(' · ')

    const optHtml = q.options.map((text, i) => {
      const letter = 'ABCD'[i] || String(i + 1)
      return `<button class="agent-opt" type="button" data-i="${i}">${letter}. ${esc(text)}</button>`
    }).join('')

    const html = `
      <div class="agent-q">
        <div class="agent-q-kp">${esc(meta)}</div>
        <div class="agent-q-stem">${panel.renderRich ? panel.renderRich(q.stem) : esc(q.stem)}</div>
        <div class="agent-opts">${optHtml}</div>
      </div>`

    const card = addCard(html, 'agent-question')
    for (const btn of card.querySelectorAll('.agent-opt')) {
      btn.addEventListener('click', () => answer(q.id, Number(btn.dataset.i), card))
    }
    return card
  }

  /** 学生点选：直接走本地判定，不经模型 */
  function answer(questionId, chosenIndex, cardEl) {
    if (answered.has(questionId)) return
    const q = pending.get(questionId)
    if (!q) return

    // ★ 直接调本地 handler——与模型调的是同一个函数，但省掉一次往返。
    //   ★ 第二参数 `{ by: 'student' }` 是**本地直调方独有的通道**：它让判定给回
    //     正确答案与解析（反馈卡要渲染），并把题目置成"已作答"（练习守卫据此放行图层）。
    //     模型走工具执行，只拿得到一个参数，因此拿不到这些。
    const r = module_.handlers.checkAnswer({ questionId, chosenIndex }, { by: 'student' })
    if (r && r.error) {
      panel.addChip(t('crystal.t.ui.1', { p1: (r.error) }), 'warn')
      return
    }
    answered.add(questionId)
    pending.delete(questionId)

    // 在题目卡上标出正误（CSS 已备 `.agent-opt.right` / `.agent-opt.wrong`）
    if (cardEl) {
      for (const btn of cardEl.querySelectorAll('.agent-opt')) {
        btn.disabled = true
        const i = Number(btn.dataset.i)
        if (i === r.answerIndex) btn.classList.add('right')
        else if (i === chosenIndex) btn.classList.add('wrong')
      }
    }

    /**
     * ★★ 2026-11-27（真机：学生答完题再追问"解释一下"，模型却回"你先说说你是怎么选的"）：
     *   作答是**纯本地**的（判分不经模型，这是对的），但结果也**没有告诉模型** ——
     *   于是下一轮它完全不知道学生选了什么、对错如何，只能反问，教学就断了。
     *   ⇒ 交一份简短的结果给宿主（`onAnswered`），由宿主以"内部消息"记进对话历史：
     *     不额外调用模型、不占学生一次提问，但下一次对话时它就看得见。
     */
    if (typeof deps.onAnswered === 'function') {
      try {
        deps.onAnswered({
          correct: !!r.correct,
          chosenText: q && q.options ? q.options[chosenIndex] : '',
          answerText: r.answerText || '',
          kp: q && q.kp ? q.kp : '',
          crystalId: q && q.crystalId ? q.crystalId : '',
          /**
           * ★★ 2026-12-02（模拟用户对话实测）：`causeId` 必须一起交出去。
           *   判分是本地做的，而"答完之后的诊断"是模型的任务 —— 它要调
           *   `diagnoseError({causeId})`，而 causeId 只有**判定结果**里才有。
           *   不传的话模型只能猜，实测它会干脆不调工具、直接凭理解讲一段
           *   （grade 节点的 7 个工具于是整场对话一次都没被调用）。
           */
          causeId: r.causeId || null,
          /**
           * ★★ 2026-12-02（模拟"什么都不会说"的学生实测）：题干与选项也必须交出去。
           *
           *   题目卡是**只存在于 DOM** 的界面（不进对话历史），而判分是本地做的。
           *   于是模型在 grade 节点只知道"知识点 C2、选了 D、正确答案 C"，
           *   **不知道题目问的是什么** —— 实测它把 Cu 的题当成 NaCl 讲了一整轮，
           *   还反复反问学生"你刚才那道题问的是哪个量？"（学生只会更晕）。
           *   把题干与选项一并放进内部消息，模型才接得上。
           */
          stem: q && q.stem ? q.stem : '',
          options: q && Array.isArray(q.options) ? q.options.slice() : [],
        })
      } catch (e) { /* 上报失败不影响判分与反馈卡 */ }
    }
    renderFeedback(r)
  }

  /** 渲染反馈卡：正误 + 解析 +（答错时）诊断 + 「去看结构」 */
  function renderFeedback(r) {
    const okCls = r.correct ? 'ok' : 'bad'
    const head = r.correct
      ? '✓ 答对了'
      : `✗ 答错了　正确答案是 <b>${esc(r.answerText)}</b>`

    const exp = r.explanation
      ? `<div class="agent-fb-exp">${panel.renderRich ? panel.renderRich(r.explanation) : esc(r.explanation)}</div>`
      : ''

    const gotoBtn = r.presetView
      ? '<button class="agent-goto" type="button">去看结构 →</button>'
      : ''

    const html = `
      <div class="agent-fb ${okCls}">
        <div class="agent-fb-head">${head}</div>
        ${exp}
        ${gotoBtn}
      </div>`

    const card = addCard(html, 'agent-feedback')

    const goto = card.querySelector('.agent-goto')
    if (goto && r.presetView) {
      goto.addEventListener('click', () => gotoStructure(r.presetView))
    }

    // 答错时把错因与引导话术交给模型，让 grade 节点接着说。
    // ★ 不把题目 id 发给模型：它不需要，内部 id 泄露也无益——错因与话术足够它接上话。
    // ★ 诊断动作**不在这里自动执行**：那会让画面在学生还没看懂时就变了。
    //   按 grade 节点的纪律，动作应由模型编排并逐步下发（学生点「下一步」）。
    if (!r.correct) {
      panel.addChip(t('crystal.t.ui.2', { p1: (r.causeLabel || t('crystal.quiz.toDiagnose')) }), 'warn')
      if (r.followUp && typeof panel.runAgent === 'function') {
        panel.runAgent(
          tr('学生刚刚答错了一道题。')
          + t('crystal.t.ui.3', { p1: (r.causeType || t('crystal.quiz.uncategorized')), p2: (r.causeLabel || '') })
          + tr('请按 grade 节点的纪律引导他：先下发诊断动作让他自己看出矛盾，**不要直接说出正确答案**，也不要用「你错了」开头。')
          + t('crystal.t.ui.4', { p1: (r.followUp) }),
        )
      }
    }
  }

  /** 把一道题的预设观察状态下发到视图（学生点「去看结构」） */
  function gotoStructure(presetView) {
    const requested = (presetView && presetView.actions) || []
    if (!requested.length) return
    /**
     * ★★ 2026-12-06（用户实测："第 2 步旁白说要转，画面完全没变"）：
     *   `presetView` 是出题时按知识点生成的**静态**动作序列，它不知道此刻画面的
     *   图层与视角。查看页默认就是 iso，于是最后一步 `setView({direction:'iso'})`
     *   永远空转，而旁白写着"慢慢转一下"。
     *   ⇒ 下发前用**当前快照**跑一遍 `filterActionsForCurrent`：
     *     · 已经开着的图层 / 已经在的晶体 → 剪掉；
     *     · 已经在该视角 → 换成 `setRotation`（转到另一个确定不同的角度）；
     *     · 一步全被剪掉 → 整步不生成，`state().total` 随之减少。
     *   演示条与动作气泡都使用**剪过**的序列，避免"气泡里 2 步、演示只有 1 步"。
     */
    const filtered = filterActionsForCurrent(requested, currentSnapshot())
    const actions = filtered.actions
    if (!actions.length) {
      panel.addChip(t('crystal.t.quiz-preset-view.12'), 'info')
      return
    }
    // ★ 这里**不改节点**（原先会 `setNode('explain')`，已删除）。
    //
    //   原先的理由有两句，**两句都不成立**：
    //     ① "quiz 节点结构上没有 hand 授权" —— 这句话本身对，但与本处无关：
    //        `storyboard.applySequence` **根本不经过工具白名单**（它不认识节点），
    //        所以这里从来不存在"因未授权而失败"的问题；
    //     ② "（P5 之后）storyboard 在 quiz 期间会冻结写入" —— 该机制**不存在**，
    //        storyboard 里 grep 不到任何 freeze / 冻结 逻辑，是照着想象写下的理由。
    //   ⇒ 那次 setNode 唯一的实际效果，是**把节点从 quiz 悄悄换成 explain** ——
    //     学生还在做题，下一轮模型却拿到了 explain 的工具集（含 hand 授权）。
    //     更糟的是它与"模型看不到不允许的工具、结构上无法越权"正面冲突：
    //     读代码的人看到的会是"做不到，那就把节点改掉"。
    //   ⇒ 这是**宿主发起的动作**（学生自己点的），本就该允许；动作照常入队，
    //     由学生点「下一步」逐步播放。
    app.storyboard.applySequence(actions, { auto: false }).then((r) => {
      /**
       * ★★ 2026-12-03（用户："点『去看结构』的这个演示没有动作卡片，无法引用动作？"）：
       *   这条演示是**宿主发起**的（学生点的按钮），与模型下发的动作走的是同一条
       *   storyboard 队列，但此前只有模型的 applySceneActions 会生成动作气泡 ——
       *   于是学生看着演示，却没有一行能「引用/收藏/重播」。
       *   ⇒ 这里补一个气泡，并把它接到同一条富化链（逐行引用 + 底部重播/收藏）。
       */
      try {
        const bubble = panel.addActionBubble && panel.addActionBubble('applySceneActions', actions)
        if (bubble && panel.enrichActionBubble) {
          panel.enrichActionBubble(bubble, { demoId: r && r.demoId }, actions, 'crystal')
        }
      } catch (e) { /* 气泡失败不影响演示 */ }
      if (r && r.failed && r.failed.length) {
        panel.addChip(t('crystal.t.ui.5', { p1: (r.failed.length) }), 'warn')
      }
    }).catch(() => { panel.addChip('下发演示动作失败', 'warn') })
  }

  // ==========================================================================
  // 练习模式（纯本地：出题、判分、提示、答案都不经过模型）
  //
  // ★ 为什么必须是本地的：练习的诉求是"**只给用户看题目**，然后他作答"。
  //   上一版是发一句"请讲解 X 讲完给我出几道题"让模型自由发挥，结果模型按
  //   explain 节点的纪律做了演示、却没出题——学生看到的只有画面在动，
  //   没有题干也没有选项（实测反馈）。出题引擎与题库本就是本地的，
  //   直接调用即可：既快（零 token），也不受模型是否配合的影响。
  //
  // ★ 三种题型：选择题（引擎生成，答案程序算定）/ 判断题 / 问答题（人工题库）。
  //   轮换出现，避免一路只做同一种。
  // ==========================================================================

  /** 当前练习会话；null 表示不在练习中 */
  let session = null

  /** 开始一次练习。@param {string} kp 知识点 id（如 crystal:C1） */
  function startPractice(kp) {
    const meta = deps.kpLabel ? deps.kpLabel(kp) : String(kp || '').replace(/^crystal:/, '')
    session = { kp, kpLabel: meta, index: 0, correct: 0, kindCursor: 0 }
    panel.addChip(t('crystal.t.ui.6', { p1: (meta) }), 'info')
    nextPracticeQuestion()
  }

  /** 结束练习 */
  function endPractice(silent) {
    if (!session) return
    const s = session
    session = null
    if (!silent) {
      panel.addChip(t('crystal.t.ui.7', { p1: (s.index), p2: (s.correct) }), 'info')
    }
  }

  /** 出下一题。题型按 选择 → 判断 → 问答 轮换；某类题用尽时自动跳下一类。 */
  function nextPracticeQuestion() {
    if (!session) return
    const { kp } = session
    // 轮换顺序：0 选择、1 判断、2 问答
    for (let attempt = 0; attempt < 3; attempt++) {
      const kind = ['choice', 'judge', 'short'][session.kindCursor % 3]
      session.kindCursor++
      const q = buildQuestion(kind, kp)
      if (q) { session.index++; return renderPracticeQuestion(q) }
    }
    // 三类都取不到（该知识点的题已用完）
    panel.addChip('这个知识点的题目已经出完了，换个知识点或退出练习吧', 'warn')
    endPractice(true)
  }

  /**
   * 按题型组一道题。
   * ★ 选择题走引擎（`module_.handlers.generateQuiz` —— 与模型调用的是同一个函数）；
   *   判断题/问答题从人工题库取，并**跳过本次会话已经出过的**（避免同一题重复出现）。
   */
  function buildQuestion(kind, kp) {
    if (kind === 'choice') {
      const r = module_.handlers.generateQuiz({ kp })
      if (!r || r.error || !Array.isArray(r.options)) return null
      // ★ 出题时下发**中性题境演示**（`questionView`）——这就是"出题时的演示"：
      //   切到这道题的晶体、开原子与线框、调 iso 视角。学生点「下一步」能建立题境，
      //   而画面**不含**任何指向答案的图层（对称元素 / 空隙 / 点阵点）。
      //   它与普通演示走同一条分镜队列（同样逐步、同样有旁白），只是内容中性——
      //   即"在普通演示基础上为练习系统做的改动"。
      //   ★ 揭示答案的 `presetView` 留在本地（见 peek），只在答后 / 点「去看结构」时用。
      if (r.questionView && Array.isArray(r.questionView.actions) && app.storyboard) {
        try {
          /**
           * ★ 同样按当前画面对账：出题时 `questionView` 可能包含"本来就已经开着"
           *   的图层，或"本来就在 iso"的视角。剪完为空则不要建一条空演示
           *   （否则学生看到演示条出现、点「下一步」却什么也没发生）。
           */
          const acts = filterActionsForCurrent(r.questionView.actions, currentSnapshot()).actions
          if (acts.length) app.storyboard.applySequence(acts, { auto: false })
        } catch (e) { /* 题境演示失败不应影响出题本身 */ }
      }
      return { kind: 'choice', kp, id: r.id, stem: r.stem, options: r.options }
    }
    const pool = kind === 'judge' ? judgmentFor(kp) : shortFor(kp)
    if (!pool.length) return null
    const used = (session.used = session.used || {})
    const key = (q) => kind + ':' + q.text
    const fresh = pool.filter((q) => !used[key(q)])
    const pick = (fresh.length ? fresh : pool)[Math.floor(Math.random() * (fresh.length ? fresh.length : pool.length))]
    if (!pick) return null
    used[key(pick)] = true
    return Object.assign({ kind }, pick)
  }

  /** 渲染一道练习题（含退出 / 提示 / 看答案） */
  function renderPracticeQuestion(q) {
    const s = session
    const kindTag = { choice: '选择题', judge: '判断题', short: '问答题' }[q.kind]
    // ★ 题型标签放在**顶栏**，不放在题干里：放题干里会被 textContent 连成一串
    //   （"…是什么？选择题"），「复制原文」拿到的东西就脏了。
    const head = `
      <div class="agent-practice-head">
        <span class="agent-practice-kp">${esc(s.kpLabel)}</span>
        <span class="agent-practice-kind">${kindTag}</span>
        <span class="agent-practice-idx">${t('crystal.t.ui.8', { p1: (s.index) })}</span>
        <button class="agent-practice-exit" type="button">退出练习</button>
      </div>`

    const stem = `<div class="agent-q-stem">${panel.renderRich ? panel.renderRich(q.stem || q.text) : esc(q.stem || q.text)}</div>`

    let body = ''
    if (q.kind === 'choice') {
      body = '<div class="agent-opts">' + q.options.map((text, i) =>
        `<button class="agent-opt" type="button" data-i="${i}">${'ABCD'[i] || i + 1}. ${esc(text)}</button>`
      ).join('') + '</div>'
    } else if (q.kind === 'judge') {
      body = `<div class="agent-opts agent-judge">
        <button class="agent-opt" type="button" data-j="1">✓ 正确</button>
        <button class="agent-opt" type="button" data-j="0">✗ 错误</button>
      </div>`
    } else {
      body = `<div class="agent-short">
        <textarea class="agent-short-input" rows="3" placeholder="用自己的话写下来，再对照参考答案…"></textarea>
        <button class="agent-short-submit" type="button">提交作答</button>
      </div>`
    }

    const tools = `
      <div class="agent-practice-tools">
        <button class="agent-practice-hint" type="button">💡 提示</button>
        <button class="agent-practice-show" type="button">看答案</button>
      </div>`

    const card = addCard(
      `<div class="agent-practice">${head}${stem}${body}${tools}</div>`, 'agent-practice-card')

    card.querySelector('.agent-practice-exit').addEventListener('click', () => {
      card.querySelectorAll('button, textarea').forEach((b) => { b.disabled = true })
      panel.addChip('已退出练习', 'info')
      endPractice(true)
    })
    card.querySelector('.agent-practice-hint').addEventListener('click', (e) => {
      e.currentTarget.disabled = true
      panel.addChip('提示：' + hintFor(q), 'info')
    })
    card.querySelector('.agent-practice-show').addEventListener('click', (e) => {
      e.currentTarget.disabled = true
      revealAnswer(card, q)
    })

    if (q.kind === 'choice') {
      card.querySelectorAll('.agent-opt').forEach((btn) => {
        btn.addEventListener('click', () => answerChoice(q, Number(btn.dataset.i), card))
      })
    } else if (q.kind === 'judge') {
      card.querySelectorAll('.agent-opt').forEach((btn) => {
        btn.addEventListener('click', () => answerJudge(q, btn.dataset.j === '1', card))
      })
    } else {
      card.querySelector('.agent-short-submit').addEventListener('click', () => {
        const ta = card.querySelector('.agent-short-input')
        if (!ta.value.trim()) { panel.addChip('先写点什么再提交吧', 'warn'); return }
        ta.disabled = true
        card.querySelector('.agent-short-submit').disabled = true
        emitQuizSubmit({ module: 'crystal', kind: 'short', graded: false, correct: null })
        revealAnswer(card, q, ta.value.trim())
      })
    }
    return card
  }

  /** 提示文本：选择题给"看哪个量"的指引，判断/问答题由题库自带或按需生成 */
  function hintFor(q) {
    if (q.kind === 'choice') return '回到题目里找出「要求的是哪个量」，注意区分「晶胞内含」与「每个球周围」。'
    if (q.kind === 'judge') return '先找出这句话里**最关键的术语**，再想它的定义是否真如这句话所说。'
    return '先想清楚涉及的概念定义，再按「定义 → 应用到本题」的顺序组织回答。'
  }

  /** 展开参考答案 / 解析（选择与判断题即判分） */
  function revealAnswer(card, q, studentAnswer) {
    let bodyHtml = ''
    if (q.kind === 'choice') {
      // ★ 走**只读的 peek**，不走 checkAnswer —— 后者要求合法下标且会记一次"作答"，
      //   用它实现"看答案"等于伪造作答记录（见 quiz/index.js 的 peek 说明）。
      const p = deps.quiz && deps.quiz.peek ? deps.quiz.peek(q.id) : { error: '答案暂不可用' }
      if (p.error) return panel.addChip(p.error, 'warn')
      bodyHtml = `<div class="agent-fb-head">正确答案：<b>${esc(p.answerText)}</b></div>`
        + (p.explanation ? `<div class="agent-fb-exp">${panel.renderRich ? panel.renderRich(p.explanation) : esc(p.explanation)}</div>` : '')
    } else if (q.kind === 'judge') {
      bodyHtml = `<div class="agent-fb-head">正确答案：<b>${q.answer ? t('crystal.quiz.judgeTrue') : t('crystal.quiz.judgeFalse')}</b></div>
        <div class="agent-fb-exp">${panel.renderRich ? panel.renderRich(q.exp) : esc(q.exp)}</div>`
    } else {
      const mine = studentAnswer
        ? `<div class="agent-fb-exp agent-short-mine">${t('crystal.t.ui.9', { p1: (esc(studentAnswer)) })}</div>` : ''
      bodyHtml = mine
        + '<div class="agent-fb-head">参考答案</div>'
        + `<div class="agent-fb-exp">${panel.renderRich ? panel.renderRich(q.answer) : esc(q.answer)}</div>`
        + (q.keyPoints && q.keyPoints.length
          ? `<div class="agent-fb-exp agent-short-points">${t('crystal.t.ui.10', { p1: (q.keyPoints.map(esc).join(t('crystal.quiz.pointSep'))) })}</div>` : '')
    }
    // 看过答案后禁止再点选项（否则"先看答案再选对"会污染正确率）
    card.querySelectorAll('.agent-opt, .agent-short-submit').forEach((b) => { b.disabled = true })
    // 看答案 = 答案已揭晓 ⇒ 可以给"答案视角"（选择题才有）
    appendPracticeFeedback(card, bodyHtml, q.kind === 'choice' ? answerViewOf(q.id) : null)
  }

  /** 选择题作答：走与本地面板同一条判分链（不经模型） */
  function answerChoice(q, chosenIndex, card) {
    /**
     * ★★ 2026-11-28（真机：练习模式的选择题答错后，反馈卡只写「正确答案是」——冒号后面是空的）：
     *   `checkAnswer(p, meta)` 用**第二个参数**区分"谁在判"：`by:'student'` 才返回
     *   答案明文与解析（`by:'model'` 刻意不给，防模型把答案念给学生）。
     *   本地练习这一步是**学生自己点的选项**，必须传 `{ by: 'student' }`；
     *   漏了它，判分是对的、答案与解析却是空的（学生看到一句没说完的话）。
     */
    const r = module_.handlers.checkAnswer({ questionId: q.id, chosenIndex }, { by: 'student' })
    if (r && r.error) return panel.addChip(t('crystal.t.ui.1', { p1: (r.error) }), 'warn')
    card.querySelectorAll('.agent-opt').forEach((btn) => {
      btn.disabled = true
      const i = Number(btn.dataset.i)
      if (i === r.answerIndex) btn.classList.add('right')
      else if (i === chosenIndex) btn.classList.add('wrong')
    })
    if (session) { if (r.correct) session.correct++ }
    emitQuizSubmit({ module: 'crystal', kind: 'choice', graded: true, correct: !!r.correct })
    const head = r.correct
      ? '✓ 答对了'
      : `✗ 答错了　正确答案是 <b>${esc(r.answerText)}</b>`
    const exp = r.explanation
      ? `<div class="agent-fb-exp">${panel.renderRich ? panel.renderRich(r.explanation) : esc(r.explanation)}</div>` : ''
    // ★ 此刻答案已经揭晓，可以给"答案视角"了（答前给就是泄题）
    appendPracticeFeedback(card, `<div class="agent-fb-head">${head}</div>${exp}`,
      r.presetView || answerViewOf(q.id))
  }

  /** 判断题作答：本地比较布尔值 */
  function answerJudge(q, chosen, card) {
    const correct = (chosen === q.answer)
    card.querySelectorAll('.agent-opt').forEach((btn) => {
      btn.disabled = true
      const b = btn.dataset.j === '1'
      if (b === q.answer) btn.classList.add('right')
      else if (b === chosen) btn.classList.add('wrong')
    })
    if (session) { if (correct) session.correct++ }
    emitQuizSubmit({ module: 'crystal', kind: 'judge', graded: true, correct })
    const head = correct ? '✓ 答对了' : `✗ 答错了　正确答案是 <b>${q.answer ? t('crystal.quiz.judgeTrue') : t('crystal.quiz.judgeFalse')}</b>`
    const exp = q.exp
      ? `<div class="agent-fb-exp">${panel.renderRich ? panel.renderRich(q.exp) : esc(q.exp)}</div>` : ''
    appendPracticeFeedback(card, `<div class="agent-fb-head">${head}</div>${exp}`)
  }

  /**
   * 把反馈块接到题目卡下方，并给一个「下一题」。
   * ★ 反馈块**接在卡片内**（而不是新开一张卡）：题目与反馈并排看才有复盘价值，
   *   分成两条消息会因为滚动而错开。
   * @param {Object} [presetView] 答后的"答案视角"——只在**答完/看过答案之后**才传进来
   *   （它就是 `buildPresetView` 的产物，会打开对称元素/空隙/点阵点等图层，即答案本身）
   */
  function appendPracticeFeedback(card, bodyHtml, presetView) {
    const old = card.querySelector('.agent-practice-fb')
    if (old) old.remove()
    const fb = document.createElement('div')
    fb.className = 'agent-practice-fb'
    const goto = (presetView && presetView.actions && presetView.actions.length)
      ? '<button class="agent-goto" type="button">去看结构 →</button>' : ''
    fb.innerHTML = bodyHtml + goto
      + '<div class="agent-practice-next-row"><button class="agent-next" type="button">下一题 →</button></div>'
    card.querySelector('.agent-practice').appendChild(fb)
    const gb = fb.querySelector('.agent-goto')
    if (gb) gb.addEventListener('click', () => { gb.disabled = true; gotoStructure(presetView) })
    fb.querySelector('.agent-next').addEventListener('click', () => {
      fb.querySelector('.agent-next').disabled = true
      nextPracticeQuestion()
    })
    // 滚到反馈处（题目卡可能较长）
    if (fb.scrollIntoView) { try { fb.scrollIntoView({ block: 'nearest' }) } catch (e) { /* 忽略 */ } }
  }

  /** 取某道题的"答案视角"（本地数据，仅供答后使用）；取不到返回 null */
  function answerViewOf(questionId) {
    if (!deps.quiz || !deps.quiz.peek) return null
    const p = deps.quiz.peek(questionId)
    return p && !p.error ? p.presetView : null
  }

  /** 每轮模型请求开始前清掉"本轮卡片"标记（见 addCard 的说明）。 */
  function startTurn() { turnCard = null }

  /**
   * 模型回合结束后，把本轮题目卡移到消息区末尾。
   * ★ 必须等 `panel.renderPath()` 之后再调：renderPath 会先按锚点还原卡片，
   *   这里再统一放到最下方，才不会被随后追加的助手正文压在中间。
   */
  function finishTurn() {
    const card = turnCard
    turnCard = null
    if (!card) return
    /**
     * ★★ 2026-11-27（用户："题目卡下方还有一段文本"）：
     *   `onDone` 触发时面板的 `running` 还是真，`renderPath()` 会被**推迟**到
     *   `runAgent` 收尾之后（`endTurnRepaint`）。如果此刻立即搬卡，随后的那次
     *   重画又会按卡片创建时的锚点把它插回助手正文之前 ⇒ 正文又跑到卡片下面。
     *   等一个宏任务，让收尾重画先完成，再搬到最后。
     */
    const move = () => {
      if (!card.parentElement) return
      try {
        card.parentElement.appendChild(card)
        const nodes = panel.nodes && panel.nodes()
        const box = nodes && nodes.msgBox
        if (box) box.scrollTop = box.scrollHeight
      } catch (e) { /* 卡片已脱落 / 面板已卸载：不影响对话 */ }
    }
    if (typeof setTimeout === 'function') setTimeout(move, 0)
    else move()
  }

  return {
    handleToolResult, renderQuestion, renderFeedback, gotoStructure,
    startTurn, finishTurn,
    /** 最近一道题的题型/晶体（宿主兜底出题用） */
    lastMeta: () => lastMeta,
  /** 已渲染的题目卡数量（练习入口的"兜底"判据：这一轮没出卡就直接调工具） */
  renderedCards: () => renderedCards,
    // 练习模式
    startPractice, endPractice, nextPracticeQuestion,
    _pending: pending,
    /** 供测试：当前是否在练习中 */
    _session: () => session,
  }
}

export default createQuizUI
