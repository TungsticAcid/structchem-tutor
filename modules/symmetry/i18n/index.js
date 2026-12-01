/**
 * 国际化模块（中英双语）
 * 单例 + t()；语言持久化 localStorage；切换时派发 'langchange' 事件。
 * 术语采用晶体学/群论标准表述：symmetry elements / character table / principal axis /
 * mirror plane / inversion center / improper rotation axis / stabilizer / orbit 等。
 */
import { POINT_GROUP_NAMES, POINT_GROUP_SYSTEM } from '../engine/groupTable.js'
// ★ 把本区的字典**注册进共享运行时**：统一壳用 `startAutoSweep(document.body)` 扫 DOM，
//   而它只认真实注册过的字典。不注册的表现是"壳里别的页面都变了、点群观鉴页没变"，
//   并且**不报错**。`packages/i18n` 零依赖，不会引入新的环。
import { registerDict } from '../../../packages/i18n/index.js'

const LANG_KEY = 'symmetry_viewer_lang'

/**
 * 界面文案（zh 为默认，亦作回退）
 *
 * ★ 导出它**只是为了让覆盖率守卫看得见**（`tools/check-i18n.mjs` 靠 import 字典模块
 *   来读"哪些中文原文已被登记"）。不导出的话守卫读到的是一个空字典 —— 于是它会
 *   把已经做完的对称模块报成 263 条未覆盖，而**一个对已完成区域误报的守卫只会被忽略**。
 *   行为上没有任何变化：模块内部照旧用 MESSAGES。
 */
