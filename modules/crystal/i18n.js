/**
 * i18n.js —— 晶体模块的中英词典
 *
 * ---------------------------------------------------------------------------
 * 为什么用**相对路径**而不是 `@i18n/index.js`
 * ---------------------------------------------------------------------------
 * `@i18n` 是 vite 的别名，Node 不认；而覆盖率守卫（`tools/check-i18n.mjs`）
 * 是**在 Node 里 import 本文件**来读"登记了哪些原文"的 —— 用别名的话守卫
 * 一 import 就报"读不了字典"，而它只警告后跳过，于是 crystal 区会**永远显示 0 覆盖**。
 *
 * 本文件只做**汇总与注册**，纯数据：不 import DOM、不 import three、不 import 运行时。
 * 三张表分别来自：
 *   · `i18n-gen.js`   —— 由"英文清单 + 源码里的中文原文"生成（`text` 表的主体）
 *   · `i18n-keys.js`  —— 由 extract-vars / gen-keys 生成的**带变量**串（zh + en）
 *   · 本文件下方       —— 少量手写条目（键式，或生成器看不见的位置）
 *
 * ---------------------------------------------------------------------------
 * 两张表的分工（详见 packages/i18n/index.js 顶部）
 * ---------------------------------------------------------------------------
 *   `text`：中文原文 → 英文。给 `tsrc()` / DOM 扫描替换（sweep）用。**键必须与
 *           源码里的字面量逐字节一致**（含 `**`、全角标点、上下标）。
 *   `zh`/`en`：键 → 文案。给带变量的 `t('key', { p1 })` 用 —— 那种串每次值都不同，
 *           扫描替换救不了。
 *
 * ★ 生成文件**不要手改**：改 `tmp/i18n/en/*.txt` 或 `tmp/i18n/en-vars.txt` 后重跑
 *   `node tmp/i18n/gen-text.mjs` 与 `node tmp/i18n/gen-keys.mjs`。
 */
import { registerDict } from '../../packages/i18n/index.js'
import { text as textGen } from './i18n-gen.js'
import { zh as zhGen, en as enGen } from './i18n-keys.js'

