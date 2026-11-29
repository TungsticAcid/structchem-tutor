/**
 * 场景构建模块
 * 从晶体JSON数据构建Three.js场景图，支持CPK/球棍两种模型
 */
import { fractionalToCartesian, getCellVertices, getCellEdges, getCellCenteredOffset, detectLatticeType, getExplicitLatticeType, latticePointPositions } from './geometry-utils'
import { resolveEffectiveModelType } from './model-mode.js'
import elementsData from '../data/elements.js'
import { getElementColor as getUserElementColor, getVisualColor } from '../data/settings.js'

/** 球棍模型中原子半径系数 */
const BALL_STICK_FACTOR = 0.3
/** 化学键判定倍数（距离 < 最小距离 × 此系数 → 成键） */
const BOND_DISTANCE_RATIO = 1.15
/**
 * 配位层判定倍数：某元素对的最小距离 > 全局最小距离 × 此系数时，
 * 认为是次近邻/第二配位层，不予成键（解决 NaCl 中 Na-Na 误连等问题）
 */
const SAME_SHELL_RATIO = 1.12
/** 边界判定容差 */
const BOUNDARY_TOL = 0.02

/**
 * 原子标签的渲染顺序（越大越后画）。
 *
 * ★★ 2026-12-05（用户："标签会被部分材质遮挡，会被部分材质透过"）：
 *   标签是 Sprite（透明队列），原子球在半透明时也是透明队列——
 *   同一个队列里按"物体中心到相机的距离"排序，而标签位置被朝相机挪出过球面、
 *   球心却还在更远处。于是排序结果会左右摇摆：有时球先画、标签后画（标签完整），
 *   有时标签先画、球后画（球壳的半透明颜色糊在标签上 ⇒ "被材质透过"），
 *   旋转一帧就换一种，看起来就是"一会儿遮住、一会儿透出来"。
 *   ⇒ 给标签组一个**固定的、晚于所有原子/键/cap** 的渲染顺序：
 *     先让所有球壳写完颜色与深度，再让标签统一做深度测试。
 *     这样标签要么完整可见、要么被深度缓冲整段挡掉，不再出现"半透明糊字"。
 *   ★ 只在渲染列表排序时生效，没有每帧 JS 开销。
 */
const LABEL_RENDER_ORDER = 20

/**
 * 高亮视觉常量（见 applyElementHighlight）。
 *
 * ★ 为什么是"自发光 + 压暗其余"而不是只调 emissive：
 *   实测 PBR + 环境反射下 emissiveIntensity=0.45 只把球提亮一点点，
 *   而画面里高亮球的颜色本来就亮（Cl 的绿、Na 的蓝），对比度不够
 *   ——用户原话"高亮的原子几乎看不出差别"。
 *   现在两层叠加：高亮球用**自身颜色**做较强的自发光（色相不变，只变亮），
 *   其余元素按固定比例**压暗**（色相不变，只变暗）。调用 highlightAtoms([])
 *   会把颜色逐字节恢复（baseColor 是建材质时留的原色副本）。
 */
const HIGHLIGHT_EMISSIVE_INTENSITY = 0.55
const HIGHLIGHT_DIM_FACTOR = 0.35

/**
 * 创建 Web Canvas（替代 wx.createOffscreenCanvas）
 * 优先使用 OffscreenCanvas，不支持时回退到普通 Canvas
 * @param {Object} options - { width, height }
 * @returns {HTMLCanvasElement|OffscreenCanvas}
 */
function createWebCanvas(options = {}) {
  const { width = 128, height = 64 } = options
  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      return new OffscreenCanvas(width, height)
    }
  } catch (e) { /* 回退 */ }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

/**
 * 从晶体数据构建完整3D场景
 */
export function buildCrystalScene(crystalData, THREE, options = {}) {
  const { modelType = 'ballStick', atomScale = 1.0, stickRadius = 0.08,
          cellDisplayMode = 'conventional', opacity = 0.0, fractionalShift = [0, 0, 0],
          partialAtoms = false, highlightElements = null } = options

  // 向后兼容：旧的 cellMode='motif'/'fullCell' 映射
  const mode = (options.cellMode === 'motif' || options.cellMode === 'fullCell')
    ? 'conventional' : cellDisplayMode

  /**
   * ★★ 2026-12-03：**建模入口统一裁决 effectiveModel**（详见 lib/model-mode.js）。
   *
   *   为什么不能只在调用方改 `options.modelType`：scene-builder 里用到 modelType 的
   *   不止一处 —— 半径系数（sizeFactor）、球棍的杆/键（buildBondCylinders）、
   *   氢键（buildHydrogenBondLines）、原子标签的贴球面偏移 —— 任何一处漏改，
   *   画面就会出现「球是 CPK 大小、杆却还在」这种半吊子状态。
   *   调用方（查看页 / 对比页 / 工具脚本）只要如实传**用户选的** modelType 和
   *   partialAtoms，这里统一决定这一次到底按哪种模型建几何。
   */
  const effectiveModel = resolveEffectiveModelType(partialAtoms, modelType)

  // 双层 Group：外层负责旋转（世界原点=晶胞中心），内层负责偏移定位
  const crystalRoot = new THREE.Group()
  const offset = getCellCenteredOffset(crystalData.lattice)
  const contentGroup = new THREE.Group()
  contentGroup.position.set(offset.x, offset.y, offset.z)
  crystalRoot.add(contentGroup)

  // 计算原子缩放因子（CPK 空间填充模型使用晶体数据中的 cpkScale 缩放显示）
  const sizeFactor = effectiveModel === 'ballStick' ? BALL_STICK_FACTOR : (crystalData.cpkScale || 1.0)
  const activeScale = atomScale * sizeFactor

  // 估计算数坐标中最大原子半径（用于展开相邻晶胞原子）
  let maxFracR = 0
  for (const g of crystalData.atoms) {
    const fr = estimateFractionalRadius(g, crystalData.lattice, sizeFactor, atomScale)
    if (fr > maxFracR) maxFracR = fr
  }

  // 应用分数平移（仅移动原子，格子不动）
  // 分子晶体：以分子整体为单位平移，避免撕裂分子
  const isMolecular = crystalData._molecularCrystal === true
  let shiftedAtoms
  if (isMolecular && fractionalShift && (fractionalShift[0] !== 0 || fractionalShift[1] !== 0 || fractionalShift[2] !== 0)) {
    shiftedAtoms = applyMolecularFractionalShift(crystalData.atoms, fractionalShift, crystalData.covalentBonds || [])
  } else {
    shiftedAtoms = applyFractionalShift(crystalData.atoms, fractionalShift)
  }

  // 统一使用平行六面体惯用胞展开
  const pad = partialAtoms ? maxFracR : 0
  let atoms, molecularExpandedBonds = null, molecularExpandedHBonds = null
  if (isMolecular) {
    const expanded = expandMolecularAtoms(shiftedAtoms, crystalData)
    atoms = expanded.atomGroups
    molecularExpandedBonds = expanded.expandedBonds
    molecularExpandedHBonds = expanded.expandedHBonds
  } else {
    atoms = expandAtomsToCell(shiftedAtoms, pad, crystalData)
  }

  /**
   * 裁剪平面与原子位置**必须在同一帧**：都在 contentGroup 的局部帧
   * （= 晶体笛卡尔空间，原点在惯用胞的 (0,0,0) 顶点）里构造。
   *
   * ★ 关于 fractionalShift（「变换晶胞原点」）：它移动的是**胞内内容**，晶胞本身
   *   （格子、六个面、线框）不动 —— 这正是「换原点」的语义（换个顶点当原点，
   *   晶胞体积与位置不变）。所以裁剪平面**不应该**再加 shift；原子已经按 shift
   *   平移并包回 [0,1)，两边仍在同一帧。把 shift 也加到平面上，反而会把胞壁
   *   推到原子外面，球心落到壁外 ⇒ 整颗被切掉、只剩一个切面（薄片）。
   *   实际切口因此正好是：顶点占 1/8、棱中点占 1/4、面心占 1/2（体积比例）。
   * ★ miniprogram 的 WebGLClipping 仅用视图矩阵变换平面，因此 material 上
   *   最终要提供世界空间平面（见 applyWorldClipPlanes）。
   */
  const needClipPlanes = partialAtoms
  const allClipPlanes = needClipPlanes ? getCellClipPlanes(crystalData, offset, THREE, mode) : null
  const clipPlanes = allClipPlanes || []
  const doPerAtomClipping = allClipPlanes && allClipPlanes.length > 0

  const groups = {}

  // 构建原子（裁剪资格按「球体是否真的碰到胞壁」逐个判定，见 buildAtoms）
  // ★ 高亮不在这里建：材质要**先记下原色**，等标签/cap 都建完，
  //   由文件末尾的 applyElementHighlight 统一施加（见那里的说明）。
  groups.atoms = buildAtoms(atoms, crystalData.lattice, THREE, activeScale, opacity, partialAtoms, allClipPlanes)
  contentGroup.add(groups.atoms)

  // 原子名称标签（始终构建，通过 visible 控制显示）
  // ★ 传 allClipPlanes：裁剪时标签要按"是否被切到"分成贴球面 / 贴切面两类（见 buildAtomLabels）
  groups.atomLabels = buildAtomLabels(atoms, crystalData.lattice, THREE, {
    sizeFactor, atomScale, opacity, clipPlanes: allClipPlanes
  })
  if (groups.atomLabels) {
    contentGroup.add(groups.atomLabels)
    /**
     * ★★ 2026-12-04（用户："标签会被球壳挡住，却不会被晶胞裁剪截面挡住"）：
     *   标签是 Sprite，用**每个元素共享一个** SpriteMaterial（见 buildAtomLabels）。
     *   之前这些材质没有进 `clipMaterials`，于是晶胞裁剪只作用于原子球与 cap ——
     *   被切掉的那部分空间里的标签照常画出来。
     *   ⇒ 这里把共享的标签材质并入 `clipMaterials`，由下面那次 applyWorldClipPlanes
     *     统一写入世界空间平面；**不是**每个 sprite 各建一份平面数组，也不会每帧重算。
     *   ★ 必须在 applyWorldClipPlanes **之前**加入，否则这一轮它们的裁剪平面是空的
     *     （与 cap 那次"建得晚"是同一个坑，见下方 cap 的注释）。
     */
    if (doPerAtomClipping && groups.atomLabels.userData.materials) {
      groups.atoms.userData.clipMaterials.push(...Object.values(groups.atomLabels.userData.materials))
    }
  }

  // 世界空间裁剪：存储晶体笛卡尔原始平面和偏移，旋转时更新共享材质
  if (doPerAtomClipping) {
    groups.atoms.userData.cartClipPlanes = allClipPlanes
    groups.atoms.userData.clipOffset = offset
    applyWorldClipPlanes(groups.atoms, crystalRoot, THREE)
  }

  // 球棍模型：化学键（手动裁剪 + 端盖，仅非边界原子处截断）
  // ★ 裁剪时 effectiveModel 恒为 cpk ⇒ 不会建杆：球棍的细杆被胞面截断会留下断头，
  //   正是用户看到的「小球 + 断杆」。
  if (effectiveModel === 'ballStick') {
    const bondData = { ...crystalData, atoms, _fractionalShift: fractionalShift }
    if (molecularExpandedBonds) {
      bondData._expandedBonds = molecularExpandedBonds
    }
    groups.bonds = buildBondCylinders(bondData, crystalData.lattice, THREE, stickRadius, opacity)
    if (groups.bonds) contentGroup.add(groups.bonds)

    // 氢键：独立分组，以晶胞边界截断
    if (molecularExpandedHBonds && molecularExpandedHBonds.length > 0) {
      bondData._expandedHBonds = molecularExpandedHBonds
      groups.hydrogenBonds = buildHydrogenBondLines(bondData, crystalData.lattice, THREE)
      if (groups.hydrogenBonds) contentGroup.add(groups.hydrogenBonds)
    }
  }

  // 线框
  groups.wireframe = buildWireframe(crystalData.lattice, THREE, crystalData, mode)
  contentGroup.add(groups.wireframe)

  // 辅助线（体对角线 + 面对角线，独立分组）
  groups.auxiliaryLines = buildAuxiliaryLines(crystalData.lattice, THREE, {
    aboveAtoms: options.auxiliaryLineAboveAtoms || false
  })
  if (groups.auxiliaryLines) {
    if (groups.auxiliaryLines.body) contentGroup.add(groups.auxiliaryLines.body)
    if (groups.auxiliaryLines.face) contentGroup.add(groups.auxiliaryLines.face)
  }

  groups.interstices = buildInterstices(crystalData.interstices, crystalData.lattice, THREE, opacity, fractionalShift)
  if (groups.interstices) {
    for (const [type, typeGroup] of Object.entries(groups.interstices)) {
      if (typeGroup) contentGroup.add(typeGroup)
    }
  }

  // 对称元素
  groups.symmetry = buildSymmetry(crystalData.symmetry, crystalData.lattice, THREE)
  if (groups.symmetry) contentGroup.add(groups.symmetry)

  // 点阵点（始终构建，通过 visible 控制显示）
  groups.latticePoints = buildLatticePoints(crystalData, crystalData.lattice, THREE, mode)
  if (groups.latticePoints) {
    contentGroup.add(groups.latticePoints)
  }

  // 坐标轴（晶体轴）
  groups.crystalAxes = buildCrystalAxesHelper(THREE, crystalData.lattice)
  contentGroup.add(groups.crystalAxes)

  // 裁剪面填充cap（仅原子，不含空隙）：仅晶胞裁剪启用时
  if (partialAtoms && allClipPlanes) {
    groups.clipCaps = buildClippingCaps(atoms, crystalData.lattice, THREE, sizeFactor, atomScale, allClipPlanes)
    if (groups.clipCaps) {
      contentGroup.add(groups.clipCaps)
      // cap 与原子共享同一套裁剪平面，统一由 clipMaterials 管理旋转更新
      if (groups.clipCaps.userData.capMaterials) {
        groups.atoms.userData.clipMaterials.push(...groups.clipCaps.userData.capMaterials)
        /**
         * ★★ 2026-12-03：**必须再 apply 一次**。
         *   上面那次 applyWorldClipPlanes 发生在 cap 建出来之前，那时 cap 材质
         *   还没进 clipMaterials ⇒ 它们的 clippingPlanes 是空的。若交给调用方
         *   再补一次（viewer-canvas 确实会补），一旦走了别的调用路径（工具脚本、
         *   对比页的新入口、以后的复用方）就会漏 ⇒ **cap 圆片不会被别的胞壁裁掉**：
         *   顶点处会看到一整片圆盘横在晶胞里 —— 正是用户说的「薄片」。
         *   建模函数自己收尾，谁也不依赖谁。
         */
        applyWorldClipPlanes(groups.atoms, crystalRoot, THREE)
      }
    }
  }

  // ★ 高亮统一在建完所有分组后施加：这样原子球、裁剪 cap、标签的"原色"口径一致，
  //   重建场景（切透明度/开关裁剪）时也不会丢掉高亮（调用方把 highlightElements
  //   一并传进 options）。
  applyElementHighlight(groups, highlightElements)

  const suggestedRadius = computeSuggestedRadius(crystalData)

  const useLocalClipping = allClipPlanes && allClipPlanes.length > 0

  /**
   * effectiveModelType：这一次**真正**用于建几何的模型（裁剪时恒为 'cpk'）。
   * 调用方（面板/对比页标签）应当显示它，而不是用户原始选择，
   * 否则会出现「画面是 CPK、面板还高亮球棍、标签写着球棍」。
   */
  return { crystalRoot, groups, suggestedRadius, clipPlanes, useLocalClipping, effectiveModelType: effectiveModel }
}

// ==================== 晶胞裁剪平面 ====================