export const MESSAGES = {
  zh: {
    brand: '点群观鉴',
    hint: '左键拖动旋转 · 右键拖动平移 · 滚轮缩放 · 双击复位',
    'tool.symmetry': '对称元素',
    'tool.labels': '标签',
    'tool.aux': '辅助几何',
    'tool.auxTitle': '显示当前结构的辅助几何参考（立方体/二面角矩形），部分结构支持',
    'tool.atomLabel': '原子标签',
    'tool.settings': '设置',
    'tool.settingsTitle': '自定义外观与颜色',
    'ex.molecule': '分子示例',
    'ex.crystal': '晶体示例',
    'info.symSection': '对称元素',
    'info.none': '（无）',
    'ct.title': '特征标表',
    'ct.irreps': '不可约表示',
    'ct.linear': '线性 & 旋转',
    'ct.quad': '二次函数',
    'set.title': '外观设置',
    'set.lang': '语言',
    'set.bg': '背景色',
    'set.atomScale': '原子缩放',
    'set.stick': '键粗细',
    'set.symScale': '对称元素大小',
    'set.labelFont': '标签字号',
    'set.elemColorSec': '元素颜色',
    'set.symColorSec': '对称元素颜色',
    'set.reset': '恢复默认设置',
    'set.emptyHint': '（加载分子后可设置）',
  // ★ 与上一条分开：分子**已经**加载、只是这个点群里除 E 之外没有别的对称元素时用这句
  //   （用户报：C1 点群下显示"加载分子后可设置"不合理 —— 分子明明已经打开了）
  'set.noSymElementHint': '这个点群里除恒等操作 E 之外没有其他对称元素，没有可着色的对象',

    // ================= 练习闭环（P1–P5）=================
    // ★ 用户第 7 条：点群观鉴的练习套用轨道的流程 —— 知识点选择 → 讲解（LLM）→
    //   出题卡（4 选项）→ 本地判定 → 讲评 → 追问。这里放这套流程与题目的全部文案。
    // ★ 答案一律由引擎算（见 core/question-engine.js 顶部），文案只负责"怎么问"。
    'symmetry.kp.P1': '对称操作与对称元素',    'symmetry.kp.P2': '点群判定与群阶',
    'symmetry.kp.P3': '群表示与特征标表',
    'symmetry.kp.P4': '红外 / 拉曼活性与互斥规则',
    'symmetry.kp.P5': '空间群与晶体对称',
    'symmetry.kp.mastered': '已掌握',
    'symmetry.kp.learning': '在学',
    'symmetry.kp.review': '待复习',
    'symmetry.kp.untouched': '未练',
    'symmetry.kp.unknown': '没有这个知识点：{kp}',
    'symmetry.mastery.recommendNote': '按掌握度从低到高推荐；同分时优先与当前结构点群相关的知识点。',

    'symmetry.qe.pick.title': '选择要练习的知识点：',
    'symmetry.qe.goQuiz': '我懂了，出题吧 →',
    'symmetry.qe.asking': '出题中…',
    'symmetry.qe.card.kp': '知识点 {kp} · 难度 {difficulty}',
    'symmetry.qe.diff.basic': '基础',
    'symmetry.qe.diff.core': '核心',
    'symmetry.qe.diff.challenge': '进阶',
    'symmetry.qe.fb.ok': '✓ 答对了',
    'symmetry.qe.fb.bad': '✗ 不对',
    'symmetry.qe.cite': '依据：知识条目 {id}',
    'symmetry.qe.goto': '去看这个分子 →',
    'symmetry.qe.gotoDone': '已切到示例「{id}」',
    'symmetry.qe.explainNote': '讲解只引用这些条目；点群符号、阶与特征标都从模块引擎取，不要自己判断。',
    'symmetry.qe.agent.explain': '我想练「{name}」（{kp}）。请先用两三句话讲清这个知识点的判据与常见坑，**不要出题**——讲完我来点「出题吧」。',
    'symmetry.qe.agent.right': '我刚才答对了 {id} 这道题。题干：{stem}（选项：{options}）请用一句话确认关键判据，再问我一个难度相当的小追问。',
    'symmetry.qe.agent.wrong': '我刚才在 {id} 这道题选了第 {chosen} 项「{chosenText}」（正确是第 {correct} 项「{correctText}」）。题干：{stem}（选项：{options}）请针对我可能混淆的地方讲两句，不要重复整段讲解。',
    'symmetry.qe.err.unknownKp': '没有知识点「{kp}」；可用的有：{list}',
    'symmetry.qe.err.generateFailed': '「{kp}」这一档这次没能凑出四个不重复的选项，请再点一次出题。',
    'symmetry.qe.err.noPanel': '面板还没就绪，稍后再试。',
    'symmetry.qe.err.noQuestion': '这道题已经不在本轮的题库里了，请重新出题。',
    'symmetry.qe.err.noExample': '这道题不绑定具体示例。',
    'symmetry.qe.err.gotoFailed': '切到该示例失败：{msg}',

    // ★ 题干里**不给点群符号**：原先三条题干都把 `{symbol}` 印在问学生的句子里，
    //   而 P3 的题型又常问"某点群的特征标表某格是多少"—— 等于把答案的范围先缩小了。
    //   去掉之后学生得先自己判定点群，题目反而更贴近 P1/P2 的教学目标。
    'symmetry.q1.count.stem': '分子「{title}」中，除恒等操作 E 之外一共有几个对称元素？',
    'symmetry.q1.count.exp': '程序在「{title}」的结构里找出 {n} 个对称元素：{kinds}（{symbol}）。★ E 是恒等**操作**，不是对称元素 —— 这是最常混的一处。',
    'symmetry.q1.axis.stem': '分子「{title}」的最高次主轴是几重轴？',
    'symmetry.q1.axis.opt': '{n} 重轴',
    'symmetry.q1.axis.exp': '程序在「{title}」里找到的最高次旋转轴是 **{n} 重轴**，它定义了主轴的阶；其余旋转轴都绕它排布（{symbol}）。',
    'symmetry.q1.notop.stem': '分子「{title}」（{symbol}）的对称操作里，下列哪一项**不存在**？',
    'symmetry.q1.notop.opt': '{op}',
    'symmetry.q1.notop.exp': '该点群的对称操作是：{list} —— 里面没有 {wrong}，所以答案是它。',
    'symmetry.q2.group.stem': '分子「{title}」{formula} 属于哪个点群？',
    'symmetry.q2.group.exp': '程序识别「{title}」为 **{symbol}**（{name}）。判群顺序：先找最高次主轴，再看有没有垂直于主轴的 C₂ 轴，最后看有没有 σh / i。',
    'symmetry.q2.order.stem': '分子「{title}」所属点群的阶是多少？（阶 = 对称操作的总数）',
    'symmetry.q2.order.exp': '{symbol} 的阶是 **{n}**，它的操作是：{ops}。',
    'symmetry.q3.linear.stem': '在 {symbol} 点群的特征标表里，沿 {axis} 方向的一次函数（例如 p_{axis} 轨道）属于哪个不可约表示？',
    'symmetry.q3.linear.exp': '{symbol} 的特征标表里，只有 **{label}** 这一行的「线性」栏包含 {axis} —— 「某函数属于哪个不可约表示」就是这么查出来的。',
    'symmetry.q3.char.stem': '{symbol} 的特征标表里，{label} 这一行在 {cls} 这一列上的特征标是多少？',
    'symmetry.q3.char.exp': '{symbol} 的特征标表：{label} 行 × {cls} 列 = **{v}**。特征标记的是「这个操作把该不可约表示的基函数变成了什么样」。',
    'symmetry.q4.ir.stem': '{symbol} 点群里，下列哪个不可约表示是**红外活性**的？',
    'symmetry.q4.ir.exp': '红外活性的判据是「与 x、y、z 之一同类」。{symbol} 里 **{label}** 的线性栏非空，所以它红外活性。',
    'symmetry.q4.raman.stem': '{symbol} 点群里，下列哪个不可约表示是**拉曼活性**的？',
    'symmetry.q4.raman.exp': '拉曼活性的判据是「与二次项（x²、xy、xz…）之一同类」。{symbol} 里 **{label}** 的二次函数栏非空，所以它拉曼活性。',
    'symmetry.q4.mutex.stem': '分子「{title}」属于 {symbol} 点群。它的红外活性与拉曼活性是什么关系？',
    'symmetry.q4.mutex.yes': '互斥：红外活性的模式拉曼不活性，反之亦然',
    'symmetry.q4.mutex.no': '不互斥：同一个模式可以既红外活性又拉曼活性',
    'symmetry.q4.mutex.always': '所有模式都既红外活性又拉曼活性',
    'symmetry.q4.mutex.never': '所有模式都既不红外活性也不拉曼活性',
    'symmetry.q4.mutex.expYes': '{symbol} **含有反演中心 i**（程序在它的对称元素里查到了 i）—— 有 i 时红外与拉曼互不相容，这就是互斥规则。',
    'symmetry.q4.mutex.expNo': '{symbol} **不含反演中心 i**（程序在它的对称元素里没查到 i）—— 没有 i 时互斥规则不适用，同一个模式可以既红外活性又拉曼活性。',
    'symmetry.q5.trans.stem': '晶体结构中比分子多出的那一类对称操作是什么？',
    'symmetry.q5.trans.opt.ok': '平移（以及「平移＋旋转/反映」的复合操作）',
    'symmetry.q5.trans.opt.a': '反演',
    'symmetry.q5.trans.opt.b': '反映',
    'symmetry.q5.trans.opt.c': '旋转',
    'symmetry.q5.trans.exp': '分子是有限的、晶体是无限周期的 —— 所以晶体的对称操作里**包含平移**；而平移没有不动点，分子点群那套「所有元素交于一点」的描述就不够用了（知识条目 P5-1）。',
    'symmetry.q5.point.stem': '把一个空间群里的平移操作全部去掉，剩下的操作集合构成什么？',
    'symmetry.q5.point.opt.ok': '该晶体的点群',
    'symmetry.q5.point.opt.a': '晶系',
    'symmetry.q5.point.opt.b': '布拉维点阵型式',
    'symmetry.q5.point.opt.c': '另一个空间群',
    'symmetry.q5.point.exp': '空间群里每个操作都能写成「点式部分 + 平移部分」；丢掉平移部分后，剩下的点式部分所成的群就是该晶体的**点群**（知识条目 P5-2）。',
    'symmetry.q5.screw.stem': '空间群符号里的 2₁ 表示什么？',
    'symmetry.q5.screw.opt.ok': '二重螺旋轴：转 180° 之后沿轴平移半个周期',
    'symmetry.q5.screw.opt.a': '纯二重旋转轴（不带平移）',
    'symmetry.q5.screw.opt.b': '垂直于该轴的镜面',
    'symmetry.q5.screw.opt.c': '反演中心',
    'symmetry.q5.screw.exp': '螺旋轴 nₘ 是「转 360°/n 再沿轴平移 m/n 个周期」；2₁ 就是转 180° 再平移 1/2 周期，**丢掉平移之后**才是纯 C₂ 轴（知识条目 P5-3）。',
    'anim.playTitle': '播放对称操作动画',
    'anim.toggle': '播放/暂停',
    'anim.reset': '重置变换',
    'anim.inverse': '逆变换',
    'anim.again': '再次操作',
    'anim.close': '关闭动画',
    'anim.progress': '动画进度',
    'anim.speed': '旋转角速度（°/s）',
    'anim.dur': '反映/反演时长（ms）',
    'orb.title': '等价原子 / 稳定化子',
    'orb.orbit': '等价原子',
    'orb.stabilizer': '稳定化子',
    'orb.order': '群阶',
    'orb.hint': '单击原子查看其群论轨道与稳定化子',
    'elem.C2': '二重旋转轴', 'elem.C3': '三重旋转轴', 'elem.C4': '四重旋转轴',
    'elem.C5': '五重旋转轴', 'elem.C6': '六重旋转轴', 'elem.C∞': '分子主轴（无限阶）',
    'elem.S4': '四重旋反轴', 'elem.S5': '五重旋反轴', 'elem.S6': '六重旋反轴', 'elem.S8': '八重旋反轴',
    // ★ 这三个原先漏了：UI 上会直接露出 `elem.S∞` 这种**原始键**
    //   （实机在 CO₂ 的 S∞ 行 tooltip 里抓到）。缺键不会报错、只会显示键名，所以三种都补齐。
    'elem.S3': '三重旋反轴', 'elem.S10': '十重旋反轴', 'elem.S∞': '无穷阶旋反轴',
    'elem.sigma': '对称面', 'elem.sigma_v': '竖直对称面', 'elem.sigma_d': '对角对称面', 'elem.sigma_h': '水平对称面',
    'elem.i': '反演中心', 'elem.E': '恒等元素',
    // ★ 组头「同选」复选框的 tooltip（用户："支持对同类对称元素全选"）
    'elem.selectAllSame': '全选 / 取消这一类',
    /**
     * 无穷多族的 tooltip 补充（见 ui/info.js 的 isInfiniteFamily）。
     * ★ 清单里**不再给名字加 ∞ 前缀**（那样会与计数列重复成「∞C₂ ×∞」，
     *   用户问"这是啥意思"）；特征标表/教科书的写法改在这里交代，两处口径对得上。
     */
    'elem.infFamilyHint': '（这一类有无穷多个，特征标表里写作 {notation}）',
  },
  en: {
    brand: 'Point Group Explorer',
    hint: 'Drag to rotate · Right-drag to pan · Wheel to zoom · Double-click to reset',
    'tool.symmetry': 'Symmetry elements',
    'tool.labels': 'Labels',
    'tool.aux': 'Aux geometry',
    'tool.auxTitle': 'Show auxiliary reference geometry (cube/dihedral planes), where supported',
    'tool.atomLabel': 'Atom labels',
    'tool.settings': 'Settings',
    'tool.settingsTitle': 'Customize appearance & colors',
    'ex.molecule': 'Molecule examples',
    'ex.crystal': 'Crystal examples',
    'info.symSection': 'Symmetry elements',
    'info.none': '(none)',
    'ct.title': 'Character table',
    'ct.irreps': 'Irreducible reps.',
    'ct.linear': 'Linear & rotation',
    'ct.quad': 'Quadratic',
    'set.title': 'Appearance',
    'set.lang': 'Language',
    'set.bg': 'Background',
    'set.atomScale': 'Atomic scale',
    'set.stick': 'Bond radius',
    'set.symScale': 'Symmetry element size',
    'set.labelFont': 'Label font size',
    'set.elemColorSec': 'Element colors',
    'set.symColorSec': 'Symmetry element colors',
    'set.reset': 'Restore defaults',
    'set.emptyHint': '(load a molecule to customize)',
  'set.noSymElementHint': 'This point group has no symmetry elements other than the identity E, so there is nothing to colour',

    // ================= Practice loop (P1–P5) =================
    'symmetry.kp.P1': 'Symmetry operations and elements',
    'symmetry.kp.P2': 'Point-group assignment and group order',
    'symmetry.kp.P3': 'Group representations and character tables',
    'symmetry.kp.P4': 'IR / Raman activity and the rule of mutual exclusion',
    'symmetry.kp.P5': 'Space groups and crystal symmetry',
    'symmetry.kp.mastered': 'mastered',
    'symmetry.kp.learning': 'learning',
    'symmetry.kp.review': 'to review',
    'symmetry.kp.untouched': 'not practised',
    'symmetry.kp.unknown': 'No such knowledge point: {kp}',
    'symmetry.mastery.recommendNote': 'Lowest mastery first; ties prefer knowledge points related to the current structure\'s point group.',

    'symmetry.qe.pick.title': 'Choose a knowledge point to practise:',
    'symmetry.qe.goQuiz': 'Got it — give me a question →',
    'symmetry.qe.asking': 'Preparing a question…',
    'symmetry.qe.card.kp': 'Knowledge point {kp} · difficulty {difficulty}',
    'symmetry.qe.diff.basic': 'basic',
    'symmetry.qe.diff.core': 'core',
    'symmetry.qe.diff.challenge': 'advanced',
    'symmetry.qe.fb.ok': '✓ Correct',
    'symmetry.qe.fb.bad': '✗ Not quite',
    'symmetry.qe.cite': 'Source: knowledge entry {id}',
    'symmetry.qe.goto': 'Show me this molecule →',
    'symmetry.qe.gotoDone': 'Switched to example "{id}"',
    'symmetry.qe.explainNote': 'Explain using only these entries; take point-group symbols, orders and characters from the module engine — never judge them yourself.',
    'symmetry.qe.agent.explain': 'I want to practise "{name}" ({kp}). Explain the criteria and the common pitfalls in two or three sentences first, and **do not give a question yet** — I will click "give me a question" when ready.',
    'symmetry.qe.agent.right': 'I just answered {id} correctly. The question was: {stem} (options: {options}) Confirm the key criterion in one sentence, then ask me a short follow-up of similar difficulty.',
    'symmetry.qe.agent.wrong': 'For {id} I chose option {chosen} "{chosenText}" (the correct one is option {correct} "{correctText}"). The question was: {stem} (options: {options}) Explain in two sentences where I probably got confused; do not repeat the whole explanation.',
    'symmetry.qe.err.unknownKp': 'No knowledge point "{kp}"; available: {list}',
    'symmetry.qe.err.generateFailed': 'Could not build four distinct options for "{kp}" this time — please click again.',
    'symmetry.qe.err.noPanel': 'The panel is not ready yet; please try again shortly.',
    'symmetry.qe.err.noQuestion': 'That question is no longer in this session\'s bank — please generate a new one.',
    'symmetry.qe.err.noExample': 'This question is not tied to a specific example.',
    'symmetry.qe.err.gotoFailed': 'Could not switch to that example: {msg}',

    'symmetry.q1.count.stem': 'In the molecule "{title}", apart from the identity operation E, how many symmetry elements are there?',
    'symmetry.q1.count.exp': 'The engine found {n} symmetry elements in "{title}": {kinds} ({symbol}). ★ E is the identity **operation**, not a symmetry element — the most common mix-up.',
    'symmetry.q1.axis.stem': 'What is the order of the principal axis of "{title}"?',
    'symmetry.q1.axis.opt': 'a {n}-fold axis',
    'symmetry.q1.axis.exp': 'The highest-order rotation axis the engine found in "{title}" is a **{n}-fold** axis; it defines the principal axis, and the other axes are arranged around it ({symbol}).',
    'symmetry.q1.notop.stem': 'Which of the following is **not** a symmetry operation of "{title}" ({symbol})?',
    'symmetry.q1.notop.opt': '{op}',
    'symmetry.q1.notop.exp': 'The operations of this point group are: {list} — {wrong} is not among them, so it is the answer.',
    'symmetry.q2.group.stem': 'Which point group does "{title}" {formula} belong to?',
    'symmetry.q2.group.exp': 'The engine identifies "{title}" as **{symbol}** ({name}). Order of decisions: find the highest-order axis, then look for C₂ axes perpendicular to it, then check for σh / i.',
    'symmetry.q2.order.stem': 'What is the order of the point group that "{title}" belongs to? (order = total number of symmetry operations)',
    'symmetry.q2.order.exp': 'The order of {symbol} is **{n}**; its operations are: {ops}.',
    'symmetry.q3.linear.stem': 'In the character table of {symbol}, which irreducible representation does a linear function along {axis} (e.g. a p_{axis} orbital) belong to?',
    'symmetry.q3.linear.exp': 'In the {symbol} character table only the **{label}** row lists {axis} under "linear" — that is exactly how "which irrep does this function belong to" is answered.',
    'symmetry.q3.char.stem': 'In the {symbol} character table, what is the character of the {label} row in the {cls} column?',
    'symmetry.q3.char.exp': '{symbol} character table: row {label} × column {cls} = **{v}**. A character records what the operation does to the basis functions of that irrep.',
    'symmetry.q4.ir.stem': 'In {symbol}, which irreducible representation is **IR active**?',
    'symmetry.q4.ir.exp': 'IR activity requires the irrep to be of the same species as x, y or z. In {symbol}, the "linear" entry of **{label}** is non-empty, so it is IR active.',
    'symmetry.q4.raman.stem': 'In {symbol}, which irreducible representation is **Raman active**?',
    'symmetry.q4.raman.exp': 'Raman activity requires the same species as a quadratic (x², xy, xz…). In {symbol}, the "quadratic" entry of **{label}** is non-empty, so it is Raman active.',
    'symmetry.q4.mutex.stem': 'The molecule "{title}" belongs to {symbol}. How are its IR and Raman activities related?',
    'symmetry.q4.mutex.yes': 'Mutually exclusive: an IR-active mode is Raman inactive, and vice versa',
    'symmetry.q4.mutex.no': 'Not mutually exclusive: the same mode can be both IR and Raman active',
    'symmetry.q4.mutex.always': 'Every mode is both IR and Raman active',
    'symmetry.q4.mutex.never': 'Every mode is neither IR nor Raman active',
    'symmetry.q4.mutex.expYes': '{symbol} **has a centre of inversion i** (the engine found i among its symmetry elements) — with i, IR and Raman are mutually exclusive: the rule of mutual exclusion.',
    'symmetry.q4.mutex.expNo': '{symbol} **has no centre of inversion i** (the engine did not find i) — without i the rule does not apply, so one mode can be both IR and Raman active.',
    'symmetry.q5.trans.stem': 'Which kind of symmetry operation appears in crystals but not in molecules?',
    'symmetry.q5.trans.opt.ok': 'Translation (and combinations of translation with rotation/reflection)',
    'symmetry.q5.trans.opt.a': 'Inversion',
    'symmetry.q5.trans.opt.b': 'Reflection',
    'symmetry.q5.trans.opt.c': 'Rotation',
    'symmetry.q5.trans.exp': 'Molecules are finite, crystals are infinite and periodic — so crystal symmetry operations **include translation**. Translation has no fixed point, which is why the molecular point-group picture is no longer enough (knowledge entry P5-1).',
    'symmetry.q5.point.stem': 'If all translations are removed from a space group, what do the remaining operations form?',
    'symmetry.q5.point.opt.ok': 'The point group of that crystal',
    'symmetry.q5.point.opt.a': 'The crystal system',
    'symmetry.q5.point.opt.b': 'The Bravais lattice type',
    'symmetry.q5.point.opt.c': 'Another space group',
    'symmetry.q5.point.exp': 'Every operation of a space group can be written as "point part + translation part"; dropping the translations leaves the point parts, which form the **point group** of the crystal (knowledge entry P5-2).',
    'symmetry.q5.screw.stem': 'What does the 2₁ in a space-group symbol mean?',
    'symmetry.q5.screw.opt.ok': 'A twofold screw axis: rotate 180° then translate half a repeat period along the axis',
    'symmetry.q5.screw.opt.a': 'A pure twofold rotation axis (no translation)',
    'symmetry.q5.screw.opt.b': 'A mirror plane perpendicular to that axis',
    'symmetry.q5.screw.opt.c': 'A centre of inversion',
    'symmetry.q5.screw.exp': 'A screw axis nₘ means "rotate by 360°/n, then translate by m/n of a period along the axis"; 2₁ is 180° plus half a period, and only **after dropping the translation** does it become a pure C₂ axis (knowledge entry P5-3).',
    'anim.playTitle': 'Play symmetry operation animation',
    'anim.toggle': 'Play/Pause',
    'anim.reset': 'Reset transform',
    'anim.inverse': 'Inverse operation',
    'anim.again': 'Apply again',
    'anim.close': 'Close animation',
    'anim.progress': 'Animation progress',
    'anim.speed': 'Rotation speed (°/s)',
    'anim.dur': 'Reflection/inversion duration (ms)',
    'orb.title': 'Equivalent atoms / stabilizer',
    'orb.orbit': 'Equivalent atoms',
    'orb.stabilizer': 'Stabilizer',
    'orb.order': 'order',
    'elem.C2': 'twofold rotation axis', 'elem.C3': 'threefold rotation axis', 'elem.C4': 'fourfold rotation axis',
    'elem.C5': 'fivefold rotation axis', 'elem.C6': 'sixfold rotation axis', 'elem.C∞': 'principal axis (infinite order)',
    'elem.S4': 'fourfold improper rotation axis', 'elem.S5': 'fivefold improper rotation axis',
    'elem.S6': 'sixfold improper rotation axis', 'elem.S8': 'eightfold improper rotation axis',
    // ★ 同 zh 侧：这三个原先漏了，UI 会露出原始键 `elem.S∞`
    'elem.S3': 'threefold improper rotation axis', 'elem.S10': 'tenfold improper rotation axis',
    'elem.S∞': 'improper rotation axis (infinite order)',
    'elem.sigma': 'mirror plane', 'elem.sigma_v': 'vertical mirror plane', 'elem.sigma_d': 'dihedral mirror plane', 'elem.sigma_h': 'horizontal mirror plane',
    'elem.i': 'inversion center', 'elem.E': 'identity element',
    'elem.selectAllSame': 'Select / deselect this whole class',
    'elem.infFamilyHint': ' (there are infinitely many of these; character tables write them {notation})',
  }
}