/** 键 → 中文（手写部分：生成器看不见的位置，或本文件自身的键） */
export const zh = Object.assign({
  // ★ 与 descriptor 的 title 保持一致（取自参赛配图）
  'crystal.title': '晶典在线',

  // ---- 代码里拼出来的短标签 ----
  'crystal.common.none': '（无）',
  'crystal.quiz.toDiagnose': '待诊断',
  'crystal.quiz.uncategorized': '未归类',
  'crystal.quiz.judgeTrue': '正确',
  'crystal.quiz.judgeFalse': '错误',
  'crystal.quiz.pointSep': '；',
  'crystal.quiz.listSep': '、',
  'crystal.quiz.availTopics': '（可用：{list}）',

  // ---- 拼出来的名字 / 标签（整串换键做不到，见各自的调用点）----
  'crystal.q.stackingOption': '{code}（{name}）',
  'crystal.elem.item': '{sym} {name}（{n}号）',

  // ---- 感知层给模型看的紧凑状态（facade.perception.formatCompact）----
  'crystal.perception.state': '【当前状态】模块 {module}{crystal}；图层 {layers}',
  'crystal.perception.interaction': '【交互】空闲 {idle}s；切换次数 {toggles}；最近动作 {recent}',
  'crystal.perception.appearance': '【外观】原子缩放 {scale}；透明度 {opacity}',

  // ---- 任意角度 / 自动旋转的人话（describeAction 用）----
  'crystal.t.actions.rotation': '水平 {theta}°、倾斜 {phi}°',
  'crystal.t.actions.autoOn': '开启（{speed}°/秒）',
  'crystal.t.actions.autoOff': '关闭',

  // ---- 练习界面的拼装句（quiz/ui.js）----
  'crystal.t.ui.1': '判分失败：{p1}',
  'crystal.t.ui.2': '错因：{p1}',
  'crystal.t.ui.3': '错因类型：{p1}（{p2}）。',
  'crystal.t.ui.4': '可参考的引导话术：{p1}',
  'crystal.t.ui.5': '有 {p1} 个动作没被接受',
  'crystal.t.ui.6': '开始练习：{p1}（共 3 种题型轮换，随时可退出）',
  'crystal.t.ui.7': '练习结束：共作答 {p1} 题，答对 {p2} 题',
  'crystal.t.ui.8': '第 {p1} 题',
  'crystal.t.ui.9': '你的作答：{p1}',
  'crystal.t.ui.10': '要点：{p1}',

  // ---- 预置观察状态的旁白（preset-view.js；2026-12-06）----
  // ★ 旧键 .8「慢慢转一下…」配 `setView` 是**说一套做一套**：setView 是直接换方向，
  //   当前本来就在 iso 时甚至什么都不做。现在视角/角度各用一条，与动作严格对应。
  'crystal.t.quiz-preset-view.9': '把晶体转到水平 {p1}°、倾斜 {p2}°——换一个方向看：关键的那一处，在哪个方向更清楚？',
  'crystal.t.quiz-preset-view.10': '把视角换到{p1}方向——先看清整体；关键的那一处，你觉得在哪个方向更清楚？',
  'crystal.t.quiz-preset-view.11': '调整画面：{p1}。把注意力放在结构本身。',
  'crystal.t.quiz-preset-view.12': '当前画面已经是这道题要观察的状态，不用再调了。',

  // ---- 对比题（quiz/compare.js）：题干、选项、解析、报错 ----
  // ★ 这些串都**带变量**（两块晶体的名字与两个维度的取值每次不同），故走 t() 键表，
  //   不能靠 DOM 扫描替换（那条路只认逐字节相同的整串）。
  'crystal.t.skill.countAtoms.title': "数晶胞里的原子 / 讲空隙",
  'crystal.t.skill.countAtoms.desc': "学生问「一个晶胞里到底有几个原子 / 按份额折算 / Na⁺ 填在 Cl⁻ 的什么位置」时用这套步骤",
  'crystal.t.skill.countAtoms.when': "问题含「几个原子 / 数一数 / 按份额 / 填隙 / 八面体空隙 / 和 Cu 比」时",
  'crystal.t.skill.countAtoms.step1': "切到目标晶体，建基线：原子 + 晶胞线框，关掉化学键/点阵点/空隙/标签（不要为了讲顶点去切晶胞原点：默认画法里 Cl⁻ 就在顶点与面心）。",
  'crystal.t.skill.countAtoms.step2': "先只留 Cl⁻（隐藏 Na⁺），问一句「顶点那颗球，你数到的是整颗球，还是只算 1/8？」",
  'crystal.t.skill.countAtoms.step3': "打开晶胞裁剪（会按空间填充显示）：顶点被切成 1/8、面心被切成 1/2，让学生自己看出份额。",
  'crystal.t.skill.countAtoms.step4': "换成只看 Na⁺（隐藏 Cl⁻）：棱心被切成 1/4、体心是完整 1 个。",
  'crystal.t.skill.countAtoms.step5': "把两种离子都放回来、关掉裁剪：讲清顶点/棱心/面心/体心分别被 8/4/2/1 个晶胞共用，但**不要把总数说出来**。",
  'crystal.t.skill.countAtoms.step6': "讲「Na⁺ 填在 Cl⁻ 的八面体空隙里」时，先把化学说清楚：**NaCl 的八面体空隙不是空的——Na⁺ 正好把它们填满了**。为了让学生看见这些位置，**主动**并排 Cu：openCompareView({a:\"naCl\", b:\"fcc\"})，两边关化学键，只在右侧开八面体空隙，左侧只留 Na⁺——Cu 的八面体空隙位置就是 Na⁺ 坐的地方，两边应逐点重合。（本模块的空隙图层只对 Cu 这类结构开放。）",
  'crystal.t.skill.countAtoms.step7': "恢复原状，把「各几个」留给学生算；可以再问一句「点阵点有几个」，区分原子数与点阵点数。",
  'crystal.t.skill.countAtoms.exit': "学生能自己说出「顶点 1/8、棱心 1/4、面心 1/2、体心 1」，并算出两种离子各几个",
  'crystal.t.skill.countAtoms.caution1': "不要报总数，也不要说「4+4=8」：计数只能由学生得出",
  'crystal.t.skill.countAtoms.caution2': "并排对比不能省，也不要用「同屏交替显隐」替代它；不要等学生点名功能，讲了结论就主动给证据",
  'crystal.t.compareQuiz.stem': '{a} 与 {b} 的{dim}分别是什么？',
  'crystal.t.compareQuiz.option': '{na} 是 {a}，{nb} 是 {b}',
  // 备选说法：选项去重时换一种写法（语义完全一致，只是标点不同）
  'crystal.t.compareQuiz.optionPlain': '{na}：{a}；{nb}：{b}',
  'crystal.t.compareQuiz.optionColon': '{na} 为 {a}，{nb} 为 {b}',
  // 极端兜底：三个说法都撞车时带编号，保证四个选项互不相同
  'crystal.t.compareQuiz.optionFallback': '{na} 是 {a}，{nb} 是 {b}（易混说法 {n}）',
  'crystal.t.compareQuiz.explain': '{a} 的{dim}是「{av}」，{b} 的{dim}是「{bv}」，两者不同。',
  'crystal.t.compareQuiz.dim.latticeType': '点阵型式',
  'crystal.t.compareQuiz.dim.coordination': '配位数',
  'crystal.t.compareQuiz.dim.spaceGroup': '空间群',
  'crystal.t.compareQuiz.dim.structuralUnit': '结构基元',
  'crystal.t.compareQuiz.dim.crystalSystem': '晶系',
  'crystal.t.compareQuiz.needTwo': '需要两个晶体 id（a 与 b）——对比题问的是两块晶体，缺一块就没有"分别是什么"可言',
  'crystal.t.compareQuiz.same': 'a 与 b 是同一块晶体（{p1}），没有可对比的内容；请换另一块晶体',
  'crystal.t.compareQuiz.noLoader': '对比题需要 loadData（晶体数据加载函数），当前引擎没有拿到',
  'crystal.t.compareQuiz.noData': '找不到晶体数据：{p1}。请先用 listCrystals 核对 id，不要编造',
  'crystal.t.compareQuiz.noDiff': '这两块晶体在可出题的维度上没有差异（点阵型式、配位数、空间群、结构基元、晶系都相同），换一对晶体试试',
  'crystal.t.compareQuiz.selfcheck': '对比题自校验未通过：{p1}',
  'crystal.t.teach-tools.compareInstruction': '对比题的题目卡已经显示给学生了（题干点明两块晶体与对比维度，4 个选项可点击）。请用**一句话**说明这道题在比什么，然后停下来等学生作答；**不要**在文字里重复题干与选项，**不要**提示答案，也不要自己判分——学生点选后由 checkAnswer 本地判定。',

  // ★ 用户报「NaCl 演示打开了八面体空隙」：拒绝时给出正确的替代演示。
  'crystal.t.facade.4': '当前是 {p1}：这里的空隙不是空的——它们已经被离子填满（NaCl 里就是 Na⁺ 把 Cl⁻ 的八面体空隙全填满了）。'
    + '本模块的空隙图层只对 Cu 这类结构开放，所以在 {p1} 上打开 {p2} 不会画出内容（这是工具限制，不是结构里没有空隙）。'
    + '要让学生看见这些位置，请用「并排对比」：一侧放 NaCl、另一侧放 Cu（fcc），两侧都关掉化学键，'
    + '在 Cu 一侧打开八面体空隙——Cu 的空隙位置就是 Na⁺ 坐的地方。',
  'crystal.t.facade.7': '★ 另外注意：octahedral / tetrahedral 是「空隙位置」标记，不是「配位多面体」。'
    + '要讲某个离子的配位环境，请用 highlightAtoms 高亮中心离子与其近邻，或用 setAtomVisibility 隐去同号离子；'
    + '不要把空隙图层当作配位多面体。',
  'crystal.t.facade.6': '当前视图不支持并排对比（需先打开一个晶体，或带上第一个晶体的 id：openCompareView({a, b})）。',
  'crystal.t.facade.5': '透明度 {p1}% 会让原子几乎不可见，后面讲什么都看不清。'
    + '演示中请用 30%~50% 的透明度，并在讲解结束时恢复为 0；更透的效果请让学生自己在控制面板调。',
}, zhGen)