/**
 * 由任意凸多面体的顶点和面索引构建裁剪平面数组
 * 对每个面取前3个不共线顶点求法向量，用中心点判断朝向（法向量指向多面体内部）
 * @param {Array<{x:number,y:number,z:number}>} worldVerts - 世界空间顶点
 * @param {Array<number[]>} faceIndices - 每个面的顶点索引数组
 * @param {{x:number,y:number,z:number}} center - 多面体中心（世界空间）
 * @param {Object} THREE
 * @returns {THREE.Plane[]}
 */
function buildConvexPolyhedronClipPlanes(worldVerts, faceIndices, center, THREE) {
  const planes = []
  for (const indices of faceIndices) {
    if (indices.length < 3) continue
    // 取前3个不共线顶点计算法向量
    const va = worldVerts[indices[0]]
    let vb = null, vc = null
    for (let i = 1; i < indices.length - 1; i++) {
      vb = worldVerts[indices[i]]
      vc = worldVerts[indices[i + 1]]
      const e1x = vb.x - va.x, e1y = vb.y - va.y, e1z = vb.z - va.z
      const e2x = vc.x - va.x, e2y = vc.y - va.y, e2z = vc.z - va.z
      const crossLen = Math.sqrt(
        Math.pow(e1y * e2z - e1z * e2y, 2) +
        Math.pow(e1z * e2x - e1x * e2z, 2) +
        Math.pow(e1x * e2y - e1y * e2x, 2)
      )
      if (crossLen > 1e-10) break
      vb = null; vc = null
    }
    if (!vb || !vc) continue

    const e1x = vb.x - va.x, e1y = vb.y - va.y, e1z = vb.z - va.z
    const e2x = vc.x - va.x, e2y = vc.y - va.y, e2z = vc.z - va.z
    let nx = e1y * e2z - e1z * e2y
    let ny = e1z * e2x - e1x * e2z
    let nz = e1x * e2y - e1y * e2x
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz)
    if (len < 1e-10) continue
    nx /= len; ny /= len; nz /= len

    // 确保法向量指向多面体内部
    // dx/dy/dz 是从面顶点指向中心，若 n·d < 0 则法向量向外，需翻转
    const dx = center.x - va.x, dy = center.y - va.y, dz = center.z - va.z
    if (nx * dx + ny * dy + nz * dz < 0) { nx = -nx; ny = -ny; nz = -nz }

    planes.push(new THREE.Plane(
      new THREE.Vector3(nx, ny, nz), -(nx * va.x + ny * va.y + nz * va.z)
    ))
  }
  return planes
}

/**
 * 根据晶体数据和显示模式获取裁剪用几何体
 * @param {Object} crystalData
 * @param {string} mode - 'conventional' | 'primitive'
 * @returns {{ vertices, faces, center }}
 */
function getCellClippingGeometry(crystalData, mode = 'conventional') {
  const { lattice } = crystalData

  // 统一使用标准平行六面体（6面）
  const corners = getCellVertices(lattice)
  const paraFaces = [
    [0, 2, 4, 6], [1, 3, 5, 7],
    [0, 1, 4, 5], [2, 3, 6, 7],
    [0, 1, 2, 3], [4, 5, 6, 7]
  ]
  const paraCenter = fractionalToCartesian([0.5, 0.5, 0.5], lattice)
  return { vertices: corners, faces: paraFaces, center: paraCenter }
}

/** 获取晶胞裁剪平面（晶体笛卡尔坐标空间，即 contentGroup 局部帧） */
function getCellClipPlanes(crystalData, offset, THREE, mode = 'conventional') {
  const geom = getCellClippingGeometry(crystalData, mode)
  // 顶点和中心已在晶体笛卡尔空间中（getCellVertices 输出 Cartesian）——
  // 匹配 contentGroup 局部帧，供 localClippingEnabled 裁剪使用
  return buildConvexPolyhedronClipPlanes(geom.vertices, geom.faces, geom.center, THREE)
}

/**
 * 将世界空间裁剪平面应用到原子和 cap 的所有共享材质
 * miniprogram 的 WebGLClipping 仅用视图矩阵变换平面（无模型矩阵），
 * 因此 material.clippingPlanes 须提供世界空间平面。
 * 晶体笛卡尔平面 → 世界空间：normal' = R(normal), constant' = constant - normal·offset
 * @param {THREE.Group} atomsGroup - 原子组（含 userData.clipMaterials/cartClipPlanes/clipOffset）
 * @param {THREE.Group} crystalRoot - 晶体根节点（提供旋转四元数）
 * @param {Object} THREE - Three.js 实例
 */
function applyWorldClipPlanes(atomsGroup, crystalRoot, THREE) {
  const clipMaterials = atomsGroup.userData.clipMaterials
  const cartPlanes = atomsGroup.userData.cartClipPlanes
  const offset = atomsGroup.userData.clipOffset
  if (!clipMaterials || !cartPlanes || !offset) return

  const R = crystalRoot.quaternion
  const offsetVec = atomsGroup.userData._clipOffsetVec || (atomsGroup.userData._clipOffsetVec = new THREE.Vector3())
  offsetVec.set(offset.x, offset.y, offset.z)

  // ★ 复用同一组 Plane 对象（而不是每帧 new 一批）
  let worldPlanes = atomsGroup.userData._worldPlanes
  if (!worldPlanes || worldPlanes.length !== cartPlanes.length) {
    worldPlanes = cartPlanes.map(() => new THREE.Plane())
    atomsGroup.userData._worldPlanes = worldPlanes
    atomsGroup.userData._worldPlanesFresh = true
  }
  for (let i = 0; i < cartPlanes.length; i++) {
    const p = cartPlanes[i]
    // 直接改 Plane 的 normal/constant —— 渲染器每帧会把当前值写进 uniform
    worldPlanes[i].normal.copy(p.normal).applyQuaternion(R)
    worldPlanes[i].constant = p.constant - p.normal.dot(offsetVec)
  }

  // ★★ 这里原先是**每帧**对每个材质设 `mat.needsUpdate = true`，那会触发
  //    **着色器重编译**。而本函数在拖拽路径上被逐帧调用（_handleMouseMove /
  //    _handleGestureResult）——也就是拖拽时每帧重编译所有原子材质的着色器，
  //    这正是"旋转卡顿"的一个直接来源。
  //
  //    正确的做法：只在**引用或数量变化**时重编译一次；此后渲染器每帧读
  //    Plane 对象的当前值即可，不需要 needsUpdate。
  const fresh = atomsGroup.userData._worldPlanesFresh
  for (const mat of clipMaterials) {
    if (fresh || mat.clippingPlanes !== worldPlanes) {
      mat.clippingPlanes = worldPlanes
      mat.clipIntersection = false
      mat.clipShadows = true
      mat.needsUpdate = true      // 仅在数量/引用变化时
    }
  }
  atomsGroup.userData._worldPlanesFresh = false
}

/**
 * 旋转时更新原子共享材质的世界空间裁剪平面
 * 由 viewer-canvas 在 crystalRoot 旋转后调用
 * @param {THREE.Group} atomsGroup
 * @param {THREE.Group} crystalRoot
 * @param {Object} THREE
 */
export function updateWorldClipPlanes(atomsGroup, crystalRoot, THREE) {
  if (!atomsGroup || !crystalRoot) return
  applyWorldClipPlanes(atomsGroup, crystalRoot, THREE)
}

// ==================== 辅助函数 ====================

/** 对原子位置应用分数平移（平移后归一化到[0,1)） */
function applyFractionalShift(atomGroups, shift) {
  if (!shift || (shift[0] === 0 && shift[1] === 0 && shift[2] === 0)) return atomGroups
  return atomGroups.map(group => ({
    ...group,
    positions: group.positions.map(pos => [
      ((pos[0] + shift[0]) % 1 + 1) % 1,
      ((pos[1] + shift[1]) % 1 + 1) % 1,
      ((pos[2] + shift[2]) % 1 + 1) % 1
    ])
  }))
}

/**
 * 分子晶体的分数平移——以分子整体为单位
 * 分子中心移出晶胞 [0,1) 后整个分子一起包裹，保持内部结构不变
 */
function applyMolecularFractionalShift(atomGroups, shift, covalentBonds) {
  if (!shift || (shift[0] === 0 && shift[1] === 0 && shift[2] === 0)) return atomGroups

  // Step 1: 展开所有原子，建立 ID→原子 映射
  const allAtoms = []
  for (let gi = 0; gi < atomGroups.length; gi++) {
    const g = atomGroups[gi]
    for (let pi = 0; pi < g.positions.length; pi++) {
      allAtoms.push({
        id: g.ids && g.ids[pi] ? g.ids[pi] : null,
        element: g.element,
        position: [...g.positions[pi]],
        groupIndex: gi,
        posIndex: pi
      })
    }
  }
  const atomById = {}
  for (const a of allAtoms) { if (a.id != null) atomById[a.id] = a }

  // Step 2: 从共价键构建分子图
  const adj = {}
  for (const a of allAtoms) { if (a.id != null) adj[a.id] = [] }
  for (const bond of (covalentBonds || [])) {
    const aId = typeof bond.from === 'string' ? bond.from : bond[0]
    const bId = typeof bond.to === 'string' ? bond.to : bond[1]
    if (adj[aId] && adj[bId]) {
      adj[aId].push(bId)
      adj[bId].push(aId)
    }
  }

  // Step 3: BFS 识别分子（连通分量）
  const visited = new Set()
  const molecules = []
  for (const a of allAtoms) {
    if (a.id == null || visited.has(a.id) || !adj[a.id]) continue
    const comp = []
    const stack = [a.id]
    visited.add(a.id)
    while (stack.length > 0) {
      const vid = stack.pop()
      comp.push(atomById[vid])
      for (const w of adj[vid] || []) {
        if (!visited.has(w)) { visited.add(w); stack.push(w) }
      }
    }
    molecules.push(comp)
  }

  // 收集未参与任何共价键的孤立原子
  const molAtomIds = new Set()
  for (const mol of molecules) {
    for (const a of mol) molAtomIds.add(a.id)
  }
  const orphanAtoms = allAtoms.filter(a => a.id == null || !molAtomIds.has(a.id))

  // Step 4: 对每个分子，计算中心 → 应用 shift → 确定包裹 → 统一平移
  const shiftsForAtom = {}  // id -> [dx, dy, dz] 该原子的净位移
  for (const mol of molecules) {
    // 计算分子几何中心（最小镜像约定，以第一个原子为参考，与 expandMolecularAtoms 一致）
    const refAtom = mol[0]
    const relSum = [0, 0, 0]
    for (const atom of mol) {
      for (let k = 0; k < 3; k++) {
        let d = atom.position[k] - refAtom.position[k]
        d = ((d + 0.5) % 1 + 1) % 1 - 0.5
        relSum[k] += d
      }
    }
    const center = [0, 0, 0]
    for (let k = 0; k < 3; k++) {
      center[k] = ((refAtom.position[k] + relSum[k] / mol.length) % 1 + 1) % 1
    }

    // 对中心应用 shift，确定包裹
    const shiftedCenter = [0, 0, 0]
    const wrap = [0, 0, 0]
    const effectiveShift = [0, 0, 0]
    for (let k = 0; k < 3; k++) {
      shiftedCenter[k] = center[k] + shift[k]
      wrap[k] = Math.floor(shiftedCenter[k])
      effectiveShift[k] = shift[k] - wrap[k]
    }

    // 分子内所有原子统一加 effectiveShift
    for (const atom of mol) {
      shiftsForAtom[atom.id] = effectiveShift
    }
  }

  // Step 5: 重建各 group 的 positions 数组
  const newPositions = {}  // groupIndex -> [[x,y,z], ...]
  for (const atom of allAtoms) {
    const delta = shiftsForAtom[atom.id] || shift  // 孤立原子用原始逐原子 shift
    const newPos = [
      ((atom.position[0] + delta[0]) % 1 + 1) % 1,
      ((atom.position[1] + delta[1]) % 1 + 1) % 1,
      ((atom.position[2] + delta[2]) % 1 + 1) % 1
    ]
    if (!newPositions[atom.groupIndex]) newPositions[atom.groupIndex] = []
    newPositions[atom.groupIndex][atom.posIndex] = newPos
  }

  return atomGroups.map((group, gi) => ({
    ...group,
    positions: newPositions[gi] || group.positions
  }))
}

/** 根据晶胞参数计算建议相机距离 */
function computeSuggestedRadius(crystalData) {
  const { a, b, c } = crystalData.lattice
  const diag = Math.sqrt(a * a + b * b + c * c)
  const boundingRadius = diag / 2
  let maxAtomRadius = 0
  if (crystalData.atoms) {
    for (const group of crystalData.atoms) {
      if (group.radius > maxAtomRadius) maxAtomRadius = group.radius
    }
  }
  const effectiveRadius = boundingRadius + maxAtomRadius
  return Math.max(effectiveRadius / 0.414 * 1.3, 6.0)
}

// ==================== 完整晶胞原子展开 ====================

function expandAtomsToCell(atomGroups, padFrac = 0, crystalData, mode = 'conventional') {
  const TOLERANCE = 0.05
  const lo = -TOLERANCE - padFrac
  const hi = 1 + TOLERANCE + padFrac
  const result = []

  for (const group of atomGroups) {
    const expandedPositions = []
    const seen = new Set()

    for (const pos of group.positions) {
      for (let di = -2; di <= 2; di++) {
        for (let dj = -2; dj <= 2; dj++) {
          for (let dk = -2; dk <= 2; dk++) {
            const fx = pos[0] + di
            const fy = pos[1] + dj
            const fz = pos[2] + dk
            if (fx >= lo && fx < hi &&
                fy >= lo && fy < hi &&
                fz >= lo && fz < hi) {
              const key = `${fx.toFixed(5)},${fy.toFixed(5)},${fz.toFixed(5)}`
              if (!seen.has(key)) {
                seen.add(key)
                expandedPositions.push([parseFloat(fx.toFixed(5)), parseFloat(fy.toFixed(5)), parseFloat(fz.toFixed(5))])
              }
            }
          }
        }
      }
    }

    result.push({ ...group, positions: expandedPositions })
  }

  return result
}

/**
 * 分子晶体原子展开（新ID机制）：
 *   原子通过 id 标识，共价键通过原子 id 引用，键随分子整体展开，
 *   分子间氢键通过周期性镜像搜索独立展开。
 *   旧格式（无 ids）自动回退到坐标匹配的旧逻辑。
 * @param {Array} atomGroups - 原子分组（含 positions 及可选的 ids 数组）
 * @param {Object} crystalData - 完整晶体数据
 * @returns {{ atomGroups: Array, expandedBonds: Array|null }}
 */
