/**
 * demo/scripts.js — 内置演示脚本（**零 token**）
 *
 * 每段演示是一串预置的「动作 + 旁白」，播放时直接交给分镜队列，
 * **完全不经模型**。三处价值：
 *
 *   ① **零 token**：演示内容不花任何 API 额度——教室网络差或没配 Key 时也能用
 *   ② **流程可控**：参赛演示视频需要"每次演出来都一样"，而模型即时生成有随机性
 *   ③ **质量有保证**：脚本是精心编排的教学序列，不会出现模型偶尔的编排失误
 *
 * ★ 与"模型编排演示"的关系是互补而非替代：
 *   预置脚本覆盖**最核心的几个教学点**（每个都对应一个经典易错处），
 *   模型则负责应付学生临时提出的、脚本没覆盖的请求。
 *   面板上的入口写的是"标准演示"，语义是"这门课最该看的那几段"。
 *
 * ★ 每步都用**已实现的受控动作**（见 module/actions.js 的 VOCAB）——
 *   脚本里不会出现做不到的动作，这是写的时候就要保证的。
 */

/**
 * 脚本库。
 *
 * `steps` 的每一项 = 一个动作 + 一句旁白（与 applySceneActions 的参数同形）。
 * 顺序有意为之：先安置视图与图层，最后调视角（setView 会重置缩放与平移）。
 */