/** 键 → 英文 */
export const en = Object.assign({
  'crystal.title': 'Crystal Atlas',

  'crystal.common.none': '(none)',
  'crystal.quiz.toDiagnose': 'to be diagnosed',
  'crystal.quiz.uncategorized': 'unclassified',
  'crystal.quiz.judgeTrue': 'True',
  'crystal.quiz.judgeFalse': 'False',
  'crystal.quiz.pointSep': '; ',
  'crystal.quiz.listSep': ', ',
  'crystal.quiz.availTopics': ' (available: {list})',

  'crystal.q.stackingOption': '{code} ({name})',
  'crystal.elem.item': '{sym} {name} (No. {n})',

  'crystal.perception.state': '[State] module {module}{crystal}; layers {layers}',
  'crystal.perception.interaction': '[Interaction] idle {idle}s; toggles {toggles}; recent actions {recent}',
  'crystal.perception.appearance': '[Appearance] atom scale {scale}; opacity {opacity}',

  'crystal.t.actions.rotation': 'horizontal {theta}°, tilt {phi}°',
  'crystal.t.actions.autoOn': 'on ({speed}°/s)',
  'crystal.t.actions.autoOff': 'off',

  'crystal.t.ui.1': 'Marking failed: {p1}',
  'crystal.t.ui.2': 'Error cause: {p1}',
  'crystal.t.ui.3': 'Error-cause type: {p1} ({p2}).',
  'crystal.t.ui.4': 'A guiding remark you may use: {p1}',
  'crystal.t.ui.5': '{p1} actions were not accepted',
  'crystal.t.ui.6': 'Starting practice: {p1} (three question types rotate; you can leave at any time)',
  'crystal.t.ui.7': 'Practice finished: {p1} questions attempted, {p2} correct',
  'crystal.t.ui.8': 'Question {p1}',
  'crystal.t.ui.9': 'Your answer: {p1}',
  'crystal.t.ui.10': 'Key points: {p1}',

  // ---- Preset-view narration (preset-view.js; 2026-12-06) ----
  // The old .8 "turn it slowly…" was attached to `setView`, which is a direct switch
  // (and a no-op when the camera is already iso). Narration now matches the action.
  'crystal.t.quiz-preset-view.9': 'Turn the crystal to {p1}° horizontal and {p2}° tilt — a different direction: from which side is the key spot clearest?',
  'crystal.t.quiz-preset-view.10': 'Switch the view to {p1} — take in the whole cell first; from which direction do you think the key spot is clearest?',
  'crystal.t.quiz-preset-view.11': 'Adjust the picture: {p1}. Keep your attention on the structure itself.',
  'crystal.t.quiz-preset-view.12': 'The view already shows what this question needs — no further change is needed.',

  'crystal.t.skill.countAtoms.title': "Counting atoms in a cell / teaching the voids",
  'crystal.t.skill.countAtoms.desc': "Use these steps when the student asks “how many atoms in one cell / by site sharing / where does Na⁺ sit in NaCl”",
  'crystal.t.skill.countAtoms.when': "The question mentions counting atoms, site sharing, filling voids, octahedral voids, or comparing with Cu",
  'crystal.t.skill.countAtoms.step1': "Switch to the crystal and set a baseline: atoms + cell wireframe; bonds, lattice points, voids and labels off (do not switch the cell origin to talk about corners — in the default drawing Cl⁻ already sits at corners and face centres).",
  'crystal.t.skill.countAtoms.step2': "Keep only Cl⁻ (hide Na⁺) and ask: “that sphere at the corner — are you counting the whole sphere, or only 1/8 of it?”",
  'crystal.t.skill.countAtoms.step3': "Switch on cell clipping (it draws space-filling): the corner becomes 1/8 and the face centre 1/2, so the student can see the share.",
  'crystal.t.skill.countAtoms.step4': "Keep only Na⁺ (hide Cl⁻): an edge centre is cut to 1/4 and the body centre is one whole atom.",
  'crystal.t.skill.countAtoms.step5': "Show both ions again and switch clipping off: state that corners/edges/faces/body are shared by 8/4/2/1 cells — but **never state the total**.",
  'crystal.t.skill.countAtoms.step6': "When teaching “Na⁺ fills the octahedral voids of Cl⁻”, state the chemistry first: **the octahedral voids of NaCl are not empty — the Na⁺ fill every one of them**. To let the student see those positions, **proactively** put Cu side by side: openCompareView({a:\"naCl\", b:\"fcc\"}), bonds off on both sides, octahedral only on the right, only Na⁺ on the left — the octahedral voids of Cu are exactly where the Na⁺ sit, so the two should coincide point by point. (The voids layer of this module is only available for structures such as Cu.)",
  'crystal.t.skill.countAtoms.step7': "Restore the picture and leave the counts to the student; optionally ask “how many lattice points?” to separate atom count from lattice-point count.",
  'crystal.t.skill.countAtoms.exit': "The student can say “corner 1/8, edge 1/4, face 1/2, body 1” and work out both ion counts",
  'crystal.t.skill.countAtoms.caution1': "Never state the total, and never write “4 + 4 = 8”: only the student may arrive at the count",
  'crystal.t.skill.countAtoms.caution2': "The side-by-side comparison is not optional and must not be replaced by toggling ions in one cell; do not wait to be asked — give the evidence",
  'crystal.t.compareQuiz.stem': 'What are the {dim} of {a} and {b} respectively?',
  'crystal.t.compareQuiz.option': '{na} is {a}; {nb} is {b}',
  'crystal.t.compareQuiz.optionPlain': '{na}: {a}; {nb}: {b}',
  'crystal.t.compareQuiz.optionColon': '{na} — {a}; {nb} — {b}',
  'crystal.t.compareQuiz.optionFallback': '{na} is {a}; {nb} is {b} (variant {n})',
  'crystal.t.compareQuiz.explain': 'The {dim} of {a} is “{av}”, and that of {b} is “{bv}” — the two differ.',
  'crystal.t.compareQuiz.dim.latticeType': 'lattice type',
  'crystal.t.compareQuiz.dim.coordination': 'coordination number',
  'crystal.t.compareQuiz.dim.spaceGroup': 'space group',
  'crystal.t.compareQuiz.dim.structuralUnit': 'structural unit',
  'crystal.t.compareQuiz.dim.crystalSystem': 'crystal system',
  'crystal.t.compareQuiz.needTwo': 'Two crystal ids are required (a and b) — a comparison question needs both crystals',
  'crystal.t.compareQuiz.same': 'a and b are the same crystal ({p1}); there is nothing to compare — use a different crystal',
  'crystal.t.compareQuiz.noLoader': 'A comparison question needs loadData (the crystal-data loader), which this engine did not receive',
  'crystal.t.compareQuiz.noData': 'No crystal data found for {p1}. Check the id with listCrystals; do not invent ids',
  'crystal.t.compareQuiz.noDiff': 'These two crystals have no difference on a dimension we can ask about (lattice type, coordination number, space group, structural unit and crystal system are all identical) — try another pair',
  'crystal.t.compareQuiz.selfcheck': 'Comparison question failed self-check: {p1}',
  'crystal.t.teach-tools.compareInstruction': 'The comparison question card is already shown to the student (the stem names both crystals and the dimension; the 4 options are clickable). Say in **one sentence** what this question compares, then stop and wait for the student; do **not** repeat the stem or options, do **not** hint at the answer, and do not mark it yourself — checkAnswer marks it locally after the student clicks.',

  'crystal.t.facade.4': 'Current crystal: {p1}. The voids in these structures are not empty — ions already fill them '
    + '(in NaCl, the Na⁺ fill every octahedral void of Cl⁻). '
    + 'The voids layer of this module is only available for structures such as Cu, so switching on {p2} for {p1} '
    + 'will not draw anything (a tool limitation, not evidence that the structure has no voids). '
    + 'To show those positions to the student, use "Compare side by side": NaCl on one side, Cu (fcc) on the other, '
    + 'turn bonds off on both sides, and open octahedral voids on the Cu side — the void sites of Cu are exactly where '
    + 'the Na⁺ sit.',
  'crystal.t.facade.7': '★ Also note: octahedral / tetrahedral mark **void positions**, not a coordination polyhedron. '
    + 'To show an ion\u2019s coordination environment, highlight the central ion and its neighbours with highlightAtoms, '
    + 'or hide the same-charge ions with setAtomVisibility — do not use the void layers as a coordination polyhedron.',
  'crystal.t.facade.6': 'The current view cannot open a side-by-side comparison. Open a crystal first, '
    + 'or pass the first crystal id: openCompareView({a, b}).',
  'crystal.t.facade.5': 'Opacity {p1}% would make the atoms almost invisible, so nothing after it can be seen. '
    + 'Use 30%–50% during a demonstration and restore it to 0 at the end; for stronger transparency, let the student '
    + 'adjust the control panel directly.',
}, enGen)