/** 点群英文名（zh 通返回上 groupTable 的中文名） */
const EN_GROUP_NAMES = {
  'C1': 'Trivial / identity group', 'Ci': 'Inversion group', 'Cs': 'Mirror group',
  'C2': 'twofold rotation group', 'C3': 'threefold rotation group', 'C4': 'fourfold rotation group', 'C6': 'sixfold rotation group',
  'C2v': 'C₂ᵥ group (twofold rotation + vertical mirrors)', 'C3v': 'C₃ᵥ group (threefold rotation + vertical mirrors)',
  'C4v': 'C₄ᵥ group (fourfold rotation + vertical mirrors)', 'C6v': 'C₆ᵥ group (sixfold rotation + vertical mirrors)',
  'C2h': 'C₂ₕ group (twofold rotation + horizontal mirror)', 'C3h': 'C₃ₕ group (threefold rotation + horizontal mirror)',
  'C4h': 'C₄ₕ group (fourfold rotation + horizontal mirror)', 'C6h': 'C₆ₕ group (sixfold rotation + horizontal mirror)',
  'D2': 'dihedral group', 'D3': 'dihedral group', 'D4': 'dihedral group', 'D6': 'dihedral group',
  'D2h': 'D₂ₕ group (dihedral + horizontal mirror)', 'D3h': 'D₃ₕ group (dihedral + horizontal mirror)',
  'D4h': 'D₄ₕ group (dihedral + horizontal mirror)', 'D6h': 'D₆ₕ group (dihedral + horizontal mirror)',
  'D2d': 'D₂d group (dihedral + diagonal mirrors)', 'D3d': 'D₃d group (dihedral + diagonal mirrors)',
  'D4d': 'D₄d group (dihedral + diagonal mirrors)', 'D6d': 'D₆d group (dihedral + diagonal mirrors)',
  'S4': 'fourfold improper rotation group', 'S6': 'sixfold improper rotation group', 'S8': 'eightfold improper rotation group',
  'C5': 'fivefold rotation group', 'C5v': 'C₅ᵥ group (fivefold rotation + vertical mirrors)',
  'C5h': 'C₅ₕ group (fivefold rotation + horizontal mirror)',
  'D5': 'dihedral group (5-fold)', 'D5h': 'D₅ₕ group (dihedral + horizontal mirror)', 'D5d': 'D₅d group (dihedral + diagonal mirrors)',
  'T': 'tetrahedral rotation group', 'Td': 'full tetrahedral group', 'Th': 'tetrahedral with inversion group',
  'O': 'octahedral rotation group', 'Oh': 'full octahedral group',
  'I': 'icosahedral rotation group', 'Ih': 'full icosahedral group',
  'C∞v': 'linear group (non-centrosymmetric)', 'D∞h': 'linear group (centrosymmetric)', 'Kh': 'spherical group (free atom)'
}

/**
 * 中文原文 → 英文（**扫描替换**与 `tr()` 用的那张表）
 *
 * ---------------------------------------------------------------------------
 * 为什么本模块要再有一张 text 表（已经有 MESSAGES 了）
 * ---------------------------------------------------------------------------
 * `MESSAGES` 是**键 → 文案**，只有写 `t('tool.labels')` 的地方才用得上。
 * 而本模块（以及从上游移植来的 markup）里有大量**中文原文直接写在代码/模板里**的位置：
 * 动作词汇表的 `label`/`desc`、工具的 `description`、错误信息、示例名……
 * 逐条改成 `t('key')` 会动到上百处、把移植代码的"逐字忠实"破坏掉。
 * 于是沿用本仓统一的另一条路：**中文原文 → 译文**，取值时 `tr()` 惰性查表。
 *
 * ★ 点群名与晶系名是**派生**出来的（见下面），不是手抄的 ——
 *   手抄一份会与 `groupTable.js` 漂移，而那份漂移没有任何守卫。
 */
const groupText = {}
for (const [symbol, zhName] of Object.entries(POINT_GROUP_NAMES)) {
  // EN_GROUP_NAMES 里没有的符号就跳过（宁可漏译也不要造一个假名字）
  if (zhName && EN_GROUP_NAMES[symbol]) groupText[zhName] = EN_GROUP_NAMES[symbol]
}
/** 晶系名（`POINT_GROUP_SYSTEM` 的值域只有 7 个，手写一次比派生更清楚） */
const SYSTEM_TEXT = {
  '三斜': 'Triclinic', '单斜': 'Monoclinic', '正交': 'Orthorhombic',
  '四方': 'Tetragonal', '三方': 'Trigonal', '六方': 'Hexagonal', '立方': 'Cubic',
}