export const DEMO_SCRIPTS = [
  // --------------------------------------------------------------------------
  {
    id: 'nacl-6',
    title: 'NaCl 为什么是 6 配位',
    kp: 'crystal:C4',
    crystalId: 'naCl',
    desc: '从球棍到八面体配位的完整演示（对应演示脚本场景 A）',
    steps: [
      // ★ 一步多动作：切到 NaCl 与"只留原子/键/晶胞框"是同一教学瞬间，学生点一次
      //   「下一步」就该看到准备好的画面，不该被迫连点两次。
      {
        speech: '先调出 NaCl，并关掉与离子配位无关的图层，只留原子、化学键与晶胞框。',
        actions: [
          { action: 'loadCrystal', params: { crystalId: 'naCl' } },
          { action: 'setLayers', params: { layers: { atoms: true, bonds: true, wireframe: true, hydrogenBonds: false, axes: true } } },
        ],
      },
      { action: 'setView', params: { direction: 'front' }, speech: '先沿一个晶轴方向正视：与中心离子共面的有 4 个异号离子，另外 2 个沿视线方向前后夹住它——这就是 4+2。' },
      { action: 'highlightAtoms', params: { elements: ['Na'] }, speech: '把 Na⁺ 高亮。注意它们自己构成一套面心立方排列。' },
      { action: 'setAtomVisibility', params: { element: 'Cl', visible: false }, speech: '暂时把 Cl⁻ 藏起来，只看 Na⁺ 这一套子晶格。' },
      { action: 'setAtomVisibility', params: { element: 'Cl', visible: true }, speech: '把 Cl⁻ 恢复——现在看中心那个 Na⁺，它被 6 个 Cl⁻ 围成正八面体。' },
      { action: 'setView', params: { direction: 'top' }, speech: '换一个晶轴方向再看一次，仍然是 4+2 的格局——说明 6 不是视角造成的错觉。' },
      { action: 'setView', params: { direction: 'iso' }, speech: '把视角转回等轴测，整体看一眼这个八面体配位。' },
      { action: 'highlightAtoms', params: { elements: [] }, speech: '回到立体视角，取消高亮。6 配位、正八面体构型，这就是 NaCl 型的特点。' },
    ],
  },

  // --------------------------------------------------------------------------
  {
    id: 'fcc-holes',
    title: '最密堆积里的空隙分布',
    kp: 'crystal:C5',
    crystalId: 'fcc',
    desc: '打开空隙图层并区分「晶胞内」与「每个球周围」两种数法（C5 的最高危混淆）',
    steps: [
      { action: 'loadCrystal', params: { crystalId: 'fcc' }, speech: '以 Cu 型（立方最密堆积）为例看空隙。' },
      { action: 'setLayers', params: { layers: { atoms: true, wireframe: true, bonds: false, interstices: true, octahedral: true, tetrahedral: false } }, speech: '打开空隙图层与八面体空隙——注意空隙有个总开关，只开子层是不显示的。' },
      { action: 'setView', params: { direction: 'iso' }, speech: '这些位置上一个原子都没有，它们夹在球与球之间。' },
      { action: 'setView', params: { direction: 'top' }, speech: '从上方看，同一层的空隙位置最清楚——先数**晶胞内**共有几个：是 4 个。' },
      { action: 'setAppearance', params: { atomScale: 0.55 }, speech: '把原子缩小一点，空隙的位置更明显。' },
      { action: 'setView', params: { direction: 'front' }, speech: '现在换个问法：盯住**一个球**，它周围有几个八面体空隙？注意相邻晶胞里的也要算进来——是 6 个，上下各 3 个。' },
      { action: 'setAppearance', params: { atomScale: 1.0 }, speech: '恢复原子大小。' },
      { action: 'setLayers', params: { layers: { tetrahedral: true } }, speech: '再打开四面体空隙作对照：它更小，由 4 个球围成，数目与八面体不同。' },
    ],
  },

  // --------------------------------------------------------------------------
  /**
   * ★ 2026-11-29（用户：模型讲「按份额折算数原子」时只排了一段工程汇报式的清单，
   *   画面几乎没动，也没有让学生自己看见「顶点只占 1/8」）：
   *   这条脚本是**边说边做**的正面范例 —— 每一步都换一次画面（显隐 / 裁剪 / 对比 /
   *   空隙 / 恢复），旁白只对学生提问，不念参数名、也不替学生把总数算出来。
   *   ★ 为什么必须并排 Cu（**化学优先**的说法）：NaCl 的八面体空隙**不是空的** ——
   *     Na⁺ 正好把它们全填满了。要让学生看见这些位置，只能用 Cu（fcc）的 octahedral
   *     位置作对照：Cu 的八面体空隙位置，就是 Na⁺ 坐的地方。
   *     ★ 这里的"没有空隙图层"只是**本模块的数据限制**（空隙图层只对 Cu 这类结构开放），
   *       它不是化学结论，绝不能把它当成旁白的解释。
   */
  {
    id: 'nacl-share-count',
    title: 'NaCl 晶胞里到底有几个离子',
    kp: 'crystal:C2',
    crystalId: 'naCl',
    desc: '用元素显隐、晶胞裁剪与并排 Cu 空隙，带学生自己看见顶点 1/8、棱 1/4、面心 1/2——不直接报总数',
    steps: [
      {
        /**
         * ★★ 2026-12-05（用户："没必要做原点变换吧，本来 Cl 在顶点，符合大球密堆积，
         *   小球填空隙"）：
         *   这里**不再** `setEquivalentOrigin({index:1})`。默认画法本身就是 Cl⁻ 在顶点/面心
         *   （大球做面心立方最密堆积）、Na⁺ 在棱心/体心（小球填空隙），直接按默认讲即可。
         *   为了讲"顶点为 Na⁺"而切原点，反而把学生熟悉的画法换掉了。
         *   基线：只留原子与晶胞框，化学键关掉（否则隐藏 Na 后会剩下悬空的杆）。
         */
        speech: '先看一个 NaCl 晶胞。数之前先问一句：画面上的球，是不是整颗整颗都归这个晶胞？',
        actions: [
          { action: 'loadCrystal', params: { crystalId: 'naCl' } },
          {
            action: 'setLayers',
            params: {
              layers: {
                atoms: true, bonds: false, wireframe: true,
                interstices: false, octahedral: false, tetrahedral: false,
                latticePoints: false, symmetry: false,
                auxiliaryBody: false, auxiliaryFace: false,
                atomLabels: false, hydrogenBonds: false, partialAtoms: false,
              },
            },
          },
        ],
      },
      {
        // 默认画法：Cl⁻ 在顶点与面心。问题直接落在"顶点那颗算多少"上。
        action: 'setAtomVisibility',
        params: { element: 'Na', visible: false },
        speech: '先把 Na⁺ 收起来，只留 Cl⁻。看：Cl⁻ 是不是正好在顶点和面心？顶点那颗球，被几个晶胞共用？面心那颗呢？',
      },
      {
        // 裁剪强制 CPK：顶点球真的被切成 1/8，学生能直接看见「份额」。
        action: 'setLayers',
        params: { layers: { partialAtoms: true } },
        speech: '打开晶胞裁剪。顶点那颗球被切掉了一大半——留在晶胞里的这一小块，是整颗的几分之几？面心那颗留下的又是多少？',
      },
      {
        // 换成 Na⁺：默认画法下它在棱心与体心，正好对应 1/4 与 1。
        speech: '再把 Na⁺ 放回来、Cl⁻ 收起来。Na⁺ 落在了棱心和体心：棱上那颗切开后剩几分之几？体心那颗是完整的一整颗吗？',
        actions: [
          { action: 'setAtomVisibility', params: { element: 'Na', visible: true } },
          { action: 'setAtomVisibility', params: { element: 'Cl', visible: false } },
        ],
      },
      {
        // 关裁剪 + 换视角：从「切开的薄片」回到整颗球，才能讲共用关系。
        speech: '把 Cl⁻ 也放回来，关掉裁剪——球又变回整颗。可它们并不是都只属于这一个晶胞：顶点被 8 个晶胞共用，棱心被 4 个，面心被 2 个，体心只属于它自己。',
        actions: [
          { action: 'setAtomVisibility', params: { element: 'Cl', visible: true } },
          { action: 'setLayers', params: { layers: { partialAtoms: false } } },
          { action: 'setView', params: { direction: 'iso' } },
        ],
      },
      {
        // ★ 跨页：先讲化学（空隙不是空的、Na⁺ 已填满），再借右侧 Cu 把位置对上。
        action: 'openCompareView',
        params: { a: 'naCl', b: 'fcc' },
        speech: 'NaCl 的八面体空隙不是空的——Na⁺ 正好把它们填满了。为了看清这些位置，我把 Cu 摆到右边：Cu 的八面体空隙位置，就是 Na⁺ 坐的地方。',
      },
      {
        // 左边 NaCl 收化学键（不出现任何空隙标记），只在右侧 Cu 打开八面体空隙。
        speech: '两边都只留球和晶胞框，化学键先收起来；再只在右边 Cu 打开八面体空隙。左边不会出现空隙标记——那些位置不是空的，早就被 Na⁺ 占满了。（本模块的空隙图层只对 Cu 这类结构开放。）',
        actions: [
          { action: 'setLayers', params: { layers: { atoms: true, wireframe: true, bonds: false } } },
          { action: 'setLayers', params: { layers: { interstices: true, octahedral: true }, side: 'right' } },
        ],
      },
      {
        // 左侧隐去 Cl⁻ 只留 Na⁺，右侧缩小原子：把「空隙位置 ↔ Na⁺ 位置」摆到同一屏。
        speech: '把左边的 Cl⁻ 也收起来，只留 Na⁺。再看右边那些八面体空隙——Na⁺ 是不是正好坐在同一批位置上？',
        actions: [
          // ★ side 必须放在 params 里：分镜的 makeStep 只把 params 交给 validate，
          //   写在动作对象外层会被静默丢掉，变成两侧同改（实测：右侧 Cu 缩小后左侧也变小）。
          { action: 'setAtomVisibility', params: { element: 'Cl', visible: false, side: 'left' } },
          { action: 'highlightAtoms', params: { elements: ['Na'] } },
          { action: 'setAppearance', params: { atomScale: 0.6, side: 'right' } },
        ],
      },
      {
        // 恢复并留白：只给位置与份额，总数交给学生自己算（旁白**不报总数**）。
        speech: '最后把画面还原：Cl⁻ 放回来，原子大小、空隙标记和高亮都退回去。剩下的问题留给你：顶点、棱心、面心、体心各被几个晶胞共用？按份额折算，一个晶胞里 Na⁺、Cl⁻ 各几个？',
        actions: [
          { action: 'setAtomVisibility', params: { element: 'Cl', visible: true, side: 'left' } },
          { action: 'setAppearance', params: { atomScale: 1, side: 'right' } },
          { action: 'highlightAtoms', params: { elements: [] } },
          { action: 'setLayers', params: { layers: { interstices: false, octahedral: false, bonds: true } } },
        ],
      },
    ],
  },

  // --------------------------------------------------------------------------
  {
    id: 'nacl-cu-voids',
    title: '借 Cu 型看 NaCl 的八面体空隙',
    kp: 'crystal:C5',
    crystalId: 'naCl',
    desc: 'NaCl 的八面体空隙不是空的——Na⁺ 正好把它们填满；把 Cu（fcc）并排放在右边，它的八面体空隙位置就是 Na⁺ 坐的地方，这是讲岩盐型结构的标准做法',
    steps: [
      {
        // ★ 用户要的顺序：**先隐藏 Na**。左边只剩 Cl⁻，它与右侧 Cu 的排布一眼可比 ——
        //   这就是"Cl⁻ 做立方最密堆积"的视觉证据；一上来就开空隙，学生会以为空隙属于 NaCl。
        speech: '左边先只留 Cl⁻——把 Na⁺ 收起来。再看右边 Cu：两边的球，是不是排得一模一样？',
        actions: [
          { action: 'openCompareView', params: { a: 'naCl', b: 'fcc' } },
          { action: 'setLayers', params: { layers: { atoms: true, bonds: false, wireframe: true } } },
          { action: 'setAtomVisibility', params: { element: 'Na', visible: false, side: 'left' } },
        ],
      },
      {
        // 只在**右侧**开空隙（本模块的空隙图层只对 Cu 这类结构开放）。side 是动作层参数，对比页据此逐侧生效。
        speech: '右边 Cu 打开八面体空隙。左侧不会冒出任何标记——不是那里没有位置，而是那些位置已经都被 Na⁺ 占满了。（本模块的空隙标记只对 Cu 这类结构开放。）',
        actions: [
          { action: 'setLayers', params: { layers: { interstices: true, octahedral: true }, side: 'right' } },
        ],
      },
      {
        speech: '右边这些八面体空隙，一个晶胞里是 4 个。记住它们的位置，下一步要对照。',
        actions: [{ action: 'setAppearance', params: { atomScale: 0.55, side: 'right' } }],
      },
      {
        // 关键一步：把 Na⁺ 放回来，**保留**右侧空隙标记 —— 两个位置逐个重合，
        //   才能说"Na⁺ 填在 Cl⁻ 的八面体空隙里"。
        speech: '把 Na⁺ 放回左边，右边空隙标记别关。看：Na⁺ 是不是正好坐在同一批位置上？',
        actions: [
          { action: 'setAtomVisibility', params: { element: 'Na', visible: true, side: 'left' } },
          { action: 'highlightAtoms', params: { elements: ['Na'] } },
        ],
      },
      {
        speech: '从上面看更清楚：Cl⁻ 的每个八面体空隙里都有一个 Na⁺，一个不缺——这就是「填满全部八面体空隙」。',
        actions: [{ action: 'setView', params: { direction: 'top' } }],
      },
      {
        // ★ 收尾**必须把演示改过的四样都退回去**（键、原子大小、空隙标记、高亮）：
        //   演示停在"空隙开着、键关着"的半改造画面上，学生退出去接着看结构时就会
        //   以为 NaCl 本来没有化学键、或者 Cu 本来就该有那片标记。
        speech: '最后把画面恢复原状：化学键、原子大小、空隙标记都退回去。所以 NaCl 的 6 配位是这么来的：Cl⁻ 按立方最密堆积，Na⁺ 把八面体空隙全填上。填满，就是岩盐型。',
        actions: [
          { action: 'setLayers', params: { layers: { bonds: true } } },
          { action: 'setLayers', params: { layers: { interstices: false, octahedral: false } } },
          { action: 'setAppearance', params: { atomScale: 1.0, side: 'right' } },
          { action: 'highlightAtoms', params: { elements: [] } },
        ],
      },
    ],
  },

  // --------------------------------------------------------------------------
  {
    id: 'cscl-lattice',
    title: 'CsCl 为什么是简单立方而不是体心立方',
    kp: 'crystal:C1',
    crystalId: 'csCl',
    desc: '用点阵点图层揭示本源（C1 最经典的一处混淆）',
    steps: [
      { action: 'loadCrystal', params: { crystalId: 'csCl' }, speech: 'CsCl 型：顶点上是 Cs⁺，体心上是 Cl⁻。先看它的点阵型式是什么。' },
      { action: 'setLayers', params: { layers: { atoms: true, wireframe: true, bonds: false, latticePoints: false } }, speech: '先看清原子：顶点一组、体心一组，它们确实是**不同种**离子。' },
      { action: 'setLayers', params: { layers: { latticePoints: true } }, speech: '★ 关键一步：打开点阵点图层。点阵点只落在顶点上——体心**没有**点阵点。' },
      { action: 'setView', params: { direction: 'iso' }, speech: '为什么？点阵点必须是能靠**平移**互相重合的位置，而 Cs⁺ 与 Cl⁻ 之间做不到。' },
      { action: 'loadCrystal', params: { crystalId: 'bcc' }, speech: '对照 α-Fe 型（真正的体心立方）：顶点与体心都是**同一种**原子。' },
      { action: 'setLayers', params: { layers: { latticePoints: true } }, speech: '它的点阵点才既在顶点、又在体心——这才是体心立方。' },
      { action: 'loadCrystal', params: { crystalId: 'csCl' }, speech: '回到 CsCl：所以它的点阵型式是**简单立方(cP)**，「体心」只是这一组离子排列的外观。' },
    ],
  },

  // --------------------------------------------------------------------------
  {
    id: 'diamond-motif',
    title: '金刚石的结构基元为什么是 C₂',
    kp: 'crystal:C2',
    crystalId: 'diamond',
    desc: '8 个碳原子环境相同，却分成两套（C2 的经典易错点）',
    steps: [
      { action: 'loadCrystal', params: { crystalId: 'diamond' }, speech: '金刚石的晶胞里有 8 个碳原子。' },
      { action: 'setLayers', params: { layers: { atoms: true, bonds: true, wireframe: true } }, speech: '每个碳都是 sp³ 杂化、都连 4 个碳——它们**化学环境完全相同**。' },
      { action: 'setLayers', params: { layers: { latticePoints: true } }, speech: '★ 但打开点阵点看：面心立方的点阵点只有 4 个，而原子有 8 个。' },
      { action: 'setView', params: { direction: 'iso' }, speech: '平移操作只能把点阵点映到点阵点，所以 8 个碳被分成**两组**，每组 4 个。' },
      { action: 'setAppearance', params: { atomScale: 0.5 }, speech: '把球缩小，看出两组原子在空间里是交错的两套面心立方。' },
      { action: 'setAppearance', params: { atomScale: 1.0 }, speech: '恢复。' },
      { action: 'setView', params: { direction: 'front' }, speech: '所以结构基元含 8÷4 = **2** 个原子，即 C₂。「环境相同」不等于「被平移联系」。' },
    ],
  },

  // --------------------------------------------------------------------------
  {
    id: 'graphite-layers',
    title: '石墨的层状结构与各向异性',
    kp: 'crystal:C8',
    crystalId: 'graphite',
    desc: '层内共价、层间范德华——性质差异的结构根源',
    steps: [
      { action: 'loadCrystal', params: { crystalId: 'graphite' }, speech: '石墨：同样是碳，性质却与金刚石迥异。' },
      { action: 'setLayers', params: { layers: { atoms: true, bonds: true, wireframe: false } }, speech: '打开化学键——层内每个碳连 3 个碳，这是共价键。' },
      { action: 'setView', params: { direction: 'front' }, speech: '从侧面看，层与层之间**没有**化学键，只有较弱的范德华力。' },
      { action: 'setView', params: { direction: 'top' }, speech: '从上方看层内：密排的六元环网，剩余的 p 电子形成离域 π 键——所以石墨能导电。' },
      { action: 'setAppearance', params: { atomScale: 0.6 }, speech: '把球缩小，层的结构更清楚。' },
      { action: 'setView', params: { direction: 'iso' }, speech: '层内强、层间弱，这个「强—弱交替」就是石墨润滑性与导电各向异性的根源。' },
      { action: 'setAppearance', params: { atomScale: 1.0 }, speech: '恢复原子大小。' },
    ],
  },
]

/** 按 id 取脚本 */
export function demoById(id) {
  return DEMO_SCRIPTS.find((d) => d.id === id) || null
}

/** 按知识点取相关脚本 */
export function demosForKnowledgePoint(kp) {
  const key = String(kp || '').includes(':') ? String(kp) : `crystal:${kp}`
  return DEMO_SCRIPTS.filter((d) => d.kp === key)
}

/** 清单（给模型看的紧凑形式：只有 id/标题/知识点，不含步骤） */
export function demoManifest() {
  return DEMO_SCRIPTS.map((d) => ({ id: d.id, title: d.title, kp: d.kp, crystalId: d.crystalId, desc: d.desc }))
}

export default { DEMO_SCRIPTS, demoById, demosForKnowledgePoint, demoManifest }