/**
 * 中文原文 → 英文。
 * ★ 绝大部分条目由 `tmp/i18n/gen-text.mjs` 生成（键直接取自源码字面量，
 *   逐字节一致是构造出来的，不是校对出来的）；这里只补生成器看不见的零头。
 *
 * ★ 下面两条是**手写补的**：它们正文里带 `{id, name, ...}` / `({questionId, chosenIndex})`
 *   这种**字面大括号**（不是模板插值），生成器把它们误判成"含变量的串"而跳过。
 *   它们是普通字符串，扫描替换认得，所以进 `text` 表即可。
 */
export const text = Object.assign({
  // ★ 守卫改成"按行切片段 + 只把 `<字母` 当标签"之后，这一行从"被当成 HTML 标签吞掉"
  //   变成必须登记（它是宿主注入清单里的说明，装配期给人看）。
  '() => Set<图层名>：练习未作答时不许打开的图层。★ 缺省时**没有这道闸**——这是刻意的：它不是「能力」，是宿主自己要不要设的纪律。但宿主应当知道，不给它就没有结构性防护（提示词劝不住模型）。':
    '() => Set<layer name>: layers that must not be opened while a practice question is unanswered. ★ When absent there is **no such gate** — deliberately: it is not a "capability" but a discipline the host chooses to impose. The host should know, however, that without it there is no structural protection (prompts do not stop the model).',
  '晶体索引（crystalIndex：[{id, name, ...}]）。模块用它校验 id 合法性、生成 id 清单（listIds）。缺了它，openCrystal 会把每一个 id 都判为「未知」，模块看起来在跑，其实一句都答不上来。':
    'The crystal index (crystalIndex: [{id, name, ...}]). The module uses it to validate ids and to build the id list (listIds). Without it, openCrystal judges every id "unknown": the module looks like it is running but cannot answer a single question.',
  // ★ 工具参数描述（generateCompareQuiz 的 a / b）——同样会发给模型。
  '第一块晶体的 id（如 csCl）': 'the first crystal id (e.g. csCl)',
  '第二块晶体的 id（如 bcc）': 'the second crystal id (e.g. bcc)',
  // ★ 工具描述（teach-tools.js 的 generateCompareQuiz）——它会发给模型，必须双语。
  '用于学生要一道**两块晶体对比**的题（如「出一道 CsCl 和 α-Fe 对比的题目」）。程序会挑一个两块晶体**确实不同**的维度（点阵型式 > 配位数 > 空间群 > 结构基元 > 晶系），问「分别是什么」。**返回的题目不含答案**——答案已由程序算定并冻结在本地，你无法看到它，也不要猜测。请把题干与 4 个选项原样呈现给学生，等学生作答后调用 checkAnswer 判分。a、b 必须是 listCrystals 里真实存在的两个不同 id，禁止编造。':
    'Use this when the student asks for a **two-crystal comparison** question (e.g. "give me a question comparing CsCl and α-Fe"). The program picks a dimension on which the two crystals **really differ** (lattice type > coordination number > space group > structural unit > crystal system) and asks "what is each?" **The returned question contains no answer** — the answer has been computed in code and frozen locally; you cannot see it, so do not guess. Present the stem and the 4 options exactly as given, then wait for the student; after they answer, call checkAnswer to mark it. a and b must be two different ids that really exist in listCrystals — never invent them.',
  '答案已由程序算定并冻结在本地。请把题干与 4 个选项原样呈现给学生，**不要猜测或提示答案**；学生作答后调用 checkAnswer({questionId, chosenIndex})，判定与解析由本地完成。★ questionView 可以下发作「题境演示」（它只切晶体、开原子与线框）；但**作答前不得打开对称元素 / 空隙 / 点阵点 / 辅助几何等图层**——那会让学生从画面上直接读出答案，等于泄题。':
    'The answer has been computed in code and frozen locally. Present the stem and the 4 options to the student exactly as given — **do not guess or hint at the answer**; once the student answers, call checkAnswer({questionId, chosenIndex}) and the marking and explanation are done locally. ★ questionView may be sent as a "question-setting demonstration" (it only switches crystal and shows atoms and bonds); but **before the student answers you must not open layers such as symmetry elements / interstices / lattice points / auxiliary geometry** — that would let them read the answer straight off the screen, which gives it away.',
  // ★ 周期表分区的位置表标签（`periodic-layout.js` 的 PERIODIC_ROW_LABELS）
  '镧系': 'Lanthanides',
  '锕系': 'Actinides',
  // ★ 「逐元素配色」改周期表时改动了标签与 hint（去掉"（103 个元素）"、说明改成按周期表点选）。
  //   原键由生成器写进 `i18n-gen.js`，改文案后新串必须在**本区**重新登记
  //   （守卫按区域算覆盖，跨区同名不互相遮盖）。
  '逐元素配色': 'Per-element colors',
  '按周期表点一个元素选中它，再取色即生效；可只恢复选中的那一个，也可清空全部自定义':
    'Click an element on the periodic table to select it, then pick a colour; you can reset just the selected element, or clear all customisations.',
  '当前晶体': 'the current crystal',
  '先调出 NaCl，并关掉与离子配位无关的图层，只留原子、化学键与晶胞框。':
    'Bring up NaCl first, and turn off the layers unrelated to ionic coordination — keep only atoms, bonds, and the cell frame.',
  /**
   * ★★ 2026-12-01（重跑实测：playDemo 播 nacl-6 时第 7 步**旁白是空的**，
   *   学生看到演示条上「下一步」后面什么都没有）。预置脚本同样要守"每步必须有旁白"。
   */
  '把视角转回等轴测，整体看一眼这个八面体配位。':
    'Turn the view back to isometric and take in the whole octahedral coordination.',
  'id 请原样使用，不要改写或推断。interstices=true 才有空隙图层（只有最密堆积这类结构提供这份数据）。讲 Cl⁻ 的八面体空隙时，先讲化学：这些位置不是空的，Na⁺ 正好把它们填满；要用画面作证，就把 Cu（fcc）并排对照——Cu 的八面体空隙位置就是 Na⁺ 坐的地方。':
    'Use ids exactly as returned; do not rewrite or infer them. Only interstices=true crystals have a voids layer '
    + '(only closest-packed structures provide that data). When teaching the Cl⁻ octahedral voids, state the chemistry first: '
    + 'those positions are not empty — the Na⁺ fill every one of them. To back it with the picture, put Cu (fcc) side by side: '
    + 'the octahedral-void sites of Cu are exactly where the Na⁺ sit.',
  '以上为数据字段原文，未做推导。interstices=false 表示这块结构没有空隙图层的数据（工具限制，不代表结构里没有空隙）。讲 Cl⁻ 的八面体空隙时，把 Cu（fcc）并排对照来看这些位置：Cu 的八面体空隙位置就是 Na⁺ 坐的地方。':
    'The fields above are verbatim data, not derived. interstices=false means this structure has no voids-layer data '
    + '(a tool limitation, not evidence that the structure has no voids). When teaching the Cl⁻ octahedral voids, '
    + 'compare with Cu (fcc) side by side: the octahedral-void sites of Cu are exactly where the Na⁺ sit.',
  '一次开关多个图层（只改列出的键，未列出的保持原状；演示开始应先 resetLayers 建基线）':
    'Toggle several layers at once (only the listed keys change; call resetLayers first to establish a clean demo baseline).',
  '重置图层': 'Reset layers',
  '恢复干净教学基线：关掉空隙/对称元素/点阵点/标签/辅助几何，只留原子、晶胞线框与晶轴；演示开始先调它，避免继承上一画面的特殊图层':
    'Restore a clean teaching baseline: turn off voids, symmetry elements, lattice points, labels and auxiliary geometry, '
    + 'leaving only atoms, the cell wireframe and axes. Call it first so a demo does not inherit special layers from the previous view.',
  '调整原子缩放 / 键粗细 / 透明度。透明度 0~0.5（0.9 几乎看不见），演示结束请恢复 0；越界值会被夹到允许区间':
    'Adjust atom scale, bond radius and opacity. Opacity is 0–0.5 (0.9 is almost invisible); restore it to 0 at the end of a demo. Out-of-range values are clamped.',
  '调整透明度': 'Adjust opacity',
  '对比页暂不支持只换左侧晶体——请重新打开这一组对比':
    'The compare page cannot swap only the left crystal — please reopen this comparison.',
  '可选：指定题型。C1 latticeType；C2 structuralUnitAtoms / atomsInCell；C3 stacking / spaceUtilization；C4 coordinationNumber / polyhedron；C5 intersticesInCell / intersticePerSphere；C6 spaceGroup；C7 cellVolume / density / nearestNeighbor；C8 structureProperty':
    'Optional: which question type. C1 latticeType; C2 structuralUnitAtoms / atomsInCell; C3 stacking / spaceUtilization; '
    + 'C4 coordinationNumber / polyhedron; C5 intersticesInCell / intersticePerSphere; C6 spaceGroup; '
    + 'C7 cellVolume / density / nearestNeighbor; C8 structureProperty',
  // ---- 空间利用率题的干扰项错因（答错时用来诊断"是怎么算错的"）----
  '把最密堆积的 74.05% 当成了本题的答案（A1 与 A3 相同）':
    'Took the closest-packing value 74.05% as the answer (A1 and A3 share it).',
  '按体心立方（4r = a√3）算的': 'Computed it as body-centred cubic (4r = a√3).',
  '按简单立方（π/6，球沿棱相切）算的': 'Computed it as simple cubic (π/6, spheres touching along the edge).',
  '按金刚石型（4r = a√3/4）算的': 'Computed it as the diamond type (4r = a√3/4).',
  '把球半径当成 a/4 算的（面心立方的关系记反了）':
    'Took the sphere radius as a/4 (the face-centred-cubic relation was inverted).',
  '正八面体空隙（空隙位置标记，不是配位多面体）':
    'Octahedral void (a void-position marker, not a coordination polyhedron)',
  '正四面体空隙（空隙位置标记，不是配位多面体）':
    'Tetrahedral void (a void-position marker, not a coordination polyhedron)',
  // ---- 预置演示「借 Cu 型看 NaCl 的八面体空隙」 ----
  '借 Cu 型看 NaCl 的八面体空隙': 'Reading NaCl\u2019s octahedral voids through Cu (fcc)',
  'NaCl 的八面体空隙不是空的——Na⁺ 正好把它们填满；把 Cu（fcc）并排放在右边，它的八面体空隙位置就是 Na⁺ 坐的地方，这是讲岩盐型结构的标准做法':
    'The octahedral voids of NaCl are not empty — the Na⁺ fill every one of them; put Cu (fcc) side by side on the right, because the octahedral-void positions of Cu are exactly where the Na⁺ sit. This is the standard way to teach the rock-salt structure.',
  '左边先只留 Cl⁻——把 Na⁺ 收起来。再看右边 Cu：两边的球，是不是排得一模一样？':
    'First keep only Cl⁻ on the left — put the Na⁺ away. Now look at Cu on the right: do the spheres on the two sides line up exactly the same way?',
  '右边 Cu 打开八面体空隙。左侧不会冒出任何标记——不是那里没有位置，而是那些位置已经都被 Na⁺ 占满了。（本模块的空隙标记只对 Cu 这类结构开放。）':
    'Turn on the octahedral voids for Cu on the right. No mark will appear on the left — not because there is no such site, but because those sites are already all occupied by Na⁺. (The void markers of this module are only available for structures such as Cu.)',
  '右边这些八面体空隙，一个晶胞里是 4 个。记住它们的位置，下一步要对照。':
    'There are four of these octahedral voids per unit cell on the right. Remember their positions; we will compare them in the next step.',
  '把 Na⁺ 放回左边，右边空隙标记别关。看：Na⁺ 是不是正好坐在同一批位置上？':
    'Put the Na⁺ back on the left and keep the void marks on the right. Look: is the Na⁺ sitting exactly on that same set of positions?',
  '从上面看更清楚：Cl⁻ 的每个八面体空隙里都有一个 Na⁺，一个不缺——这就是「填满全部八面体空隙」。':
    'From above it is clearer: every octahedral void of Cl⁻ holds one Na⁺, none missing — that is "all octahedral voids filled".',
  '最后把画面恢复原状：化学键、原子大小、空隙标记都退回去。所以 NaCl 的 6 配位是这么来的：Cl⁻ 按立方最密堆积，Na⁺ 把八面体空隙全填上。填满，就是岩盐型。':
    'Finally, restore the view: bring back the bonds and the atom sizes and clear the void marks. '
    + 'So NaCl\u2019s six-fold coordination comes about like this: Cl⁻ forms a cubic closest packing and Na⁺ fills all its octahedral voids. '
    + 'All voids filled — that is the rock-salt type.',
  '把两块晶体并排显示（跳转到对比视图）。a 可选（不给用当前晶体）；在库页/首页没有当前晶体时必须给 a。两个 id 都须真实存在且不相同':
    'Show two crystals side by side (jumps to the compare view). `a` is optional (defaults to the current crystal); '
    + 'on the library page or the portal, where there is no current crystal, you must pass `a`. Both ids must exist and differ.',
  'string（第一个晶体 id，可省略）': 'string (first crystal id, optional)',
  // ---- 2026-12-02：图层标签与动作气泡的"人话" ----
  // ★ 图层标签一律跟随**界面上那个开关**的写法：上游图层面板写「坐标轴 / 体对角线 /
  //   面对角线 / 点阵型式」，本模块原来写「晶轴 / 辅助体 / 辅助面 / 点阵点」——
  //   同一件事两个名字，学生听到旁白也找不到按钮。
  '坐标轴': 'Axes',
  '坐标轴（a/b/c 方向）': 'Axes (the a/b/c directions)',
  '体对角线（辅助线：按晶体类型画出的立方体体对角线）':
    'Body diagonal (an auxiliary line: the cube body diagonal drawn for this structure)',
  '面对角线（辅助线：面上那条对角线）':
    'Face diagonal (an auxiliary line: the diagonal across one face)',
  '点阵型式（打开后隐藏原子、只显示点阵）':
    'Lattice type (switching it on hides the atoms and shows only the lattice points)',
  // 这条是 assertPresetInvariants 的诊断文案（测试用），登记进本区以保持覆盖率 100%
  '旁白里出现了图层参数名：': 'the narration contains a layer parameter id:',
  '透明度': 'Opacity',
  // ---- 晶胞裁剪（2026-11-29：viewer 早就有 partialAtoms，缺的只是动作词汇与文案）----
  '晶胞裁剪': 'Clip to the cell',
  '晶胞裁剪（只保留落在本晶胞内的那部分：顶点变 1/8 球、面心变 1/2 球，数原子时一眼看清八个顶点怎么合成一个）':
    'Clip to the cell (keep only the part inside this cell: a corner atom becomes 1/8 of a sphere, '
    + 'a face atom 1/2, so it is obvious how eight corners add up to one atom)',
  '可选：对比页里改哪一侧——left（左）/ right（右）/ both（两侧，默认）。单视图忽略它':
    'Optional, compare view only: which side to change — left / right / both (default). Ignored in a single view',
  'side 只能是 left / right / both（对比页里指定改哪一侧）':
    'side must be left / right / both (which side to change in the compare view)',
  // ---- E-UNC：错项没有登记错因时的通用诊断（2026-12-02）----
  '未归类的错解（按通用诊断处理）': 'Unclassified wrong answer (handled with the generic diagnosis)',
  '这道题的错项没有登记具体错因——说明错误不在"典型误区"里，需要回到结构本身重看一遍':
    'This wrong option has no registered cause — the mistake is not one of the classic misconceptions, '
    + 'so go back to the structure itself and look again',
  '这个选项不对。先把画面调回"能看清这一步"的状态，再一步步重数/重看，比猜更可靠。':
    'That option is not right. Bring the view back to a state where this step is visible, then recount and '
    + 're-check step by step — more reliable than guessing.',
  '先把图层恢复干净：只留原子与晶胞线框。':
    'Restore a clean set of layers first: keep only the atoms and the cell wireframe.',
  '回到等轴视角，先看清整个晶胞。': 'Return to the isometric view and take in the whole cell first.',
  '打开原子标签，逐个位置对着数一遍。': 'Turn on atom labels and count position by position.',
  '不要说「这题很简单」或直接给答案；要让学生自己重数一遍':
    'Do not say "this one is easy" or give the answer away; let the student recount it themselves',
  '你刚才是怎么数的？从哪一个位置开始？': 'How did you count just now? Which position did you start from?',
  // ---- 2026-12：任意角度旋转 / 自动旋转（动作词汇、校验错误、面板开关）----
  '转到指定角度': 'Rotate to a given angle',
  '把晶体转到任意角度：theta 是水平绕一圈（0~360°，自动归一），phi 是从上到下的倾斜（0~180°，超界夹紧）。用于「从任意方向看」而不是只有俯视/正视/侧视/等轴四个预置':
    'Rotate the crystal to any angle: theta goes all the way round horizontally (0–360°, normalised), phi tilts from top to bottom (0–180°, clamped). '
    + 'Use it to look from an arbitrary direction, not just the four presets top / front / side / iso.',
  'number 0~360（度，水平）': 'number 0–360 (degrees, horizontal)',
  'number 0~180（度，倾斜）': 'number 0–180 (degrees, tilt)',
  '自动旋转': 'Auto-rotate',
  '让晶体绕竖直轴慢慢自动旋转，方便学生从各个方向观察。默认关闭；讲完请关掉。速度 2~60 度/秒（默认 12），越界会被夹紧':
    'Let the crystal turn slowly about its vertical axis so the student can observe it from all directions. Off by default — switch it off when you are done. '
    + 'Speed is 2–60 degrees/second (default 12); out-of-range values are clamped.',
  'boolean（true 开 / false 关）': 'boolean (true = on / false = off)',
  'number 2~60（度/秒，可选）': 'number 2–60 (degrees/second, optional)',
  'setRotation 需要 theta 与 phi 两个数值（单位：度）':
    'setRotation needs both theta and phi as numbers (degrees)',
  'on 应为布尔值（true 开 / false 关）': 'on must be a boolean (true = on / false = off)',
  'speed 应为 2~60 的数值（度/秒）': 'speed must be a number between 2 and 60 (degrees/second)',
  '当前视图不支持任意角度旋转（缺 setRotation）':
    'The current view does not support arbitrary-angle rotation (setRotation is missing)',
  '当前视图不支持自动旋转（缺 setAutoRotate）':
    'The current view does not support auto-rotate (setAutoRotate is missing)',
  '对比页暂不支持任意角度旋转（缺 applyRotation）':
    'The compare page does not support arbitrary-angle rotation yet (applyRotation is missing)',
  '对比页暂不支持自动旋转（缺 applyAutoRotate）':
    'The compare page does not support auto-rotate yet (applyAutoRotate is missing)',
  '想让学生从任何角度看，可用 setRotation 指定角度或 setAutoRotate 让它慢慢转；默认关闭，讲完请关掉。':
    'To let the student look from any angle, use setRotation with explicit angles or setAutoRotate to let it turn slowly; it is off by default, so switch it off when you are done.',
}, textGen)

registerDict('crystal', { zh, en, text })
