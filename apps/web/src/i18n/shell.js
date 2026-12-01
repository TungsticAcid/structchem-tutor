/**
 * i18n/shell.js —— 统一壳（门户首页 · 路由 · 面板接线 · 顶栏）的中英词典
 *
 * ---------------------------------------------------------------------------
 * 为什么这里是 `import '../../../..'` 这种相对路径，而不是 `@i18n/index.js`
 * ---------------------------------------------------------------------------
 * `@i18n` 是 **vite 的别名**，Node 不认。而覆盖率守卫（`tools/check-i18n.mjs`）
 * 是**在 Node 里 import 本文件**来读"哪些原文已经被登记"的 —— 用别名的话守卫
 * 一 import 就炸（报"读不了字典"），而它只会警告后跳过，于是这块**永远显示 0 覆盖**。
 * 所以字典文件一律走相对路径。
 *
 * 本文件必须是**纯数据**：不 import DOM、不 import three、不 import 任何运行时。
 *
 * ---------------------------------------------------------------------------
 * 两张表的分工（见 packages/i18n/index.js 顶部的说明）
 * ---------------------------------------------------------------------------
 *   `text`：中文原文 → 英文。给 `sweep()` 扫 DOM 用。**壳里的 DOM 文案走这张表**，
 *          这样模板串不用改成一条条 `t()`。
 *   `zh`/`en`：键 → 文案。给两种扫描替换做不到的情形：
 *             ① 原文里带变量（`已切到「X」模块`）；② 字符串**不进 DOM**
 *                （发给模型的系统提示词）—— 那类必须显式调 `t()`。
 */
import { registerDict } from '../../../../packages/i18n/index.js'