function expandMolecularAtoms(atomGroups, crystalData) {
  const TOL = 0.02
  const lattice = crystalData.lattice

  // ====== 检测是否使用新ID格式 ======
  const hasIds = atomGroups.some(g => g.ids && g.ids.length > 0)
  if (!hasIds) {
    // 旧格式回退：通过坐标匹配
    return expandMolecularAtomsLegacy(atomGroups, crystalData)
  }

  // ====== Step 1: 构建原子ID映射 ======
  /** @type {Array<{id:string, element:string, position:number[], groupIndex:number, posIndex:number}>} */
  const allAtoms = []
  for (let gi = 0; gi < atomGroups.length; gi++) {
    const g = atomGroups[gi]
    for (let pi = 0; pi < g.positions.length; pi++) {
      allAtoms.push({
        id: g.ids[pi],
        element: g.element,
        position: g.positions[pi],
        color: g.color,
        radius: g.radius,
        groupIndex: gi,
        posIndex: pi
      })
    }
  }
  const atomById = {}
  for (const a of allAtoms) atomById[a.id] = a

  // ====== Step 2: 从共价键构建分子图 ======
  const covalentBonds = crystalData.covalentBonds || []
  const adj = {}
  for (const a of allAtoms) adj[a.id] = []
  for (const bond of covalentBonds) {
    const aId = typeof bond.from === 'string' ? bond.from : bond[0]
    const bId = typeof bond.to === 'string' ? bond.to : bond[1]
    if (adj[aId] && adj[bId]) {
      adj[aId].push(bId)
      adj[bId].push(aId)
    }
  }

  // ====== Step 3: 识别分子（连通分量） ======
  const visited = new Set()
  const molecules = []  // 每个分子 = [{id, element, position, ...}]
  for (const a of allAtoms) {
    if (visited.has(a.id) || !adj[a.id]) continue
    const comp = []
    const stack = [a.id]
    visited.add(a.id)
    while (stack.length > 0) {
      const vid = stack.pop()
      comp.push(atomById[vid])
      for (const w of adj[vid] || []) {
        if (!visited.has(w)) { visited.add(w); stack.push(w) }
      }
    }
    molecules.push(comp)
  }

  // ====== Step 4: 确定每个分子的展开平移向量 ======
  // 分子晶体中，分子是不可分割的整体。同时用分子质心和各原子位置判断晶胞位置，
  // 取边界数更高者：对称分子（I₂、CO₂）质心在格点，极性分子（H₂O、尿素）重原子在格点。
  //   3个边界坐标 → 顶点 → 8 份（{0,1}³）
  //   2个边界坐标 → 棱上 → 4 份（沿棱方向不动，另两维 {0,1} 组合）
  //   1个边界坐标 → 面上 → 2 份（面内不动，法向 {0,1}）
  //   0个边界坐标 → 体内 → 1 份
  const isOnBoundaryVal = (v) => Math.abs(v) < TOL || Math.abs(v - 1) < TOL

  const moleculeMeta = molecules.map(mol => {
    // 计算分子质心（最小镜像约定，以第一个原子为参考）
    const refAtom = mol[0]
    const relSum = [0, 0, 0]
    for (const atom of mol) {
      for (let k = 0; k < 3; k++) {
        let d = atom.position[k] - refAtom.position[k]
        d = ((d + 0.5) % 1 + 1) % 1 - 0.5
        relSum[k] += d
      }
    }
    const center = [0, 0, 0]
    for (let k = 0; k < 3; k++) {
      center[k] = ((refAtom.position[k] + relSum[k] / mol.length) % 1 + 1) % 1
    }

    // 质心的边界检测
    const centerBoundaryAxes = []
    for (let k = 0; k < 3; k++) {
      if (isOnBoundaryVal(center[k])) centerBoundaryAxes.push(k)
    }

    // 各原子的边界检测，取最大值
    let bestAtomBoundaryAxes = []
    let bestAtomIdx = 0
    for (let ai = 0; ai < mol.length; ai++) {
      const axes = []
      for (let k = 0; k < 3; k++) {
        if (isOnBoundaryVal(mol[ai].position[k])) axes.push(k)
      }
      if (axes.length > bestAtomBoundaryAxes.length) {
        bestAtomBoundaryAxes = axes
        bestAtomIdx = ai
      }
    }

    // 选择边界数更高的方案：质心 vs 最佳原子
    let maxBound, boundaryAxes, anchorType, anchorIdx
    if (centerBoundaryAxes.length >= bestAtomBoundaryAxes.length) {
      maxBound = centerBoundaryAxes.length
      boundaryAxes = centerBoundaryAxes
      anchorType = 'center'
      anchorIdx = -1
    } else {
      maxBound = bestAtomBoundaryAxes.length
      boundaryAxes = bestAtomBoundaryAxes
      anchorType = 'atom'
      anchorIdx = bestAtomIdx
    }

    const shifts = []
    if (maxBound === 3) {
      for (let dx = 0; dx <= 1; dx++)
        for (let dy = 0; dy <= 1; dy++)
          for (let dz = 0; dz <= 1; dz++)
            shifts.push([dx, dy, dz])
    } else if (maxBound === 2) {
      const [a1, a2] = boundaryAxes
      for (let v1 = 0; v1 <= 1; v1++)
        for (let v2 = 0; v2 <= 1; v2++) {
          const s = [0, 0, 0]
          s[a1] = v1; s[a2] = v2
          shifts.push(s)
        }
    } else if (maxBound === 1) {
      const axis = boundaryAxes[0]
      for (let v = 0; v <= 1; v++) {
        const s = [0, 0, 0]
        s[axis] = v
        shifts.push(s)
      }
    } else {
      shifts.push([0, 0, 0])
    }
    return { shifts, center, anchorType, anchorIdx }
  })

  // ====== Step 4b: 最小镜像归一化 + 按平移向量生成所有原子副本 ======
  /** @type {Array<{id:string, element:string, position:number[], color:string, radius:number, _molIdx:number, _shift:number[]}>} */
  const expandedAtoms = []

  for (let mi = 0; mi < molecules.length; mi++) {
    const mol = molecules[mi]
    const { shifts, center, anchorType, anchorIdx } = moleculeMeta[mi]

    // 选择锚定点：质心或最佳边界原子
    const anchorPos = anchorType === 'center' ? center : mol[anchorIdx].position

    // 计算每个原子相对锚定点的最小镜像位移
    const relPositions = mol.map(atom => {
      const rel = [0, 0, 0]
      for (let k = 0; k < 3; k++) {
        let d = atom.position[k] - anchorPos[k]
        d = ((d + 0.5) % 1 + 1) % 1 - 0.5
        rel[k] = d
      }
      return rel
    })

    for (const [dx, dy, dz] of shifts) {
      const anchorShifted = [
        anchorPos[0] + dx,
        anchorPos[1] + dy,
        anchorPos[2] + dz
      ]

      for (let ai = 0; ai < mol.length; ai++) {
        const atom = mol[ai]
        const rel = relPositions[ai]
        expandedAtoms.push({
          id: atom.id,
          element: atom.element,
          position: [
            parseFloat((anchorShifted[0] + rel[0]).toFixed(5)),
            parseFloat((anchorShifted[1] + rel[1]).toFixed(5)),
            parseFloat((anchorShifted[2] + rel[2]).toFixed(5))
          ],
          color: atom.color,
          radius: atom.radius,
          _molIdx: mi,
          _shift: [dx, dy, dz]
        })
      }
    }
  }

  // 去重
  const seen = new Set()
  const deduped = []
  for (const a of expandedAtoms) {
    const key = `${a.id}|${a.position[0].toFixed(5)},${a.position[1].toFixed(5)},${a.position[2].toFixed(5)}`
    if (!seen.has(key)) { seen.add(key); deduped.push(a) }
  }

  // ====== Step 5: 生成展开后的共价键 ======
  const expandedBonds = []
  for (const bond of covalentBonds) {
    const aId = typeof bond.from === 'string' ? bond.from : bond[0]
    const bId = typeof bond.to === 'string' ? bond.to : bond[1]
    const bondColor = bond.color || '#808080'

    const aAtoms = deduped.filter(x => x.id === aId)
    const bAtoms = deduped.filter(x => x.id === bId)

    for (const a of aAtoms) {
      for (const b of bAtoms) {
        // 同一分子、相同平移 → 匹配
        if (a._molIdx === b._molIdx &&
            a._shift[0] === b._shift[0] &&
            a._shift[1] === b._shift[1] &&
            a._shift[2] === b._shift[2]) {
          expandedBonds.push({
            from: [...a.position],
            to: [...b.position],
            fromColor: a.color || bondColor,
            toColor: b.color || bondColor,
            /**
             * ★ 键两端的元素：按元素显隐时要用（"隐藏 Na 后 Na—Cl 的杆还悬着"）。
             *   分子晶体的展开键本来就知道两端原子，直接带上，不必事后按坐标猜。
             */
            fromElement: a.element,
            toElement: b.element,
            dashed: false
          })
        }
      }
    }
  }

  // ====== Step 6: 生成分子间氢键（周期性镜像搜索，独立于共价键） ======
  const hydrogenBonds = crystalData.hydrogenBonds || []
  const expandedHBonds = []
  // 索引：展开后每个 id 对应的所有位置
  const expandedById = {}
  for (const a of deduped) {
    if (!expandedById[a.id]) expandedById[a.id] = []
    expandedById[a.id].push(a)
  }

  for (const hb of hydrogenBonds) {
    const hId = typeof hb.from === 'string' ? hb.from : hb[0]
    const oId = typeof hb.to === 'string' ? hb.to : hb[1]
    const hbColor = hb.color || '#64B5F6'

    const hAtoms = expandedById[hId] || []
    const oAtoms = expandedById[oId] || []
    if (hAtoms.length === 0 || oAtoms.length === 0) continue

    // 生成O原子的周期性镜像（±1胞）
    const oImages = []
    for (const o of oAtoms) {
      for (let di = -1; di <= 1; di++) {
        for (let dj = -1; dj <= 1; dj++) {
          for (let dk = -1; dk <= 1; dk++) {
            oImages.push({
              position: [o.position[0] + di, o.position[1] + dj, o.position[2] + dk],
              origO: o
            })
          }
        }
      }
    }

    // 每个H原子找最近的O镜像（H键距离阈值 ~2.2Å）
    for (const h of hAtoms) {
      const hCart = fractionalToCartesian(h.position, lattice)
      let bestO = null, bestDist = Infinity, bestImgPos = null

      for (const oImg of oImages) {
        const oCart = fractionalToCartesian(oImg.position, lattice)
        const dx = hCart.x - oCart.x, dy = hCart.y - oCart.y, dz = hCart.z - oCart.z
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)
        if (dist < bestDist) { bestDist = dist; bestO = oImg.origO; bestImgPos = oImg.position }
      }

      // H…O 氢键距离通常在 1.6~2.2Å 之间
      if (bestO && bestDist > 0.5 && bestDist < 2.2) {
        expandedHBonds.push({
          from: [...h.position],
          to: [parseFloat(bestImgPos[0].toFixed(5)), parseFloat(bestImgPos[1].toFixed(5)), parseFloat(bestImgPos[2].toFixed(5))],
          fromColor: hbColor,
          toColor: hbColor
        })
      }
    }
  }

  // ====== Step 7: 转换为旧 atomGroups 格式（兼容后续处理） ======
  const elemGroups = {}
  for (const a of deduped) {
    const elem = a.element
    if (!elemGroups[elem]) {
      elemGroups[elem] = { element: elem, color: a.color, radius: a.radius, positions: [] }
    }
    elemGroups[elem].positions.push(a.position)
  }
  const resultGroups = Object.values(elemGroups)

  return { atomGroups: resultGroups, expandedBonds, expandedHBonds }
}

/**
 * 旧版分子晶体展开（坐标匹配，回退兼容）
 */
function expandMolecularAtomsLegacy(atomGroups, crystalData) {
  const bonds = crystalData.bonds || []
  const TOL = 0.02

  // 构建原子ID映射：groupIndex:positionIndex → { groupIndex, positionIndex, position }
  const atomById = new Map()
  for (let gi = 0; gi < atomGroups.length; gi++) {
    for (let pi = 0; pi < atomGroups[gi].positions.length; pi++) {
      const id = `${gi}:${pi}`
      atomById.set(id, { groupIndex: gi, positionIndex: pi, position: atomGroups[gi].positions[pi] })
    }
  }

  // 根据分数坐标查找对应的原子ID
  const findAtomId = (fracPos) => {
    let bestId = null, bestDist = Infinity
    for (const [id, atom] of atomById) {
      const p = atom.position
      const dist = Math.sqrt((p[0] - fracPos[0]) ** 2 + (p[1] - fracPos[1]) ** 2 + (p[2] - fracPos[2]) ** 2)
      if (dist < TOL && dist < bestDist) { bestDist = dist; bestId = id }
    }
    return bestId
  }

  // 根据化学键构建邻接表（仅共价键，跳过分子间氢键等虚线键）
  const adj = new Map()
  for (const [id] of atomById) adj.set(id, [])
  for (const bond of bonds) {
    if (bond.dashed) continue  // 跳过分子间弱键（如氢键），仅用共价键判定分子
    const ai = findAtomId(bond.from)
    const bi = findAtomId(bond.to)
    if (ai && bi && ai !== bi) {
      adj.get(ai).push(bi)
      adj.get(bi).push(ai)
    }
  }

  // 通过图遍历识别连通分量（分子）
  const visited = new Set()
  const molecules = []
  for (const [id] of atomById) {
    if (visited.has(id)) continue
    const comp = []
    const stack = [id]
    visited.add(id)
    while (stack.length > 0) {
      const v = stack.pop()
      comp.push(v)
      for (const w of (adj.get(v) || [])) {
        if (!visited.has(w)) { visited.add(w); stack.push(w) }
      }
    }
    molecules.push(comp)
  }

  // 判断坐标是否在晶胞边界上
  const isOnBoundary = (v) => Math.abs(v) < TOL || Math.abs(v - 1) < TOL

  // ====== 为每个分子计算展开平移向量（同新机制的 vertex/edge/face/interior 分类） ======
  const moleculeMeta = molecules.map(comp => {
    // 找出分子中包含最多边界坐标的锚定原子
    let maxBound = 0, boundaryAxes = [], anchorId = null
    for (const id of comp) {
      const a = atomById.get(id)
      if (!a) continue
      const axes = []
      for (let k = 0; k < 3; k++) {
        if (isOnBoundary(a.position[k])) axes.push(k)
      }
      if (axes.length > maxBound) {
        maxBound = axes.length
        boundaryAxes = axes
        anchorId = id
      }
    }

    const shifts = []
    if (maxBound === 3) {
      for (let dx = 0; dx <= 1; dx++)
        for (let dy = 0; dy <= 1; dy++)
          for (let dz = 0; dz <= 1; dz++)
            shifts.push([dx, dy, dz])
    } else if (maxBound === 2) {
      const [a1, a2] = boundaryAxes
      for (let v1 = 0; v1 <= 1; v1++)
        for (let v2 = 0; v2 <= 1; v2++) {
          const s = [0, 0, 0]
          s[a1] = v1; s[a2] = v2
          shifts.push(s)
        }
    } else if (maxBound === 1) {
      const axis = boundaryAxes[0]
      for (let v = 0; v <= 1; v++) {
        const s = [0, 0, 0]
        s[axis] = v
        shifts.push(s)
      }
    } else {
      shifts.push([0, 0, 0])
    }
    return { shifts, anchorId }
  })

  // ====== 最小镜像归一化 + 按分子整体展开 ======
  // 构建逐原子收集结构：groupIndex → positionIndex → [位置数组]
  const collected = []
  for (let gi = 0; gi < atomGroups.length; gi++) {
    collected.push([])
    for (let pi = 0; pi < atomGroups[gi].positions.length; pi++) {
      collected[gi].push([])
    }
  }

  for (let mi = 0; mi < molecules.length; mi++) {
    const comp = molecules[mi]
    const { shifts, anchorId } = moleculeMeta[mi]
    const anchor = anchorId ? atomById.get(anchorId) : null

    // 计算每个原子相对锚定原子的最小镜像位移
    const relPositions = new Map()
    if (anchor) {
      for (const id of comp) {
        const a = atomById.get(id)
        if (!a) continue
        const rel = [0, 0, 0]
        for (let k = 0; k < 3; k++) {
          let d = a.position[k] - anchor.position[k]
          d = ((d + 0.5) % 1 + 1) % 1 - 0.5
          rel[k] = d
        }
        relPositions.set(id, rel)
      }
    }

    for (const [dx, dy, dz] of shifts) {
      const anchorShifted = anchor ? [
        anchor.position[0] + dx,
        anchor.position[1] + dy,
        anchor.position[2] + dz
      ] : [dx, dy, dz]

      for (const id of comp) {
        const a = atomById.get(id)
        if (!a) continue
        const rel = relPositions.get(id) || [0, 0, 0]
        const fx = parseFloat((anchorShifted[0] + rel[0]).toFixed(5))
        const fy = parseFloat((anchorShifted[1] + rel[1]).toFixed(5))
        const fz = parseFloat((anchorShifted[2] + rel[2]).toFixed(5))
        collected[a.groupIndex][a.positionIndex].push([fx, fy, fz])
      }
    }
  }

  // 去重并构建结果
  const result = []
  for (let gi = 0; gi < atomGroups.length; gi++) {
    const group = atomGroups[gi]
    const expandedPositions = []
    const seen = new Set()

    for (let pi = 0; pi < group.positions.length; pi++) {
      for (const pos of collected[gi][pi]) {
        const key = `${pos[0].toFixed(5)},${pos[1].toFixed(5)},${pos[2].toFixed(5)}`
        if (!seen.has(key)) {
          seen.add(key)
          expandedPositions.push(pos)
        }
      }
    }

    result.push({ ...group, positions: expandedPositions })
  }

  return { atomGroups: result, expandedBonds: null }
}