export const text = Object.assign(
  {},
  groupText,
  SYSTEM_TEXT,
  {
    // ---- 结构默认标题（`createMolecule` / `createCrystal` 的兜底）----
    '分子': 'Molecule',
    '晶体': 'Crystal',

    // ---- 内置示例的显示名（与 examples-index.js 的 titleEn 一致）----
    '甲烷': 'Methane',
    '过氧化氢': 'Hydrogen peroxide',
    '苯': 'Benzene',
    '氨': 'Ammonia',
    '水': 'Water',
    '二氧化碳': 'Carbon dioxide',
    '氢氰酸': 'Hydrogen cyanide',
    '乙烯': 'Ethylene',
    '氯溴甲烷': 'Bromochloromethane',
    '(E)-1,2-二氯乙烯': '(E)-1,2-Dichloroethene',
    '三氟化硼': 'Boron trifluoride',
    '四氟化氙': 'Xenon tetrafluoride',
    '丙二烯': 'Allene (propadiene)',
    '乙烷（交叉式构象）': 'Ethane (staggered)',
    '六氟化硫': 'Sulfur hexafluoride',
    '五氟化碘': 'Iodine pentafluoride',
    '一溴一氯一氟甲烷': 'Bromochlorofluoromethane',
    '茂': 'Cyclopentadienyl anion',
    '环八硫': 'Octasulfur',
    '二茂铁': 'Ferrocene',
    '富勒烯': 'Buckminsterfullerene',
    '联苯（扭曲构象）': 'Biphenyl (twisted)',
    '内消旋酒石酸': 'meso-Tartaric acid',
    '三苯甲烷': 'Triphenylmethane',
    '三乙二胺合钴': 'Tris(ethylenediamine)cobalt',
    'NaCl（岩盐）': 'NaCl (rock salt)',
    'CsCl（氯化铯）': 'CsCl (caesium chloride)',
    // XYZ 注释行（数据，不进界面；给了英文等价值以免将来被哪个入口直接显示出来）
    '三苯甲烷 C19H16 (C3)': 'Triphenylmethane C19H16 (C3)',
    '环八硫 S8 (D4d)': 'Octasulfur S8 (D4d)',
    '三乙二胺合钴 [Co(en)3]3+ C6H24CoN6 (D3)': 'Tris(ethylenediamine)cobalt(III) [Co(en)3]3+ C6H24CoN6 (D3)',

    // ---- 特征标表的列标题 ----
    'd 轨道': 'd orbitals',
    'd, g…（偶）': 'd, g… (even)',
    'p, f…（奇）': 'p, f… (odd)',
    '连续球对称群': 'Continuous spherical symmetry group',

    // ---- 动作词汇表：label 给用户（动作气泡），desc/params/group 给模型 ----
    '切换分子': 'Switch molecule',
    '结构': 'Structure',
    '切换到指定示例分子。id 必须来自 listExamples 的返回值，不可编造。':
      'Switch to a given example molecule. The id must come from listExamples; never invent one.',
    '显示/隐藏对称元素': 'Show/hide symmetry elements',
    '显示': 'Show',
    '对称元素的**总开关**。关掉后所有轴/面/中心都不画（逐个显隐见 setElementVisible）。':
      'Master switch for symmetry elements. When off, no axis/plane/center is drawn (per-element control: setElementVisible).',
    '显示/隐藏对称元素标签': 'Show/hide symmetry element labels',
    'C₂、σv 这类文字标签的开关。讲「哪个是主轴」时打开更有用。':
      'Toggles text labels such as C₂ and σv. Useful when explaining which axis is the principal one.',
    '显示/隐藏辅助几何': 'Show/hide auxiliary geometry',
    '立方体/二面角等辅助线框——用来展示「四面体方向」「二面角」这类空间关系。':
      'Auxiliary wireframes (cube / dihedral planes) for showing spatial relations such as tetrahedral directions and dihedral angles.',
    '显示/隐藏原子标签': 'Show/hide atom labels',
    '在原子球心显示元素符号。': 'Show element symbols at the centre of each atom.',
    '逐个显隐对称元素': 'Show/hide one symmetry element',
    '显示或隐藏**某一个**对称元素。key 必须来自 queryPointGroup 返回的 elements[].key':
      'Show or hide **one** symmetry element. The key must come from elements[].key returned by queryPointGroup',
    '（形如 C2#1、sigma#2），**不可编造**。讲「只留主轴」时用它逐个关掉其余的。':
      '(of the form C2#1, sigma#2) — never invent one. Use it to turn off all but the principal axis.',
    '一键全显/全隐': 'Show/hide all at once',
    '把所有对称元素一起显示或隐藏。比逐个下发省一轮。':
      'Show or hide every symmetry element at once — saves a round compared with doing it one by one.',
    '播放对称操作': 'Play symmetry operation',
    '演示': 'Demonstration',
    '把**某一个**对称元素对应的操作演出来（分子会沿该操作运动回原位）。':
      'Animate the operation of **one** symmetry element (the molecule moves along it and returns to its original position).',
    'key 必须来自 queryPointGroup 的 elements[].key。':
      'The key must come from elements[].key returned by queryPointGroup.',
    '停止动画': 'Stop animation',
    '停止正在播放的对称操作动画。': 'Stop the symmetry-operation animation that is playing.',
    '选中/取消选中原子': 'Select/deselect an atom',
    '选中某个原子后，页面会显示它的**等价原子**（能被对称操作互相映到的那些）':
      'Selecting an atom makes the page show its **equivalent atoms** (those mapped onto each other by symmetry operations)',
    '与**稳定化子**（让它保持不动的那些操作）。key 为 null 表示取消选中。':
      'and its **stabilizer** (the operations that leave it fixed). A null key deselects.',
    '原子 key 来自 queryPointGroup 或页面上点选的结果。':
      'Atom keys come from queryPointGroup or from clicking in the page.',
    '切换界面语言': 'Switch interface language',
    '外观': 'Appearance',
    '中英文切换。': 'Switch between Chinese and English.',

    // ---- 感知/痕迹里给模型的字段标签与状态串 ----
    // ★ 模块名与页面品牌名统一为「点群观鉴」（取自参赛配图；此前两处叫法不同）
    '点群观鉴': 'Point Group Explorer',
    '打开点群观鉴页面': 'Open the Point Group Explorer page',
    '点群变化': 'Point group changed',
    '对称元素开关': 'Symmetry element switch',
    '对称元素标签': 'Symmetry element labels',
    '辅助几何': 'Auxiliary geometry',
    '原子标签': 'Atom labels',
    '对称元素逐个显隐': 'Per-element visibility',
    '选中原子': 'Selected atom',
    '播放对称操作': 'Played symmetry operation',
    '播放计数': 'Playback count',
    '界面语言': 'Interface language',
    '【当前状态】模块 symmetry': '[Current state] module symmetry',
    '；点群': '; point group',
    '（未识别）': '(not identified)',
    '；对称元素': '; symmetry elements',
    '个': 'items',
    '（**当前已整体隐藏**）': '(**currently hidden as a whole**)',
    '；其中隐藏了：': '; hidden among them: ',
    '；选中原子': '; selected atom',
    '【交互】空闲': '[Interaction] idle',
    '；切换次数': '; switch count',
    '；最近动作': '; recent actions',
    '（无）': '(none)',

    // ---- 模块入口（greeting 进 DOM；roleHint 进模型上下文）----
    '我是结构化学教学智能体 · 点群观鉴': "I'm the structural chemistry teaching agent · Point Group Explorer",
    '我能识别分子与晶体的点群、列出对称元素，也能把对称操作演出来。':
      'I can identify the point group of molecules and crystals, list their symmetry elements, and act out symmetry operations.',
    '试试：': 'Try:',
    '· 「水分子是什么点群，有哪些对称元素」': '· "What point group is water, and which symmetry elements does it have?"',
    '· 「只显示主轴，然后播放这个对称操作」': '· "Show only the principal axis, then play that symmetry operation"',
    '· 「苯的 C₂′ 与 C₂″ 有什么区别」': '· "What is the difference between the C₂′ and C₂″ axes of benzene?"',
    '你正在使用**点群观鉴**模块。': 'You are working in the **Point Group Explorer** module.',
    '★ 点群符号与对称元素清单**一律用 queryPointGroup 取得**，不要凭记忆判断——':
      '★ Always obtain point-group symbols and symmetry-element lists with queryPointGroup; never decide from memory —',
    '「水是 C2v」你当然记得，但「联苯是 D2h 还是 D2d」这类正是本模块要解决的问题，':
      'you of course remember that water is C2v, but questions like "is biphenyl D2h or D2d" are exactly what this module settles,',
    '而它与你的记忆不一致时，正确的一方永远是从结构算出来的那个。':
      'and when it disagrees with your memory, the one computed from the structure is always right.',
    '讲解时常与群论概念（对称元素、共轭类、不可约表示）配合；特征标表数据在知识库里。':
      'When explaining, tie it to group-theory concepts (symmetry elements, conjugacy classes, irreducible representations); character-table data lives in the knowledge base.',
    'id 必须来自 listExamples 的返回值，不可编造。':
      'The id must come from listExamples; never invent one.',

    // ---- 工具描述（给模型）----
    '列出内置的示例分子/晶体（id、名称、化学式）。学生要分析某个结构的对称性时，':
      'List the built-in example molecules/crystals (id, name, formula). When a student wants a structure\'s symmetry,',
    '先用它拿到合法的 id——**id 必须来自本工具的返回值，不可编造**。':
      'use this first to get a valid id — **the id must come from this tool; never invent one**.',
    '识别某个结构的**点群**，并给出它全部对称元素（类型、阶数、方向）。':
      'Identify a structure\'s **point group** and list all its symmetry elements (type, order, direction).',
    '★ 若该结构是**晶体**（示例里的 NaCl / CsCl），返回的是**空间群**':
      '★ If the structure is a **crystal** (NaCl / CsCl among the examples), what comes back is a **space group**',
    '（符号、编号、晶系、点群），因为晶体的周期性与分子不是一回事。':
      '(symbol, number, crystal system, point group), because a crystal\'s periodicity is not the same thing as a molecule.',
    '返回的一切都由程序算出，直接引用即可，**不要自己判断点群或空间群**。':
      'Everything returned is computed in code — quote it directly and **never judge the point group or space group yourself**.',
    '省略 id 则用当前选中的那个。': 'Omit id to use the currently selected structure.',
    '示例 id（来自 listExamples）；省略则用当前选中的': 'Example id (from listExamples); omit to use the currently selected one',
    'id 必须来自本返回值，不可编造。': 'The id must come from this return value; never invent one.',
    '注意 kind：molecule 用点群识别，crystal（NaCl / CsCl）用空间群识别——':
      'Mind the kind: molecule goes through point-group identification, crystal (NaCl / CsCl) through space group —',
    '晶体是无限周期结构，没有分子点群，两者不是一回事。':
      'a crystal is an infinite periodic structure and has no molecular point group; the two are not the same thing.',
    '晶体走**空间群**（描述无限周期结构），而不是分子点群（描述有限的分子骨架）。':
      'For a crystal, use the **space group** (describing an infinite periodic structure), not the molecular point group (describing a finite molecular framework).',
    '空间群编号与符号由 spglib 从晶胞算出，可直接引用。':
      'The space-group number and symbol are computed by spglib from the unit cell — quote them directly.',
    '讲解时注意区分：点群是空间群去掉平移成分之后剩下的那部分。':
      'When explaining, keep the distinction: the point group is what remains of the space group after removing translations.',
    '点群符号与对称元素清单均由程序识别所得，可直接引用。':
      'Both the point-group symbol and the symmetry-element list are produced by the program — quote them directly.',
    '要让画面动起来，用 applySceneActions 下发动作，元素/原子的 key 就取上面的':
      'To make the view move, send actions with applySceneActions; take element/atom keys from the',
    'elementKeys / atoms —— **不要自己编造 key**。':
      'elementKeys / atoms above — **never invent keys**.',
    '若要向学生解释「为什么是这个点群」，可结合 elements 里各元素的类型与方向来讲。':
      'To explain "why this point group" to a student, use the type and direction of each element in elements.',

    // ---- 宿主注入要求（装配期诊断，给宿主/开发者看）----
    '晶体示例的空间群分析器 (structure) => Promise<{number, hmSymbol, pointGroup,':
      'Space-group analyser for crystal examples, (structure) => Promise<{number, hmSymbol, pointGroup,',
    'crystalSystem, pearsonSymbol, operations}>，外加可选的 operationsToElements。':
      'crystalSystem, pearsonSymbol, operations}>, plus an optional operationsToElements.',
    '★ 为什么必须是注入：实现它的 modules/symmetry/space-group.js 依赖 @spglib/moyo-wasm，':
      '★ Why it must be injected: the implementation in modules/symmetry/space-group.js depends on @spglib/moyo-wasm',
    '且用 `…moyo_wasm_bg.wasm?url` 这种 **Vite 专有的导入后缀**，在 Node 里无法静态导入。':
      'and uses the **Vite-only import suffix** `…moyo_wasm_bg.wasm?url`, which Node cannot import statically.',
    '缺省时不报错，但**晶体示例只能回「未接入」**——':
      'It does not error when absent, but **crystal examples can only answer "not wired up"** —',
    '（此前缺省的表现更糟：identify() 返回 {symbol:"ERR"}，模型会把它当成一个真的点群符号。）':
      '(the previous default was worse: identify() returned {symbol:"ERR"}, which the model took for a real point-group symbol.)',

    // ---- 动作校验里的静态错误（动态的那几条走 t()，见 facade.js）----
    'loadExample 需要 id（字符串）': 'loadExample needs id (a string)',
    '——key 必须来自 queryPointGroup 的 elements[].key，不可编造':
      '— the key must come from elements[].key returned by queryPointGroup; never invent one',
    "setLanguage 需要 lang（'zh' 或 'en'）": "setLanguage needs lang ('zh' or 'en')",
    'selectAtom 的 key 需要字符串或 null': 'selectAtom needs key to be a string or null',
    // 契约的 restoreState（"回到演示前"用）—— 见 facade.js 里那段说明
    '没有可还原的状态': 'Nothing to restore',
    '还原失败': 'Restore failed',
    '当前没有选中的结构（先用 listExamples 挑一个）':
      'No structure is selected yet (pick one with listExamples first)',
    '本宿主未接入空间群分析器（spaceGroup），无法识别晶体的空间群。':
      'This host has no space-group analyser (spaceGroup) injected, so the crystal space group cannot be identified.',
    '★ 这**不是**「该结构没有对称性」，而是能力未接入——':
      '★ This is **not** "the structure has no symmetry" — the capability is simply not wired up —',
    '请如实告诉学生「晶体空间群识别在当前环境不可用」，不要凭记忆给一个空间群符号。':
      'Tell the student honestly that "crystal space-group identification is unavailable in this environment"; never give a space-group symbol from memory.',
    '识别失败': 'Identification failed',
    '（当前无对称元素）': '(no symmetry elements at present)',
  },
)