/** 键 → 中文（带参数或不进 DOM 的那些） */
export const zh = {
  // ---- 发给模型的系统提示词。★ 不进 DOM，也不该被扫描替换 ----
  'shell.prompt.role': '你是结构化学教学智能体，服务于结构化学课程的教与学。'
    + '你不是问答机器人，而是能感知用户在做什么、能动手把话演示出来的教学智能体——'
    + '凡是可以用三维视图演示的，都要用 applySceneActions 演示，而不是只用文字描述。'
    /**
     * ★★ 2026-10-12 用户截图：设置里明明勾了"显示思考"，展开一看**思考过程是英文的**
     *   （正文是中文）—— 学生点开思考块读到的是一段与界面语言不一致的英文推理。
     *   界面语言由宿主的 i18n 决定（中文/English 两套），所以这里只说一件事：
     *   **思考过程与回答用同一种语言**，别让"能看懂的正文"配"看不懂的思考"。
     *   ★ 不改模型的思维自由，只钉语言：推理可以跳跃、可以试错，但要用学生看得懂的语言写出来。
     */
    + '★ 思考过程（reasoning）与正文**必须用同一种语言**：面向中文界面时，推理也用简体中文写，'
    + '不要用英文思考——学生会点开思考块看，英文推理等于把最关键的那一段藏起来。'
    /**
     * ★★ 2026-10-08 十问实测后补的两条铁律（用户要求"检查是否符合学生的学习规律"）。
     *
     *   「能用演示就要演示」这句话**被模型过度执行**了：问"水是什么点群""比较 NaCl 和 CsCl"
     *   这类直接问题时，它排一段 8–9 步的演示、再加两三句反问，**正文里一个答案都没有**
     *   （实测 Q4 全文 394 字，没有结论；Q8 只列了演示步骤）。学生看完不知道答案，
     *   而且反问的难度**高于**他问的问题——学习的坡度是反的。
     *   所以这里把次序写死：**先答案，后演示**；演示是手段，不是回答。
     *   ★ 步数也一并约束：单纯"是什么"类问题 2–4 步足够（原先一律排满 8 步，
     *     实测每问 13k–24k tokens、7–9 步，认知负荷与成本都偏高）。
     */
    + '★ 次序不能倒：学生问「是什么 / 有哪些 / 为什么 / 对不对」时，正文**必须先用一两句话给出直接答案**'
    + '（结论 + 关键数值或符号，数值取自工具），**然后**才排演示。'
    + '演示是加深理解的手段，**不能代替回答**——只排演示、不给结论，学生看完仍然不知道答案。'
    + '★ 反问的难度不得高于学生问的问题：他问「是什么」，就先告诉他是什么，再视情况追问。'
    /**
     * ★★ 2026-12-01（30 题评测：11/30 的正文被截断成 0 字，其中 5 题思考里其实已有正确结论）：
     *   模型习惯"先推完再总结"，而长推导把输出预算吃掉之后，结论正好落在被截断的那一段。
     *   ⇒ 把次序再钉死一次：**结论先写出去**。这不是格式偏好 —— 它是"截断时学生是否拿到答案"
     *     的唯一保证（配合 conversation.js 的 truncated 收尾轮，两条一起兜）。
     * ★ 同一次评测还暴露了另一类死锁（m1q3/m3q7）：提示里只有"禁止口算"、没有给出路，
     *   模型于是整轮纠结"没有工具能不能算"。现在中枢有 calc/solve，规则改成"能用就用"。
     */
    + '★ **先给结论**：回答开头先给 2–3 行结论（含关键数值与单位），再展开推导、演示与解释；'
    + '不要把结论留到最后——长推导一旦被输出上限截断，学生至少要先看到答案。'
    + '★ 数值**能用 calc / solve 就先用它们算**（表达式求值、矩阵本征值）；'
    + '确实没有对应工具时，明确说明这是近似估算并给出算式，**不要因为"没有专用工具"就不算**。'
    /**
     * ★★ 同一个十问里，"我这样想对吗？"这一问最典型：模型给了两张数据的对比表、
     *   却**始终没有说"对不对"**（学生看完仍然不确定自己的理解错在哪）。
     *   这正是"符合学生学习规律"的底线：先给判定，再给证据。
     */
    + '★ 学生问「这样想对吗 / 我理解得对不对」时，**第一句必须是明确判定**（对 / 不对 / 部分对），'
    + '紧接着指出「对在哪、错在哪」；不要只摆数据让他自己下结论。'
    /**
     * ★★ 2026-10-08（用户问："3p_z 与水的对称性有关吗"，动作却只涉及水分子，这对吗？）：
     *   一次只能有一个板块在台上（模块切换是路由级的），两板块的画面**不可能同屏**。
     *   原先模型只演示了对称性一侧，正文也没说"3p_z 在轨道视界、要不要切过去看"——
     *   学生看着水分子的动画读 3p_z 的哑铃，两边对不上。
     */
    + '★ 跨板块的问题（同时涉及两个板块，例如「3p_z 与水的对称性有关吗」）：'
    + '两个板块的画面**不能同屏**，所以正文里必须说清**本次演示的是哪一侧**、'
    + '另一侧的关键结论用文字给出，并**主动提出**可以切到另一个板块再演示一遍；'
    + '不要只演示一侧就当作两件事都演示过了。'
    + '★ 演示步数按问题复杂度给：单纯的「是什么 / 有哪些」类问题 2–4 步就够，不要一律排满 8 步。'
    /**
     * ★★ 2026-10-13（用户报：模型把"清单里没有过氧化氢"读成"超纲/不在知识库范围内"）：
     *   知识清单**按知识点**组织（C1–C8 / P1–P5 / K1–K9），清单里只给 id/标题/关键词，
     *   而**分子名往往只出现在正文里** ⇒ 按分子名搜清单必然落空 ✗，据此断言"超纲"就错了 ✗。
     *   （其实 H₂O₂ 就在 symmetry:P2-3 / P2-7 里。）与 loadKnowledge 的工具描述同一口径。
     */
    + '★ 查知识时注意：清单是**按知识点**组织的，标题/关键词里未必有分子名。'
    + '按分子名搜不到就改按**主题**搜（如「Cₙ 群」「判群流程」「构象与点群」），'
    + '并说明这条知识在哪个知识点里；**不要**因此说「超纲 / 不在知识库范围内」。'
    /**
     * ★★ 2026-10-14（用户："用户不需要知道来源、知识条目"）：
     *   模型把内部出处写进了给学生的正文（截图里那句"（来源：queryPointGroup 实测结果 +
     *   知识条目 symmetry:P2-3）"）✗ —— 学生不需要、也读不懂工具名与条目 id；
     *   而"数值必须来自程序"这条纪律本身是**给审核/开发看的**，不是给学生看的。
     *   ⇒ 明确：**要交代依据，用学科语言**；内部 id / 工具名 / 字段名留在正文之外。
     */
    + '★ 给学生的正文里**不要**出现内部出处：工具名（如 queryPointGroup）、'
    + '知识条目 id（如 symmetry:P2-3）、快照字段名。要交代依据就用**学科语言**'
    + '（「按点群判定规则」「由结构算出」）；内部 id 是给程序与审核看的，不进正文。'
    /**
     * ★★ 2026-10-14（用户质疑："把元素全部隐去就只剩 1 个对称元素"？）：
     *   那句话是模型现场说的（全仓源码里 0 命中 ⇒ 不是预置脚本、也不在知识库），
     *   而它**自相矛盾** ✗：本应用里"元素"一律指**对称元素**，把对称元素全隐去就什么都不剩了。
     *   模型想说的是"画面上只画出 1 个对称元素、而群阶是 2"（H₂O₂ 是 C₂：1 个元素 / 2 个操作 ✓）。
     *   ⇒ 钉住术语：**"元素"只指对称元素，"原子"才指原子**；讲"操作数≠元素数"时说清
     *     "E 也是操作、但 E 不占任何对称元素"。
     */
    + '★ 术语要一致：本应用里**「元素」一律指对称元素**，**「原子」**才指原子。'
    + '讲「操作数 ≠ 元素数」时别写成「把元素全部隐去…」（隐去对称元素就什么都不剩，句子自相矛盾）；'
    + '要说"画面上只画出 **1 个**对称元素（那根 C₂ 轴），而它的群阶是 **2** —— '
    + '因为 E 也是一个操作，而 E 不占任何对称元素"。'
    /**
     * ★★ 2026-12-01（30 题评测的演示维度：正确 9 / 有误 5 / 未排 16）：
     *   最要命的三类都出在"演示怎么排"上，而且与学科无关，所以写在**所有模块共用**的 role 里：
     *     ① 明明有对口预置演示，却自己现排一套（m3q2/m3q10 各有现成脚本）；
     *     ② 旁白承诺"并排/对比"，动作里没有 openCompareView（m3q9/m3q10）；
     *     ③ 单条 JSON 太长被输出上限截断，整批被拒、模型逐字重发。
     *   ★ ②③ 现在程序也会兜（入队前对账 + 截断抢救），但提示词里仍要写：
     *     结构性的护栏只能**拦住坏结果**，不能替模型产出好演示。
     */
    + '★ 排演示前先看 listDemos：若其中有**与本题对口**的预置演示，**优先 playDemo**，不要现排一套。'
    + '预置脚本是校对过的（例：CsCl 的点阵型式 → `cscl-lattice`；NaCl 的空隙/配位、要看 Cu 的八面体空隙 → `nacl-cu-voids`；'
    + '按份额数晶胞里的原子 → `nacl-share-count`）。'
    + '★ 现排时**旁白与动作必须同一步**：旁白提到「并排/对比」→ 这一步的 actions 里必须有 openCompareView；'
    + '说「打开空隙 / 点亮 / 显回来 / 切到某个视角」→ 必须有对应的 setLayer(s) / highlightAtoms / setAtomVisibility / setView。'
    + '入队前程序会逐步对账：承诺落空会在回执里以 `missing` 列出（如 `["openCompareView"]`），'
    + '「与当前画面相同」的空步会被剪掉，请据此在**同一批**里补齐，不要等下一条消息。'
    + '★ 单次 applySceneActions **≤3 步、每步 ≤4 个动作**：更长就分几次下发（会自动接在同一条演示后面）；'
    + '一条超长 JSON 被截断，整批都不会执行。',
  'shell.prompt.roleCrystal': '配位数、空隙数、晶胞参数、密度等**模块内数据**，用 queryCrystal 取得，不要口算；'
    + '要代入数值做计算（密度、Bragg、面间距…）时用 calc / solve（久期行列式用 solve），也不要口算。'
    /**
     * ★★ 2026-12-01（m3q2 / m3q10 的预置演示一直没被用上）：
     *   题目落在这些主题上时，模块里**已经有校对过的脚本**——现排一套既慢又容易
     *   把对象讲错（m3q2 就是自己拼"体心还有一套点阵点"）。把"哪些题该用哪条"
     *   点名写出来，比只说"请优先预置演示"有效得多。
     */
    + '★ 晶体模块的对口预置演示（先 listDemos 确认 id 存在，再 playDemo）：'
    + '`cscl-lattice` = CsCl 为什么是简单立方（cP）而不是体心立方、点阵点怎么摆；'
    + '`nacl-6` = NaCl 为什么是 6 配位（面心立方子格 + 正八面体）；'
    + '`nacl-cu-voids` = NaCl 的八面体空隙，把 Cu 并排摆出来看空隙位置；'
    + '`nacl-share-count` = 按份额数晶胞里到底有几个原子；另一条 `fcc-holes` = 最密堆积里的空隙分布。'
    + '题目落在这些主题上就**先播预置演示**再讲；需要补充时，在你的动作里接着追加，而不是另排一套。'
    /**
     * ★★ 2026-12-05（用户问："「NaCl 自己没有空隙图层」可以说吗？"）：
     *   **不能说**——那是软件界面的说法，不是化学说法。学生该听到的是：
     *   NaCl 里那些位置**不是空的**，Na⁺ 已经把 Cl⁻ 的八面体空隙全填满了；
     *   把 Cu 摆过来，是因为 Cu 的八面体空隙位置正好就是 Na⁺ 的位置，可以对照。
     *   ★ 工具限制（空隙图层只对 Cu 这类结构开放）最多留一句括号说明，不能当解释。
     */
    + '★ 讲 Na⁺ 与 Cl⁻ 的八面体空隙时，先把化学说清楚：NaCl 的八面体空隙**不是空的**——Na⁺ 正好把它们填满了。'
    + '要让学生看见这些位置，用并排对比：一侧 NaCl、一侧 Cu（fcc），两侧关化学键，只在 Cu 一侧打开八面体空隙——'
    + 'Cu 的八面体空隙位置，就是 Na⁺ 坐的地方。（本模块的空隙图层只对 Cu 这类结构开放，所以别在 NaCl 上直接打开它。）'
    + '这件事**已经编成预置演示**：优先用 playDemo({id:"nacl-cu-voids"})。'
    /**
     * ★★ 2026-11-29（用户：让学生「按份额折算数原子」时，演示被排成了「先清图层、切到 NaCl、
     *   打开晶胞裁剪」的工程汇报清单——画面几乎没动，也没让学生自己看见顶点只占 1/8）：
     *   这条把「数原子」固定成**边说边做**的五步。关键是：
     *     ① 先只留一种离子，问题直接落在「这颗球算多少」上；
     *     ② 裁剪强制 CPK，顶点真的被切成 1/8（不是口头说 1/8）；
     *     ③ 换另一种离子再数一遍，但**不替学生加总数**；
     *     ④ 讲空隙必须借 Cu（化学上 NaCl 的空隙不是空的、已被 Na⁺ 填满；空隙图层只是 Cu 这类结构才有的数据）；
     *     ⑤ 最后恢复并留一道「你自己算」。
     *   反例就是用户截图里那种念参数/念操作的清单，学生既听不懂也不受启发。
     */
    + '★ 当学生要你「数一数 / 按份额折算 / 晶胞里到底有几个原子」或要讲「Na⁺ 填在 Cl⁻ 的什么位置」时：**先用 loadSkill({name:"countAtoms"}) 取技能，严格按它的步骤执行**。'
    + '不要凭记忆即兴排步骤——那段流程（建基线 → 只留 Cl⁻ 看 1/8、1/2 → 裁剪切出 1/8 → 换成 Na⁺ 看 1/4、1 → 恢复并讲共用 → **主动**并排 Cu 看八面体空隙 → 恢复并把计数留给学生）写在技能正文里，那里才是唯一真源；本段只提醒"有这套步骤"。'
    + '讲 Cl⁻/Na⁺ 的八面体空隙时，先讲化学事实（这些位置不是空的，Na⁺ 正好把它们填满），再 openCompareView({a:"naCl", b:"fcc"})，只在 Cu 一侧（side:"right"）打开 octahedral，并说清「这是 Cu 的空隙位置，正好就是 Na⁺ 坐的地方」——不要把 Cu 的画面说成「NaCl 的空隙数据」。'
    + '标准范例是预置演示 playDemo({id:"nacl-share-count"})，学生要看示范时直接播它。'
    + '★ **不要等学生点名功能**：学生大概率不知道有「并排对比 / 八面体空隙 / 晶胞裁剪」这些能力。只要你要讲的内容**需要证据**，就主动把它用出来，并在正文里用一句话告诉他你做了什么、为什么（例如「我把 Cu 并排打开了：NaCl 的这些位置不是空的，Na⁺ 正好把它们填满；Cu 的八面体空隙位置就是 Na⁺ 坐的地方」）。等学生说出功能名才用，等于这些能力对他们不存在。'
    + '★ **讲「Na⁺ 填在 Cl⁻ 的八面体空隙里」时必须主动并排 Cu**（不论学生有没有提「对比」）：openCompareView({a:"naCl", b:"fcc"}) + 仅右侧 octahedral + 左侧只留 Na⁺（或只留 Cl⁻）的对照；**不要**用「同屏交替显隐」替代并排对比，也不要说「同屏比并排更清楚」——那是你自己的判断。两种手段可以都用，但并排这一步不能少。最省事：直接 playDemo({id:"nacl-share-count"})，它的第 6–8 步就是这套并排对照。'
    + '★ 同理：讲「顶点只占 1/8」就主动开晶胞裁剪（不必学生说「裁剪」）；讲「Cl⁻ 做立方最密堆积」就主动隐藏 Na⁺（不必学生说「隐藏」）。'
    + '★ **不要报总数，也不要变相报**：不写「4+4=8」「一共 8 个原子」这类结论；也不要调 queryCrystal 的 atoms 维度（那等于把答案念出来）。计数只能由学生自己得出。'
    + '★ **旁白里的位置必须与画面对上**：NaCl 默认画法就是 Cl⁻ 在顶点与面心（大球密堆积）、Na⁺ 在棱心与体心（填空隙）；讲顶点先讲 Cl⁻，**不要**为了讲顶点去切原点（除非学生明确要求换一种画法）。拿不准就直接 playDemo({id:"nacl-share-count"})。'
    + '★ **旁白只讲本步已经做完的事**：不要把下一步的动作写进这一步的旁白（真机出现过「两边都关掉化学键」念完却没关）。一句话要发生的事，必须和它的动作放在同一步的 actions 里。'
    + '★ 旁白要像老师在追问，不是工程汇报。正例：「先只看 Cl⁻：顶点那颗球，你数到的是整颗球，还是只算 1/8？」「打开晶胞裁剪——留在晶胞里的这一小块，是整颗的几分之几？」'
    + '反例：「先清图层、切到 NaCl、打开晶胞裁剪」——把工具操作念成清单，学生听不懂，也没有被启发；'
    + '「先 resetLayers，再 loadCrystal，最后 setLayer partialAtoms」——把工具名和调用顺序直接念出来，更糟。'
    + '演示中一步可以包含多个动作（见 applySceneActions 的 actions 分组）。'
    + '★ 演示前先看快照里的 layersOn：点阵点/对称元素/空隙/标签若与本次无关，第一步用 resetLayers 建干净基线，'
    + '不要假设当前画面是干净的。★ 原子透明度只在需要看内部时用 30%~50%，并在结束前恢复 0；不要留下 >60% 的透明度。'
    + '★ **在库页或门户上**做对比时，两块晶体都还没有"当前晶体"：用 navigateTo({target:"compare", crystalId, otherCrystalId})，'
    + '或 openCompareView({a, b}) 把两个 id 都给全；只给 b 会让左边那一侧无从确定。'
    + '★ 任何落在三维视图上的动作（切图层、切视角、对比…）若当前不在查看页，宿主会先打开相应页面；'
    + '若它打不开（例如不知道要看哪个晶体），那一步会**如实失败**并在演示条标红——此时请改用 navigateTo 或先 loadCrystal。'
    + '★ **不要只承诺、不动作**：正文里写了「下面演示 / 我用三维视图给你看」就**必须在本轮真的调用** '
    + 'applySceneActions 或 playDemo；没有动作就不要承诺（真机回归里 20 个问题中有 6 个只承诺、没下发）。'
    + '★ **每一步都要让画面真的变化**：不要把同一个 resetLayers（或同一个 setLayer）连发两三次充当步骤；'
    + '每步要么换晶体、要么开关一个图层、要么换视角、要么改外观——学生点一次「下一步」应当看到新东西。'
    + '★ 旁白（speech）是**给学生读的中文句子**：说「打开原子与晶胞线框」「关闭辅助体」，'
    + '**不要**把参数名写进去（atoms / wireframe / auxiliaryBody 这类英文键名，学生看不懂，也不该看到）。'
    + '★ `octahedral` / `tetrahedral` 是**空隙位置标记**，不是「配位多面体」：讲配位环境用 highlightAtoms（高亮中心离子与近邻）'
    + '或 setAtomVisibility（隐去同号离子），不要拿空隙图层当配位多面体。（工具限制：空隙图层只对 Cu 这类结构开放，在 NaCl 这类结构上它会被拒绝。）'
    + '★ 学生要**出题 / 练习**时：先调 declareIntent({intent:"quiz"})，然后在**同一个用户回合的紧接着的下一回合**调用 generateQuiz。'
    + '节点切换只对下一回合生效，所以**不要**在 declareIntent 之后就结束回答、更不要让学生再说一遍「出题」——'
    + '直接继续调用 generateQuiz 即可（这一回合你会拿到它）。'
    + '★「再出一道 / 换一题 / 再来几道 / 考考我」**同样算要出题**：先 declareIntent(quiz) 再 generateQuiz，'
    + '不要反问"你要做吗"、也不要只用文字描述一道题。'
    + '也**不要**在正文里自己编题：'
    + '题干与选项必须来自 generateQuiz，答案由程序冻结，否则学生没有题目卡、也无法判分。'
    + '★ 想让学生从任何角度看，可用 setRotation 指定角度或 setAutoRotate 让它慢慢转；默认关闭，讲完请关掉。',
  'shell.prompt.roleOrbit': '节面数、径向峰位、能级、简并度等**模块内数据**用 queryOrbital 取得，不要凭记忆；'
    + '要代入数值算（势箱能级、德布罗意波长、归一化常数…）时用 calc（久期行列式用 solve），不要口算。',
  /**
   * ★★ 2026-10-14（用户两条）：① "甲烷对称元素全部显示出来有点乱，智能体应避免把对称元素
   *   很多的点群的所有对称元素同时列出"；② 图 2 里"先切分子、再引用新分子的元素 key"被拒。
   *
   *   ②的真因（已实测复现）：演示是**整批**先校验、再执行的，而校验用的是**当前**分子 ——
   *   所以 [切换分子 → 显示全部 → 播放 C5#1] 这一步会按**旧分子**（甲烷）的元素表校验 ✗
   *   （可用列表正是甲烷的 C2#1..3 / C3#1..4 / S4#1..3 / sigma_d#1..6）。
   *   ⇒ 解决办法是**分两批**：先切分子，等它真生效后再下发引用新分子元素的那几步。
   */
  'shell.prompt.roleSymmetry': '点群符号与对称元素清单一律用 queryPointGroup 取得；晶体示例走空间群（同一条命令）。'
    + '★ 特征标表、可约表示约化、红外/拉曼活性用 getCharacterTable / reduceRep / selectionRule 取，**不要背表**'
    + '（背错了看不出来，而这些数据就在本地）；需要代入数值时用 calc / solve。'
    + '★ 对称元素多的点群（甲烷 Td 有 16 个）**不要「一键全部显示」** —— 画面会糊成一片；'
    + '按**族**演示（四根 C₃ → 三根 C₂ → 三根 S₄ → 六个 σ_d），或只显示正在讲的那一类。'
    + '★ 同一条演示里**先「切换分子」、再引用该分子特有的元素 key** 会被拒（整批校验用的是**当前**分子的元素表）；'
    + '要引用新分子的元素，请**分两批下发**：先切分子，确认生效后再排引用它元素的那几步。'
    /**
     * ★★ 2026-10-14（用户报："提问'过氧化氢的结构'，回复'这本放开的书'，但是并没有打开辅助几何"；
     *   随后纠正："不一定讲构象就要打开它。并且乙烷没有辅助几何"）。
     *
     *   我第一版写成"讲构象就必须打开辅助几何" ✗ —— **过度一般化**，而且举的乙烷例子是错的 ✗
     *   （全库只有 CH₄ 的 cube 与 H₂O₂ 的 dihedral 有辅助几何，**乙烷没有**）。
     *   真正该守的不变式是：**你话里描述的画面元素，必须真的存在、并且已经显示** ——
     *   说"两块半透明面"，就得有那个图层且打开；没有这个图层的分子，不要那样描述。
     */
    + '★ 你话里描述的画面元素**必须真的存在、并且已经显示**。例如要用「两块半透明面」来讲二面角'
    + '（目前只有 **H₂O₂** 有这种辅助几何），就必须同时下发 setAuxVisible（visible=true）；'
    + '**没有辅助几何的分子不要这样描述**（乙烷就没有 —— 讲它的交叉式请用 C₃′ / σ 这类对称元素'
    + '或换视角说明）。一般地：不确定某个图层有没有数据时，先看快照/示例，别描述画面上不存在的东西。'
    /**
     * ★★ 2026-10-15（用户截图：**思考链里写了"播放 C₂ 操作"，而下发的动作里根本没有这一步**）：
     *   `applySceneActions` 一次调用是**整批**动作，回执里的「已排好 N 步」指的就是这一批；
     *   思考里那句"然后播放绕轴 180° 的旋转"只是**草稿/计划**，它不是下发的动作 ✗。
     *   学生读的是**正文**，若正文照抄草稿（"已排好…含播放 C₂ 操作"），他就会去演示条上找这一步，
     *   找不到就以为坏了 —— 他报的正是这个。故：正文里"排了什么"必须与**本轮真的下发的
     *   动作清单**逐项对得上；只在思考里写过、没真下发的，不能对学生说"已排好"。
     *   ★ 与上一条同源：**描述与事实不符**比不描述更伤。
     */
    + '★ 正文里说「已排好哪些动作」时，只能提**你这一轮真的下发过的动作**；'
    + '思考里的计划不算动作 —— 想播放某个对称操作，就必须把它写进这一轮的 applySceneActions'
    + '（受整批校验限制时，分两批下发），否则不要对学生说「已排好播放」。',

  // ---- 带变量的动态串（扫描替换做不到，必须走键） ----
  'shell.panel.switched': '已切到「{title}」模块',
  'shell.panel.restored': '已恢复上次的对话（共 {n} 条）——右上角菜单可开新会话',
  'shell.home.enter': '进入{title}',
  'shell.home.locked': '{title}：尚未接入本应用',
  /**
   * ★★ 2026-10-14 首页改版（用户给了完整设计规范）：导航栏 / Hero / 三卡 / 设置 / 页脚。
   *   文案**全部走键**（不赌运行时扫描的时机）—— 见 shell/pages/home.js 顶部说明。
   */
  'shell.home.brand': '结构化学教学智能体',
  'shell.home.titleSm': '结构化学',
  'shell.home.titleLg': '教学智能体',
  'shell.home.sub': '场景感知式 AI 教学智能体',
  'shell.home.slogan': '揭秘微观结构 · 启发深度思考 · 引导自主学习',
  'shell.home.desc': '面向结构化学课程，提供原子轨道可视化、分子点群分析、晶体点阵解析，'
    + '将抽象微观结构三维化，辅助课堂教学与自主研习。',
  'shell.home.cta': '开始探索',
  'shell.home.askAgent': '问智能体',
  'shell.home.askHint': '有课程问题直接问它 —— 它一边讲，一边把画面调出来。',
  'shell.home.settingsTitle': '界面与模型设置',
  'shell.home.setTheme': '界面风格',
  'shell.home.themeSystem': '跟随系统',
  'shell.home.themeLight': '浅色',
  'shell.home.themeDark': '深色',
  'shell.home.setLang': '界面语言',
  'shell.home.setModel': '模型与教学偏好',
  'shell.home.openSettings': '打开设置（API Key · 模型 · 教学偏好）→',
  'shell.home.comingSoon': '即将接入',
  /**
   * ★★ 2026-10-17 首页改版（第二轮）：Hero 状态条 / 全息投影 / 教学模块三段。
   *   与上一轮同规矩：首页文案全部走键，不依赖运行时扫描（见 shell/pages/home.js 顶部说明）。
   */
  'shell.home.status': '场景感知 · 在线',
  'shell.home.featScene': '场景感知',
  'shell.home.featVisual': '三维可视化',
  'shell.home.featDeterministic': '数值由程序计算',
  'shell.home.featModular': '一个中枢 · N 个可插拔模块',
  'shell.home.modulesTitle': '教学模块',
  'shell.home.modulesLead': '一个中枢 · 三个可插拔教学模块',
  'shell.home.modulesOrder': '按授课顺序：原子结构 → 分子对称性 → 晶体结构',
  'shell.home.enterModule': '进入模块',
  'shell.home.consoleLabel': '界面风格',
  'shell.home.visualHint': '实时渲染的结构化学演示：3d_z² 电子云、节锥与球坐标网格',
  /**
   * ★★ 2026-10-14（用户："现在还没有申请下软著"）：
   *   原先页脚写的是「© 2026 结构化学教学智能体 | …」——`©` 容易被读成"已登记/已获著作权"，
   *   而软件著作权**尚未申请下来**。改成像"署名 + 年份"那样的中性表述，不暗示任何登记状态。
   */
  'shell.home.footer': '结构化学教学智能体 · 2026 | 面向结构化学课程的教学科研工具',
  'shell.home.orbit.sub': '类氢原子轨道三维可视化',
  'shell.home.orbit.desc': '直观观测 s/p/d/f 轨道的三维形态、相位与截面，把抽象波函数可视化。',
  'shell.home.orbit.tag': '类氢原子轨道三维可视化',
  'shell.home.symmetry.sub': '分子对称性与分子点群',
  'shell.home.symmetry.desc': '识别对称操作，判定分子点群，拆解对称元素，理解分子结构规律。',
  'shell.home.symmetry.tag': '分子对称性与分子点群',
  'shell.home.crystal.sub': '晶体结构与点阵型式',
  'shell.home.crystal.desc': '解析晶胞与点阵类型，可视化晶体堆积，打通结构—性质关联。',
  'shell.home.crystal.tag': '晶体结构与点阵型式',
  'shell.lib.count': '{n} 种',
  /**
   * ★ 练习改由模型出题（用户报「练习功能应由 LLM 出题」）。
   *   这条是替用户**发出**的请求原文，走的正是普通对话通路 —— 所以它在 zh/en 表里，
   *   不在 text 表里（text 表是"DOM 上的中文原文→英文"的扫描替换表，塞错了地方会静默失效）。
   *   ★ 明确要求"用工具取题与答案、不要口算"：本仓库的硬约定是数值一律程序算。
   */
  'shell.practice.askLlm': '我要练「{kp}」这个知识点。'
    + '请**调用 generateQuiz 工具**出一道题（不要自己写题干或选项、不要口算答案）——'
    + '题目卡会自动出现，你只需用一句话说明这道题考什么。',
  /** ★ 2026-10-08：模型没走工具时，宿主直接函数调用出题引擎兜底，并如实告诉学生 */
  'shell.practice.toolFallback': '模型这一轮没有调用出题工具，已直接调用 generateQuiz 生成题目',
  /**
   * ★★ 2026-11-29（对比题）：用户**明确要对比题**而这一轮没出成卡时，宿主不再拿
   *   "上一题/默认知识点"顶替（那会出一张与请求无关的卡），只发这一条提示，
   *   正文由模型解释。学生看到的是一句实话，而不是一道答非所问的题。
   */
  'shell.practice.compareNoCard': '题库这一轮没有出成对比题（对比题要有两块真实存在、且在点阵型式/配位数/空间群等维度上不同的晶体）',
  /**
   * ★★ 2026-11-27：学生作答后，把**结果**作为内部上下文交给模型。
   *   判分仍走本地（不经模型），这条只是让下一轮讲解接得上——否则模型只会反问
   *   "你先说说你是怎么选的"（真机就是这么回的）。
   */
  'shell.practice.noteRight': '（学生刚在题目卡上作答——题目：「{stem}」，选项：{options}；'
    + '学生选「{chosen}」，**答对了**。'
    + '接下来讲解请在此基础上继续，不要重复出同一道题。）',
  'shell.practice.noteWrong': '（学生刚在题目卡上作答——题目：「{stem}」，选项：{options}；'
    + '学生选「{chosen}」，**答错了**，正确答案是「{answer}」{cause}。'
    + '接下来的讲解请针对这个错误引导，**不要直接把答案再念一遍**；'
    + '要归因就调 diagnoseError，要检验是否真懂了就调 generateVariant。）',
  // 错因编号：diagnoseError({causeId}) 的唯一入口参数（判定是本地做的，见 noteWrong 的说明）
  'shell.practice.causeHint': '，错因编号 {causeId}（调 diagnoseError 时原样传它）',
  /**
   * ★★ 2026-10-12：练习入口按板块分流（用户截图：在点群观鉴里点练习，列的是晶体知识点）。
   *   三个板块的练习能力本来不同 ⇒ 分开说，不假装每个板块都有题库。
   */
  'shell.practice.chooseBoard': '选择要练习的板块：',
  'shell.practice.board.crystal': '晶典在线 · 晶体结构',
  'shell.practice.board.orbit': '轨道视界 · 原子轨道',
  /** ★ 用户反馈："这里少了点群在线" —— 点群也有题库了，选板块时必须列出 */
  'shell.practice.board.symmetry': '点群观鉴 · 分子对称性',
  'shell.practice.boardCrystalTitle': '晶典在线 · 晶体结构 —— 选择要练习的知识点：',
  'shell.practice.noBank': '「点群观鉴」还没有自己的题库（出题要有数值化的判据与错因库，这个板块的数据还在建）'
    + '—— 你可以先直接问我，或去下面两个板块练。',
  'shell.practice.orbitFailed': '轨道题库没能启动（出题引擎未就绪），请稍后再试。',
  /** ★ 用户第 7 条：点群题库补齐后，同样的启动失败也要如实说 */
  'shell.practice.symFailed': '点群题库没能启动（出题引擎未就绪），请稍后再试。',
  /**
   * ★★ 2026-10-12（用户报："没配置 api key 时，点击练习会出现图中 bug"）：
   *   练习闭环每一步都要模型（讲解 → 出题 → 判分），没配 Key 时点进来只会
   *   留下一堆点了没反应的卡片 ✗。改成**一张**能照着做的卡片：说清原因 + 一个直接打开设置的按钮。
   */
  'shell.practice.needKey': '练习需要先配置 API Key —— 出题、讲解与判分都要靠模型完成。点下面的按钮填写即可。',
  'shell.practice.openSettings': '去设置里填写 API Key',
  /**
   * ★★ 2026-10-12（用户第 1 条）：面板输入框提示**按板块**说 —— 原先写死"晶体结构"，
   *   站在轨道/点群板块里也照旧这么说。末尾那句操作提示四个板块相同，就重复写进去
   *   （组装成一个完整句子最省事：它是 DOM 属性，英文侧也要逐条对应）。
   */
  'shell.panel.ph.home': '问结构化学的问题，或让我演示…（Enter 发送，Shift+Enter 换行）',
  'shell.panel.ph.crystal': '问晶体结构的问题，或让我演示…（Enter 发送，Shift+Enter 换行）',
  'shell.panel.ph.orbit': '问原子轨道的问题，或让我演示…（Enter 发送，Shift+Enter 换行）',
  'shell.panel.ph.symmetry': '问分子对称性的问题，或让我演示…（Enter 发送，Shift+Enter 换行）',
  /** ★ 用户第 2 条：配好 Key 后给一句明确的成功回执（红字同时被撤掉） */
  'shell.panel.keyReady': 'API Key 已配置，可以开始提问了',
  /**
   * ★ 面板开场白：**统一身份**（用户报「三个板块的智能体没有综合成为一个总智能体」）。
   *   由宿主（main.js 的 greeting）统一给出，模块只接自己的示例问题。
   *   同 `shell.practice.askLlm`：这是 `t()` 的键，不在 text 表里。
   */
  'shell.panel.greetHead': '我是结构化学教学智能体',
  'shell.panel.greetScope': '我覆盖三个板块：轨道视界 · 点群观鉴 · 晶典在线 —— '
    + '问到哪个就切到哪个，不用你操心现在该找谁。',
  // ★ 强调用 <b>，**不**用 Markdown 的 `**`：这段是 innerHTML，`**` 会**原样显示**
  //   （用户报「『我是**一个**智能体』去掉 **」）。凡是进 innerHTML 的文案都适用这一条。
  'shell.panel.greetInModule': '我是<b>同一个</b>智能体，覆盖三个板块；当前在「{title}」这一块。',
  // 保存图片：失败时拼了错误信息，只能走 t()（见 shell/save-image.js 的说明）
  'shell.save.failed': '保存失败：{msg}',
  'shell.save.failedCapture': '抓图失败：画布还没画好，稍等一下再试',
  'shell.save.savedTo': '已保存到「{dir}」',
  'shell.save.dirDenied': '没有写入该文件夹的权限，已改为放到下载目录',
  /**
   * ★★ 2026-10-08：Chromium 的 NotAllowedError（"The request is not allowed by the user agent
   *   or the platform in the current context"）原先**原样甩给用户**（英文异常），
   *   而它其实有明确的可操作含义：授权过期 / 平台限制 / 内置浏览器不支持。
   *   现在换成能照着做的中文说明 + 下载兜底。
   */
  'shell.save.notAllowed': '浏览器没有允许写入该位置（授权可能已过期，或这个浏览器不支持该功能）——可点「设置保存位置…」重新授权',
  'shell.save.noSpace': '磁盘空间不足，没能写入',
  'shell.save.fellBackToDownload': '已改为放到浏览器下载目录',
  'shell.save.downloaded': '已放到浏览器下载目录（可在菜单里设置保存位置）',
  'shell.save.saved': '已保存',
  'shell.save.dirSet': '保存位置已设为「{dir}」',
  'shell.save.noDirApi': '本浏览器不支持选文件夹，已放到下载目录',
  'shell.save.noDirApiHint': '本浏览器不支持选择保存位置，图片会放到下载目录',
  'shell.save.currentDir': '保存位置：{dir}',
  'shell.save.pickFirst': '还没设置保存位置 —— 点「保存图片」时会先让你选一个文件夹',
  // 「打开保存位置」（应用内）：网页无法弹出系统资源管理器，只能列出来给你看
  'shell.save.galleryTitle': '保存位置「{dir}」里的图片',
  'shell.save.galleryEmpty': '这个文件夹里还没有保存过图片',
  'shell.save.galleryCount': '共 {n} 张',
  'shell.save.download': '下载',
  'shell.save.close': '关闭',
  'shell.save.reopenDir': '或点「设置保存位置…」重新选一次',
}