/** 估算原子在分数坐标中的近似半径 */
function estimateFractionalRadius(atomGroup, lattice, sizeFactor, atomScale) {
  const r = (atomGroup.radius || 1.0) * sizeFactor * atomScale
  const avgAxis = (lattice.a + lattice.b + lattice.c) / 3
  return r / (avgAxis || 1)
}

/** 六边形底面6个顶点（笛卡尔坐标），缓存避免重复计算 */
let _hexVertsCache = null
/** 判断原子是否在晶胞边界上 */
function isOnBoundary(f) {
  return Math.abs(f[0]) < BOUNDARY_TOL || Math.abs(f[0] - 1) < BOUNDARY_TOL ||
         Math.abs(f[1]) < BOUNDARY_TOL || Math.abs(f[1] - 1) < BOUNDARY_TOL ||
         Math.abs(f[2]) < BOUNDARY_TOL || Math.abs(f[2] - 1) < BOUNDARY_TOL
}

/**
 * 构建裁剪面填充（cap disc）：为**确实被胞壁切到**的原子，在切面处生成彩色圆片。
 *
 * ★ 为什么必须有 cap：WebGL 的裁剪只丢弃片元、不会「封口」。不补切面的话，
 *   切开处是个洞，看进去是球壳的背面（被背面剔除后就是空的）——学生看到的
 *   就是「只剩一圈边、里面什么都没有」，与「实心球被切开」的直觉不符。
 *
 * ★ 帧：这里和原子用**同一个 local 帧**（contentGroup 局部 = 晶体笛卡尔），
 *   平面也是同一组（getCellClipPlanes 的输出，法向指向胞内），
 *   所以球心距离 / 切面半径 / 圆片位置天然一致 —— 不存在「平面按未平移晶格算、
 *   原子已按 fractionalShift 移动」的错位：fractionalShift 平移的是内容，
 *   晶胞（以及胞壁平面）不动（见 buildCrystalScene 里的说明）。
 *
 * ★ cap 的半径 = 球在该平面上的截面半径 √(r²−d²)；d 取**有向**距离，
 *   所以「球心在胞外、球体伸进胞内」的原子，切面同样落在胞壁内侧，不会跑出去。
 *   圆片的朝向取平面法向（朝胞内），再整体沿法向偏移 0.02 防 z-fighting。
 *
 * ★ cap 材质也会并入 clipMaterials（见 buildCrystalScene），于是同一个圆片
 *   还会被其余 5 个胞壁裁掉：顶点处剩 1/4 圆、棱中点处剩 1/2 圆、面心处整圆，
 *   与对应的 1/8 / 1/4 / 1/2 球严丝合缝。
 */
function buildClippingCaps(atomGroups, lattice, THREE, sizeFactor, atomScale, clipPlanes) {
  const group = new THREE.Group()
  if (!clipPlanes || clipPlanes.length === 0) return group

  const capMaterials = {}  // element → shared MeshBasicMaterial
  const _center = new THREE.Vector3()

  for (const atomGroup of atomGroups) {
    const positions = atomGroup.positions
    if (!positions || positions.length === 0) continue

    const atomColor = getUserElementColor(atomGroup.element) || atomGroup.color || '#cccccc'
    const cartR = (atomGroup.radius || 1.0) * sizeFactor * atomScale

    // 共享 cap 材质：每个元素仅创建一个材质实例，裁剪平面由 applyWorldClipPlanes 统一管理
    if (!capMaterials[atomGroup.element]) {
      const mat = new THREE.MeshBasicMaterial({
        color: atomColor,
        side: THREE.DoubleSide,
        depthTest: true,
        /**
         * ★★ 2026-12-05（用户："标签会被部分材质遮挡，会被部分材质透过"）：
         *   切面（cap）是胶水：它把被切开的球"封口"。既然封口面本身是不透明的，
         *   它就必须**写深度** —— 否则它后面的标签（以及其它更远的切面）会透出来，
         *   看起来像"标签浮在切口上"。
         *   ★ 只影响标签与更远的切面；原子球在 cap 之前绘制，不受影响
         *     （cap 的 renderOrder=1，原子是 0）。
         */
        depthWrite: true
      })
      /**
       * ★ 高亮要连切面一起变（用户："晶胞裁剪开启时高亮也要看得出来"）。
       *   cap 是基本材质、没有 emissive，所以高亮时保持原色、未高亮时压暗；
       *   baseColor 留作恢复原色的副本（见 applyElementHighlight）。
       */
      mat.userData.baseColor = new THREE.Color(atomColor)
      capMaterials[atomGroup.element] = mat
    }
    const capMat = capMaterials[atomGroup.element]

    for (let i = 0; i < positions.length; i++) {
      const cart = fractionalToCartesian(positions[i], lattice)
      _center.set(cart.x, cart.y, cart.z)
      // 与 buildAtoms 完全同一个判据：只有真的被裁剪的原子才配切面
      if (!needsCellClip(_center, cartR, clipPlanes)) continue

      for (const plane of clipPlanes) {
        const dist = plane.distanceToPoint(_center)
        if (Math.abs(dist) >= cartR) continue
        const capR = Math.sqrt(Math.max(0, cartR * cartR - dist * dist))
        if (capR < 0.005) continue

        const capGeom = new THREE.CircleGeometry(capR, 16)
        const capMesh = new THREE.Mesh(capGeom, capMat)
        /**
         * ★★ 2026-12-04（用户："先把 Cl⁻ 隐去之后仍然出现薄片"）：
         *   cap 是**按元素共享材质**的独立 Mesh，原先没有 `_element` 标记 ——
         *   而 `_updateVisibility` 的按元素显隐只遍历了原子 Mesh 与标签 Sprite，
         *   cap 不在其中。于是隐藏 Cl 之后，Cl 的切面圆片仍留在画面里：
         *   绿蓝两色的薄片（Na 在棱上也被切，所以蓝的也有）。
         *   ⇒ 每个 cap 带上来源元素，由可见性层一并处理。
         */
        capMesh._element = atomGroup.element

        // 沿法向（朝胞内）挪 0.02：既防与球面 z-fighting，又保证它落在胞内不被自己裁掉
        capMesh.position.copy(_center).addScaledVector(plane.normal, -dist + 0.02)

        const q = new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 0, 1), plane.normal
        )
        capMesh.quaternion.copy(q)
        capMesh.renderOrder = 1
        group.add(capMesh)
      }
    }
  }

  // 将 cap 材质引用存入 userData，供 buildCrystalScene 并入 clipMaterials 统一管理
  group.userData.capMaterials = Object.values(capMaterials)
  // ★ 高亮按元素施加，需要"元素 → 材质"这张表（数组只够遍历、不够按元素选）
  group.userData.capMaterialsByElement = capMaterials
  return group
}

// ==================== 元素高亮 ====================

/**
 * 把高亮状态施加到"原子球材质 + 裁剪切面材质"上（**只改材质，不重建几何**）。
 *
 * 视觉口径（两层叠加，见文件顶部的 HIGHLIGHT_* 说明）：
 *   · 命中高亮的元素：color 恢复为**元素原色**，再用同色 emissive 提亮。
 *     色相不变 ⇒ 学生仍能靠颜色认出元素（元素色 = 教学信息）。
 *   · 其余元素：把 color 按固定比例压暗，色相不变；emissive 归零。
 *   · 传 null/[]：所有材质**逐字节恢复**建场景时记下的 baseColor —— 这就是
 *     "一键恢复"（同一个 highlightAtoms([]) 动作），不依赖保存历史。
 *
 * ★ 这是"重建场景后高亮不丢"的落点：viewer-canvas 每次重建都会把
 *   highlightElements 一并传进来，buildCrystalScene 末尾调它。
 * ★ 不碰标签材质：文字要始终可读；也不改 opacity/depthWrite 等渲染状态。
 *
 * @param {Object} groups buildCrystalScene 产出的分组表
 * @param {string[]|null} highlightElements 要高亮的元素符号；空 ⇒ 取消高亮
 */
export function applyElementHighlight(groups, highlightElements) {
  if (!groups) return
  const shared = groups.atoms && groups.atoms.userData && groups.atoms.userData.sharedMaterials
  if (!shared) return

  const want = new Set(Array.isArray(highlightElements) ? highlightElements : [])
  /**
   * 对比页两侧共享同一个 highlightElements：某侧可能一个目标元素都没有
   * （高亮 Na 而右侧是 Cu）。这时**不要**把整侧压暗——那不是"高亮"，
   * 而是无缘无故把另一侧的颜色信息抹掉。整侧保持原样。
   */
  const hasTarget = want.size > 0 && Object.keys(shared).some((el) => want.has(el))
  const dimOthers = want.size > 0 && hasTarget
  const modeOf = (el) => {
    if (!want.size) return 'off'
    if (want.has(el)) return 'on'
    return dimOthers ? 'dim' : 'off'
  }

  for (const el of Object.keys(shared)) {
    const pair = shared[el] || {}
    applyHighlightMaterial(pair.interior, modeOf(el))
    applyHighlightMaterial(pair.boundary, modeOf(el))
  }

  const caps = groups.clipCaps && groups.clipCaps.userData && groups.clipCaps.userData.capMaterialsByElement
  if (caps) {
    for (const el of Object.keys(caps)) applyHighlightMaterial(caps[el], modeOf(el))
  }
}

/** 单个材质的高亮/压暗/恢复（baseColor 是建材质时留下的原色副本） */
function applyHighlightMaterial(mat, mode) {
  if (!mat || !mat.color || !mat.userData || !mat.userData.baseColor) return
  const base = mat.userData.baseColor
  if (mode === 'on') {
    mat.color.copy(base)
    if (mat.emissive) {
      mat.emissive.copy(base)
      mat.emissiveIntensity = HIGHLIGHT_EMISSIVE_INTENSITY
    }
  } else if (mode === 'dim') {
    mat.color.copy(base).multiplyScalar(HIGHLIGHT_DIM_FACTOR)
    if (mat.emissive) {
      mat.emissive.setHex(0x000000)
      mat.emissiveIntensity = 0
    }
  } else {
    mat.color.copy(base)
    if (mat.emissive) {
      mat.emissive.setHex(0x000000)
      mat.emissiveIntensity = 0
    }
  }
  // ★ 不改 defines / 不设 needsUpdate：color/emissive 是 uniform，
  //   每帧由渲染器自动上传；设 needsUpdate 会触发着色器重编译（移动端明显卡顿）。
}

// ==================== 原子渲染 ====================

/**
 * 判断某颗原子这次是否**必须被裁剪**。
 *
 * ★★ 2026-12-03（用户："裁剪后部分原子变成薄片 / 有球伸出晶胞"）：
 *   原先这里用的是**分数坐标边界**（某个分量 ≤0.02 或 ≥0.98）来挑材质。
 *   这个判据对「顶点/棱/面心」这些特殊位置成立，但对**普通位置的大球**是错的：
 *   例如金红石里的 O 在 (0.805, 0.195, 0.5)，三个分数坐标都不在边界上，
 *   于是拿了「不裁剪」的材质；可它的半径 1.35 Å 已经伸出 x=0 / y=0 两个胞壁
 *   0.45 Å —— 结果球体直接穿出晶胞，还在胞壁上留下一圈只有切面没有球的 cap。
 *   反过来，判据也不认「球心在胞外、但球体伸进胞内」的情况（兜底要求）。
 *
 *   ⇒ 正确判据只看**几何**：球心到任一胞壁平面的有向距离 < 球半径 ⇒ 这颗球
 *     与胞壁有交，必须走可裁剪材质。距离为负（球心在胞外）时当然也 < r，
 *     所以「球心在胞外但球体与胞相交」同样会被裁剪，胞内那部分照常保留、
 *     cap 也由 buildClippingCaps 正常生成。
 *   ⇒ 球体完全落在胞内（所有距离都 > r）的原子不裁剪，避免在球面上切出
 *     无意义的接缝。
 *
 * @param {THREE.Vector3} center 原子球心（contentGroup 局部帧 = 晶体笛卡尔）
 * @param {number} radius 原子球半径（已含 atomScale / CPK 系数）
 * @param {THREE.Plane[]|null} clipPlanes 晶体笛卡尔帧的胞壁平面
 */
function needsCellClip(center, radius, clipPlanes) {
  if (!clipPlanes || clipPlanes.length === 0) return false
  for (const plane of clipPlanes) {
    if (plane.distanceToPoint(center) < radius) return true
  }
  return false
}

