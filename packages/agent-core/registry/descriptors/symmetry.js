/**
 * symmetry.js — 分子对称性模块描述
 *
 * ★ 本模块当前状态（2026-12-01 复核）：
 *   · 引擎是**真实的高质量资产**：点群识别 46 个群、特征标表 44 个群，
 *     无 DOM 依赖、Node 可跑，且有断言 19 个分子的回归测试
 *     （projects/symmetry/H5/test/verify-logic.mjs，从小程序副本移来）。
 *   · 工具层已齐：查询五件套 + 练习闭环四件套 + 特征标表三件套（2026-12-01 落地）。
 *   · 它的知识域与 crystal 在"对称性"上重叠，是总知识库 shared 应优先建设的原因。
 *
 * ★ 工具声明的约定（B5 对账后确立，三份 descriptor 一致）：
 *   `tools` 只放**已实现**的工具；未实现的进 `plannedTools`，不参与白名单解析。
 *
 * ★ `plannedCapabilities`：`capabilities` 是路由依据（描述"该问我什么"），
 *   其中尚未实现的能力必须在此登记，以免被误认为已可用。
 *   `applications`（红外/拉曼活性、手性、偶极矩、分子振动）此前只有声明、没有任何代码。
 *   2026-12-01 已落地**红外/拉曼活性**（selectionRule）与**特征标表/约化**；手性与偶极矩
 *   仍无代码，故这条声明保留 —— 它是"该能力整体尚未补齐"的如实标记，不是逐项清单。
 */
// ★ 路由关键词是**数据**不是文案：中英并列表见 packages/agent-core/i18n.js 的 `keywords`。
import { keywords } from '../../i18n.js'

/** 取一条双语关键词（`|` 分隔；见 i18n.js 的 keywords 表） */
const kw = (key) => String(keywords[key] || '').split('|').filter(Boolean)