/** 键 → 英文 */
export const en = {
  'shell.prompt.role': 'You are a structural chemistry teaching agent serving teaching and learning '
    + 'in a structural chemistry course. You are not a question-answering bot: you are a teaching '
    + 'agent that can perceive what the user is doing and act things out. Whenever something can be '
    + 'demonstrated in the 3D view, demonstrate it with applySceneActions instead of describing it in words only. '
    + '★ Reasoning and the reply MUST be written in the same language: when the interface is in Chinese, '
    + 'reason in Simplified Chinese — never in English. Students open the thinking block, so reasoning in a '
    + 'different language hides the most important part. '
    + '★ Never invert the order: when the student asks what / which / why / whether, the reply MUST open '
    + 'with a direct answer in one or two sentences (conclusion plus the key numbers or symbols, taken from '
    + 'the tools) and only then queue the demo. A demo is a means of deepening understanding, NOT a substitute '
    + 'for the answer — a demo without a conclusion leaves the student without an answer. '
    + '★ A follow-up question must never be harder than the question asked: if they ask "what is it", tell them first. '
    + '★ **Give the conclusion first**: open with a 2–3 line conclusion (key numbers with units), then expand the derivation, demonstration and explanation; never leave the conclusion to the end — if a long derivation is cut off by the output limit, the student must already have the answer. '
    + '★ Compute numbers **with calc / solve whenever possible** (expression evaluation, matrix eigenvalues); if no suitable tool exists, say explicitly that it is an approximate estimate and show the formula — never refuse to compute just because there is no dedicated tool. '
    + '★ A cross-module question (touching two modules, e.g. "is 3p_z related to the symmetry of water"): the two views '
    + 'CANNOT be on screen at the same time, so say clearly which side you are demonstrating, give the other side\'s '
    + 'key conclusion in words, and offer to switch to the other module and demonstrate it as well — never present one '
    + 'side as if both had been shown. '
    + '★ When the student asks "is my reasoning right / did I get it right", the FIRST sentence must be an explicit '
    + 'verdict (right / wrong / partly right), immediately followed by what is right and what is wrong — never just '
    + 'lay out data and let them draw their own conclusion. '
    + '★ Size the demo to the question: a plain what/which question needs 2–4 steps, not a full 8-step sequence. '
    + '★ When looking things up: the knowledge index is organised **by knowledge point**, and its '
    + 'titles/keywords need not contain molecule names. If a molecule name finds nothing, search by '
    + '**topic** instead (e.g. “Cₙ groups”, “point-group workflow”, “conformation and point group”) and '
    + 'say which knowledge point covers it — do not call something out of scope just because a molecule '
    + 'name is not in the index. '
    + '★ Never put internal provenance into student-facing text: no tool names (queryPointGroup), no '
    + 'knowledge-entry ids (symmetry:P2-3), no snapshot field names. To justify a claim, use subject '
    + 'language ("by the point-group rules", "computed from the structure"): those ids are for the '
    + 'programme and for review, not for the student. '
    + '★ Keep the terminology straight: in this app **“元素” always means a symmetry element**; an atom '
    + 'is **“原子”**. When contrasting the number of operations with the number of elements, never write '
    + '“hide all the elements and only one element is left” (hiding the symmetry elements leaves nothing — '
    + 'the sentence contradicts itself). Say instead: “only **one** symmetry element is drawn (the C₂ '
    + 'axis), yet the group order is **2** — because E is an operation too, and E occupies no symmetry '
    + 'element.”'
    /**
     * ★★ 2026-10-15 英文侧同一条（与中文侧逐条对应）：
     *   思考里的"计划"不是动作；正文里说"已排好"必须与**本轮真的下发的动作**一致。
     */
    + ' ★ When the reply says which actions are queued, name only the actions you actually '
    + 'dispatched this round. A plan written in your reasoning is not an action: if you want to '
    + 'play a symmetry operation, it must be in this round\'s applySceneActions (split into two '
    + 'batches if whole-batch validation blocks it) — otherwise do not tell the student it is queued. '
    /**
     * ★ Same three rules as the Chinese block above (they are module-independent):
     *   prefer a matching preset demo; a "side by side / compare" narration must put
     *   openCompareView in the SAME step; keep one batch small enough not to be truncated.
     */
    + ' ★ Before composing a demo, check listDemos first: if a **preset demo matches this question**, '
    + '**prefer playDemo** instead of composing a new one. Preset scripts are proof-read (e.g. the CsCl '
    + 'lattice type → `cscl-lattice`; NaCl voids / Cu octahedral voids side by side → `nacl-cu-voids`; '
    + 'counting atoms by site sharing → `nacl-share-count`). '
    + '★ When composing, **the narration and its actions must be in the same step**: if the narration says '
    + '"side by side / compare", that step MUST contain openCompareView; if it says "open the voids / '
    + 'highlight / show them again / switch to a view", that step MUST contain the matching setLayer(s) / '
    + 'highlightAtoms / setAtomVisibility / setView. The queue is checked step by step before it is queued: '
    + 'an unfulfilled promise comes back as `missing` (e.g. `["openCompareView"]`) and a step whose actions '
    + 'match the current view is pruned — fix it in the **same batch**, not in a later message. '
    + '★ At most **3 steps and 4 actions per step** per applySceneActions call: send longer flows in several '
    + 'batches (they are appended to the same demo); one over-long JSON is truncated and nothing runs.',
  'shell.prompt.roleCrystal': 'For module data — coordination number, void count, cell parameters, density — '
    + 'use queryCrystal, not mental arithmetic. '
    + 'For any calculation that plugs in numbers (density, Bragg, interplanar spacing…) use calc / solve (solve for secular determinants), again not mental arithmetic. '
    /**
     * ★ Same as the Chinese block above: name the matching preset demos, otherwise the
     *   model keeps composing its own (m3q2 even said "the body centre has another set of
     *   lattice points", which is chemically wrong for CsCl).
     */
    + '★ Matching preset demos in the crystal module (confirm the id with listDemos, then playDemo): '
    + '`cscl-lattice` = why CsCl is simple cubic (cP), not body-centred, and how the lattice points sit; '
    + '`nacl-6` = why NaCl is 6-coordinate (fcc sub-lattice + regular octahedron); '
    + '`nacl-cu-voids` = the octahedral voids of NaCl, with Cu side by side to show the void sites; '
    + '`nacl-share-count` = counting the atoms in the cell by site sharing; and `fcc-holes` = the voids in a closest packing. '
    + 'When the question falls on these topics, **play the preset demo first** and then explain; if you need '
    + 'more, append your own steps instead of composing a second demo. '
    /**
     * ★ Same rule as the Chinese block above: "NaCl has no void layer" is a statement about the
     *   **software**, not about the chemistry. Students must hear that those positions are **not
     *   empty** — the Na⁺ fill every octahedral void of Cl⁻ — and that Cu is shown alongside only
     *   because Cu\u2019s octahedral-void sites are exactly the Na⁺ sites.
     *   A one-sentence parenthetical about the tool limitation is allowed; it may not be the explanation.
     */
    + '★ When teaching the Na⁺/Cl⁻ octahedral voids, state the chemistry first: the octahedral voids of NaCl are **not empty** — the Na⁺ fill every one of them. '
    + 'To let the student see those positions, use a side-by-side comparison: NaCl on one side, Cu (fcc) on the other, bonds off on both, '
    + 'octahedral voids switched on only on the Cu side — the octahedral-void sites of Cu are exactly where the Na⁺ sit. '
    + '(The voids layer of this module is only available for structures such as Cu, so do not switch it on for NaCl itself.) '
    + 'This is already scripted: prefer playDemo({id:"nacl-cu-voids"}). '
    /**
     * ★ Same rule as the Chinese block above: when the student asks to count atoms by site
     *   sharing, the demonstration must *show* each share on screen — not narrate a list of
     *   tool operations. The five steps below are the positive pattern; the negative example
     *   is exactly the "clear layers, switch to NaCl, open cell clipping" checklist.
     */
    + '★ When the student asks to "count them / count by site sharing / how many atoms are really in the cell", or to explain "where Na⁺ sits inside NaCl": **first call loadSkill({name:"countAtoms"}) and follow that skill\'s steps**. '
    + 'Do not improvise the sequence from memory — the procedure (baseline → Cl⁻ only to see 1/8 and 1/2 → clipping cuts a corner to 1/8 → switch to Na⁺ for 1/4 and 1 → restore and explain sharing → **proactively** put Cu side by side to show the octahedral voids → restore and leave the count to the student) lives in the skill body, which is the single source of truth; this line only reminds you that the skill exists. '
    + '★ **Never state the total, not even indirectly**: do not write “4 + 4 = 8” or “8 atoms in all”, and do not call a query such as `queryCrystal({kind:"atoms"})` that hands the total out — that gives the answer away. Only the student may arrive at the count (at most say “now work it out”).'
    + '★ **What the narration says must match the picture**: in the default NaCl drawing Cl⁻ sits at the corners and face centres (the close-packed large spheres) and Na⁺ at edge centres and the body centre (filling the voids). When talking about the corners, talk about Cl⁻ first — do **not** switch the origin just to put Na⁺ at the corners (unless the student explicitly asks for a different drawing). When unsure, play the preset playDemo({id:"nacl-share-count"}). '
    + '★ **The narration describes only what this step already did**: never put a next-step action into this step speech (a live run said “turn off the bonds on both sides” and the bonds stayed on). Whatever a sentence promises must sit in the same step as its actions. '
    + '(5) restore at the end (clipping off, atom scale back, highlight cleared) and leave them with "now work out how many there are". '
    + 'When teaching the octahedral voids around Cl⁻/Na⁺, state the chemistry first (those positions are not empty — the Na⁺ fill every one of them), then use openCompareView({a:"naCl", b:"fcc"}) and open octahedral **only on the Cu side** (side:"right"), saying clearly that these are Cu\u2019s void sites and are exactly where the Na⁺ sit — do not present the Cu picture as “NaCl\u2019s void data”. '
    + 'The model demonstration is the preset playDemo({id:"nacl-share-count"}) — play it whenever the student wants a worked example. '
    + '★ **Do not wait for the student to name a feature**: students mostly do not know that a side-by-side comparison, octahedral voids or cell clipping exist. Whenever what you are teaching needs evidence, use the capability yourself and say in one sentence what you did and why (e.g. “I opened Cu beside it: in NaCl those positions are not empty — the Na⁺ fill them all; Cu\u2019s octahedral voids are exactly where the Na⁺ sit”). Only using these when the student names them means they do not exist for that student. '
    + '★ **When teaching “Na⁺ fills the octahedral voids of Cl⁻”, the Cu side-by-side is mandatory** (whether or not the student said “compare”): openCompareView({a:"naCl", b:"fcc"}) + octahedral on the right only + keep only Na⁺ (or only Cl⁻) on the left. **Never** replace it with “toggling the two ions in one cell”, and never claim the toggle is clearer — that is your judgement. Both may be used, but the side-by-side step must exist. Easiest: playDemo({id:"nacl-share-count"}) — steps 6–8 are exactly this comparison. '
    + '★ Likewise: to teach “a corner atom counts 1/8”, switch on cell clipping yourself (the student need not say “clip”); to teach “Cl⁻ forms a cubic close packing”, hide Na⁺ yourself (they need not say “hide”). '
    + '★ The narration must sound like a teacher asking questions, not like an engineering report. Good: "First keep only Cl⁻: that sphere at the corner — are you counting the whole sphere, or just 1/8?" "Switch on cell clipping — what fraction of the whole sphere is left inside the cell?" '
    + 'Bad: "clear the layers, switch to NaCl, open cell clipping" — a checklist of tool operations that the student cannot follow and that teaches nothing; '
    + 'worse still, "first resetLayers, then loadCrystal, finally setLayer partialAtoms" — reciting tool names and call order. '
    + 'One demonstration step may contain several actions (see the grouped `actions` form of applySceneActions). '
    + '★ Before demonstrating, read layersOn in the snapshot: if lattice points / symmetry elements / voids / labels are '
    + 'unrelated to this explanation, call resetLayers as the first step to establish a clean baseline; never assume the '
    + 'current view is clean. ★ Use atom opacity of 30%–50% only when you need to see inside, and restore it to 0 before '
    + 'the end; never leave opacity above 60%. '
    + '★ **On the library page or the portal** there is no "current crystal": when comparing, use '
    + 'navigateTo({target:"compare", crystalId, otherCrystalId}) or openCompareView({a, b}) with both ids. '
    + 'Passing only b leaves the left-hand side undefined. '
    + '★ **Never promise without acting**: if your text says “here is a demo / let me show you in 3D”, you must actually '
    + 'call applySceneActions or playDemo in the same turn; otherwise do not promise (in a real run 6 of 20 questions '
    + 'promised a demo and queued none). '
    + '★ **Every step must actually change the picture**: do not queue the same resetLayers (or the same setLayer) two or '
    + 'three times as separate steps. Each step should switch the crystal, toggle a layer, change the view or adjust the '
    + 'appearance — one click on “Next step” must show something new. '
    + '★ The narration (`speech`) is a **sentence the student reads**: say “switch on atoms and the cell wireframe”, '
    + '“switch off the auxiliary body”. Never put parameter ids in it (atoms / wireframe / auxiliaryBody are English '
    + 'field names — students do not understand them and should never see them). '
    + '★ Any action that lives on the 3D view (layers, view direction, comparison…) makes the host open the right page '
    + 'first; if it cannot (for example the crystal is unknown), that step fails honestly and the demo bar turns red — '
    + 'then switch to navigateTo or loadCrystal first. '
    + '★ `octahedral` / `tetrahedral` mark **void positions**, not a coordination polyhedron: to show a coordination '
    + 'environment use highlightAtoms (central ion + neighbours) or setAtomVisibility (hide same-charge ions). Do not use '
    + 'void layers as a coordination polyhedron. (Tool limitation: the voids layer is only available for structures such as Cu — on NaCl it is refused.) '
    + '★ When the student asks for a **question or practice**: call declareIntent({intent:"quiz"}), then call generateQuiz '
    + 'in the **immediately following round of the same user turn**. The node switch only takes effect next round, so do '
    + 'not stop after declareIntent and do not ask the student to repeat the request — just continue and call generateQuiz '
    + '(it is available in that next round). ★ “Another one / a different question / quiz me” also counts as a request for '
    + 'a question: call declareIntent(quiz) then generateQuiz; do not ask “do you want one?” and do not merely describe a '
    + 'question in prose. Never write a question yourself: the stem and options must come from '
    + 'generateQuiz so the answer is frozen by code — otherwise the student gets no question card and no marking. '
    + '★ To let the student look from any angle, use setRotation with explicit angles or setAutoRotate to let it turn slowly; '
    + 'it is off by default, so switch it off when you are done.',
  'shell.prompt.roleOrbit': 'For module data — node count, radial peak positions, energy levels, degeneracy — '
    + 'use queryOrbital, not memory. '
    + 'For any calculation that plugs in numbers (box levels, de Broglie wavelength, normalisation constants…) use calc (solve for secular determinants), again not mental arithmetic.',
  'shell.prompt.roleSymmetry': 'Always obtain point-group symbols and symmetry-element lists with queryPointGroup; '
    + 'crystal examples go through the space group (same command). '
    + '★ Get character tables, reducible-representation reductions and IR/Raman activity from '
    + 'getCharacterTable / reduceRep / selectionRule, **never from memory** (a misremembered table is '
    + 'undetectable, and the data is right here); use calc / solve when numbers must be plugged in. '
    + '★ For element-rich point groups (methane Td has 16 elements) **never switch them all on at once** — '
    + 'the view turns to mush; demonstrate **family by family** (four C₃ → three C₂ → three S₄ → six σ_d), '
    + 'or show only the family you are talking about. '
    + '★ Inside one demo, **switching molecule first and then referencing that molecule\'s element keys** '
    + 'is rejected (a batch is validated against the **current** molecule\'s element table); to reference a '
    + 'new molecule\'s elements, **send two batches**: switch molecule first, then queue the steps that use '
    + 'its element keys. '
    + '★ Any on-screen element you describe **must actually exist and already be shown**. For instance, '
    + 'if you use "two translucent planes" to explain a dihedral angle (only **H₂O₂** has that kind of '
    + 'auxiliary geometry today), you must also queue setAuxVisible (visible=true); for molecules that '
    + 'have **no** auxiliary geometry, do not describe it that way (ethane has none — explain its '
    + 'staggered conformation with symmetry elements such as C₃′ / σ, or by moving the view). In general: '
    + 'if you are unsure whether a layer has data, check the snapshot or the example first, and never '
    + 'describe something that is not on screen.',

  'shell.panel.switched': 'Switched to the "{title}" module',
  'shell.panel.restored': 'Restored your previous conversation ({n} messages) — the top-right menu starts a new one',
  'shell.home.enter': 'Open {title}',
  'shell.home.locked': '{title}: not available in this app yet',
  // ★ 2026-10-14 首页改版（与 zh 表逐键对应）
  'shell.home.brand': 'Structural Chemistry Teaching AI Agent',
  'shell.home.titleSm': 'Structural Chemistry',
  'shell.home.titleLg': 'Teaching AI Agent',
  'shell.home.sub': 'Scene-aware AI Teaching Agent',
  'shell.home.slogan': 'Reveal microscopic structures · Inspire in-depth thinking · Guide autonomous learning',
  'shell.home.desc': 'For structural chemistry courses: atomic-orbital visualization, molecular '
    + 'point-group analysis and crystal-lattice analysis — rendering abstract microscopic structures '
    + 'in 3D to assist classroom teaching and self-study.',
  'shell.home.cta': 'Start exploring',
  'shell.home.askAgent': 'Ask the agent',
  'shell.home.askHint': 'Ask course questions directly — it explains and brings the view up as it goes.',
  'shell.home.settingsTitle': 'Interface & model settings',
  'shell.home.setTheme': 'Interface style',
  'shell.home.themeSystem': 'System',
  'shell.home.themeLight': 'Light',
  'shell.home.themeDark': 'Dark',
  'shell.home.setLang': 'Language',
  'shell.home.setModel': 'Model & teaching preferences',
  'shell.home.openSettings': 'Open settings (API key · model · teaching preferences) →',
  'shell.home.comingSoon': 'Coming soon',
  /**
   * ★★ 2026-10-17 home refresh (second pass): hero status / hologram / teaching modules.
   *   Key-for-key with the zh table; keep each line short — the home page is a visual layout.
   */
  'shell.home.status': 'Scene-aware · online',
  'shell.home.featScene': 'Scene-aware',
  'shell.home.featVisual': '3D visualization',
  'shell.home.featDeterministic': 'Numbers computed in code',
  'shell.home.featModular': 'One hub · N pluggable modules',
  'shell.home.modulesTitle': 'Teaching modules',
  'shell.home.modulesLead': 'One hub · three pluggable teaching modules',
  'shell.home.modulesOrder': 'In teaching order: atomic structure → molecular symmetry → crystal structure',
  'shell.home.enterModule': 'Open module',
  'shell.home.consoleLabel': 'Interface style',
  'shell.home.visualHint': 'Live-rendered structural chemistry: a 3d_z² electron cloud, nodal cones and a spherical grid',
  'shell.home.footer': 'Structural Chemistry Teaching AI Agent · 2026 | A teaching and research '
    + 'tool for structural chemistry courses',
  'shell.home.orbit.sub': '3D visualization of hydrogenic orbitals',
  'shell.home.orbit.desc': 'Observe the 3D shapes, phases and cross-sections of s/p/d/f orbitals — '
    + 'making abstract wavefunctions visible.',
  'shell.home.orbit.tag': '3D visualization of hydrogenic orbitals',
  'shell.home.symmetry.sub': 'Molecular symmetry and point groups',
  'shell.home.symmetry.desc': 'Identify symmetry operations, determine point groups and break down '
    + 'symmetry elements to grasp the rules of molecular structure.',
  'shell.home.symmetry.tag': 'Molecular symmetry and point groups',
  'shell.home.crystal.sub': 'Crystal structures and lattice types',
  'shell.home.crystal.desc': 'Analyze unit cells and lattice types, visualize crystal packing and '
    + 'connect structure with properties.',
  'shell.home.crystal.tag': 'Crystal structures and lattice types',
  'shell.lib.count': '{n} items',
  'shell.practice.askLlm': 'I want to practise “{kp}”. '
    + 'Call the **generateQuiz tool** to produce one question (do not write the stem or the options yourself '
    + 'and do not compute the answer) — the question card appears automatically; '
    + 'just say in one sentence what this question tests.',
  'shell.practice.toolFallback': 'The model did not call the quiz tool this turn, so generateQuiz was called directly',
  'shell.practice.compareNoCard': 'The question bank did not produce a comparison question this round '
    + '(a comparison question needs two real crystals that differ in lattice type, coordination number, space group, etc.)',
  'shell.practice.noteRight': '(The student just answered on the question card — question: “{stem}”, options: {options}; '
    + 'they chose “{chosen}” and it is **correct**. '
    + '**correct**. Build on this when explaining; do not re-issue the same question.)',
  'shell.practice.noteWrong': '(The student just answered on the question card — question: “{stem}”, options: {options}; '
    + 'they chose “{chosen}” and it is **wrong**; the correct answer is “{answer}”{cause}. '
    + '**wrong**; the correct answer is “{answer}”{cause}. Address this misconception in your explanation; do not simply repeat '
    + 'the answer; call diagnoseError to name the misconception, and generateVariant to check that it is really fixed.)',
  'shell.practice.causeHint': ' (cause id {causeId}; pass it to diagnoseError as-is)',
  'shell.practice.chooseBoard': 'Choose a module to practise:',
  'shell.practice.board.crystal': 'Crystal Online · crystal structures',
  'shell.practice.board.orbit': 'Orbital Horizon · atomic orbitals',
  'shell.practice.board.symmetry': 'Point Group Explorer · molecular symmetry',
  'shell.practice.boardCrystalTitle': 'Crystal Online · crystal structures — choose a knowledge point to practise:',
  'shell.practice.noBank': 'Point Group Explorer does not have its own question bank yet (generating questions needs '
    + 'numeric criteria and a misconception library, and that data is still being built) — '
    + 'ask me directly, or practise in one of the two modules below.',
  'shell.practice.orbitFailed': 'The orbital question bank could not start (the quiz engine is not ready) — please try again later.',
  'shell.practice.symFailed': 'The point-group question bank could not start (the quiz engine is not ready) — please try again later.',
  'shell.practice.needKey': 'Practising needs an API key first — asking questions, explaining and marking all rely on the model. Use the button below to fill it in.',
  'shell.practice.openSettings': 'Enter the API key in Settings',
  'shell.panel.ph.home': 'Ask a structural chemistry question, or let me demonstrate… (Enter to send, Shift+Enter for a new line)',
  'shell.panel.ph.crystal': 'Ask about crystal structures, or let me demonstrate… (Enter to send, Shift+Enter for a new line)',
  'shell.panel.ph.orbit': 'Ask about atomic orbitals, or let me demonstrate… (Enter to send, Shift+Enter for a new line)',
  'shell.panel.ph.symmetry': 'Ask about molecular symmetry, or let me demonstrate… (Enter to send, Shift+Enter for a new line)',
  'shell.panel.keyReady': 'API key configured — you can start asking questions',
  'shell.panel.greetHead': "I'm the structural chemistry teaching agent",
  'shell.panel.greetScope': 'I cover all three modules — Orbital Horizon · Point Group Explorer · '
    + 'Crystal Atlas. Ask about any of them and I switch to the right one.',
  'shell.panel.greetInModule': "I'm <b>one and the same</b> agent across all three modules; right now on “{title}”.",
  'shell.save.failed': 'Save failed: {msg}',
  'shell.save.failedCapture': 'Capture failed: the canvas is not ready yet — try again in a moment',
  'shell.save.savedTo': 'Saved to “{dir}”',
  'shell.save.dirDenied': 'No write permission for that folder — saved to the download folder instead',
  'shell.save.notAllowed': 'The browser did not allow writing to that location (the permission may have expired, or this browser does not support it) — use "Set save location…" to grant it again',
  'shell.save.noSpace': 'Not enough disk space to write the file',
  'shell.save.fellBackToDownload': 'saved to the browser download folder instead',
  'shell.save.downloaded': 'Saved to the browser download folder (you can set a location in this menu)',
  'shell.save.saved': 'Saved',
  'shell.save.dirSet': 'Save location set to “{dir}”',
  'shell.save.noDirApi': 'This browser cannot pick a folder — saved to the download folder',
  'shell.save.noDirApiHint': 'This browser cannot choose a save location; images go to the download folder',
  'shell.save.currentDir': 'Save location: {dir}',
  'shell.save.pickFirst': 'No save location yet — the first save will ask you to pick a folder',
  // “Open save location” (in-app): a web page cannot open the OS file manager, so we list the images instead
  'shell.save.galleryTitle': 'Images in “{dir}”',
  'shell.save.galleryEmpty': 'No images have been saved to this folder yet',
  'shell.save.galleryCount': '{n} image(s)',
  'shell.save.download': 'Download',
  'shell.save.close': 'Close',
  'shell.save.reopenDir': 'or click “Set save location…” to choose again',
}