function buildAtoms(atomGroups, lattice, THREE, sizeFactor, opacity = 0.0, partialAtoms = false, clipPlanes = null) {
  const group = new THREE.Group()
  const sharedMaterials = {}
  const sharedGeom = new THREE.SphereGeometry(1, 32, 32)
  // 边界裁剪材质（仅 partialAtoms 启用时加入裁剪列表）
  const clipMaterials = []
  const _center = new THREE.Vector3()

  for (const atomGroup of atomGroups) {
    const positions = atomGroup.positions
    if (!positions || positions.length === 0) continue

    const atomColor = getUserElementColor(atomGroup.element) || atomGroup.color || '#ffffff'
    const scale = (atomGroup.radius || 1.0) * sizeFactor
    // 裁剪资格用的半径就是屏幕上的真实半径（scale 已是 radius × atomScale × 模型系数）
    const clipRadius = scale

    // 为每个元素创建两种材质：内部材质（无裁剪）和边界材质（可裁剪）
    if (!sharedMaterials[atomGroup.element]) {
      const matOpts = {
        // ★ 用**元素原色**，不做提亮。
        //   原实现是 Phong + offsetHSL(0,0,0.06) 提亮，用于补偿"深色元素色被光照压暗"。
        //   PBR 下亮度由 metalness/roughness 与环境反射共同决定，再手工提亮会让颜色失真
        //   （深色元素会被洗白，而元素色本身就是教学信息——学生靠颜色认元素）。
        color: atomColor,
        // ★ 金属参数：金属感 = 低粗糙度（反射清晰）+ 中等金属度。
        //   必须配合 scene.environment（见 viewer-canvas 的 _setupEnvironment）：
        //   金属没有漫反射，没有环境可反射时只会发黑。
        metalness: 0.55,
        roughness: 0.32,
        envMapIntensity: 1.0,
      }
      const matOpacity = 1.0 - opacity
      if (matOpacity < 1.0) {
        matOpts.transparent = true
        matOpts.opacity = matOpacity
        /**
         * ★ depthWrite 只在"球壳还足够实"时打开（matOpacity > 0.5）：
         *   更透明时若仍写深度，后面的原子会被整颗挡掉，"调高透明度看内部"就失效。
         *   ★ 这个开关同时决定了标签在该透明度下能否透出来 —— 标签统一在
         *     原子之后做深度测试（见 LABEL_RENDER_ORDER），所以两者口径一致：
         *     球壳写深度（不透明度 ≤ 0.5）⇒ 被它挡住的标签不显示；
         *     球壳不写深度（更透）⇒ 标签和后面的球一样能被看见。
         */
        matOpts.depthWrite = matOpacity > 0.5
      }

      /**
       * ★★ 2026-12-05：建材质时只记原色，**不在这里做高亮/压暗**。
       *   原因：高亮要同时作用于原子球与裁剪 cap（两种材质类型、两种几何），
       *   而 cap 是在这个函数之后才建的。若在这里就改 color，cap 拿不到同样的
       *   口径；而且重建场景时（切透明度/裁剪）很容易漏掉一层。
       *   ⇒ 统一由 buildCrystalScene 末尾的 applyElementHighlight 处理，
       *     baseColor 留作"一键恢复原色"的副本（元素色是教学信息）。
       */
      const interiorMat = new THREE.MeshStandardMaterial(matOpts)
      const boundaryMat = new THREE.MeshStandardMaterial(matOpts)
      interiorMat.userData.baseColor = new THREE.Color(atomColor)
      boundaryMat.userData.baseColor = new THREE.Color(atomColor)
      sharedMaterials[atomGroup.element] = { interior: interiorMat, boundary: boundaryMat }
      if (partialAtoms) {
        clipMaterials.push(boundaryMat)
      }
    }
    const mats = sharedMaterials[atomGroup.element]

    for (let i = 0; i < positions.length; i++) {
      const cart = fractionalToCartesian(positions[i], lattice)
      _center.set(cart.x, cart.y, cart.z)
      const clipped = partialAtoms && needsCellClip(_center, clipRadius, clipPlanes)
      const mesh = new THREE.Mesh(sharedGeom, clipped ? mats.boundary : mats.interior)
      mesh.position.set(cart.x, cart.y, cart.z)
      mesh.scale.set(scale, scale, scale)
      mesh._element = atomGroup.element
      mesh._positionIndex = i
      mesh._position = [...positions[i]]
      group.add(mesh)
    }
  }

  group.userData.sharedMaterials = sharedMaterials
  group.userData.clipMaterials = clipMaterials
  return group
}

// ==================== 原子标签精灵 ====================

/**
 * 根据颜色计算对比色（用于标签文字）
 * 亮度 > 0.5 返回深色，否则返回亮色
 */
function getContrastColor(hexColor) {
  const r = parseInt(hexColor.slice(1, 3), 16) / 255
  const g = parseInt(hexColor.slice(3, 5), 16) / 255
  const b = parseInt(hexColor.slice(5, 7), 16) / 255
  // 相对亮度公式（sRGB）
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return luminance > 0.5 ? '#1a1a1a' : '#f0f0f0'
}

/**
 * 为每个原子创建文字标签精灵（显示元素名称）
 * 每种元素共享一个 canvas 纹理，Sprite 始终面向相机
 *
 * ★★ 2026-12-05（用户："标签会被部分材质遮挡，会被部分材质透过"）：
 *   标签分两类，都是 Sprite，但**位置锚点**不同：
 *     · 整颗球都在晶胞内的原子 → 锚在"球面朝向相机的那一点"（表面标签）；
 *     · 被胞壁切到的原子 → 锚在"最朝向相机的那个切面"上（切面标签）。
 *   为什么必须分两类：裁剪开启时，用户看到的其实是各个球被切开后的**切面**；
 *   切面标签贴在切面上，才不会出现"标签浮在别人的切口前面/字被切口切一半"。
 *   具体机制见下方两段 onBeforeRender 的注释。
 */
function buildAtomLabels(atomGroups, lattice, THREE, options = {}) {
  const group = new THREE.Group()
  /**
   * ★★ 2026-12-05（用户："标签会被部分材质遮挡，会被部分材质透过"）：
   *   Group.renderOrder 会传给组内每个 sprite（three 的 projectObject 用 groupOrder
   *   排序透明队列）。固定成 LABEL_RENDER_ORDER ⇒ 所有原子球/键/cap 都画完再画标签，
   *   标签只按**深度缓冲**决定可见性，不再和半透明球壳抢排序。
   *   ★ 不增加任何每帧 JS 计算：排序本来就要做，只是把标签钉在最后。
   */
  group.renderOrder = LABEL_RENDER_ORDER
  const { sizeFactor = 1.0, atomScale = 1.0, opacity = 0.0, clipPlanes = null } = options
  const doClipLabels = !!(clipPlanes && clipPlanes.length)

  // 为每种元素创建离屏 canvas 纹理（表面标签与切面标签共用同一张）
  const elementMaterials = {}
  const capElementMaterials = {}
  for (const atomGroup of atomGroups) {
    const elem = atomGroup.element
    if (elementMaterials[elem]) continue

    // 根据原子颜色计算对比色（亮色背景用深色文字，暗色背景用亮色文字）
    const atomColor = atomGroup.color || '#ffffff'
    const textColor = getContrastColor(atomColor)

    try {
      const canvas = createWebCanvas({ width: 128, height: 64 })
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = textColor
      ctx.font = 'bold 36px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(elem, 64, 32)

      const texture = new THREE.CanvasTexture(canvas)
      texture.minFilter = THREE.LinearFilter
      texture.magFilter = THREE.LinearFilter

      const matOpacity = 1.0 - opacity
      const material = new THREE.SpriteMaterial({
        map: texture,
        transparent: true,
        opacity: matOpacity,
        /**
         * ★★ 2026-10-12（用户："原子标签应可被原子球遮挡"）：
         *   这里原先写的是 `depthTest: false` —— 标签于是永远画在所有原子之上 ✗
         *   （前面的 Na 标签会盖在挡在它前面的 Cl 球上，看图就知道是错的）。
         *   ⇒ 打开深度测试，让标签被**别的**原子遮挡。
         *   ★ 但只打开它是**不够**的：标签在原子**中心**，会被它自己那颗球整个吃掉 ✗
         *     ⇒ 每帧把它朝相机挪到"球面外一点点"（见下面 sprites 的 onBeforeRender）。
         *   ★★ 2026-12-05：还要配合"最后画"的渲染顺序（见 LABEL_RENDER_ORDER）——
         *     否则半透明球壳会在标签之后才被排序、把颜色糊到字上，看起来就是
         *     "标签被材质部分透过"。
         */
        depthTest: true,
        depthWrite: false
      })
      /**
       * ★★ 2026-12-05（用户："标签会被部分材质遮挡，会被部分材质透过"；
       *   以及"裁剪后出现半截标签 / 标签悬空在切掉的空间里"）：
       *
       *   表面标签的材质由 applyWorldClipPlanes 统一挂上胞壁平面（见 buildCrystalScene），
       *   而 three 默认的裁剪是**逐片元**的：标签四边形跨过胞壁时，平面外的半边被
       *   丢掉 ⇒ 字被切掉一半；标签整体位于切掉的空间时，只要有一角还在胞内，
       *   也会露出残缺的一角 ⇒ "悬空"。
       *
       *   ⇒ 这里把顶点阶段写 `vClipPosition` 的语句换成**标签中心**（sprite 的
       *     modelViewMatrix[3] 就是它的中心在视图空间的位置）。片元阶段仍然跑
       *     three 原有的 clipping_planes_fragment：于是整枚标签只看**一个点**的
       *     归属 —— 中心在胞内就完整画、中心在切掉的空间就整枚丢弃。
       *     · 没有"半截字"；
       *     · 不在切掉的空间里"悬空"；
       *     · 没有每帧 JS 重算：判定在 GPU 上做，旋转时平面世界坐标照旧由
       *       applyWorldClipPlanes 更新（与原子共享同一套，不会不同步）。
       *
       *   ★ 为什么用 modelViewMatrix[3] 而不是 mvPosition：sprite 顶点着色器里
       *     mvPosition.xy 已经加过四边形自身的偏移（那是四个角，不是中心）；
       *     只有 modelViewMatrix[3] 是"这一枚 sprite 的锚点"。
       *   ★ 切面标签**不挂**裁剪平面：它们的锚点本来就在胞外一点点（贴在切口上），
       *     挂平面就会被整枚裁掉。它们由下面的"切面锚点 + 朝相机让位"保证不悬空。
       */
      material.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader.replace(
          '#include <clipping_planes_vertex>',
          [
            '#if NUM_CLIPPING_PLANES > 0',
            '\tvClipPosition = - modelViewMatrix[ 3 ].xyz;',
            '#endif',
          ].join('\n')
        )
      }
      // 与 onBeforeCompile 绑定，避免和普通 SpriteMaterial（空隙符号）共用着色器程序
      material.customProgramCacheKey = () => 'atom-label-anchor-clip'
      elementMaterials[elem] = material

      if (doClipLabels) {
        capElementMaterials[elem] = new THREE.SpriteMaterial({
          map: texture,
          transparent: true,
          opacity: matOpacity,
          /**
           * 切面标签仍要参与深度测试（被别的球壳/别的切面遮挡时整段消失），
           * 但**不能**挂 clippingPlanes —— 否则贴着切口的字会被逐片元切成半截。
           */
          depthTest: true,
          depthWrite: false
        })
      }
    } catch (e) {
      console.warn('[scene-builder] 创建标签纹理失败:', e)
      return group
    }
  }

  // 每帧要用的临时向量（一次分配、整组共用；onBeforeRender 是串行调用的）
  const _v = new THREE.Vector3()
  const _dir = new THREE.Vector3()
  const _camLocal = new THREE.Vector3()
  const _capCenter = new THREE.Vector3()
  const _toCam = new THREE.Vector3()
  const _nWorld = new THREE.Vector3()
  const _right = new THREE.Vector3()
  const _up = new THREE.Vector3()
  const _push = new THREE.Vector3()
  const _proj = new THREE.Vector3()
  const _quat = new THREE.Quaternion()
  const _center = new THREE.Vector3()

  for (const atomGroup of atomGroups) {
    const surfaceMaterial = elementMaterials[atomGroup.element]
    const capMaterial = capElementMaterials[atomGroup.element]
    if (!surfaceMaterial) continue
    const worldR = (atomGroup.radius || 1.0) * sizeFactor * atomScale

    for (const pos of atomGroup.positions) {
      const cart = fractionalToCartesian(pos, lattice)
      _center.set(cart.x, cart.y, cart.z)

      /**
       * 判断这颗球在裁剪下是"整颗可见"还是"被切到"：
       *   · 被某个胞壁平面完全切掉（球心到该平面的有向距离 < -R）⇒ 整颗不可见，
       *     连标签也不建（否则就是"标签悬空在切掉的空间里"）。
       *   · 有平面穿球（|d| < R）⇒ 会生成切面（cap），用切面标签。
       *   · 其余 ⇒ 整颗在胞内，用表面标签。
       */
      let cutPlanes = null
      if (doClipLabels) {
        cutPlanes = []
        let fullyCut = false
        for (const plane of clipPlanes) {
          const d = plane.distanceToPoint(_center)
          if (d < -worldR) { fullyCut = true; break }
          if (d < worldR) cutPlanes.push(plane)   // 即 |d| < R（另一个方向已由上面排除）
        }
        if (fullyCut) continue
        if (cutPlanes.length === 0) cutPlanes = null
      }

      const material = cutPlanes ? capMaterial : surfaceMaterial
      if (!material) continue

      const sprite = new THREE.Sprite(material)
      sprite.position.copy(_center)
      sprite.scale.set(1.5, 0.75, 1)
      sprite._element = atomGroup.element
      sprite._labelBase = _center.clone()
      sprite._labelOffset = worldR * 1.02 + 0.01

      if (cutPlanes) {
        /**
         * ★★ 切面标签（裁剪开启、球被胞壁切到）：
         *   每帧选**最朝向相机**的那个切面，把标签贴到切面中心，并沿"相机方向"
         *   前移一点点，让整枚标签都落在切面之前 —— 这样：
         *     · 标签贴在用户真正看到的切面上，不会浮在别人的切口前（不是悬空）；
         *     · 切面本身写深度（见 buildClippingCaps），标签不会和它 z-fighting，
         *       也不会被它切掉半截；
         *     · 沿**视线方向**前移 ⇒ 正交投影下屏幕位置不变，看起来仍钉在切面中心。
         *   ★ 前移量按"标签四边形沿切面法向的半宽"算：切面越斜，需要的让位越大，
         *     否则斜看时四边形的半边上会被切面吃掉，又变成"半截标签"。
         *   ★ 相机在切面内侧（看不到这个切面）时，把 sprite 缩成 0 隐藏。这里用
         *     scale 而不是 visible：visible=false 的 sprite 不会再触发 onBeforeRender，
         *     转回来也恢复不了（原子标签是每帧改位置的，不能自锁）。
         */
        sprite._capPlanes = cutPlanes
        sprite._capCenter = _center.clone()
        sprite._capHalfW = 0.75
        sprite._capHalfH = 0.375
        sprite.onBeforeRender = (renderer, scene, camera) => {
          const parent = sprite.parent
          if (!parent || !camera) return
          _camLocal.copy(camera.position)
          parent.worldToLocal(_camLocal)

          let best = null
          let bestD = Infinity
          for (const plane of sprite._capPlanes) {
            const d = plane.distanceToPoint(_camLocal)
            if (d < bestD) { bestD = d; best = plane }
          }
          // 相机在切面内侧 ⇒ 这个切面朝里，屏幕上看到的是球的曲面，标签缩掉
          if (!best || bestD >= 0) {
            sprite.scale.set(0, 0, 0)
            /**
             * ★ 隐藏时把位置放回球心：sprite 的视锥剔除用的是 matrixWorld，
             *   若停在"上一次可见"的切面上，转走再转回来可能一直被剔除、
             *   再也不触发 onBeforeRender（标签就永久消失了）。放回球心后，
             *   它的可见性与它所属的原子一致，转回来必定重新计算。
             */
            sprite.position.copy(sprite._capCenter)
            sprite.updateMatrix()
            sprite.matrixWorld.multiplyMatrices(parent.matrixWorld, sprite.matrix)
            return
          }
          _capCenter.copy(sprite._capCenter).addScaledVector(best.normal, -best.distanceToPoint(sprite._capCenter))
          /**
           * ★ 再把锚点从"球心在切口上的投影"往切口**内部**挪一点：
           *   顶点/棱上的球，这个投影点正好落在晶胞顶点/棱上，标签会有一半探出
           *   晶胞轮廓（看着像悬空）。沿"其余切口法向在切口内的分量"推 0.5 Å，
           *   锚点就落到被切剩下的那块圆片（1/4 或 1/2 圆）的里面。
           *   ★ 只在切口平面内挪，不改变锚点到切面的距离，所以不会破坏上面的让位。
           */
          {
            const dSelf = best.distanceToPoint(sprite._capCenter)
            const capR = Math.sqrt(Math.max(0, worldR * worldR - dSelf * dSelf))
            // 球心在切口上的投影点（= 切面圆片的圆心）
            _proj.copy(sprite._capCenter).addScaledVector(best.normal, -dSelf)
            _capCenter.copy(_proj)
            for (const other of sprite._capPlanes) {
              if (other === best) continue
              const od = other.distanceToPoint(_capCenter)
              if (od >= 0.7) continue
              _push.copy(other.normal).addScaledVector(best.normal, -other.normal.dot(best.normal))
              if (_push.lengthSq() < 1e-8) continue
              _push.normalize()
              const denom = other.normal.dot(_push)
              if (denom > 1e-6) _capCenter.addScaledVector(_push, (0.7 - od) / denom)
            }
            // 别把标签推出可见圆片：按圆片半径的 0.65 截断（0.65 让字仍压在圆片上）
            _push.copy(_capCenter).sub(_proj)
            const shift = _push.length()
            const maxShift = Math.max(0, capR * 0.65)
            if (shift > maxShift && shift > 1e-6) {
              _push.multiplyScalar(maxShift / shift)
              _capCenter.copy(_proj).add(_push)
            }
          }
          _toCam.copy(_camLocal).sub(_capCenter)
          const len = _toCam.length()
          if (len < 1e-6) return
          _toCam.multiplyScalar(1 / len)
          const cos = -best.normal.dot(_toCam)     // > 0：切面朝向相机
          if (cos < 0.12) {                        // 几乎侧对：贴上去会糊成一条，不如不显示
            sprite.scale.set(0, 0, 0)
            sprite.position.copy(sprite._capCenter)   // 同上：位置回到球心，避免被视锥永久剔除
            sprite.updateMatrix()
            sprite.matrixWorld.multiplyMatrices(parent.matrixWorld, sprite.matrix)
            return
          }
          // 四边形沿切面法向的半宽（世界空间里算：法向与相机的 right/up 取点积）
          parent.getWorldQuaternion(_quat)
          _nWorld.copy(best.normal).applyQuaternion(_quat)
          _right.setFromMatrixColumn(camera.matrixWorld, 0)
          _up.setFromMatrixColumn(camera.matrixWorld, 1)
          const halfExtent = sprite._capHalfW * Math.abs(_nWorld.dot(_right))
            + sprite._capHalfH * Math.abs(_nWorld.dot(_up))
          const push = (halfExtent + 0.06) / cos
          sprite.scale.set(1.5, 0.75, 1)
          sprite.position.copy(_capCenter).addScaledVector(_toCam, push)
          sprite.updateMatrix()
          sprite.matrixWorld.multiplyMatrices(parent.matrixWorld, sprite.matrix)
        }
      } else {
        /**
         * ★★ 2026-10-12（用户："原子标签应可被原子球遮挡"）：
         *   标签世界半径口径与原子球一致（见上面 `(atomGroup.radius || 1.0) * sizeFactor * atomScale`）。
         *   每帧把它从原子中心朝**相机**挪出球面一点点：
         *     · 挪出去 ⇒ 自己那颗球不会把它吃掉（否则一开深度测试标签就全没了 ✗）；
         *     · 只挪一点点 ⇒ 别的原子照旧能挡住它 ✓（这才是用户要的效果）。
         */
        sprite.onBeforeRender = (renderer, scene, camera) => {
          const parent = sprite.parent
          if (!parent || !camera) return
          camera.getWorldDirection(_dir)                   // 相机朝向（世界坐标系）
          _v.copy(sprite._labelBase)
          parent.localToWorld(_v)                          // 原子中心（世界）
          _v.addScaledVector(_dir, -sprite._labelOffset)   // 朝相机挪出球面
          parent.worldToLocal(_v)
          sprite.position.copy(_v)
          // ★ 立即刷新矩阵：不然这一帧用的还是上一帧的位置（拖拽时会"追着走"一帧）
          sprite.updateMatrix()
          sprite.matrixWorld.multiplyMatrices(parent.matrixWorld, sprite.matrix)
        }
      }
      group.add(sprite)
    }
  }

  // 供 buildCrystalScene 并入原子组的 clipMaterials（晶胞裁剪时**表面标签**也要被同一套平面裁）
  group.userData.materials = elementMaterials
  // 切面标签的材质**不**并入 clipMaterials（理由见上面 capElementMaterials 的注释）
  group.userData.capMaterials = capElementMaterials
  return group
}