export default {
  id: 'symmetry',
  // ★ 模块名走 `text` 表（门户首页的模块卡把它当**文本节点**渲染）。
  // ★ 与页面自己的品牌名统一为「点群观鉴」（取自参赛配图）。此前这里写「分子对称性」，
  //   而页面顶栏写「点群观鉴」——同一个模块两种叫法，正是用户这次点名要清掉的那类不一致。
  title: '点群观鉴',
  scale: 'full',
  /** 授课次序（见 orbit.js 里对该字段的完整说明）。分子对称性排在原子结构之后。 */
  teachingOrder: 2,
  // 现状指向模块独立页；统一壳建成后改为壳内模块入口（B6）
  entry: '#/symmetry',  // 统一壳里的路由（旧值 projects/symmetry/H5/index.html 是独立页）

  // 中英关键词并集；不含中文的专名（C2v/D3h/Td/Oh）直接写在这里
  capabilities: {
    pointGroup: kw('agent.kw.symmetry.pointGroup').concat(['C2v', 'D3h', 'Td', 'Oh']),
    symmetryOps: kw('agent.kw.symmetry.symmetryOps'),
    applications: kw('agent.kw.symmetry.applications'),
  },

  /** 已声明但尚未实现的能力（用于路由，但回答会失败）。补齐见重构计划阶段 C。 */
  plannedCapabilities: ['applications'],

  knowledge: 'symmetry',
  skills: 'symmetry',

  // ★ 已实现（2026-10-01 修正）：此前这里是空的、而 queryPointGroup 被列在 plannedTools 里，
  //   声称"模块无智能体代码"——其实 modules/symmetry/ 的门面与工具层早已建好，
  //   只是没有人从**实现**这一侧反查过（自检 ⑤-3 当时只覆盖 orbit，现已推广到三个模块）。
  //   只列**模块专属**工具；getSnapshot / applySceneActions 等由中枢提供，见本文件上方 crystal.js 的说明。
  //
  // ★ 2026-10-15 补：`teach` 的四个教学工具（练习闭环：出题 / 讲解 / 推荐 / 学情）**早已实现**，
  //   这里一直是空数组。之所以没被对账抓到，是因为自检构造 symmetry 时**没注入出题引擎**，
  //   那四个工具因此根本没注册（对账的两边都"看不见"它们）。补齐引擎之后，
  //   "已实现的工具都已在 descriptor 里声明"当场报出这四项漏声明。
  tools: {
    read: [],
    // ★★ 2026-12-01：`getCharacterTable` 从 plannedTools 落地（44 张真表本来就在仓库里，
    //   模型却只能凭记忆回答 —— 模块二 #4/#5/#8/#9/#10 五题全靠背表，不可依赖）。
    //   同时新增 reduceRep（约化）与 selectionRule（红外/拉曼活性）。
    //   三者都是**只读查询**，归 query 类 ⇒ quiz 与 explain 两个节点都拿得到。
    // ★★ 2026-12-02：`combineOrbitals`（两中心 ψ_A ± ψ_B 的逐操作特征标与 species）
    //   进 query 类；quiz/grade 节点在 nodes/constraints.js 里显式 deny（能算=能自答）。
    //   它只读、不动画面，也不属 teach。
    query: ['listExamples', 'queryPointGroup', 'getCharacterTable', 'reduceRep', 'selectionRule',
      'combineOrbitals'],
    hand: [],
    teach: ['generateQuestion', 'explainConcept', 'recommendNext', 'updateMastery'],
  },

  /**
   * 计划中（阶段 C：动作词汇表扩展 + P4 计算 + 出题判分，见重构计划）。
   *
   * ★ 三个名字的**类别**要分清（此前混在一起，读起来像是"少做了三件事"）：
   *   · `getSnapshot`      —— 是**中枢提供的工具**（app.js 的 createShellTools），
   *                           任何模块都调得到，不属于"本模块待做"
   *   · `applySceneActions`—— 同上，中枢工具。本模块真正缺的不是它，
   *                           而是**更多动作**（下面 hand 那条）
   *   · `highlightAtoms`   —— 是晶体的**动作名**，不是工具名。对称性若要高亮原子，
   *                           要做的是在自己的 actions 里加这样一个动作
   */
  plannedTools: {
    read: [],
    // ★ 2026-12-01：`getCharacterTable` 已实现并移入 tools.query。
    //   仅剩 `detectPointGroup` 未落地（点群识别现在走 queryPointGroup，它其实已覆盖该能力，
    //   只是名字不同；等确认没有调用方后再决定删还是补）。
    query: ['detectPointGroup'],
    /**
     * ★ 本模块的画面现在**动不了**，这是**实质缺陷**——但缺的不是"工具"而是**动作**：
     *   中枢工具 `applySceneActions` 早就在了，它按当前模块的**动作词汇表**下发；
     *   而对称性的词汇表里只有 `loadExample` 一项（见 modules/symmetry/facade.js 的 VOCAB）。
     *   于是页面上的对称元素显隐、对称操作动画、原子选中，模型一个都驱动不了。
     *   阶段 C 的关键路径就是扩这张表。把它写成 plannedTools 会误导——
     *   照着去做会去新加工具，而正确的动作是加动作。
     */
    hand: [],
    // ★ 教学工具**已补齐**（2026-10-12 的练习闭环：出题 / 讲解 / 推荐 / 学情四项），
    //   已在 `tools.teach` 里如实声明。
    //   此前这里写的是 `generateQuiz / checkAnswer / diagnoseError` —— 那是**晶体专名**：
    //   symmetry 的出题工具叫 `generateQuestion`、判定在本地做（**没有** checkAnswer 工具），
    //   照抄过来等于"照着一份不存在的清单等自己做"。
    //   真正还欠的只有 `diagnoseError` —— 本模块**还没有错因库**（见 CLAUDE.md 的待办）。
    teach: ['diagnoseError'],
  },
};