/**
 * 带参数的动态错误串（走键）。
 * ★ 模板串里带变量的位置**扫描替换做不到** —— "未知示例 id：benzene" 与
 *   "未知示例 id：water" 是两条不同原文，字典里列不完。所以这几条必须走 `t()`。
 */
Object.assign(MESSAGES.zh, {
  'sym.err.bool': '{name} 需要 {field}（true 或 false）',
  'sym.err.unknownExample': '未知示例 id：{id}（可用：{list} …）',
  'sym.err.unknownExampleStrict': '未知示例 id：{id}（id 必须来自 listExamples 的返回值）',
  'sym.err.noSelection': '当前没有选中的结构（先用 listExamples 挑一个，或让学生打开一个）',
  'sym.err.needKey': '{name} 需要 key（字符串），可用：{list}',
  'sym.err.unknownElementKey': '未知对称元素 key：{key}（可用：{list}）'
    + '　★ 提示：若你刚在同一批里「切换分子」，请**分两批**下发 —— 先切分子，确认生效后再引用它的元素 key'
    + '（整批校验用的是**当前**分子的元素表）。',
  'sym.err.unknownAtomKey': '未知原子 key：{key}（可用：{list}）——key 来自 queryPointGroup 的 atoms，不可编造',
  'sym.err.unsupportedAction': '当前模块不支持动作：{name}',
  'sym.err.notCrystal': '{title} 是分子，不是晶体——请用点群识别（不带 kind 的那条路）',
  'sym.err.spaceGroupFailed': '空间群分析失败：{title}',

  // ---------------------------------------------------------------------
  // 四个教学工具的文案（描述 / 参数 / 错误）
  //
  // ★ 这批键此前**一条都没有登记**，而 `t()` 查不到时**原样返回键名** ——
  //   于是模型看到的工具描述是 "symmetry.tool.generateQuestion.desc" 这样的字符串，
  //   参数说明、错误提示同样如此。等于四个教学工具对模型是"读不懂"的。
  // ★ 为什么守卫没报：`check-i18n.mjs` 扫的是**中文字面量**，而这些调用点
  //   （`t('symmetry.tool.xxx')`）根本没有中文 —— 守卫一个字也看不见。
  //   （诊断手法：逐个键调 `t(k)`，返回值 === k 即为未登记；见 tmp/check-i18n-keys.mjs）
  // ---------------------------------------------------------------------
  'symmetry.tool.generateQuestion.desc':
    '针对某个知识点出一道题。返回的题目**不含答案**——答案与判定都由本地引擎完成，'
    + '你拿不到答案，也不要猜测。请把题干与四个选项原样呈现给学生；学生点选后由本地判分。',
  'symmetry.tool.generateQuestion.p.knowledgePoint': '知识点编号（形如 P1）',
  'symmetry.tool.generateQuestion.p.difficulty': '可选难度（basic / core / challenge）',
  'symmetry.tool.generateQuestion.p.exclude': '可选：要排除的题目 id',
  'symmetry.tool.generateQuestion.note':
    '题目与选项已生成，**答案由本地引擎冻结保管**（你拿不到，也不要猜）。'
    + '请把题干与四个选项原样呈现给学生；学生点选后由本地判分。',
  'symmetry.tool.explainConcept.desc':
    '取某个知识点的**结构化讲解**（定义、要点，以及依据的知识条目 id）。',
  'symmetry.tool.recommendNext.desc':
    '按学情推荐下一个该练的知识点（**掌握度最低者优先**，同分时优先与当前内容关联度高的）。',
  'symmetry.tool.recommendNext.p.count': '可选：推荐几条',
  'symmetry.tool.updateMastery.desc':
    '学生口头作答后记一笔学情（答对 +1、答错 −1）。'
    + '★ 卡片式点选作答是**本地自动记录**的，不要再重复记一次。',
  'symmetry.tool.updateMastery.p.correct': '这次答对了吗',
  'symmetry.tool.err.kpRequired': 'knowledgePoint 必填',
  'symmetry.tool.err.noQuiz': '出题引擎未提供 generate/askQuestion',
  'symmetry.tool.err.noMastery': '未接入掌握度模型',
  'symmetry.tool.err.noModelView':
    '出题引擎未提供 toModelView —— 出于防泄题，宁可不返回题目。',
})
/**
 * ★★ 2026-12-01：特征标表三件套（getCharacterTable / reduceRep / selectionRule）。
 *   这批文案会原样进**模型上下文**（工具描述、参数说明、回执 note），
 *   所以措辞要能直接指导它下一步怎么用（"与题给 species 取交集"这类）。
 */