// ==================== 线框 ====================

function buildWireframe(lattice, THREE, crystalData, mode = 'conventional') {
  // 统一使用标准平行六面体线框
  const vertices = getCellVertices(lattice)
  const edges = getCellEdges()

  const points = []
  for (const [i, j] of edges) {
    if (i < vertices.length && j < vertices.length) {
      points.push(
        vertices[i].x, vertices[i].y, vertices[i].z,
        vertices[j].x, vertices[j].y, vertices[j].z
      )
    }
  }

  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))

  const wireframeColor = getVisualColor('wireframeColor')
  const material = new THREE.LineBasicMaterial({
    color: wireframeColor,
    linewidth: 1,
    transparent: true,
    opacity: 0.6
  })

  return new THREE.LineSegments(geom, material)
}

// ==================== 辅助线 ====================

/** 体对角线顶点对（顶点索引按 getCellVertices 的遍历顺序） */
const BODY_DIAGONAL_PAIRS = [[0, 7], [1, 6], [2, 5], [3, 4]]

/** 面对角线顶点对（6个面，每面2条对角线） */
const FACE_DIAGONAL_PAIRS = [
  [0, 3], [1, 2],   // x=0 面
  [4, 7], [5, 6],   // x=1 面
  [0, 5], [1, 4],   // y=0 面
  [2, 7], [3, 6],   // y=1 面
  [0, 6], [2, 4],   // z=0 面
  [1, 7], [3, 5]    // z=1 面
]

/**
 * 构建辅助线（体对角线 + 面对角线），使用虚线显示
 * @param {Object} lattice - 晶胞参数
 * @param {Object} THREE - Three.js 实例
 * @param {Object} options - { aboveAtoms: boolean, cellVertices?: Array }
 * @returns {{ body: Group, face: Group } | null}
 */
function buildAuxiliaryLines(lattice, THREE, options = {}) {
  const vertices = getCellVertices(lattice)
  const bodyColor = getVisualColor('auxiliaryLineBodyColor')
  const faceColor = getVisualColor('auxiliaryLineFaceColor')

  function addDashedLine(i, j, dashSize, gapSize, color, targetGroup) {
    const a = vertices[i]
    const b = vertices[j]
    const geom = new THREE.BufferGeometry()
    geom.setAttribute('position', new THREE.Float32BufferAttribute([
      a.x, a.y, a.z, b.x, b.y, b.z
    ], 3))

    const mat = new THREE.LineDashedMaterial({
      color: color,
      dashSize: dashSize,
      gapSize: gapSize,
      linewidth: 1
    })
    const line = new THREE.Line(geom, mat)
    line.computeLineDistances()
    targetGroup.add(line)
  }

  const bodyGroup = new THREE.Group()
  for (const [i, j] of BODY_DIAGONAL_PAIRS) {
    addDashedLine(i, j, 0.5, 0.3, bodyColor, bodyGroup)
  }

  const faceGroup = new THREE.Group()
  for (const [i, j] of FACE_DIAGONAL_PAIRS) {
    addDashedLine(i, j, 0.3, 0.2, faceColor, faceGroup)
  }

  if (options.aboveAtoms) {
    [bodyGroup, faceGroup].forEach(g => {
      g.renderOrder = 999
      g.traverse(child => {
        if (child.material) {
          child.material.depthTest = false
          child.material.depthWrite = false
        }
      })
    })
  }

  return { body: bodyGroup, face: faceGroup }
}

// ==================== 空隙 ====================

function buildInterstices(interstices, lattice, THREE, opacity = 0.0, fractionalShift = [0, 0, 0]) {
  if (!interstices) return null

  const matOpacity = Math.max(0, 0.5 - opacity / 2)
  const octaColor = getVisualColor('octahedralColor')
  const tetraColor = getVisualColor('tetrahedralColor')

  // 对空隙数据应用分数平移
  const shiftedInterstices = {}
  for (const [type, data] of Object.entries(interstices)) {
    shiftedInterstices[type] = {
      ...data,
      positions: data.positions ? data.positions.map(pos => [
        ((pos[0] + fractionalShift[0]) % 1 + 1) % 1,
        ((pos[1] + fractionalShift[1]) % 1 + 1) % 1,
        ((pos[2] + fractionalShift[2]) % 1 + 1) % 1
      ]) : []
    }
  }

  const TOLERANCE = 0.05
  const lo = -TOLERANCE
  const hi = 1 + TOLERANCE

  const result = {}

  for (const [type, data] of Object.entries(shiftedInterstices)) {
    if (!data.positions || data.positions.length === 0) continue

    // 展开空隙位置到整胞
    let positions = data.positions
    const expanded = []
    const seen = new Set()
    for (const pos of data.positions) {
      for (let di = -1; di <= 1; di++) {
        for (let dj = -1; dj <= 1; dj++) {
          for (let dk = -1; dk <= 1; dk++) {
            const fx = pos[0] + di
            const fy = pos[1] + dj
            const fz = pos[2] + dk
            if (fx >= lo && fx < hi && fy >= lo && fy < hi && fz >= lo && fz < hi) {
              const key = `${fx.toFixed(5)},${fy.toFixed(5)},${fz.toFixed(5)}`
              if (!seen.has(key)) {
                seen.add(key)
                expanded.push([parseFloat(fx.toFixed(5)), parseFloat(fy.toFixed(5)), parseFloat(fz.toFixed(5))])
              }
            }
          }
        }
      }
    }
    positions = expanded

    const typeGroup = new THREE.Group()
    const voidColor = type === 'octahedral' ? octaColor : tetraColor
    const isOcta = type === 'octahedral'
    const symbolScale = (data.radius || 0.4) * 2

    // 创建空隙精灵：八面体→同心圆，四面体→*号
    const spriteMat = isOcta
      ? createOctaVoidSprite(voidColor, THREE, matOpacity, symbolScale)
      : createVoidSpriteMaterial('*', voidColor, THREE, matOpacity)

    for (let i = 0; i < positions.length; i++) {
      const sprite = new THREE.Sprite(spriteMat)
      const cart = fractionalToCartesian(positions[i], lattice)
      sprite.position.set(cart.x, cart.y, cart.z)
      sprite.scale.set(symbolScale, symbolScale, 1)
      sprite.renderOrder = 1
      sprite._voidType = type
      sprite._position = positions[i]
      sprite._positionIndex = i
      typeGroup.add(sprite)
    }

    result[type] = typeGroup
  }

  return result
}

/**
 * 创建空隙精灵材质（Canvas 纹理 + SpriteMaterial）
 */
function createVoidSpriteMaterial(symbol, color, THREE, opacity) {
  try {
    const canvas = createWebCanvas({ width: 64, height: 64 })
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = color || '#ffffff'
    ctx.font = 'bold 52px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(symbol, 32, 32)

    const texture = new THREE.CanvasTexture(canvas)
    texture.minFilter = THREE.LinearFilter
    texture.magFilter = THREE.LinearFilter

    return new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      opacity: opacity,
      depthTest: true,
      depthWrite: false
    })
  } catch (e) {
    console.warn('[scene-builder] 创建空隙精灵失败:', e)
    return new THREE.SpriteMaterial({ color: color })
  }
}

/** 创建八面体空隙精灵材质（同心圆） */
function createOctaVoidSprite(color, THREE, opacity, scale) {
  try {
    const canvas = createWebCanvas({ width: 64, height: 64 })
    const ctx = canvas.getContext('2d')
    const cx = 32, cy = 32
    // 外圆
    ctx.beginPath()
    ctx.arc(cx, cy, 22, 0, Math.PI * 2)
    ctx.strokeStyle = color || '#ffffff'
    ctx.lineWidth = 4
    ctx.stroke()
    // 内圆
    ctx.beginPath()
    ctx.arc(cx, cy, 10, 0, Math.PI * 2)
    ctx.fillStyle = color || '#ffffff'
    ctx.fill()

    const texture = new THREE.CanvasTexture(canvas)
    texture.minFilter = THREE.LinearFilter
    texture.magFilter = THREE.LinearFilter

    return new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      opacity: opacity,
      depthTest: true,
      depthWrite: false
    })
  } catch (e) {
    console.warn('[scene-builder] 创建八面体空隙精灵失败:', e)
    return new THREE.SpriteMaterial({ color: color })
  }
}

// ==================== 点阵点 ====================

// ★ `getExplicitLatticeType()` 与「该画在哪几个位置」的判据都已移到 `lib/geometry-utils.js`：
//   它们是纯几何、不碰 three，移过去之后 `tools/check-crystal-data.mjs` 才能拿数据自己声明的
//   Pearson 符号跟它们**直接对账**（原先数据守卫与渲染器各有一套知识、互不相干，
//   于是 CsCl 把点阵点画到体心这件事错了很久没人发现）。


/**
 * 自动检测点阵型式并构建点阵点显示
 * @param {Object} crystalData
 * @param {Object} lattice
 * @param {Object} THREE
 * @param {string} mode - 'conventional' | 'primitive'
 */
function buildLatticePoints(crystalData, lattice, THREE, mode = 'conventional') {
  const group = new THREE.Group()

  // 优先使用数据文件中显式声明的点阵型式，自动检测作为回退
  const latticeType = getExplicitLatticeType(crystalData) || detectLatticeType(crystalData)
  const pointRadius = 0.15
  const userLpColor = getVisualColor('latticePointColor')
  const pointOpacity = 0.7

  const sphereGeom = new THREE.SphereGeometry(1, 12, 12)
  const material = new THREE.MeshPhongMaterial({
    color: userLpColor,
    transparent: true,
    opacity: pointOpacity,
    depthWrite: true,
    emissive: new THREE.Color(0x111111),
    emissiveIntensity: 0.5
  })

  const latticeTypeNames = {
    'sc': '简单立方 P', 'bcc': '体心立方 I', 'fcc': '面心立方 F',
    'diamond': '金刚石型 F', 'hcp': '六方 H', 'cbase': '底心 C',
    'rHex': 'R心六方', 'other': '未知'
  }

  // 要显示的点阵点位置（8 顶点 + 带心位置）。
  // ★ 判据在 `lib/geometry-utils.js` 的 `latticePointPositions()` —— 抽出去是为了让
  //   `tools/check-crystal-data.mjs` 能拿数据声明的 Pearson 符号跟它直接对账。
  const displayPositions = latticePointPositions(latticeType, crystalData)

  for (const pos of displayPositions) {
    const mesh = new THREE.Mesh(sphereGeom, material)
    const cart = fractionalToCartesian(pos, lattice)
    mesh.position.set(cart.x, cart.y, cart.z)
    mesh.scale.set(pointRadius, pointRadius, pointRadius)
    mesh.renderOrder = 1
    mesh._element = '_latticePoint'
    mesh._position = [...pos]
    mesh._latticeType = latticeType
    // ★ 显示名优先用**数据自己写的**那个字符串（如「简单立方(cP)」）：
    //   它是人工校订过的中文名，且与「晶体信息」里那一行是同一个来源，不会互相打架。
    //   下面那张按内部代码拼的表只作兜底 —— 它是按"带心方式"拼的，遇到 简单四方(tP)、
    //   简单六方(hP) 会拼成「简单立方 P」（错，晶系都不对）。
    mesh._latticeTypeName = crystalData.latticeType || latticeTypeNames[latticeType] || latticeType
    group.add(mesh)
  }

  return group
}

// ==================== 球棍模型 - 键圆柱体 ====================

/**
 * 由原子位置表造一个「分数坐标 → 元素」查询器。
 *
 * ★ 为什么需要它：显式键（如黄铁矿的 Fe—S）只写了坐标与颜色，**没写元素**；
 *   而按元素显隐时必须知道一根键的两端各是谁（隐藏 Na 后 Na—Cl 的杆不能还悬着）。
 *   坐标按**周期性**比较（差值取到最近的整数），因为键端点可能已平移到晶胞外。
 *
 * @param {Array} atomGroups - [{element, positions}]
 * @param {number} tol 各轴最大允许偏差（分数坐标）
 * @returns {(pos:number[]) => (string|null)}
 */