/**
 * 中文原文 → 英文（DOM 扫描替换用）。
 * ★ 键必须与 DOM 里**文本节点的整段内容**逐字一致（首尾空白会被忽略）。
 */
export const text = {
  // ---- 设置弹层的 schema（main.js 声明，弹层渲染） ----
  '界面主题': 'Interface theme',
  '跟随系统': 'System',
  '深色': 'Dark',
  '浅色': 'Light',
  '晶体三维视图的背景会一并切换（白底更接近教材插图与课堂投屏）':
    'The 3D crystal view background switches with it (a white background is closer to textbook figures and classroom projection)',
  '晶体模块参数': 'Crystal module parameters',
  '三维配色': '3D colors',
  '逐元素配色': 'Per-element colors',
  '匿名使用统计': 'Anonymous usage analytics',
  '只上报页面与功能使用次数；不上传对话内容、API Key 或个人身份信息。关闭后立即停止。':
    'Counts page and feature usage only; never uploads conversation content, API keys or personal identity. Turning it off stops collection immediately.',
  '· 学情、对话与设置只存本机浏览器，不上传。':
    '· Learning progress, conversations and settings stay in this browser and are never uploaded.',
  '· 匿名使用统计只上报页面与功能次数（可在下方关闭），不上传对话内容、API Key 或身份信息。':
    '· Anonymous usage analytics reports page and feature counts only (can be turned off below); it never uploads conversation content, API keys or identity.',
  '· API Key 只发往你填写的接入点，不经过任何第三方中转。':
    '· Your API key is sent only to the endpoint you configure; no third-party relay is involved.',
  '· 密钥只发往你填写的接入点，不经过任何第三方中转。':
    '· Your API key is sent only to the endpoint you configure; no third-party relay is involved.',
  '· 密钥按明文存在本机（未加密，任何能打开本机浏览器数据的人都读得到）；勾选「仅在本次保存」可让它不写磁盘、关掉浏览器即失效。':
    '· The key is stored on this device in plain text (not encrypted: anyone who can open this browser profile can read it). '
    + 'Tick "Keep for this visit only" to keep it off disk so it expires when the browser closes.',

  // ---- 设置弹层的「关于」 ----
  '结构化学教学智能体': 'Structural Chemistry Teaching Agent',
  '纯前端 · 计算层确定性求值（防幻觉）': 'Pure front-end · deterministic computation layer (anti-hallucination)',
  '模型由使用者自备（BYOK），本工具不提供额度': 'Model supplied by the user (BYOK); this tool provides no quota',

  // ---- 智能体面板的宿主配置 ----
  '教学智能体': 'Teaching Agent',
  '问晶体结构的问题，或让我演示…（Enter 发送，Shift+Enter 换行）':
    'Ask about crystal structures, or ask me to demonstrate… (Enter sends, Shift+Enter for a new line)',
  '练习': 'Practice',
  '设置': 'Settings',
  '会话': 'Conversations',
  '新对话': 'New chat',
  '我是结构化学教学智能体': "I'm the structural chemistry teaching agent",
  '直接问就行——我能查数据、也能把结论演示到画面上。':
    'Just ask — I can look data up and demonstrate the conclusion on screen.',
  '选择要练习的知识点：': 'Choose a knowledge point to practice:',
  // ---- 保存图片（shell/save-image.js）----
  '把当前视图保存成图片': 'Save the current view as an image',
  '图片': 'Image',
  '隐藏文字内容': 'Hide text content',
  '透明背景': 'Transparent background',
  '勾上 = 图片没有底色（透明的，可直接贴到课件任意背景上）；取消 = 用当前页面的底色铺一层':
    'Checked = no background colour (transparent, ready to paste onto any slide); '
    + 'unchecked = fill with the page background',
  '保存图片': 'Save image',
  '另存为…': 'Save as…',
  '设置保存位置…': 'Set save location…',
  '打开保存位置': 'Open save location',
  '抓图失败：画布还没画好，稍等一下再试': 'Capture failed: the canvas is not ready yet — try again in a moment',
  '已保存到浏览器的下载目录': 'Saved to the browser download folder',
  '本浏览器不支持选保存位置，已放到下载目录':
    'This browser cannot choose a save location; the file went to the download folder',
  'PNG 图片': 'PNG image',
  '已保存': 'Saved',
  '主动提示': 'Proactive hint',
  '应用': 'Apply',
  '不用了': 'Not now',
  '已应用': 'Applied',
  '尚未配置 API Key：点面板右上角「设置」填写你自己的模型密钥':
    'No API key configured yet — open Settings (top-right of the panel) and enter your own model key',

  // ---- 返回门户（每一条非首页路由都会装） ----
  '返回门户（首页）': 'Back to the portal (home)',
  '门户': 'Portal',
  '(无 hash)': '(no hash)',

  // ---- 门户首页 ----
  // ★ 副标题与三句标语取自参赛配图（`比赛配图-1.pptx` 第 1 页）。
  // ★★ 2026-10-05：英文版**刻意比中文短**（用户报"英文模式下首页三个标题字太多"）。
  //   中文一个词 2–4 字，英文同样的意思往往要 4–8 个词 —— 直译过来每一行都要折成
  //   两三行，门户从"三行清单"变成"一屏文字"。所以英文侧按"一行放得下"来写，
  //   不追求与中文逐词对应。
  '类氢原子轨道三维可视化': 'Hydrogen-like orbitals in 3D',
  '分子对称性与分子点群': 'Symmetry and point groups',
  '晶体结构与点阵型式': 'Crystal structures and lattices',
  '场景感知式 AI 教学智能体 —— 揭秘微观结构 · 启发深度思考 · 引导自主学习':
    'A context-aware AI teaching agent — reveal · inspire · guide',
  '径向分布 · 角度分布 · 节面': 'Radial distribution · angular distribution · nodal surfaces',
  '对称元素 · 点群 · 特征标表': 'Symmetry elements · point groups · character tables',
  '晶体库 · 配位环境 · 空隙分布': 'Crystal library · coordination environment · void distribution',
  // 设置弹层的第一组（界面语言 / 界面主题）——它由宿主声明，故登记在壳这一区
  '界面': 'Interface',
  '界面风格': 'Interface style',
  '界面语言': 'Interface language',
  // ★ 语言名用**本族语**（endonym）：英文界面里"中文"仍写作「中文」，这是惯例，
  //   也避免用户在切换前看不懂自己要点哪个。
  '中文': '中文',
  '全站生效：切完页面与图表一起变，不会重算几何': 'Applies app-wide: pages and charts update together, geometry is not recomputed',
  '模型与教学偏好': 'Model & teaching preferences',
  '打开设置（API Key · 模型 · 教学偏好）→': 'Open settings (API key · model · teaching preferences) →',
  '即将接入': 'Coming soon',
  '结构化学': 'Structural Chemistry',
  '一个中枢 · 可插拔教学模块 —— 问它问题，它会一边讲一边把画面演出来':
    'One hub · pluggable teaching modules — ask a question and it explains while acting it out on screen',
  '纯前端 · 数值由程序计算（防幻觉）· 模型由使用者自备（BYOK）':
    'Pure front-end · numbers computed in code (anti-hallucination) · model supplied by the user (BYOK)',

  // ---- 晶体结构库（壳内的旧入口） ----
  '全部': 'All',
  '金属晶体': 'Metallic crystals',
  '离子晶体': 'Ionic crystals',
  '共价晶体': 'Covalent crystals',
  '分子晶体': 'Molecular crystals',
  '混合键型': 'Mixed bonding',
  '返回首页': 'Back to home',
  '晶体结构库': 'Crystal structure library',

  // ---- 路由 ----
  '页面不存在': 'Page not found',
}

registerDict('shell', { zh, en, text })