Object.assign(MESSAGES.zh, {
  'symmetry.tool.getCharacterTable.desc':
    '取一个点群的**特征标表**（44 个群，标准群论数据，本地真表）。返回群阶、共轭类（含类大小）、'
    + '每个不可约表示的特征标与基函数，以及 x/y/z 与二次型各属于哪个不可约表示；'
    + '同时给一段竖排的紧凑文本。'
    + '★ 「BF₃ 最大几重简并」「CH₄ 的 4 个 σ 键张成什么」「C₂v 里 d_xy 是哪个 species」这类问题'
    + '都用它，**不要背表**——背错看不出来。',
  'symmetry.tool.getCharacterTable.p.group':
    '点群符号，如 C2v / D3h / Td / Oh（也可写 c2v、D₃h；不限大小写）',
  'symmetry.tool.reduceRep.desc':
    '把一个可约表示**约化**为不可约表示的直和：n_i = (1/h)·Σ_C g_C·χ(C)·χ_i(C)。'
    + 'characters 按 getCharacterTable 返回的 classes 顺序给出（如 C₃v 的 {4,1,0} 对应 E、2C₃、3σ_v）。'
    + '返回每个不可约表示的重数 n（含 0）、是否合法（valid）与总维数。'
    + '★ 类大小 g_C 由程序从类名读出，不需要你自己乘。',
  'symmetry.tool.reduceRep.p.group': '点群符号，如 C3v / D3h / Td',
  'symmetry.tool.reduceRep.p.characters':
    '可约表示在各共轭类上的特征标（顺序与 getCharacterTable 的 classes 一致），例：[4,1,0]',
  'symmetry.tool.selectionRule.desc':
    '判断哪些不可约表示**红外活性 / 拉曼活性**，并说明互斥规则是否适用。'
    + '判据：红外 ⇔ 线性基含 x/y/z（Rx/Ry/Rz 是旋转，不算）；拉曼 ⇔ 二次型基非空；'
    + '互斥规则**只在有对称中心 i 的群**里成立。'
    + '★ 返回的是该群**全部**活性不可约表示；若题目给了振动 species，请与它取交集再作答'
    + '（例：BF₃ 的 6 个模式只有 A₁′ + 2E′ + A₂″）。',
  'symmetry.tool.selectionRule.p.group': '点群符号，如 D3h / C2v / Oh',
  'symmetry.tool.selectionRule.p.mode': "ir = 红外活性；raman = 拉曼活性",
  'symmetry.chart.head': '{group}｜群阶 h = {order}｜不可约表示 {n} 个｜含对称中心 i：{center}',
  'symmetry.chart.center.yes': '是',
  'symmetry.chart.center.no': '否',
  'symmetry.chart.classLine': '共轭类：{classes}',
  'symmetry.chart.note.table':
    '特征标、类大小与基函数均取自本地标准表；引用时原样使用，不要改数值。'
    + 'species 的判据就是「在该群的每个类上取什么特征标」。',
  'symmetry.chart.note.reduce':
    '约化完成（h = {order}）：n_i 即第 i 个不可约表示出现的次数；'
    + '可用 Σ n_i·d_i = 可约表示的维数（χ(E)）自检。',
  'symmetry.chart.note.invalid':
    'valid=false：这组特征标不是该群的合法表示（长度对但数值对不上，或顺序与 classes 不一致）。'
    + '请先核对 characters 的顺序与数值，不要直接引用这个结果。',
  'symmetry.chart.note.ir':
    '红外活性的判据是「线性基含 x、y、z 之一」（电偶极算符的三个分量）。'
    + '本列表是该群**全部**红外活性不可约表示；题目若给了振动 species，请与它取交集。',
  'symmetry.chart.note.raman':
    '拉曼活性的判据是「二次型基非空」（极化率张量的分量：x²、y²、z²、xy、xz、yz 及其组合）。'
    + '本列表是该群**全部**拉曼活性不可约表示；题目若给了振动 species，请与它取交集。',
  'symmetry.chart.note.mutualYes':
    '本群**有对称中心 i**，互斥规则适用：g 振动只拉曼活性、u 振动只红外活性，两套活性不重叠。',
  'symmetry.chart.note.mutualNo':
    '本群**没有对称中心 i**，互斥规则不适用：同一个不可约表示可以同时红外与拉曼活性'
    + '（如 D₃h 的 E′、T_d 的 T₂）——所以不能说"有重叠就是规则失效"。',
  'symmetry.chart.err.noGroup': 'group 必填（点群符号，如 C2v / D3h / Td）',
  'symmetry.chart.err.unknownGroup': '没有这个点群：{group}（可用：{available}）',
  'symmetry.chart.err.infinite': '{group} 是连续群（无限阶），不能做有限维可约表示的约化',
  'symmetry.chart.err.badLength':
    'characters 的个数（{got}）与类的个数（{expected}）不一致。该群的类顺序是：{classes}',
  'symmetry.chart.err.badCharacters': 'characters 的第 {index} 个元素不是有限数字',
  'symmetry.chart.err.badMode': 'mode 只能是 ir 或 raman，收到：{got}',
  'symmetry.chart.err.unknown': '特征标表查询失败：{msg}',
})
Object.assign(MESSAGES.en, {
  'sym.err.bool': '{name} needs {field} (true or false)',
  'sym.err.unknownExample': 'Unknown example id: {id} (available: {list} …)',
  'sym.err.unknownExampleStrict': 'Unknown example id: {id} (the id must come from listExamples)',
  'sym.err.noSelection': 'No structure is selected yet (pick one with listExamples, or have the student open one)',
  'sym.err.needKey': '{name} needs key (a string); available: {list}',
  'sym.err.unknownElementKey': 'Unknown symmetry-element key: {key} (available: {list})'
    + ' ★ Hint: if you switched molecule earlier in the same batch, **send two batches** — switch the molecule '
    + 'first, then reference its element keys (a batch is validated against the element table of the '
    + '**current** molecule).',
  'sym.err.unknownAtomKey': 'Unknown atom key: {key} (available: {list}) — keys come from queryPointGroup\'s atoms; never invent one',
  'sym.err.unsupportedAction': 'This module does not support the action: {name}',
  'sym.err.notCrystal': '{title} is a molecule, not a crystal — use point-group identification (the path without kind)',
  'sym.err.spaceGroupFailed': 'Space-group analysis failed: {title}',

  // ---- 四个教学工具的文案（与 zh 区一一对应；此前全部缺失，见 zh 区的说明）----
  'symmetry.tool.generateQuestion.desc':
    'Generate one question for a knowledge point. The returned question **does not contain the answer** — '
    + 'both the answer and the grading are done by the local engine; you cannot see the answer and must not guess it. '
    + 'Present the stem and the four options as they are; the student\'s click is graded locally.',
  'symmetry.tool.generateQuestion.p.knowledgePoint': 'knowledge point id (of the form P1)',
  'symmetry.tool.generateQuestion.p.difficulty': 'optional difficulty (basic / core / challenge)',
  'symmetry.tool.generateQuestion.p.exclude': 'optional: question ids to exclude',
  'symmetry.tool.generateQuestion.note':
    'The question and options are ready. The answer is frozen in the local engine and is not available to you '
    + '— do not guess it. Present the stem and the four options as they are; grading happens locally.',
  'symmetry.tool.explainConcept.desc':
    'Fetch the structured explanation of a knowledge point (definition, key points, and the ids of the knowledge entries it rests on).',
  'symmetry.tool.recommendNext.desc':
    'Recommend the next knowledge point to practise, by mastery (**lowest mastery first**, ties broken by relevance to the current content).',
  'symmetry.tool.recommendNext.p.count': 'optional: how many to recommend',
  'symmetry.tool.updateMastery.desc':
    'Record one mastery event after an oral answer (correct +1, wrong −1). '
    + '★ Card-style click answers are recorded **locally and automatically** — do not record them a second time.',
  'symmetry.tool.updateMastery.p.correct': 'was this answer correct',
  'symmetry.tool.err.kpRequired': 'knowledgePoint is required',
  'symmetry.tool.err.noQuiz': 'the question engine does not provide generate/askQuestion',
  'symmetry.tool.err.noMastery': 'no mastery model is wired in',
  'symmetry.tool.err.noModelView':
    'the question engine does not provide toModelView — refusing to return the question, to avoid leaking the answer',
})
Object.assign(MESSAGES.en, {
  'symmetry.tool.getCharacterTable.desc':
    'Character table of a point group (44 groups, standard group theory, real local tables). Returns the '
    + 'group order, conjugacy classes (with class sizes), the characters and basis functions of every '
    + 'irreducible representation, which irrep x/y/z and each quadratic form belong to, plus a compact '
    + 'column-aligned text table. '
    + '★ Use it for questions such as "what is the maximum degeneracy in BF₃", "what do the four CH₄ σ '
    + 'bonds span", "which C₂v species is d_xy" — **never recite tables from memory**; a misremembered '
    + 'table is undetectable.',
  'symmetry.tool.getCharacterTable.p.group':
    'point-group symbol, e.g. C2v / D3h / Td / Oh (c2v or D₃h are fine too; case-insensitive)',
  'symmetry.tool.reduceRep.desc':
    'Reduce a reducible representation into a direct sum of irreps: '
    + 'n_i = (1/h)·Σ_C g_C·χ(C)·χ_i(C). Give characters in the order of the classes returned by '
    + 'getCharacterTable (e.g. for C₃v {4,1,0} means E, 2C₃, 3σ_v). Returns the multiplicity n of each '
    + 'irrep (zeros included), whether it is valid, and the total dimension. '
    + '★ The class sizes g_C are read from the class labels by the program; you do not multiply them yourself.',
  'symmetry.tool.reduceRep.p.group': 'point-group symbol, e.g. C3v / D3h / Td',
  'symmetry.tool.reduceRep.p.characters':
    'characters of the reducible representation on each conjugacy class (same order as classes from getCharacterTable), e.g. [4,1,0]',
  'symmetry.tool.selectionRule.desc':
    'Decide which irreps are **IR active / Raman active** and whether the mutual-exclusion rule applies. '
    + 'Criteria: IR ⇔ the linear basis contains x, y or z (Rx/Ry/Rz are rotations, not the dipole); '
    + 'Raman ⇔ the quadratic basis is non-empty; the mutual-exclusion rule holds **only in groups with '
    + 'an inversion centre i**. '
    + '★ The result lists **all** active irreps of the group; if the question gives the vibrational '
    + 'species, intersect with it before answering (e.g. the six BF₃ modes are only A₁′ + 2E′ + A₂″).',
  'symmetry.tool.selectionRule.p.group': 'point-group symbol, e.g. D3h / C2v / Oh',
  'symmetry.tool.selectionRule.p.mode': 'ir = infrared activity; raman = Raman activity',
  'symmetry.chart.head': '{group} | order h = {order} | {n} irreps | inversion centre i: {center}',
  'symmetry.chart.center.yes': 'yes',
  'symmetry.chart.center.no': 'no',
  'symmetry.chart.classLine': 'Conjugacy classes: {classes}',
  'symmetry.chart.note.table':
    'Characters, class sizes and basis functions come from the local standard tables; quote them as-is '
    + 'and do not change the numbers. The species criterion is exactly "which character the function '
    + 'takes in each class".',
  'symmetry.chart.note.reduce':
    'Reduction done (h = {order}): n_i is how many times irrep i occurs; self-check with '
    + 'Σ n_i·d_i = dimension of the reducible representation (χ(E)).',
  'symmetry.chart.note.invalid':
    'valid=false: these characters are not a valid representation of this group (right length but wrong '
    + 'numbers, or the order does not match classes). Check the order and values of characters before '
    + 'quoting this result.',
  'symmetry.chart.note.ir':
    'The IR criterion is "the linear basis contains one of x, y, z" (the three components of the '
    + 'electric-dipole operator). This list holds **all** IR-active irreps of the group; if the question '
    + 'gives the vibrational species, intersect with it.',
  'symmetry.chart.note.raman':
    'The Raman criterion is "the quadratic basis is non-empty" (components of the polarizability tensor: '
    + 'x², y², z², xy, xz, yz and their combinations). This list holds **all** Raman-active irreps of the '
    + 'group; if the question gives the vibrational species, intersect with it.',
  'symmetry.chart.note.mutualYes':
    'This group **has an inversion centre i**, so the mutual-exclusion rule applies: g vibrations are '
    + 'Raman active only and u vibrations are IR active only; the two sets do not overlap.',
  'symmetry.chart.note.mutualNo':
    'This group **has no inversion centre i**, so the mutual-exclusion rule does not apply: the same '
    + 'irrep can be both IR and Raman active (e.g. E′ in D₃h, T₂ in T_d) — an overlap is therefore not a '
    + 'sign that the rule failed.',
  'symmetry.chart.err.noGroup': 'group is required (point-group symbol, e.g. C2v / D3h / Td)',
  'symmetry.chart.err.unknownGroup': 'No such point group: {group} (available: {available})',
  'symmetry.chart.err.infinite': '{group} is a continuous group (infinite order); finite-dimensional reducible representations cannot be reduced',
  'symmetry.chart.err.badLength':
    'characters has {got} entries but the group has {expected} classes. The class order of this group is: {classes}',
  'symmetry.chart.err.badCharacters': 'element {index} of characters is not a finite number',
  'symmetry.chart.err.badMode': 'mode must be ir or raman; got: {got}',
  'symmetry.chart.err.unknown': 'Character-table lookup failed: {msg}',
})

/**
 * ★★ 2026-12-02（复评 m2q4）：两中心组合工具。
 *   判据写进工具说明：符号 = 轨道翻号 × 中心互换，两个来源缺一不可。
 */