function makeElementResolver(atomGroups, tol = 0.02) {
  const list = []
  for (const g of atomGroups || []) {
    for (const p of g.positions || []) list.push({ element: g.element, position: p })
  }
  return (pos) => {
    if (!pos || pos.length < 3) return null
    let best = null
    let bestD = tol
    for (const a of list) {
      let d = 0
      for (let k = 0; k < 3; k++) {
        let x = pos[k] - a.position[k]
        x -= Math.round(x)
        d = Math.max(d, Math.abs(x))
      }
      if (d <= bestD) { bestD = d; best = a.element }
    }
    return best
  }
}

/**
 * 将晶体数据中显式定义的键展开到完整晶胞范围
 * @param {Array} explicitBonds - crystalData.bonds 数组
 * @param {Object} lattice - 晶胞参数
 * @param {number[]} [fractionalShift]
 * @param {Function} [resolveElement] 分数坐标 → 元素（用于给键两端打元素标记）
 * @returns {Array} 展开后的键列表 {{from, to, fromColor, toColor, fromElement, toElement, dashed}}
 */
function expandExplicitBonds(explicitBonds, lattice, fractionalShift, resolveElement) {
  // 宽搜索范围确保能找到正确的最近周期镜像
  const lo = -0.5, hi = 1.5
  const bondMap = new Map()
  const shift = fractionalShift && (fractionalShift[0] !== 0 || fractionalShift[1] !== 0 || fractionalShift[2] !== 0)
    ? fractionalShift : null

  for (const bond of explicitBonds) {
    let from = bond.from.slice ? [...bond.from] : bond.from
    let to = bond.to.slice ? [...bond.to] : bond.to
    // 应用分数平移：键端点与原子同步移动
    if (shift) {
      for (let k = 0; k < 3; k++) {
        from[k] = ((from[k] + shift[k]) % 1 + 1) % 1
        to[k] = ((to[k] + shift[k]) % 1 + 1) % 1
      }
    }
    const color = bond.color || '#cccccc'
    const fromColor = bond.from_color || bond.fromColor || color
    const toColor = bond.to_color || bond.toColor || color

    // 分别生成 from 和 to 的周期镜像（范围 [-2, 2] 确保覆盖）
    const fromImages = [], toImages = []
    for (let di = -2; di <= 2; di++) {
      for (let dj = -2; dj <= 2; dj++) {
        for (let dk = -2; dk <= 2; dk++) {
          const fx = from[0] + di, fy = from[1] + dj, fz = from[2] + dk
          if (fx >= lo && fx < hi && fy >= lo && fy < hi && fz >= lo && fz < hi) {
            fromImages.push([fx, fy, fz])
          }
          const tx = to[0] + di, ty = to[1] + dj, tz = to[2] + dk
          if (tx >= lo && tx < hi && ty >= lo && ty < hi && tz >= lo && tz < hi) {
            toImages.push([tx, ty, tz])
          }
        }
      }
    }

    // 寻找最短笛卡尔距离的周期镜像对
    let bestFrom = null, bestTo = null, bestDist = Infinity
    for (const fi of fromImages) {
      const fc = fractionalToCartesian(fi, lattice)
      for (const ti of toImages) {
        const tc = fractionalToCartesian(ti, lattice)
        const dist = (fc.x - tc.x) ** 2 + (fc.y - tc.y) ** 2 + (fc.z - tc.z) ** 2
        if (dist < bestDist) {
          bestDist = dist
          bestFrom = fi; bestTo = ti
        }
      }
    }

    if (bestFrom && bestTo) {
      // 归一化：将 from 端点平移到 [0, 1) 范围，保持键向量不变
      for (let k = 0; k < 3; k++) {
        const w = -Math.floor(bestFrom[k])
        bestFrom[k] += w
        bestTo[k] += w
      }

      // 辅助函数：添加去重后的键条目
      const addBond = (f, t) => {
        const key = [
          `${f[0].toFixed(4)},${f[1].toFixed(4)},${f[2].toFixed(4)}`,
          `${t[0].toFixed(4)},${t[1].toFixed(4)},${t[2].toFixed(4)}`
        ].sort().join('|')
        if (!bondMap.has(key)) {
          bondMap.set(key, {
            from: [parseFloat(f[0].toFixed(4)), parseFloat(f[1].toFixed(4)), parseFloat(f[2].toFixed(4))],
            to: [parseFloat(t[0].toFixed(4)), parseFloat(t[1].toFixed(4)), parseFloat(t[2].toFixed(4))],
            fromColor, toColor,
            // ★ 显式键没写元素，按端点坐标回查（见 makeElementResolver）；查不到就留空，
            //   此时该键不参与"按元素显隐"，行为与改动前一致。
            fromElement: (typeof resolveElement === 'function' ? resolveElement(f) : null) || bond.from_element || null,
            toElement: (typeof resolveElement === 'function' ? resolveElement(t) : null) || bond.to_element || null,
            dashed: bond.dashed || false
          })
        }
      }

      addBond(bestFrom, bestTo)

      // 若 to 端点在晶胞可见范围外，生成反向键副本
      // 反向键将 to 归一化到 [0,1)，同时平移 from，保持键向量不变
      const TOL = 0.02
      let toOutside = false
      for (let k = 0; k < 3; k++) {
        if (bestTo[k] < -TOL || bestTo[k] >= 1 + TOL) {
          toOutside = true; break
        }
      }
      if (toOutside) {
        const wf = [...bestFrom], wt = [...bestTo]
        for (let k = 0; k < 3; k++) {
          const w = -Math.floor(wt[k])
          wf[k] += w; wt[k] += w
        }
        // 仅当平移后的 from 在原子展开范围内时才添加（有对应原子显示）
        const EXPAND_LO = -0.06, EXPAND_HI = 1.06
        let fromInRange = true
        for (let k = 0; k < 3; k++) {
          if (wf[k] < EXPAND_LO || wf[k] >= EXPAND_HI) { fromInRange = false; break }
        }
        if (fromInRange) {
          addBond(wf, wt)
        }
      }
    }
  }
  return Array.from(bondMap.values())
}

function buildBondCylinders(crystalData, lattice, THREE, stickRadius, opacity = 0.0) {
  /**
   * ★ 按元素显隐要用到"这根键连的是谁"。自动检测与分子晶体展开路径已直接把元素
   *   写在 bond 上；显式键（黄铁矿等）只给了坐标，故这里备一个坐标回查器。
   */
  const resolveElement = makeElementResolver(crystalData.atoms)
  // 优先使用预展开的键（分子晶体ID机制），其次使用显式定义的键，最后自动检测
  let bonds
  if (crystalData._expandedBonds) {
    bonds = crystalData._expandedBonds
  } else if (crystalData.bonds && crystalData.bonds.length > 0) {
    bonds = expandExplicitBonds(crystalData.bonds, lattice, crystalData._fractionalShift, resolveElement)
  } else {
    bonds = autoDetectBonds(crystalData, lattice)
  }
  if (bonds.length === 0) return null

  const group = new THREE.Group()
  const matOpacity = 1.0 - opacity
  const materialCache = {}

  /**
   * 当前正在建的这根键两端的元素。圆柱/虚线是**逐段**建的（双色键会拆成两段），
   * 每一段都必须带上同一组端点元素——否则只隐藏一半，仍会看到半截悬空的杆。
   */
  let currentBondElements = []

  /** 把一根键的几何体加进分组，并打上端点元素标记（viewer-canvas 据此整根隐藏） */
  function addBondChild(child) {
    if (currentBondElements.length) child.userData.bondElements = currentBondElements.slice()
    group.add(child)
    return child
  }

  function makeMat(color) {
    if (!materialCache[color]) {
      const opt = { color, shininess: 20 }
      if (matOpacity < 1.0) {
        opt.transparent = true
        opt.opacity = matOpacity
        opt.depthWrite = matOpacity > 0.5
      }
      materialCache[color] = new THREE.MeshPhongMaterial(opt)
    }
    return materialCache[color]
  }

  const cylGeom = new THREE.CylinderGeometry(stickRadius, stickRadius, 1, 8)

  function placeCyl(start, end, mat) {
    const segDir = new THREE.Vector3().subVectors(end, start)
    const segLen = segDir.length()
    if (segLen < 0.001) return
    const segMid = new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5)
    const segOrient = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0), segDir.normalize()
    )
    const cyl = new THREE.Mesh(cylGeom, mat)
    cyl.position.copy(segMid)
    cyl.scale.set(1, segLen, 1)
    cyl.quaternion.copy(segOrient)
    addBondChild(cyl)
  }

  // 晶胞面裁剪平面
  const facePlanes = getCellFacePlanes(lattice, THREE)
  const TOL = 0.02

  const insideCell = (p) =>
    p[0] >= -TOL && p[0] < 1 + TOL &&
    p[1] >= -TOL && p[1] < 1 + TOL &&
    p[2] >= -TOL && p[2] < 1 + TOL

  // 判断分数坐标是否在晶胞边界上（原子完全可见，键不应在此处截断）
  const isOnBoundary = (p) =>
    Math.abs(p[0]) < TOL || Math.abs(p[0] - 1) < TOL ||
    Math.abs(p[1]) < TOL || Math.abs(p[1] - 1) < TOL ||
    Math.abs(p[2]) < TOL || Math.abs(p[2] - 1) < TOL

  // 计算线段与晶胞面的交点（取从 insidePt → outsidePt 方向上最近的交点）
  function findFaceIntersection(insidePt, outsidePt) {
    let bestT = Infinity
    let bestPoint = null
    let bestPlane = null
    const dir = new THREE.Vector3().subVectors(outsidePt, insidePt)
    const dirLen = dir.length()
    if (dirLen < 1e-6) return null

    for (const plane of facePlanes) {
      const nd = plane.normal.dot(dir)
      if (Math.abs(nd) < 1e-6) continue
      const t = -plane.distanceToPoint(insidePt) / nd
      if (t >= -0.001 && t <= 1.001 && t < bestT) {
        bestT = t
        bestPoint = insidePt.clone().addScaledVector(dir, t)
        bestPlane = plane
      }
    }
    if (bestPoint) {
      return { point: bestPoint, normal: bestPlane.normal.clone() }
    }
    return null
  }

  // 分子晶体键不裁剪，直接绘制完整圆柱
  const isMolecularBonds = !!crystalData._expandedBonds

  for (const bond of bonds) {
    /**
     * ★ 本根键两端的元素（见函数开头的说明）。显式键未解析到时为空数组 ⇒ 该键不参与
     *   按元素显隐，行为与改动前一致（宁可不动，也不要错误地藏掉一根键）。
     */
    currentBondElements = [bond.fromElement, bond.toElement].filter(Boolean)
    // 分子晶体：化学键可超出晶胞线框，不裁剪
    if (isMolecularBonds) {
      const fromCartM = fractionalToCartesian(bond.from, lattice)
      const toCartM = fractionalToCartesian(bond.to, lattice)
      const fromVecM = new THREE.Vector3(fromCartM.x, fromCartM.y, fromCartM.z)
      const toVecM = new THREE.Vector3(toCartM.x, toCartM.y, toCartM.z)
      const totalLen = new THREE.Vector3().subVectors(toVecM, fromVecM).length()
      if (totalLen < 0.001) continue
      if (bond.dashed) {
        const lineGeom = new THREE.BufferGeometry()
        lineGeom.setAttribute('position', new THREE.Float32BufferAttribute([
          fromVecM.x, fromVecM.y, fromVecM.z,
          toVecM.x, toVecM.y, toVecM.z
        ], 3))
        const dashColor = bond.fromColor || '#64B5F6'
        const lineMatOpts = { color: dashColor, dashSize: 0.15, gapSize: 0.10, linewidth: 1 }
        if (matOpacity < 1.0) {
          lineMatOpts.transparent = true
          lineMatOpts.opacity = matOpacity
          lineMatOpts.depthWrite = matOpacity > 0.5
        }
        const lineMat = new THREE.LineDashedMaterial(lineMatOpts)
        const line = new THREE.Line(lineGeom, lineMat)
        line.computeLineDistances()
        addBondChild(line)
      } else if (bond.fromColor !== bond.toColor) {
        const mid = new THREE.Vector3().addVectors(fromVecM, toVecM).multiplyScalar(0.5)
        placeCyl(fromVecM, mid, makeMat(bond.fromColor))
        placeCyl(mid, toVecM, makeMat(bond.toColor))
      } else {
        placeCyl(fromVecM, toVecM, makeMat(bond.fromColor))
      }
      continue
    }

    const fromInside = insideCell(bond.from)
    const toInside = insideCell(bond.to)

    // 两端都在晶胞外：跳过
    if (!fromInside && !toInside) continue

    const fromCart = fractionalToCartesian(bond.from, lattice)
    const toCart = fractionalToCartesian(bond.to, lattice)
    const fromVec = new THREE.Vector3(fromCart.x, fromCart.y, fromCart.z)
    const toVec = new THREE.Vector3(toCart.x, toCart.y, toCart.z)
    const bondDir = new THREE.Vector3().subVectors(toVec, fromVec).normalize()

    if (bond.dashed) {
      // 虚线键：使用 Line 渲染，手动截断
      let lineFrom = fromVec, lineTo = toVec
      if (fromInside !== toInside) {
        const hit = findFaceIntersection(fromInside ? fromVec : toVec, fromInside ? toVec : fromVec)
        if (hit) {
          lineFrom = fromInside ? fromVec : hit.point
          lineTo = fromInside ? hit.point : toVec
        } else {
          continue
        }
      }
      const lineGeom = new THREE.BufferGeometry()
      lineGeom.setAttribute('position', new THREE.Float32BufferAttribute([
        lineFrom.x, lineFrom.y, lineFrom.z,
        lineTo.x, lineTo.y, lineTo.z
      ], 3))
      const dashColor = bond.fromColor || '#64B5F6'
      const lineMatOpts = { color: dashColor, dashSize: 0.15, gapSize: 0.10, linewidth: 1 }
      if (matOpacity < 1.0) {
        lineMatOpts.transparent = true
        lineMatOpts.opacity = matOpacity
        lineMatOpts.depthWrite = matOpacity > 0.5
      }
      const lineMat = new THREE.LineDashedMaterial(lineMatOpts)
      const line = new THREE.Line(lineGeom, lineMat)
      line.computeLineDistances()
      addBondChild(line)
      continue
    }

    // 两端均在晶胞内：直接绘制完整圆柱
    if (fromInside && toInside) {
      const totalLen = new THREE.Vector3().subVectors(toVec, fromVec).length()
      if (totalLen < 0.001) continue
      if (bond.fromColor !== bond.toColor) {
        const mid = new THREE.Vector3().addVectors(fromVec, toVec).multiplyScalar(0.5)
        placeCyl(fromVec, mid, makeMat(bond.fromColor))
        placeCyl(mid, toVec, makeMat(bond.toColor))
      } else {
        placeCyl(fromVec, toVec, makeMat(bond.fromColor))
      }
      continue
    }

    // 一端在晶胞内、一端在外：截断并加端盖
    const insidePt = fromInside ? fromVec : toVec
    const outsidePt = fromInside ? toVec : fromVec
    const insideColor = fromInside ? bond.fromColor : bond.toColor

    const hit = findFaceIntersection(insidePt, outsidePt)
    if (!hit) continue

    // 绘制截断后的圆柱段
    const segLen = new THREE.Vector3().subVectors(hit.point, insidePt).length()
    if (segLen > 0.001) {
      const segMid = new THREE.Vector3().addVectors(insidePt, hit.point).multiplyScalar(0.5)
      const segDir = new THREE.Vector3().subVectors(hit.point, insidePt).normalize()
      const segOrient = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0), segDir
      )
      const cyl = new THREE.Mesh(cylGeom, makeMat(insideColor))
      cyl.position.copy(segMid)
      cyl.scale.set(1, segLen, 1)
      cyl.quaternion.copy(segOrient)
      addBondChild(cyl)
    }
  }

  return group
}