Object.assign(MESSAGES.zh, {
  'symmetry.tool.combineOrbitals.desc':
    '把两个**等价中心** A、B 上的同一种单中心轨道做 + / − 组合（ψ_A ± ψ_B），'
    + '逐操作列出特征标并判定它属于哪个不可约表示。'
    + '返回：每个对称操作下「轨道本身变成 ±它」与「A、B 是否互换」两个来源、合成的 χ，'
    + '以及与 getCharacterTable 逐行比对得到的 species；同时给出两中心对（ψ_A, ψ_B）的约化 Γ。'
    + '★ 符号是**两步的乘积**：① C₂ 等操作可能让 p_x → −p_x；② 操作可能把 A、B 互换，'
    + '反对称组合再乘 −1。两步都要算，不能只看「中心换没换」——'
    + '「ψ_A − ψ_B 判成 B₁（教材 A₂）」正是只算了后一步的反例。'
    + '默认取向：z 为主轴、分子平面为 yz、A–B 在 y 轴上（p_x ⊥ 分子平面）。'
    + '★ 题面只说「两个同种 p 轨道」而**没有指定取向**时，按教材约定取 **p_x**'
    + '（x ⊥ 分子平面；NO₂ / H₂O 的标准取向），不要自行改成 p_y / p_z；'
    + '若题目明确给了 p_y / p_z 再换。返回的 alternatives 表可用于核对三种取向的差别。'
    + '支持 C1 / Ci / Cs / C2 / C2h / C2v / D2 / D2h 这些阿贝尔群；'
    + '非阿贝尔群里 p_x、p_y 简并成 E，单条轨道没有确定 species，请改用 reduceRep。',
  'symmetry.tool.combineOrbitals.p.group': '点群符号，如 C2v / C₂ᵥ / C2h / D2h（大小写、下标写法都收）',
  'symmetry.tool.combineOrbitals.p.a':
    '中心 A 上的轨道：s / p_x / p_y / p_z / d_z2 / d_x2-y2 / d_xy / d_xz / d_yz',
  'symmetry.tool.combineOrbitals.p.b': '中心 B 上的轨道，必须与 a 相同（两个等价中心上的同种轨道）',
  'symmetry.tool.combineOrbitals.p.op': 'plus = ψ_A + ψ_B；minus = ψ_A − ψ_B',
  'symmetry.tool.combineOrbitals.p.axis': 'A–B 连线方向（默认 y；可选 x / y / z）',
  'symmetry.tool.combineOrbitals.conclusion':
    '{combo} 属 {irrep}（{group} 群；逐操作特征标 χ = {chars}，与特征标表的 {irrep} 行逐项一致）。',
  'symmetry.tool.combineOrbitals.summary':
    '两中心对（ψ_A, ψ_B 张成的二维表示）χ_pair = {pairChars} → {pairReduction}；'
    + '{combo} 是其中的 {irrep} 分量。',
  'symmetry.tool.combineOrbitals.step': '{op}：{orbitalImage}；{swap}{extra} ⇒ {equation}',
  'symmetry.tool.combineOrbitals.swapYes': 'A、B 互换',
  'symmetry.tool.combineOrbitals.swapNo': 'A、B 各自不动',
  'symmetry.tool.combineOrbitals.minusSwap': '（反对称组合在 A↔B 互换时再乘 −1）',
  'symmetry.tool.combineOrbitals.note':
    '★ 判据：combinationSign = orbitalSign × swapSign。轨道在操作下的符号与「中心是否互换」是两个'
    + '独立来源，漏一个就会把 A₂ 判成 B₁。逐操作明细见 steps，不要跳步心算。',
  'symmetry.tool.combineOrbitals.convention':
    '默认取向：z 为主轴、分子平面为 yz、A、B 在 y 轴上，p_x ⊥ 分子平面。'
    + '若题目指定的是 p_y 或 p_z，species 会不同 —— 先用 alternatives 对照，再在回答里写明取的取向。',
  'symmetry.tool.combineOrbitals.defaultNote':
    '★ 注意：教材里「两个同种 p 轨道」的默认取向是 {defaultOrbital}（x ⊥ 分子平面，NO₂ / H₂O 约定）；'
    + '按该取向 {combo} 属 {defaultIrrep}。本次结果对应 {a}；若题目未指定取向，'
    + '请改用 {defaultOrbital} 并说明约定。',
  'symmetry.tool.combineOrbitals.err.unsupportedGroup':
    '本工具只支持 {supported}（阿贝尔群，单条 p/d 轨道有确定 species）；{group} 不在其中。'
    + '非阿贝尔群里 p_x、p_y 简并成 E，请改用 reduceRep。',
  'symmetry.tool.combineOrbitals.err.badOrbital':
    '未知轨道：a={a}, b={b}（可用：{available}）',
  'symmetry.tool.combineOrbitals.err.differentOrbitals':
    'a 与 b 必须是**同一种**轨道（两个等价中心上的同种轨道），收到 a={a}, b={b}；'
    + '不同轨道请分别用 getCharacterTable 查它们各自的 species。',
  'symmetry.tool.combineOrbitals.err.badOp': 'op 只能是 plus 或 minus，收到：{op}',
  'symmetry.tool.combineOrbitals.err.badAxis': 'axis 只能是 {available}，收到：{axis}',
  'symmetry.tool.combineOrbitals.err.notTwoCenter':
    '{group} 的 {operation} 把 A、B 从 {axis} 轴映到了第三处 —— 这两个中心在该群里不成二元轨道；'
    + '请换轴（axis）或换群，不要硬套一个 species。',
  'symmetry.tool.combineOrbitals.err.degenerate':
    '{orbital} 在 {group} 的 {operation} 下与同 l 的其它轨道简并（不是一维），'
    + '单条轨道没有确定 species；请改用 reduceRep 处理整组轨道。',
  'symmetry.tool.combineOrbitals.err.notIrrep':
    '程序算出的特征标 [{characters}] 没有匹配到 {group} 的任何不可约表示（内部不一致，请勿引用）。',
  'symmetry.tool.combineOrbitals.err.pairReduction': '两中心对的约化失败：{reason}',
  'symmetry.tool.combineOrbitals.err.classMismatch':
    '内部错误：{group} 的类顺序与特征标表不一致（{expected} vs {got}）',
  'symmetry.roleHint.combine':
    '★ 两中心 SALC /「ψ_A ± ψ_B 属于哪个 species」先调 combineOrbitals：'
    + '它会逐操作给出「轨道翻号」与「中心互换」两个来源，再判 species；不要只凭「中心换没换」心算。'
    + '★ 题面只说「两个同种 p 轨道」时，按教材约定取 **p_x**（x ⊥ 分子平面，NO₂/H₂O 的标准取向），'
    + '不要自行改成 p_y / p_z；题目明确给了取向再换。',
})
Object.assign(MESSAGES.en, {
  'symmetry.tool.combineOrbitals.desc':
    'Form the + / − combination (ψ_A ± ψ_B) of the **same** single-centre orbital on two equivalent '
    + 'centres A and B, list the character under every symmetry operation, and identify the irrep. '
    + 'Returns, for each operation, the two independent sources of sign — "the orbital itself becomes ±itself" '
    + 'and "whether A and B are swapped" — the resulting χ, the species obtained by matching the character '
    + 'row against getCharacterTable, and the reduction Γ of the two-centre pair (ψ_A, ψ_B). '
    + '★ The sign is the **product of two steps**: (1) an operation such as C₂ may send p_x → −p_x; '
    + '(2) an operation may swap A and B, which multiplies the antisymmetric combination by −1. '
    + 'Both must be computed; looking only at "did the centres swap" is exactly how ψ_A − ψ_B was once '
    + 'misassigned as B₁ instead of the textbook A₂. '
    + 'Default orientation: z is the principal axis, the molecular plane is yz, A–B lies along y '
    + '(p_x ⊥ molecular plane). ★ When the question only says "two identical p orbitals" and does not '
    + 'specify the orientation, use the textbook default **p_x** (x ⊥ molecular plane; the NO₂ / H₂O '
    + 'convention) — do not switch to p_y / p_z on your own; switch only if the question explicitly '
    + 'specifies p_y / p_z. The returned alternatives table lets you compare the three orientations. '
    + 'Supported groups: C1 / Ci / Cs / C2 / C2h / C2v / D2 / D2h (Abelian; every single p/d orbital has a '
    + 'definite species). In non-Abelian groups p_x and p_y are degenerate as E; use reduceRep there.',
  'symmetry.tool.combineOrbitals.p.group': 'point-group symbol, e.g. C2v / C₂ᵥ / C2h / D2h (case and subscript style both accepted)',
  'symmetry.tool.combineOrbitals.p.a':
    'orbital on centre A: s / p_x / p_y / p_z / d_z2 / d_x2-y2 / d_xy / d_xz / d_yz',
  'symmetry.tool.combineOrbitals.p.b': 'orbital on centre B; must be the same as a (same orbital on two equivalent centres)',
  'symmetry.tool.combineOrbitals.p.op': 'plus = ψ_A + ψ_B; minus = ψ_A − ψ_B',
  'symmetry.tool.combineOrbitals.p.axis': 'direction of the A–B line (default y; x / y / z allowed)',
  'symmetry.tool.combineOrbitals.conclusion':
    '{combo} belongs to {irrep} ({group}; per-operation characters χ = {chars}, matching the {irrep} row of the '
    + 'character table term by term).',
  'symmetry.tool.combineOrbitals.summary':
    'Two-centre pair (the 2-D representation spanned by ψ_A, ψ_B): χ_pair = {pairChars} → {pairReduction}; '
    + '{combo} is its {irrep} component.',
  'symmetry.tool.combineOrbitals.step': '{op}: {orbitalImage}; {swap}{extra} ⇒ {equation}',
  'symmetry.tool.combineOrbitals.swapYes': 'A and B swap',
  'symmetry.tool.combineOrbitals.swapNo': 'A and B stay put',
  'symmetry.tool.combineOrbitals.minusSwap': ' (the antisymmetric combination gains another −1 when A↔B)',
  'symmetry.tool.combineOrbitals.note':
    '★ Criterion: combinationSign = orbitalSign × swapSign. The orbital sign under an operation and '
    + '"whether the centres swap" are two independent sources; missing one turns A₂ into B₁. See steps for the '
    + 'per-operation breakdown; do not skip it and do the arithmetic in your head.',
  'symmetry.tool.combineOrbitals.convention':
    'Default orientation: z is the principal axis, the molecular plane is yz, A and B lie on the y axis, and '
    + 'p_x ⊥ the molecular plane. If the question specifies p_y or p_z the species differs — check alternatives '
    + 'first, then state the orientation you used in the answer.',
  'symmetry.tool.combineOrbitals.defaultNote':
    '★ Note: the textbook default for "two identical p orbitals" is {defaultOrbital} (x ⊥ molecular plane, the '
    + 'NO₂ / H₂O convention); for that orientation {combo} belongs to {defaultIrrep}. This result is for {a}; '
    + 'if the question does not specify the orientation, use {defaultOrbital} and state the convention.',
  'symmetry.tool.combineOrbitals.err.unsupportedGroup':
    'This tool supports only {supported} (Abelian groups, where each single p/d orbital has a definite species); '
    + '{group} is not one of them. In non-Abelian groups p_x and p_y are degenerate as E — use reduceRep.',
  'symmetry.tool.combineOrbitals.err.badOrbital':
    'Unknown orbital: a={a}, b={b} (available: {available})',
  'symmetry.tool.combineOrbitals.err.differentOrbitals':
    'a and b must be the **same** orbital (the same orbital on two equivalent centres); got a={a}, b={b}. '
    + 'For different orbitals, look up their species separately with getCharacterTable.',
  'symmetry.tool.combineOrbitals.err.badOp': 'op must be plus or minus; got: {op}',
  'symmetry.tool.combineOrbitals.err.badAxis': 'axis must be {available}; got: {axis}',
  'symmetry.tool.combineOrbitals.err.notTwoCenter':
    'In {group}, the operation {operation} maps A and B off the {axis} axis — these two centres do not form a '
    + 'two-element orbit in this group. Change the axis or the group; do not force a species.',
  'symmetry.tool.combineOrbitals.err.degenerate':
    '{orbital} is degenerate with other orbitals of the same l under {operation} in {group} (not 1-D), so a '
    + 'single orbital has no definite species; use reduceRep on the whole set.',
  'symmetry.tool.combineOrbitals.err.notIrrep':
    'The computed characters [{characters}] match no irrep of {group} (internal inconsistency; do not quote it).',
  'symmetry.tool.combineOrbitals.err.pairReduction': 'Reduction of the two-centre pair failed: {reason}',
  'symmetry.tool.combineOrbitals.err.classMismatch':
    'Internal error: the class order for {group} does not match the character table ({expected} vs {got})',
  'symmetry.roleHint.combine':
    '★ For a two-centre SALC / "which species is ψ_A ± ψ_B", call combineOrbitals first: it derives both the '
    + 'orbital sign flip and the centre swap per operation, then identifies the species. Do not do it in your '
    + 'head from "did the centres swap" alone. '
    + '★ When the question only says "two identical p orbitals", use the textbook default **p_x** '
    + '(x ⊥ molecular plane; the NO₂ / H₂O convention); do not switch to p_y / p_z on your own unless the '
    + 'question specifies the orientation.',
})

registerDict('symmetry', { zh: MESSAGES.zh, en: MESSAGES.en, text })

/**
 * 中文原文 → 当前语言译文（**惰性**：在被调用的那一刻查表）。
 * ★ 中文模式下原样返回；查不到也原样返回（缺译是覆盖率问题，交给守卫报，不该在运行时炸）。
 */
export function tr(zhText) {
  if (currentLang === 'zh') return zhText
  const hit = text[String(zhText == null ? '' : zhText)]
  return hit === undefined ? zhText : hit
}

/** 深度映射对象/数组里的字符串（键名不动 —— 键名是模型要用的字段名） */
export function trDeep(v) {
  if (typeof v === 'string') return tr(v)
  if (Array.isArray(v)) return v.map(trDeep)
  if (v && typeof v === 'object') {
    const out = {}
    for (const k of Object.keys(v)) out[k] = trDeep(v[k])
    return out
  }
  return v
}

/** 从 localStorage 读取语言 */
function loadLang() {
  try {
    const v = localStorage.getItem(LANG_KEY)
    return v === 'en' || v === 'zh' ? v : 'zh'
  } catch (e) {
    return 'zh'
  }
}

let currentLang = loadLang()

/** 同步 <html lang> */
function syncHtml() {
  if (typeof document !== 'undefined') document.documentElement.setAttribute('lang', currentLang === 'zh' ? 'zh-CN' : 'en')
}

export const i18n = {
  get lang() { return currentLang },
  setLang(lang) {
    if (lang !== currentLang) {
      currentLang = lang
      try { localStorage.setItem(LANG_KEY, lang) } catch (e) { /* ignore */ }
      syncHtml()
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('langchange'))
      }
    }
  }
}

/**
 * 取当前语言文本（缺失回退 zh，再回退 key）。
 *
 * ★ 必须支持 `{name}` 占位符 —— 与 `packages/i18n` 的 `t()` **同签名**。
 *   本模块原来只有 `t(key)` 一个参数，于是"把带变量的错误串改成 t('k', {n})"之后
 *   **占位符原样留在文案里**（`未知对称元素 key：{key}（可用：{list}）`），
 *   而它不报错、只是文案变得不可读。`test-symmetry-module.mjs` 抓到了这一处。
 *
 * @param {string} key
 * @param {Object} [vars] 形如 `{ id, list }`，替换文案里的 `{id}` / `{list}`
 * @returns {string} 查不到时回退：当前语言 → zh → key
 */
export function t(key, vars) {
  if (key == null) return ''
  let s = MESSAGES[currentLang] && MESSAGES[currentLang][key] !== undefined
    ? MESSAGES[currentLang][key]
    : (MESSAGES.zh[key] !== undefined ? MESSAGES.zh[key] : key)
  if (vars && typeof s === 'string') {
    s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined ? m : String(vars[k])))
  }
  return s
}

/** 点群名（zh 用 groupTable 中文；en 用英文映射） */
export function groupName(symbol) {
  if (!symbol) return ''
  return currentLang === 'en' ? (EN_GROUP_NAMES[symbol] || symbol) : (POINT_GROUP_NAMES[symbol] || symbol)
}

/**
 * 群符号 HTML 化（Schönflies 记号：主字母斜体、下标数字/字母正体）
 * 'C3v' → <i>C</i><sub>3v</sub>；'D∞h' → <i>D</i><sub>∞h</sub>
 */
export function formatGroupSymbol(symbol) {
  if (!symbol) return '—'
  const m = String(symbol).match(/^([A-Za-z])(.*)$/)
  if (!m) return symbol
  // ★ 下标为空时不输出空 <sub></sub>（'E' → <i>E</i>，而不是 <i>E</i><sub></sub>）
  return m[2] ? `<i>${m[1]}</i><sub>${m[2]}</sub>` : `<i>${m[1]}</i>`
}

/** 不可约表示符号 HTML 化（主字母斜体、下标正体）'E1u' → <i>E</i><sub>1u</sub> */
export function formatIrrepLabel(label) {
  const m = String(label).match(/^([A-Za-z])(.*)$/)
  if (!m) return label
  return m[2] ? `<i>${m[1]}</i><sub>${m[2]}</sub>` : `<i>${m[1]}</i>`
}

/**
 * **对称元素/操作符号** HTML 化（用户："对称元素里的 C 需要斜体吗"、"还有特征标表"）。
 *
 * 排版惯例（IUPAC / ISO 80000-2，与教材一致，也与本页已有的
 * `formatGroupSymbol` / `formatIrrepLabel` 同一条口径）：
 *   · Schönflies 记号的**主字母斜体**：*C*₂、*S*₄、*D*∞h、*T*d、*O*h、*I*h、*E*、*i*、
 *     以及镜面 *σ*（希腊字母同样斜体）
 *   · 下标/上标（2、v、h、d、∞）、系数（2*C*₂′ 的 2）、撇号 **正体**
 *   · 括号里的**坐标变量** x/y/z 斜体（交给 `formatBasisFunctions`，同一条规则）
 *   ⇒ `σᵥ(xz)` → `<i>σ</i><sub>v</sub>(<i>x</i><i>z</i>)`、`C₂` → `<i>C</i>₂`、`8C3` → `8<i>C</i><sub>3</sub>`
 *
 * ★ 为什么单独一个函数：群符号与不可约表示早就斜体了，而**对称元素行**与**特征标表列头**
 *   走的是另一条路（`formatBasisFunctions` 只管坐标、`formatClassSymbol` 只管下标）
 *   ⇒ 同一个 *C* 在一页里一处斜体一处正体（用户截图报的就是这个）。
 * ★ **顺序必须是"先 formatBasisFunctions（它会转义 HTML）、再加标签"**：
 *   反过来 `<sub>` 会被转义成 `&lt;sub&gt;` 直接显示在界面上（实测踩到过）✗。
 * ★ 返回值是 HTML：调用方必须用 `innerHTML`。
 */
export function italicizeSymmetrySymbols(text) {
  let s = String(text == null ? '' : text)
  // 下标：C3→C<sub>3</sub>、S4→S<sub>4</sub>、σv/σd/σh→σ<sub>v</sub>…
  s = s.replace(/([CS])(\d+)/g, '$1<sub>$2</sub>')
    .replace(/σ([vdh])(?![a-z])/g, 'σ<sub>$1</sub>')
  // 主字母/σ 斜体：前面不能是字母或 '<'（不动已有标签与词内字母），
  // 后面可以跟下标/上标/撇号/∞/数字/字母，也可以直接跟标签
  /**
   * ★★ 2026-10-14（用户："E 需要斜体吗"）：
   *   答案：**需要** —— 按 Schoenflies 记号的排版惯例，对称**操作**与对称**元素**的符号
   *   一律斜体（*E*、*C*ₙ、*σ*、*i*、*S*ₙ）。E 虽是恒等操作、不是对称元素，但它同样是
   *   Schoenflies 符号；在操作清单（稳定化子、特征标表的类标题）里就该斜体。
   *
   *   实测真因**不是**这里漏了 E（正则里一直有 E）✗ —— 是**前瞻太严**：原文只允许符号后面
   *   紧跟下标/字母/上标或字符串结尾，而稳定化子里写的是 "E, C₃, σᵥ(1)…" ⇒ **E 后面是逗号**
   *   ⇒ 前瞻失败 ⇒ E 没被包成斜体。⇒ 把"分隔符"（逗号、顿号、分号、右括号、空白）也允许进来。
   *   前置的 [^A-Za-z<] 仍在 ⇒ 不会误伤单词内部的字母。
   */
  return s.replace(
    /(^|[^A-Za-z<])(C|S|D|T|O|I|E|i|σ)(?=[₀-₉ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ′∞A-Za-z0-9²³]|$|<|[\s,，、;；)）\]}])/g,
    (_m, pre, sym) => pre + '<i>' + sym + '</i>'
  )
}

export function formatSymmetrySymbol(text) {
  return italicizeSymmetrySymbols(formatBasisFunctions(text == null ? '' : String(text)))
}

/**
 * 基函数 / 对称元素里的**坐标变量斜体**（用户报：「部分该斜体的字母没有斜体，比如 z」）。
 *
 * 排版惯例（与教材一致）：
 *   · 坐标变量 **x / y / z 斜体**；旋转记号 **R 斜体**（其下标也是变量，同样斜体）
 *   · 数字、上标、括号、逗号、正负号**正体** —— `x²−y²` 里只有 x、y 斜体，`2` 与 `−` 正体
 *   · **不动**轨道符号（`s` / `d 轨道` / `p, f…（奇）`）：它们是轨道名不是坐标变量，
 *     是否斜体属学派差异，本页明确保持正体
 *
 * ★ 为什么要一个函数而不是各处手写 `<i>`：基函数串有 40 多个群、上百种组合
 *   （`z` / `x, Ry` / `(x²-y²,xy)` / `2z²-x²-y²` …），手写必漏。这里按字符类别统一处理，
 *   并且**同一页**里基函数列与对称元素框（`σᵥ(xz)`、`C₂(x)`）走同一条规则，
 *   不会再出现"同一个 x 一处斜体、一处正体"。
 *
 * ★ 返回的是 HTML：调用方必须用 `innerHTML`（原先用 textContent，所以怎么改都不生效）。
 *   输入串来自内置点群数据（字符集只有 `" ()+,-2Rdfgpsxyz²…偶奇轨道（）"`，无 `<>&`），
 *   转义只是保险。
 */
export function formatBasisFunctions(s) {
  if (s == null || s === '') return ''
  const esc = String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))
  // 先把 Rx/Ry/Rz 摘出来（否则 R 后面的 x/y/z 会被下面的规则单独包起来）
  const subs = []
  let t = esc.replace(/R([xyz])/g, (_, c) => { subs.push(c); return '\u0000' + (subs.length - 1) + '\u0000' })
  t = t.replace(/([xyz])/g, '<i>$1</i>')
  /**
   * ★★ σ 的下标（用户："d需要下标"）：清单里 σd 的 `d` 应当是**下标** σ_d。
   *   · σᵥ / σₕ 引擎给的是 **Unicode 下标字符**（ᵥ ₕ），本来就对，不会再匹配 ASCII [vdh]；
   *   · 而 **Unicode 里没有下标 d**（只有 ₐ ₑ ₕ ᵢ ⱼ ₖ ₗ ₘ ₙ ₒ ₚ ᵣ ₛ ₜ ᵤ ᵥ ₓ），
   *     所以 σd 只能用 `<sub>` —— 这也是"水的 σᵥ 对、甲烷的 σd 不对"的原因。
   *   放在这里而不是各调用点：本函数是对称符号/基函数的**唯一**格式化入口
   *   （见它的说明），清单组头、逐项标签、特征标表类名都走它。
   */
  t = t.replace(/σ([vdh])/g, 'σ<sub>$1</sub>')
  return t.replace(/\u0000(\d+)\u0000/g, (_, i) => '<i>R</i><sub><i>' + subs[+i] + '</i></sub>')
}

const SUB_DIGITS = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉' }
/** 化学式数字 → Unicode 下标（C12H10 → C₁₂H₁₀，上标 ⁻/³⁺ 保留）—— 纯文本即可显示（title/tooltip 也生效） */
export function formatFormulaU(f) {
  return String(f).replace(/(\d+)/g, d => d.split('').map(c => SUB_DIGITS[c] || c).join(''))
}

/** 遍历页面 [data-i18n] 元素填充当前语言文本 */
export function applyStaticI18n() {
  if (typeof document === 'undefined') return
  syncHtml()
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n')
    const val = t(key)
    if (val !== key) el.textContent = val
  })
  document.querySelectorAll('[data-i18n-title]').forEach(el => {
    const key = el.getAttribute('data-i18n-title')
    const val = t(key)
    if (val !== key) el.title = val
  })
}

// 首次加载即同步 <html lang>
if (typeof window !== 'undefined') syncHtml()