/**
 * 构建氢键虚线（六方向超胞展开后以晶胞边界截断）
 * 氢键独立于共价键分组，支持单独控制显隐
 * @param {Object} crystalData - 含 _expandedHBonds 的晶体数据
 * @param {Object} lattice
 * @param {Object} THREE
 * @returns {THREE.Group | null}
 */
function buildHydrogenBondLines(crystalData, lattice, THREE) {
  const hBonds = crystalData._expandedHBonds
  if (!hBonds || hBonds.length === 0) return null

  const group = new THREE.Group()
  const facePlanes = getCellFacePlanes(lattice, THREE)
  const TOL = 0.02
  const insideCell = (p) =>
    p[0] >= -TOL && p[0] < 1 + TOL &&
    p[1] >= -TOL && p[1] < 1 + TOL &&
    p[2] >= -TOL && p[2] < 1 + TOL

  // 计算线段与晶胞面的交点
  function findFaceIntersection(fromCart, toCart) {
    let bestT = Infinity
    let bestPoint = null
    const dir = new THREE.Vector3().subVectors(toCart, fromCart)
    const dirLen = dir.length()
    if (dirLen < 1e-6) return null
    for (const plane of facePlanes) {
      const nd = plane.normal.dot(dir)
      if (Math.abs(nd) < 1e-6) continue
      const t = -plane.distanceToPoint(fromCart) / nd
      if (t >= -0.001 && t <= 1.001 && t < bestT) {
        bestT = t
        bestPoint = fromCart.clone().addScaledVector(dir, t)
      }
    }
    return bestPoint || null
  }

  for (const bond of hBonds) {
    const fromInside = insideCell(bond.from)
    const toInside = insideCell(bond.to)
    if (!fromInside && !toInside) continue

    const fromCart = fractionalToCartesian(bond.from, lattice)
    const toCart = fractionalToCartesian(bond.to, lattice)
    const fromVec = new THREE.Vector3(fromCart.x, fromCart.y, fromCart.z)
    const toVec = new THREE.Vector3(toCart.x, toCart.y, toCart.z)

    let lineFrom = fromVec
    let lineTo = toVec

    if (fromInside !== toInside) {
      const hit = findFaceIntersection(fromInside ? fromVec : toVec, fromInside ? toVec : fromVec)
      if (hit) {
        if (fromInside) { lineTo = hit } else { lineFrom = hit }
      } else {
        continue
      }
    }

    const lineGeom = new THREE.BufferGeometry()
    lineGeom.setAttribute('position', new THREE.Float32BufferAttribute([
      lineFrom.x, lineFrom.y, lineFrom.z,
      lineTo.x, lineTo.y, lineTo.z
    ], 3))
    const dashColor = getVisualColor('hydrogenBondColor') || bond.fromColor || '#FFAB40'
    const lineMat = new THREE.LineDashedMaterial({
      color: dashColor,
      dashSize: 0.15,
      gapSize: 0.10,
      linewidth: 1,
      transparent: true,
      opacity: 0.7,
      depthWrite: true
    })
    const line = new THREE.Line(lineGeom, lineMat)
    line.computeLineDistances()
    group.add(line)
  }

  return group.children.length > 0 ? group : null
}

/**
 * 自动检测化学键——最近邻距离聚类法
 *
 * 对每种元素对(A, B)，找到最近邻距离 d_min，
 * 只连接距离 < d_min × BOND_DISTANCE_RATIO 的原子对。
 * 此方法对共价键、离子键、金属键均有效，
 * 不会因共价半径定义不同而产生过多或过少的键。
 */
function autoDetectBonds(crystalData, lattice) {
  // 展平所有原子
  const allAtoms = []
  for (const group of crystalData.atoms) {
    const color = group.color || '#cccccc'
    for (let i = 0; i < group.positions.length; i++) {
      allAtoms.push({
        element: group.element,
        position: group.positions[i],
        color: color,
        cart: fractionalToCartesian(group.positions[i], lattice)
      })
    }
  }

  // 生成周期性镜像（26个相邻晶胞）
  const periodicImages = []
  for (const atom of allAtoms) {
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        for (let dk = -1; dk <= 1; dk++) {
          if (di === 0 && dj === 0 && dk === 0) continue
          const fracPos = [
            atom.position[0] + di,
            atom.position[1] + dj,
            atom.position[2] + dk
          ]
          periodicImages.push({
            element: atom.element,
            position: fracPos,
            color: atom.color,
            cart: fractionalToCartesian(fracPos, lattice),
            isImage: true,
            originalPos: atom.position
          })
        }
      }
    }
  }

  const expandedAtoms = [...allAtoms, ...periodicImages]

  const cartDist = (a, b) => {
    const dx = a.cart.x - b.cart.x
    const dy = a.cart.y - b.cart.y
    const dz = a.cart.z - b.cart.z
    return Math.sqrt(dx * dx + dy * dy + dz * dz)
  }

  // === 第一步：按元素对收集所有距离 ===
  /** @type {Map<string, number[]>} key = "ElA|ElB"（排序后的元素对） */
  const pairDistances = new Map()

  for (let i = 0; i < allAtoms.length; i++) {
    for (let j = 0; j < expandedAtoms.length; j++) {
      if (allAtoms[i] === expandedAtoms[j]) continue
      const dist = cartDist(allAtoms[i], expandedAtoms[j])
      if (dist < 0.01 || dist > 5.0) continue  // 忽略自身和过远

      const elPair = [allAtoms[i].element, expandedAtoms[j].element].sort().join('|')
      if (!pairDistances.has(elPair)) {
        pairDistances.set(elPair, [])
      }
      pairDistances.get(elPair).push(dist)
    }
  }

  // === 第二步：对每种元素对计算最小距离 ===
  /** @type {Map<string, number>} key = "ElA|ElB" */
  const pairMinDist = new Map()
  for (const [pair, dists] of pairDistances) {
    dists.sort((a, b) => a - b)
    // 取第1百分位的距离作为最小距离（避免非成键对淹没真实键长）
    const idx = Math.max(1, Math.floor(dists.length * 0.01))
    pairMinDist.set(pair, dists[idx])
  }

  // === 第2.5步：排除次近邻元素对（第二配位层） ===
  // 计算全局最小距离，某元素对的最小距离若显著大于它，则不是化学键
  let globalMinDist = Infinity
  for (const d of pairMinDist.values()) {
    if (d < globalMinDist) globalMinDist = d
  }
  const bondablePairs = new Set()
  for (const [pair, d] of pairMinDist) {
    if (d <= globalMinDist * SAME_SHELL_RATIO) {
      bondablePairs.add(pair)
    }
  }

  // === 第三步：基于最小距离判定成键 ===
  const bonds = []
  const bondSet = new Set()

  for (let i = 0; i < allAtoms.length; i++) {
    for (let j = 0; j < expandedAtoms.length; j++) {
      if (allAtoms[i] === expandedAtoms[j]) continue
      const dist = cartDist(allAtoms[i], expandedAtoms[j])
      if (dist < 0.01) continue

      const elPair = [allAtoms[i].element, expandedAtoms[j].element].sort().join('|')
      if (!bondablePairs.has(elPair)) continue
      const minDist = pairMinDist.get(elPair)
      if (minDist === undefined) continue

      if (dist < minDist * BOND_DISTANCE_RATIO) {
        const pos1 = allAtoms[i].position
        const pos2 = expandedAtoms[j].position
        const key = [
          `${pos1[0].toFixed(4)},${pos1[1].toFixed(4)},${pos1[2].toFixed(4)}`,
          `${pos2[0].toFixed(4)},${pos2[1].toFixed(4)},${pos2[2].toFixed(4)}`
        ].sort().join('|')

        if (!bondSet.has(key)) {
          bondSet.add(key)
          bonds.push({
            from: pos1,
            to: pos2,
            fromColor: allAtoms[i].color || '#cccccc',
            toColor: expandedAtoms[j].color || '#cccccc',
            // ★ 键两端的元素：供 viewer-canvas 按元素显隐时整根隐藏（见 _updateVisibility）
            fromElement: allAtoms[i].element,
            toElement: expandedAtoms[j].element
          })
        }
      }
    }
  }

  // === 第四步：保留所有键，由 buildBondCylinders 负责裁剪 ===
  return bonds
}

/**
 * 获取晶胞6个面的裁剪平面（Cartesian坐标，法向量指向晶胞内部）
 * @param {Object} lattice
 * @param {Object} THREE
 * @returns {THREE.Plane[]}
 */
function getCellFacePlanes(lattice, THREE) {
  const vertices = getCellVertices(lattice)
  const faceIndices = [
    [0, 2, 4, 6], [1, 3, 5, 7],
    [0, 1, 4, 5], [2, 3, 6, 7],
    [0, 1, 2, 3], [4, 5, 6, 7]
  ]
  const center = fractionalToCartesian([0.5, 0.5, 0.5], lattice)
  return buildConvexPolyhedronClipPlanes(vertices, faceIndices, center, THREE)
}

// ==================== 对称元素 ====================

function buildSymmetry(symmetry, lattice, THREE) {
  if (!symmetry) return null

  const group = new THREE.Group()

  /**
   * ★ 对称元素统一**过晶胞中心**（而不是过晶胞原点/角）。
   *
   *   数据里每个对称元素的 `position` 都是 `[0,0,0]`、镜面 `distance` 是 `0`
   *   ——那在晶体学上是对的（对称元素过原点，也就过它的所有平移等价点），
   *   但**画出来**必须取晶胞中心那个代表：放在角上时，轴上只看到小半截、
   *   镜面切在角落，学生根本看不出"这是一条贯穿晶胞的四重轴"（实测反馈）。
   *
   *   `contentGroup` 整体被平移了 `-center`（使晶胞中心落在世界原点），
   *   所以这里要把局部坐标**加上** center，对称元素才落在晶胞中心上。
   */
  const c = fractionalToCartesian([0.5, 0.5, 0.5], lattice)
  const center = new THREE.Vector3(c.x, c.y, c.z)

  // 将晶体学方向/法线向量转换为笛卡尔方向
  const crystalDirToCart = (dir) => {
    const cart = fractionalToCartesian(dir, lattice)
    return new THREE.Vector3(cart.x, cart.y, cart.z).normalize()
  }

  if (symmetry.axes) {
    for (const axis of symmetry.axes) {
      const dir = crystalDirToCart(axis.direction)
      // 轴长取晶胞对角线量级，保证**贯穿整个晶胞**——否则轴只在中间一小段，
      // 看不出它与顶点/面心的关系（`length` 原为 2.5，对边长 5~7 Å 的晶胞不够）
      const length = 2.2 * Math.max(lattice.a || 1, lattice.b || 1, lattice.c || 1)
      const cylinderGeom = new THREE.CylinderGeometry(0.04, 0.04, length, 16)
      const material = new THREE.MeshPhongMaterial({
        color: axis.color || '#ffffff',
        emissive: new THREE.Color(axis.color || '#ffffff'),
        emissiveIntensity: 0.3,
        transparent: true,
        opacity: 0.8,
        // ★ 不写深度：对称元素是**辅助几何**，若写深度它会挡住后面的原子球轮廓，
        //   看起来像"多了一根实心棒插在晶体里"。不写深度 + renderOrder 靠后，
        //   它自己之间还能正确遮挡。（原子球的遮挡问题另由"原子透明度"滑块解决）
        depthWrite: false
      })

      const cylinder = new THREE.Mesh(cylinderGeom, material)
      const pos = axis.position || [0, 0, 0]
      const cartPos = fractionalToCartesian(pos, lattice)
      cylinder.position.set(cartPos.x + center.x, cartPos.y + center.y, cartPos.z + center.z)
      cylinder.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir)
      cylinder.renderOrder = 2
      group.add(cylinder)
    }
  }

  if (symmetry.mirrors) {
    for (const mirror of symmetry.mirrors) {
      const normal = crystalDirToCart(mirror.normal)
      const size = 2.6 * Math.max(lattice.a || 1, lattice.b || 1, lattice.c || 1)
      const planeGeom = new THREE.PlaneGeometry(size, size)
      // THREE.Color 不支持 rgba 格式，提取纯色部分，alpha 由 material.opacity 控制
      // ★ 兜底色用**深灰**而非白：默认背景已是白色，白色镜面在白底上等于消失
      //   （数据里的镜面色也一并改成了 rgba(60,60,60,0.35)）。
      const mirrorColor = (mirror.color || 'rgba(60,60,60,0.35)').replace(/rgba?\((\d+),\s*(\d+),\s*(\d+).*\)/, 'rgb($1,$2,$3)')
      const material = new THREE.MeshBasicMaterial({
        color: mirrorColor,
        side: THREE.DoubleSide,
        transparent: true,
        // ★ 0.2 → 0.3：背景改白之后，深灰镜面压到 20% 在白底上只剩浅灰，
        //   几乎看不出"这里有个镜面"（深底时代 0.2 是够的）。与数据里的 alpha 0.35 取齐。
        opacity: 0.3,
        depthWrite: false
      })

      const plane = new THREE.Mesh(planeGeom, material)
      plane.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal)
      // 过晶胞中心，再沿法线按 distance 偏移（数据里 distance 均为 0 ⇒ 正好过中心）
      plane.position.copy(normal.clone().multiplyScalar(mirror.distance || 0)).add(center)
      plane.renderOrder = 3
      group.add(plane)

      const edgeGeom = new THREE.EdgesGeometry(planeGeom)
      const edgeLine = new THREE.LineSegments(
        edgeGeom,
        // 镜面边框同用深色（白底上白线不可见，等于没有边框）
        new THREE.LineBasicMaterial({ color: 0x555555, transparent: true, opacity: 0.55 })
      )
      plane.add(edgeLine)
    }
  }

  return group
}

// ==================== 坐标轴 ====================

function buildCrystalAxesHelper(THREE, lattice) {
  const arrowLength = 1.2
  const headLength = 0.15
  const headWidth = 0.08

  const crystalGroup = new THREE.Group()
  const aDir = fractionalToCartesian([1, 0, 0], lattice || { a: 1, b: 1, c: 1, alpha: 90, beta: 90, gamma: 90 })
  const bDir = fractionalToCartesian([0, 1, 0], lattice || { a: 1, b: 1, c: 1, alpha: 90, beta: 90, gamma: 90 })
  const cDir = fractionalToCartesian([0, 0, 1], lattice || { a: 1, b: 1, c: 1, alpha: 90, beta: 90, gamma: 90 })
  const crystalDirs = [
    { color: 0xff0000, dir: new THREE.Vector3(aDir.x, aDir.y, aDir.z).normalize() },
    { color: 0x00ff00, dir: new THREE.Vector3(bDir.x, bDir.y, bDir.z).normalize() },
    { color: 0x0000ff, dir: new THREE.Vector3(cDir.x, cDir.y, cDir.z).normalize() }
  ]
  for (const axis of crystalDirs) {
    const arrow = new THREE.ArrowHelper(
      axis.dir,
      new THREE.Vector3(0, 0, 0),
      arrowLength,
      axis.color,
      headLength,
      headWidth
    )
    crystalGroup.add(arrow)
  }
  crystalGroup.position.set(0.3, 0.3, 0.3)

  return crystalGroup
}

// ==================== 清理 ====================

export function clearScene(obj, THREE) {
  if (!obj) return
  obj.traverse((child) => {
    if (child.geometry) child.geometry.dispose()
    if (child.material) {
      if (Array.isArray(child.material)) {
        child.material.forEach(m => m.dispose())
      } else {
        child.material.dispose()
      }
    }
  })
  while (obj.children.length > 0) {
    obj.remove(obj.children[0])
  }
}

export default { buildCrystalScene, clearScene }
