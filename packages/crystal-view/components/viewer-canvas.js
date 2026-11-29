/**
 * 3D查看器画布组件 (H5)
 * 封装 Three.js 场景初始化、渲染循环、触摸/鼠标交互和晶体数据加载
 * 从小程序版转换，替换 createScopedThreejs 为标准 Three.js
 */
import * as THREE from 'three'
// ★ 环境反射用。three 自带这个程序化生成的"室内环境"（一块带几盏灯的方盒），
//   无需外部 HDR 图片、不增网络请求、无授权问题。
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { buildCrystalScene, clearScene, updateWorldClipPlanes, applyElementHighlight } from '../lib/scene-builder.js'
import { TouchHandler } from '../lib/touch-handler.js'
import { getCrystalData } from '../lib/crystal-loader.js'
import { getVisualColor } from '../data/settings.js'

/** 默认相机距离 */
const DEFAULT_RADIUS = 35.0
/** 最小缩放距离 */
const MIN_RADIUS = 0.5
/**
 * 默认平移偏移 Y 轴因子（负数 = 视觉上把晶体往上挪）。
 *
 * ★★ 2026-10-12（用户："既然底部控制面板到了左边，那晶体中心应该在剩余空白中心，
 *   之前改成偏上了，该回去"）：
 *   这里原是 **0.12**，注释写的是"晶体偏上，避开底部控制面板"——那是**底部浮层时代**的补偿：
 *   面板盖在画布下缘，于是把晶体整体上移 12% 躲开它。
 *   现在两条路都不需要它了：
 *     · 桌面：面板在**左侧**（画布从它右边开始），垂直方向没有任何遮挡；
 *     · 窄屏：画布的高度已经**让出**面板那一条（viewer 页的 _applyPanelInset），
 *       画布 == 剩余可见区 ⇒ 再上移 12% 就成了**双重补偿**，晶体反而偏上 ✗。
 *   ⇒ 归零。
 *   ★ 判据：要"避开某块 UI"，正确做法是让**画布**避开它（几何问题几何解决），
 *     而不是在相机上加一个与 UI 尺寸无关的魔数 —— 一旦 UI 换到别处，这个魔数就变成了缺陷。
 */
const DEFAULT_PAN_Y_FACTOR = 0

/**
 * 取景留白系数：可视**竖直**高度 = 2 · 拟合半径 · VIEW_FIT_MARGIN / min(1, 宽高比)
 *
 * ★ 为什么不能只写「半径 × 常数」（原先正是写死的 `× 1.2`）：
 *   正交相机的 `frustumSize` 是**竖直**方向的可见高度（`top/bottom = ±frustumSize/2`），
 *   水平方向是 `frustumSize × aspect`。于是——
 *     · 宽屏（aspect > 1）：水平比竖直宽松，**竖直是紧的那一边**，常数写法看不出问题；
 *     · 窄屏（aspect < 1，手机竖屏）：水平才是紧的那一边，模型会被**左右切掉**。
 *   除以 `min(1, aspect)` 之后两边都装得下，且总是让"紧的那一边"正好贴上留白线。
 *
 * ★ 系数取小了会顶到画布边缘。实测（NaCl，1414×807，aspect 1.752；
 *   量的是"高饱和像素的包围盒占画布的比例"）：
 *     · 0.60（＝原来的 `× 1.2`）：模型高占画布 **0.408**、宽占 **0.205** —— 明显偏小；
 *     · 0.45：模型高占 **0.529**、宽占 **0.273**，包围盒 y 97..523
 *       （顶栏在 40 以内、底部说明面板从约 540 开始，两边都还留得住）。
 *   再小就会顶到顶栏或底部说明面板（画布是整屏的，面板是**盖在上面**的，
 *   模型不会因此被裁，但会被面板挡掉 —— 那比偏小更糟）。
 */
const VIEW_FIT_MARGIN = 0.45

/**
 * 自动旋转（turntable）的默认值。
 *
 * ★ 12°/s 是"看得出在转、又不至于晕"的速度：一圈 30 秒，刚好够学生把
 *   顶点/棱心/面心逐个看清；更快就看不清位置关系了。
 * ★ 范围 2~60 由 setAutoRotate 程序夹紧（不靠提示词约束）。
 */
const AUTO_ROTATE_DEFAULT_SPEED = 12
const AUTO_ROTATE_MIN_SPEED = 2
const AUTO_ROTATE_MAX_SPEED = 60

/** 只绕世界 Y 轴转（屏幕上是"转台"，不改变缩放与相机） */
const WORLD_Y_AXIS = new THREE.Vector3(0, 1, 0)
const WORLD_X_AXIS = new THREE.Vector3(1, 0, 0)

/** 角度归一到 [0,360) */
function normalizeDeg(v) {
  const n = Number(v)
  if (!Number.isFinite(n)) return 0
  return ((n % 360) + 360) % 360
}

/** 角度夹到 [min,max]；非数值返回 fallback */
function clampDeg(v, min, max, fallback) {
  const n = Number(v)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

/** 需要重建场景的属性（几何/模型变化） */
const REBUILD_PROPS = ['modelType', 'atomScale', 'stickRadius', 'cellDisplayMode', 'opacity', 'fractionalShift', 'partialAtoms', 'auxiliaryLineAboveAtoms']
/** 仅需更新可见性的属性（无需重建场景） */
const VISIBILITY_PROPS = ['showAtoms', 'showWireframe', 'showInterstices', 'showOctahedral', 'showTetrahedral', 'showSymmetry', 'showBonds', 'showAxes', 'showAuxiliaryBody', 'showAuxiliaryFace', 'atomVisibility', 'showAtomLabels', 'showHydrogenBonds', 'showLatticePoints']

/**
 * 仅需改材质的高亮属性（**不重建场景**）。
 *
 * ★ 为什么单列一类：高亮只是把命中元素的原子材质 `emissive` 点亮，几何完全不变。
 *   若归入 REBUILD_PROPS，每次高亮都会重建整个晶体（32×32 球面几何 + 全部原子），
 *   在移动端是明显卡顿；而诊断动作恰恰要求快——学生正等着看画面变化。
 */
const HIGHLIGHT_PROPS = ['highlightElements']

export class ViewerCanvas {
  constructor(options = {}) {
    this._container = options.container
    this._events = options.events || {}
    this._canvasId = options.canvasId || 'crystalCanvas'
    this.canvas = null

    // 属性（从 options.props 或默认值）
    const props = options.props || {}
    this._crystalId = props.crystalId || ''
    this._showAtoms = props.showAtoms !== undefined ? props.showAtoms : true
    this._showWireframe = props.showWireframe !== undefined ? props.showWireframe : true
    this._showInterstices = props.showInterstices || false
    this._showOctahedral = props.showOctahedral || false
    this._showTetrahedral = props.showTetrahedral || false
    this._showSymmetry = props.showSymmetry || false
    this._showBonds = props.showBonds !== undefined ? props.showBonds : false
    this._showAxes = props.showAxes !== undefined ? props.showAxes : true
    this._showAuxiliaryBody = props.showAuxiliaryBody || false
    this._showAuxiliaryFace = props.showAuxiliaryFace || false
    this._auxiliaryLineAboveAtoms = props.auxiliaryLineAboveAtoms || false
    this._atomScale = props.atomScale != null ? props.atomScale : 1.0
    this._modelType = props.modelType || 'ballStick'
    this._stickRadius = props.stickRadius != null ? props.stickRadius : 0.08
    this._cellDisplayMode = props.cellDisplayMode || 'conventional'
    this._opacity = props.opacity != null ? props.opacity : 0.0
    /** 需要高亮的元素符号数组（null = 不高亮）。见 HIGHLIGHT_PROPS 的说明 */
    this._highlightElements = props.highlightElements || null
    this._depthFog = props.depthFog || false
    this._fractionalShift = props.fractionalShift || [0, 0, 0]
    this._partialAtoms = props.partialAtoms || false
    this._lightConfig = props.lightConfig || []
    this._atomVisibility = props.atomVisibility || {}
    this._showAtomLabels = props.showAtomLabels || false
    this._showHydrogenBonds = props.showHydrogenBonds !== undefined ? props.showHydrogenBonds : true
    this._showLatticePoints = props.showLatticePoints || false

    // 内部状态
    this._state = {
      canvas: null,
      renderer: null,
      scene: null,
      camera: null,
      groups: null,
      crystalRoot: null,
      currentCrystalData: null,
      touchHandler: null,
      animFrameId: 0,
      orbitQuat: null,
      radius: DEFAULT_RADIUS,
      target: { x: 0, y: 0, z: 0 },
      panOffset: { x: 0, y: -DEFAULT_RADIUS * DEFAULT_PAN_Y_FACTOR, z: 0 },
      lights: {},
      _theta: Math.PI / 4,
      _phi: Math.atan(Math.sqrt(2)),
      /**
       * 晶体自身的旋转角（**度**，与相机轨道角 `_theta/_phi` 不是一回事）。
       * `thetaDeg` 绕世界 Y 轴（水平绕一圈），`phiDeg` 绕世界 X 轴（从上到下倾斜）。
       * ★ 这两项是自动旋转/任意角度动作的**状态真源**：拖拽与 AI 动作都写回这里，
       *   快照直接读它，避免"画面转了、读数还是 0"。
       */
      _rotationThetaDeg: 0,
      _rotationPhiDeg: 0,
      /** 自动旋转：默认关闭（需求明确要求） */
      _autoRotate: false,
      _autoRotateSpeed: AUTO_ROTATE_DEFAULT_SPEED,
      /** 上一帧自动旋转的时间戳（0 = 下一帧只校准时间，不推进角度） */
      _autoRotateLast: 0,
      _suppressViewEvent: false,
      _loadedCrystalId: null,
      _rebuilding: false,
      _frustumSize: null,
      _cellBoundingRadius: null,
      _mouseState: null,
      _touchIds: null
    }

    this._loading = false
  }

  /**
   * 设置属性并智能增量更新
   * 模型类变化 → 重建场景；可见性类变化 → 仅更新图层可见性；灯光变化 → 增量更新灯光
   */
  setProps(updates) {
    let needsRebuild = false
    let needsVisibility = false
    let needsLight = false
    let needsHighlight = false

    for (const [k, v] of Object.entries(updates)) {
      const key = '_' + k
      if (!this.hasOwnProperty(key)) continue
      const changed = this[key] !== v
      this[key] = v
      if (!changed) continue
      if (k === 'crystalId') needsRebuild = true
      else if (REBUILD_PROPS.includes(k)) needsRebuild = true
      else if (k === 'lightConfig') needsLight = true
      else if (VISIBILITY_PROPS.includes(k)) needsVisibility = true
      else if (HIGHLIGHT_PROPS.includes(k)) needsHighlight = true
    }

    // 场景未就绪时（mount 前）不做增量处理，_loadCrystal 会读取最新属性
    if (!this._state.scene) return
    if (needsLight) this._applyLightConfig(this._lightConfig)
    if (needsRebuild) {
      this._loadCrystal(this._crystalId)
    } else if (needsVisibility) {
      this._updateVisibility()
    } else if (needsHighlight) {
      this._applyHighlight(this._highlightElements)
    }
  }

  /** 挂载 */
  mount() {
    this._initScene()
  }

  /** 卸载 */
  unmount() {
    this._destroy()
  }

  /** 获取容器 */
  getContainer() {
    return this._container
  }

  /**
   * 渲染像素比（**加上限**）。
   *
   * ★ 为什么要加上限：CPK 空间填充模型的球接近相切、几乎铺满画面，
   *   填充率本来就很高。再按设备 DPR 无上限地渲染，等于每帧要填 `DPR²` 倍的像素——
   *   DPR=2 是 4 倍、DPR=3 是 9 倍。实测对比页的**下方窗口**（默认 CPK）
   *   明显比上方（球棍模型、球缩小到 0.3 倍）卡，根源就在这里。
   *
   * ★ 1.5 是清晰度与性能的折中：球体边缘仍平滑（比 1.0 明显好），
   *   而填充量降到 DPR=2 时的 56%。若要进一步压，可降到 1.25。
   */
  _renderDpr() {
    const raw = (typeof window !== 'undefined' && window.devicePixelRatio) || 1
    return Math.min(raw, 1.5)
  }

  // ==================== 场景初始化 ====================

  _initScene() {
    const container = this._container
    if (!container) return

    // 查找或创建 canvas
    let canvas = container.querySelector('canvas.webgl-canvas')
    if (!canvas) {
      canvas = document.createElement('canvas')
      canvas.className = 'webgl-canvas'
      // ★ touch-action:none —— 让浏览器**完全不处理**画布上的默认触摸手势（滚动/下拉刷新/
      //   双击缩放），全部交给 JS 的 touchmove（旋转/平移）。缺了它，画布继承 body 的
      //   `touch-action: manipulation`，浏览器会把"从上往下拖"判成下拉刷新（pull-to-refresh），
      //   即使 touchmove 里 preventDefault 也拦不住（手势已被浏览器接管）。
      canvas.style.cssText = 'width:100%;height:100%;display:block;touch-action:none;'
      container.appendChild(canvas)
    }
    this.canvas = canvas

    const s = this._state
    s.canvas = canvas

    // 调整 canvas 尺寸
    const resize = () => {
      const rect = container.getBoundingClientRect()
      const dpr = this._renderDpr()
      const cssW = Math.floor(rect.width)
      const cssH = Math.floor(rect.height)
      // 物理像素（渲染缓冲）
      const w = Math.floor(cssW * dpr)
      const h = Math.floor(cssH * dpr)
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
        if (s.renderer) {
          // 传入 CSS 逻辑尺寸，updateStyle=false 保持 canvas 的 100% 布局；
          // 渲染缓冲由 setPixelRatio(dpr) 自动换算为物理尺寸，避免 dpr 双重相乘
          s.renderer.setSize(cssW, cssH, false)
          // 更新相机宽高比
          if (s.camera && s._frustumSize !== undefined) {
            const aspect = w / (h || 1)
            s.camera.left = s._frustumSize * aspect / -2
            s.camera.right = s._frustumSize * aspect / 2
            s.camera.top = s._frustumSize / 2
            s.camera.bottom = s._frustumSize / -2
            s.camera.updateProjectionMatrix()
          }
        }
      }
    }

    // 渲染器
    /**
     * ★ 2026-10-06：`alpha: false` → `true`，只为**导出透明背景的图片**。
     *   原先画布没有 alpha 通道 ⇒ 抓图永远带一层底色，`setClearAlpha(0)` 也没用
     *   （用户报「晶典在线导出的图片仍然有底色」）。
     *   ★ 屏幕上观感不变：下一行 `setClearColor(bgColor, 1)` 的 alpha 仍是 1；
     *     只有抓图那一刻才临时设成 0（见 apps/web/src/pages/viewer.js 的 before-capture）。
     */
    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true })
    renderer.setPixelRatio(this._renderDpr())
    const bgColor = getVisualColor('bgColor')
    renderer.setClearColor(bgColor, 1)
    s.renderer = renderer

    // 场景
    const scene = new THREE.Scene()
    s.scene = scene

    // ★ 环境反射 —— 原子材质是 PBR（MeshStandardMaterial），金属成像依赖它。
    //   必须在场景就绪后、几何构建前建立（材质创建时才会关联到 scene.environment）。
    this._setupEnvironment(s)

    // 相机 - 正交投影
    resize()
    const aspect = canvas.width / (canvas.height || 1)
    const frustumSize = 2 * DEFAULT_RADIUS * VIEW_FIT_MARGIN / Math.min(1, aspect)
    s._frustumSize = frustumSize
    // ★ 初始化时的"原视角"（此时还不知道晶体，用默认半径）；真晶体加载后
    //   _applyStructure 会用**拟合半径**再记一次（见 _captureHomeView）。
    s._homeView = { theta: Math.PI / 4, phi: Math.atan(Math.sqrt(2)), radius: DEFAULT_RADIUS }
    const camera = new THREE.OrthographicCamera(
      frustumSize * aspect / -2, frustumSize * aspect / 2,
      frustumSize / 2, frustumSize / -2,
      0.1, 500
    )
    s.camera = camera

    // 轨道四元数
    s.orbitQuat = this._makeOrbitQuat(Math.PI / 4, Math.atan(Math.sqrt(2)))
    this._updateCameraPosition()

    // 光照
    this._setupLights()

    // 手势识别
    s.touchHandler = new TouchHandler()

    // 事件绑定
    this._bindEvents(canvas)

    // 起渲染：按需重绘 + 1 Hz 兜底（见 invalidate 的注释）
    this.invalidate()
    this._startRenderSweep()

    // 加载晶体
    if (this._crystalId) {
      this._loadCrystal(this._crystalId)
    }

    // 监听尺寸变化
    this._resizeObserver = new ResizeObserver(() => resize())
    this._resizeObserver.observe(container)

    console.log('[viewer-canvas] 场景初始化完成')
  }

  /** 事件绑定 */
  _bindEvents(canvas) {
    // 触摸事件
    canvas.addEventListener('touchstart', (e) => this._onTouchStart(e), { passive: false })
    canvas.addEventListener('touchmove', (e) => this._onTouchMove(e), { passive: false })
    canvas.addEventListener('touchend', (e) => this._onTouchEnd(e))

    // 按下仍绑在画布上（要的是"从画布开始拖"）
    canvas.addEventListener('mousedown', (e) => this._onMouseDown(e))

    // ★ 移动与抬起绑在 **window**，不是 canvas。
    //   拖出画布范围再松开时，canvas 收不到 mouseup，`_mouseState.isDown` 会一直停在 true
    //   —— 此后**不按任何键移动鼠标，画面也照样跟着走**（右键平移尤其明显：右键拖出画布
    //   松开后手已经松开、视图仍随鼠标走，看起来像"触发了某种手势"）。实测复现过：
    //   在画布外 mouseup 之后再空移一次，panOffset 仍在变。
    //   ★ 绑 window 的代价是**必须自己解绑**：canvas 上的监听随元素一起消失，
    //     window 上的不会——不解绑就会每进出一次 viewer 多留一份（见 _destroy）。
    this._onMouseMoveWin = (e) => this._onMouseMove(e)
    this._onMouseUpWin = (e) => this._onMouseUp(e)
    // 失焦（Alt+Tab、系统菜单抢焦点等）同样收不到 mouseup，一并复位，避免"卡住"再现
    this._onBlurWin = () => {
      const ms = this._state._mouseState
      if (ms) ms.isDown = false
    }
    window.addEventListener('mousemove', this._onMouseMoveWin)
    window.addEventListener('mouseup', this._onMouseUpWin)
    window.addEventListener('blur', this._onBlurWin)

    canvas.addEventListener('wheel', (e) => this._onMouseWheel(e), { passive: false })
    canvas.addEventListener('contextmenu', (e) => e.preventDefault())

    /**
     * ★★ 2026-10-12（用户要求）：**双击复位**。
     *
     * 口径与轨道视界 / 点群观鉴的提示条一致：「左键拖动旋转 · 右键拖动平移 · 滚轮缩放 · 双击复位」。
     * 这一条其实是"**半接线**"：宿主页早就把 `resetview` 事件接好了
     * （`apps/web/src/pages/compare.js` 的 `_onResetView` 里甚至写着
     * "联动模式下双击一侧时同步重置另一侧"），只是**画布从没绑过 dblclick** ✗ ——
     * 于是那段逻辑永远跑不到。这里把它接上。
     *
     * ★ 用 `dblclick` 而不是自己数两次 click：浏览器已经处理了双击间隔与
     *   移动端双击（Chrome 在双指双击/双击时同样派发 dblclick），
     *   自己实现一套只会与"拖动"抢事件。
     * ★ 只调 `resetView()` 并**派发 resetview**，不在这里同步另一侧：
     *   那是宿主（对比页）的事 —— 组件不该知道"另一侧"存在。
     */
    this._onDblClick = (e) => {
      e.preventDefault()
      this.resetView()
      this._triggerEvent('resetview')
    }
    canvas.addEventListener('dblclick', this._onDblClick)
  }

  /**
   * 建立**环境反射**（金属质感的关键）。
   *
   * ★ 为什么必须做：原子材质已改为 MeshStandardMaterial（PBR）。
   *   **金属的漫反射为 0，成像全靠反射环境**——没有环境贴图时，metalness 越高
   *   球体越黑，看起来像"渲染坏了"而不是"不够金属"。这是 PBR 的物理性质，
   *   不是调参能解决的。
   *
   * ★ 为什么用 RoomEnvironment 而不是 HDR 文件：three 自带，程序化生成，
   *   无外部资源、无网络请求、无授权问题。反射内容是抽象的室内光斑——
   *   对"让球看起来是金属"这个目的足够，且比纯渐变自然。
   *
   * ★ 失败不致命：环境贴图依赖 PMREM（预滤波辐照度贴图）能力，极老的设备可能
   *   不支持。此处降级为"保持原样 + 一次警告"，而不是让晶体整体渲染不出来。
   */
  _setupEnvironment(s) {
    if (!s.renderer || !THREE.PMREMGenerator) return
    try {
      const pmrem = new THREE.PMREMGenerator(s.renderer)
      // fromScene 的第二个参数是模糊度：越大反射越柔（0.04 接近打磨金属）
      s.envRT = pmrem.fromScene(new RoomEnvironment(), 0.04)
      s.scene.environment = s.envRT.texture
      pmrem.dispose()          // pmrem 本身用完即弃；环境贴图在 s.envRT 里
    } catch (e) {
      console.warn('[viewer-canvas] 环境贴图生成失败，金属质感将退化为普通高光：', e)
    }
  }

  _setupLights() {
    const s = this._state
    s.lights = {}
    if (this._lightConfig && this._lightConfig.length > 0) {
      this._applyLightConfig(this._lightConfig)
    }
  }

  _applyLightConfig(config) {
    const s = this._state
    if (!config || !s.scene) return
    if (!s.lights) s.lights = {}

    const newIds = new Set(config.map(l => l.id))
    for (const [id, light] of Object.entries(s.lights)) {
      if (!newIds.has(id) && light) {
        s.scene.remove(light)
        if (light.dispose) light.dispose()
        delete s.lights[id]
      }
    }

    for (const cfg of config) {
      const color = new THREE.Color(cfg.color || '#ffffff')
      let light = s.lights[cfg.id]

      if (cfg.type === 'ambient') {
        if (!light || !light.isAmbientLight) {
          if (light) { s.scene.remove(light); if (light.dispose) light.dispose() }
          light = new THREE.AmbientLight(color, cfg.intensity)
          s.scene.add(light)
          s.lights[cfg.id] = light
        } else {
          light.color.copy(color)
          light.intensity = cfg.intensity
        }
      } else {
        if (!light || !light.isDirectionalLight) {
          if (light) { s.scene.remove(light); if (light.dispose) light.dispose() }
          light = new THREE.DirectionalLight(color, cfg.intensity)
          light.position.set(cfg.posX || 0, cfg.posY || 0, cfg.posZ || 0)
          s.scene.add(light)
          s.lights[cfg.id] = light
        } else {
          light.color.copy(color)
          light.intensity = cfg.intensity
          light.position.set(cfg.posX || 0, cfg.posY || 0, cfg.posZ || 0)
        }
      }
    }
    this.invalidate()
  }

  _updateCameraPosition() {
    const s = this._state
    if (!s.camera || !s.orbitQuat) return

    const targetVec = new THREE.Vector3(s.target.x, s.target.y, s.target.z)
    const orbitOffset = new THREE.Vector3(0, 0, s.radius).applyQuaternion(s.orbitQuat)
    const panVec = new THREE.Vector3(s.panOffset.x, s.panOffset.y, s.panOffset.z)
    s.camera.position.copy(targetVec).add(orbitOffset).add(panVec)

    const m4 = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(1, 0, 0).applyQuaternion(s.orbitQuat),
      new THREE.Vector3(0, 1, 0).applyQuaternion(s.orbitQuat),
      new THREE.Vector3(0, 0, 1).applyQuaternion(s.orbitQuat)
    )
    s.camera.quaternion.setFromRotationMatrix(m4)
    this.invalidate()   // 相机是唯一会动的量，这里是绝大多数重绘的来源
  }

  // ==================== 渲染：按需重绘 ====================

  /**
   * 请求重绘（脏标记）。
   *
   * ★ 原先这里是一个**无条件 requestAnimationFrame 递归**：每帧渲染，渲染完立刻
   *   排下一帧，界面完全静止时也在满速重绘。后果有两层：
   *     · 真机上一直烧 GPU 与电量（页面放着不动也不例外）
   *     · 在**软件渲染**下（无头截图用的 SwiftShader、或没装驱动的机器）等于
   *       拿 CPU 当 GPU 用——实测把 CPU 打满，验证过程本身成了事故
   *   现在改为按需：谁改了画面谁调 invalidate()，多次调用合并到下一帧渲染一次。
   *
   *   调用点集中在 6 个"改画面"的方法里：_loadCrystal / _updateVisibility /
   *   _updateCameraPosition / _applyLightConfig / _applyFog / resize。
   *   相机运动的路径全部经过 _updateCameraPosition，故拖拽/滚轮/切视角均已覆盖。
   */
  invalidate() {
    const s = this._state
    if (!s.renderer || !s.scene || !s.camera) return
    if (s.animFrameId) return                    // 已排队，合并到同一帧
    s.animFrameId = requestAnimationFrame(() => {
      s.animFrameId = 0
      const st = this._state
      if (!st.renderer || !st.scene || !st.camera) return
      /**
       * ★ 自动旋转**并入现有帧循环**（不新开 setInterval）：
       *   先在渲染前推进角度，再画这一帧；只要它还开着，就继续排下一帧。
       *   关掉时循环自然停下，回到原来的按需重绘（静止不烧 GPU）。
       */
      this._advanceAutoRotate(performance.now())
      st.renderer.render(st.scene, st.camera)
      if (st._autoRotate) this.invalidate()
    })
  }

  /**
   * 低频兜底重绘（1 Hz）。
   *
   * ★ 故意保留这个"保险"，而不是完全相信按需渲染：按需的前提是**每个改画面的地方
   *   都调了 invalidate()**。每秒补一帧的代价可忽略（相比 60 帧是 60 倍降幅），
   *   换来的是"即使漏了一处也不会僵住"。
   *
   *   ⚠️ **但别把兜底当成"漏了也安全"**——这是实测踩到的：旋转路径曾漏掉
   *   `invalidate()`（它不动相机，是唯一不经过 `_updateCameraPosition` 的路径），
   *   兜底让它表现为"**一顿一顿**"而**不是**"停住"。也就是说，兜底把"缺陷"降级
   *   成了"性能问题"；而"卡"这个现象几乎不会让人联想到"少了一次重绘"，
   *   于是它比"完全不动"**更难查**（那次从触摸的强制布局一路查到渲染触发）。
   *   结论：新增任何"改画面"的路径，仍必须自己调 `invalidate()`——兜底只保不死，不保正确。
   */
  _startRenderSweep() {
    if (this._sweepId) return
    this._sweepId = setInterval(() => this.invalidate(), 1000)
  }

  // ==================== 晶体加载 ====================

  _loadCrystal(crystalId) {
    const s = this._state
    if (!s) return
    /**
     * ★★ 2026-12-03：重建进行中又来了重建请求（典型：首屏还在加载时用户点了
     *   「晶胞裁剪」或切了原点）—— **不能直接丢掉**。
     *   丢掉的表现正是「状态已经变了、画面还是旧的」：开关是开着的、面板写着
     *   CPK，画面却仍是上一次的球棍/无裁剪几何；而开关不会自己再触发一次重建，
     *   于是一直到下次改属性才会自愈，看起来就像「改了没生效」。
     *   ⇒ 记一个待办，本轮建完立刻按**最新**属性再建一次。
     */
    if (s._rebuilding) {
      this._reloadPending = true
      return
    }
    s._rebuilding = true
    this._loading = true

    // 更新 loading 状态
    if (this._container) {
      const mask = this._container.querySelector('.loading-mask')
      if (mask) mask.style.display = 'flex'
    }

    try {
      const crystalData = getCrystalData(crystalId)
      if (!crystalData) {
        console.error(`[viewer-canvas] 未找到晶体数据: ${crystalId}`)
        this._loading = false
        // ★ 必须复位：否则 `_rebuilding` 永远为 true，此后所有 setProps 触发的重建
        //   都会被开头那道守卫丢掉 —— 表现为「开关点了没反应」，且不会自愈。
        s._rebuilding = false
        return
      }

      const isCrystalChange = s._loadedCrystalId !== crystalId
      s._loadedCrystalId = crystalId

      const savedCrystalQuat = s.crystalRoot
        ? { x: s.crystalRoot.quaternion.x, y: s.crystalRoot.quaternion.y,
            z: s.crystalRoot.quaternion.z, w: s.crystalRoot.quaternion.w }
        : null

      this._clearCrystalGroup()

      const options = {
        /**
         * ★★ 2026-12-03（用户："晶胞裁剪要在 CPK 模型下使用"）：
         *   这里如实传**用户选的**模型 + partialAtoms，由建模入口
         *   `buildCrystalScene` 统一裁决这一次真正用哪种模型
         *   （`lib/model-mode.js` 的 `resolveEffectiveModelType`）。
         *   ★ 为什么不在这一层写 `partialAtoms ? 'cpk' : this._modelType`：
         *     上一轮正是这么改的 —— 只改了这一个入口，scene-builder 里
         *     「半径系数 / 杆键 / 氢键 / 标签偏移」四处仍各看各的 modelType，
         *     任何一处漏改就是「球变大了、杆还在」的半吊子画面；
         *     而对比页、工具脚本走的是别的调用路径，更管不到。
         *     统一到建模入口后，谁来建都是同一套规则，也不会改掉用户的选择
         *     （`this._modelType` 原样保留，关掉裁剪自然回到球棍）。
         */
        modelType: this._modelType,
        atomScale: this._atomScale,
        stickRadius: this._stickRadius,
        cellDisplayMode: this._cellDisplayMode,
        opacity: this._opacity,
        fractionalShift: this._fractionalShift,
        partialAtoms: this._partialAtoms,
        auxiliaryLineAboveAtoms: this._auxiliaryLineAboveAtoms,
        /**
         * ★★ 2026-12-05（用户："开关晶胞裁剪之后高亮就没了"）：
         *   opacity / partialAtoms / modelType 都是"重建类"属性，
         *   `_loadCrystal` 会用新几何重建整棵场景树。重建后材质是**新建的**，
         *   所以必须把当前高亮一起传进去 —— 否则高亮只存在于"上一次材质"里，
         *   一改透明度或一开裁剪就被悄悄清掉（而状态字段仍写着高亮，快照与画面分叉）。
         *   建模入口会在建完原子与 cap 后统一施加（见 applyElementHighlight）。
         */
        highlightElements: this._highlightElements
      }
      const { crystalRoot, groups, suggestedRadius, clipPlanes, useLocalClipping, effectiveModelType } = buildCrystalScene(crystalData, THREE, options)
      // 面板/标签要显示「实际生效的模型」时读它（裁剪开着 ⇒ 'cpk'）
      this._effectiveModelType = effectiveModelType || this._modelType
      s.groups = groups
      s.crystalRoot = crystalRoot
      s.atomsGroup = groups.atoms

      if (isCrystalChange || !savedCrystalQuat) {
        s.crystalRoot.quaternion.set(0, 0, 0, 1)
      } else {
        s.crystalRoot.quaternion.set(savedCrystalQuat.x, savedCrystalQuat.y, savedCrystalQuat.z, savedCrystalQuat.w)
      }
      s.currentCrystalData = crystalData

      s.scene.add(crystalRoot)

      s.renderer.clippingPlanes = []
      s.renderer.localClippingEnabled = !!useLocalClipping

      if (useLocalClipping) {
        updateWorldClipPlanes(s.atomsGroup, s.crystalRoot, THREE)
      }

      this._updateVisibility()

      if (isCrystalChange) {
        this._resetViewParams(Math.PI / 4, Math.atan(Math.sqrt(2)), suggestedRadius || DEFAULT_RADIUS)
        // ★★ 记下"进入这块晶体时的原视角"（见 _captureHomeView / resetView 的说明）：
        //   双击复位必须回到**这一套**，而不是写死的 DEFAULT_RADIUS。
        this._captureHomeView(suggestedRadius || DEFAULT_RADIUS)
        // ★ 与初始化那处**同一个式子**（口径见 VIEW_FIT_MARGIN 的说明）。
        //   两处曾各自写死 `× 1.2`：一处改了另一处没改，就会出现
        //   "首屏正常、一换晶体就变样"，而且看起来像是晶体数据的问题。
        //   ⇒ 现在抽成 _applyFrustumFor（拟合与复位共用，改一处两处都生效）。
        if (s._frustumSize) this._applyFrustumFor(suggestedRadius || DEFAULT_RADIUS)
        this._updateCameraPosition()
      }

      s._cellBoundingRadius = (suggestedRadius || DEFAULT_RADIUS) * 0.414 / 1.3
      if (this._depthFog) {
        this._applyFog()
      }

      this._loading = false
      this._triggerEvent('loaded', { crystalId })
      console.log(`[viewer-canvas] 晶体加载完成: ${crystalId}`)
    } catch (err) {
      console.error(`[viewer-canvas] 加载晶体失败: ${crystalId}`, err)
      this._loading = false
    }
    s._rebuilding = false

    if (this._container) {
      const mask = this._container.querySelector('.loading-mask')
      if (mask) mask.style.display = 'none'
    }
    this.invalidate()

    // 重建期间被推迟的那次（见函数开头）：现在按最新属性补建一次
    if (this._reloadPending) {
      this._reloadPending = false
      this._loadCrystal(this._crystalId)
    }
  }

  _clearCrystalGroup() {
    const s = this._state
    if (!s) return
    if (s.crystalRoot && s.scene) {
      clearScene(s.crystalRoot, THREE)
      s.scene.remove(s.crystalRoot)
      s.crystalRoot = null
    }
    if (s.groups && s.groups.crystalAxes && s.scene) {
      clearScene(s.groups.crystalAxes, THREE)
      s.scene.remove(s.groups.crystalAxes)
    }
    s.groups = null
  }

  // ==================== 图层可见性 ====================

  _updateVisibility() {
    const s = this._state
    if (!s || !s.groups) return

    const showLP = this._showLatticePoints

    if (s.groups.atoms) {
      s.groups.atoms.visible = showLP ? false : this._showAtoms
      if (!showLP) {
        s.groups.atoms.traverse(child => {
          if (child.isMesh && child._element) {
            const elVis = this._atomVisibility[child._element]
            // ★ 未登记的元素一律可见：这样"清空按元素显隐"时不会残留上一轮的 false
            child.visible = elVis !== false
          }
        })
      }
    }
    if (s.groups.wireframe) s.groups.wireframe.visible = this._showWireframe
    if (s.groups.interstices) {
      if (s.groups.interstices.octahedral) s.groups.interstices.octahedral.visible = showLP ? false : this._showOctahedral
      if (s.groups.interstices.tetrahedral) s.groups.interstices.tetrahedral.visible = showLP ? false : this._showTetrahedral
    }
    if (s.groups.symmetry) s.groups.symmetry.visible = showLP ? false : this._showSymmetry
    if (s.groups.bonds) {
      s.groups.bonds.visible = showLP ? false : this._showBonds
      /**
       * ★★ 2026-12-05（用户："图1 隐藏了 Na，但没有隐藏化学键，比较丑 —— 只剩 Cl⁻ 时，
       *   连着 Na⁺ 的键还悬着"）：
       *   以前化学键只认"化学键总开关"，**不认按元素显隐**。隐藏 Na 之后 Na 球没了，
       *   Na—Cl 的杆还留在原处，看起来就是一根根悬空的棍子。
       *   scene-builder 建键时已给每个圆柱/虚线打上 `userData.bondElements`（两端元素），
       *   这里与原子、标签、裁剪 cap 走**同一套**按元素可见性：
       *     · 任一端元素被隐藏 ⇒ 整根键不显示（双色键拆成的两段各带同一组端点，一起隐藏）；
       *     · 元素切回显示 ⇒ 同一次遍历把 `visible` 恢复为 true（不依赖"上一次的状态"）；
       *     · 未登记的端点/元素一律可见，避免切回后残留 false。
       *   ★ 只在化学键总开关为真时遍历：总开关关掉时整组已不可见，不必逐个改。
       */
      if (s.groups.bonds.visible) {
        s.groups.bonds.traverse(child => {
          const els = child.userData && child.userData.bondElements
          if (!els || !els.length) return
          let vis = true
          for (const el of els) {
            if (this._atomVisibility[el] === false) { vis = false; break }
          }
          child.visible = vis
        })
      }
    }
    if (s.groups.latticePoints) s.groups.latticePoints.visible = showLP
    if (s.groups.auxiliaryLines) {
      if (s.groups.auxiliaryLines.body) s.groups.auxiliaryLines.body.visible = this._showAuxiliaryBody
      if (s.groups.auxiliaryLines.face) s.groups.auxiliaryLines.face.visible = this._showAuxiliaryFace
    }
    if (s.groups.clipCaps) {
      s.groups.clipCaps.visible = showLP ? false : this._showAtoms
      /**
       * ★★ 2026-12-04（用户："先把 Cl⁻ 隐去之后仍然出现薄片"）：
       *   裁剪面 cap 是独立 Mesh（每个被切的原子每个胞壁一个圆片），以前只跟着
       *   `showAtoms` 总开关走，**不认按元素显隐**。隐藏 Cl⁻ 后原子球没了，
       *   它的切面圆片却还留在原位 → 画面上就是"绿/蓝的极薄片"。
       *   cap 现在带 `_element`（见 scene-builder 的 buildClippingCaps），这里与原子、
       *   标签走同一套按元素可见性。✓ 未登记的元素一律可见，避免切回显示后残留隐藏状态。
       */
      if (!showLP) {
        s.groups.clipCaps.traverse(child => {
          if (child.isMesh && child._element) {
            const elVis = this._atomVisibility[child._element]
            child.visible = elVis !== false
          }
        })
      }
    }
    if (s.groups.crystalAxes) s.groups.crystalAxes.visible = this._showAxes

    if (s.groups.atomLabels) {
      const atomsVisible = showLP ? false : this._showAtoms
      s.groups.atomLabels.visible = showLP ? false : (atomsVisible && this._showAtomLabels)
      /**
       * ★ 与原子同一套按元素显隐：以前只在 `atomLabels.visible` 为真时遍历，且只在
       *   `_atomVisibility` 非空时改——切回"全部显示"后可能残留上一轮的 false。
       *   这里始终按当前登记值裁决；未登记的元素一律可见。
       */
      if (s.groups.atomLabels.visible) {
        s.groups.atomLabels.traverse(child => {
          if (child.isSprite && child._element) {
            const elVis = this._atomVisibility[child._element]
            child.visible = elVis !== false
          }
        })
      }
    }

    if (s.groups.hydrogenBonds) {
      s.groups.hydrogenBonds.visible = showLP ? false : this._showHydrogenBonds
    }
    this.invalidate()
  }

  /** 公共: 更新可见性（由外部调用） */
  updateVisibility() { this._updateVisibility() }

  /**
   * 应用元素高亮（**只改材质，不重建场景**）。
   *
   * ★ 为什么改 `emissive` 而不是改 `color`：元素色是教学信息（学生靠颜色认元素），
   *   改掉它就丢了这个信息。`emissive` 是在原色之上"点亮"，既突出又不改变身份。
   *   `scene-builder` 的 `buildAtoms` 建材质时已留了原色副本（baseColor），
   *   这里负责**运行期切换**（供诊断动作动态改，无需重建）。
   *
   * ★★ 2026-12-05（用户："讲解数 Cl⁻ 时高亮的原子几乎看不出差别"）：
   *   只把 emissive 调到 0.45 不够——PBR + 环境反射下只亮一点点。
   *   现在由 scene-builder 的 applyElementHighlight **统一**做两层：
   *   命中元素用自身颜色较强自发光 + 其余元素压暗（色相都不变）。
   *   传入 null/[] 时逐字节恢复原色 ⇒ "一键恢复"与高亮是同一条动作路径。
   *
   * ★ 为什么把实现搬到 scene-builder：
   *   高亮必须同时覆盖原子球（MeshStandard）与晶胞裁剪的切面 cap（MeshBasic）；
   *   而"重建场景后高亮不能丢"也依赖同一个函数（buildCrystalScene 末尾会调它）。
   *   两处各写一遍必然分叉（例如 cap 永远不亮）。
   *
   * @param {string[]|null} elements 要高亮的元素符号；传 null/[] 取消全部高亮
   */
  _applyHighlight(elements) {
    const s = this._state
    if (!s || !s.groups) return
    applyElementHighlight(s.groups, elements)
    this.invalidate()
  }

  /** 原子缩放变化 - 需重建 */
  onAtomScaleChanged() { if (this._crystalId) this._loadCrystal(this._crystalId) }
  /** 模型类型变化 */
  onModelChanged() { if (this._crystalId) this._loadCrystal(this._crystalId) }
  /** 晶胞模式变化 */
  onCellDisplayModeChanged() { if (this._crystalId) this._loadCrystal(this._crystalId) }
  /** 透明度/平移变化 */
  onAppearanceChanged() { if (this._crystalId) this._loadCrystal(this._crystalId) }

  /** 深度雾化 */
  onFogChanged(val) {
    const s = this._state
    if (!s || !s.scene) return
    if (val) this._applyFog()
    else s.scene.fog = null
  }

  _applyFog() {
    const s = this._state
    const cellR = s._cellBoundingRadius || 5
    // 雾在相机空间中：最近原子在 radius-cellR 处，最远在 radius+cellR 处
    // near 设在最近原子稍前（保持清晰），far 设在最远原子稍后（不完全消失）
    const fogNear = Math.max(s.radius - cellR * 1.2, 1)
    const fogFar = s.radius + cellR * 2.5
    // 雾颜色跟随用户自定义背景色（与渲染器背景保持一致）
    // ★ 兜底值要与 DEFAULT_VISUAL_COLORS.bgColor 一致（现为白）——
    //   不一致时"取不到配置"的机器上会出现一层浅灰雾，看起来像渲染发白。
    const bgColor = getVisualColor('bgColor') || '#ffffff'
    const bgHex = parseInt(bgColor.replace('#', ''), 16)
    s.scene.fog = new THREE.Fog(bgHex, fogNear, fogFar)
    this.invalidate()
  }

  // ==================== 触摸交互 ====================

  _onTouchStart(e) {
    e.preventDefault()
    const s = this._state
    if (!s.touchHandler) return
    // ★ 在这里缓存 canvas 的屏幕矩形（一次手势取一次）。
    //
    //   原先 `_onTouchMove` 里**每帧**调 `getBoundingClientRect()` —— 那是
    //   **强制同步布局**（浏览器必须先算完布局才能返回尺寸），而触摸拖拽每秒
    //   触发几十次。症状正是"哪边拖哪边卡、单页拖也卡"：只有被拖的那一侧走这条路径；
    //   而**鼠标拖从来不卡**，因为 `_onMouseMove` 里没有这个调用（两套事件处理器）。
    //
    //   一次触摸手势期间 canvas 不会移动，故取一次即可；下次手势会重新取，
    //   所以横竖屏切换之类的布局变化不会用到陈旧值。
    s._canvasRect = s.canvas.getBoundingClientRect()
    s._touchIds = new Set(Array.from(e.touches).map(t => t.identifier))
    const touches = Array.from(e.touches).map(t => ({ x: t.clientX, y: t.clientY }))
    s.touchHandler.handleStart(touches)
  }

  _onTouchMove(e) {
    e.preventDefault()
    const s = this._state
    if (!s.touchHandler || !s.camera) return

    // ★ 用缓存值，不要每帧调 getBoundingClientRect（见 _onTouchStart 的说明）。
    //   兜底那一次是为了"手势起点没经过 _onTouchStart"的边缘情形（如程序化派发事件）。
    const rect = s._canvasRect || (s._canvasRect = s.canvas.getBoundingClientRect())
    const validTouches = Array.from(e.touches).filter(t => {
      const inBounds = t.clientX >= rect.left && t.clientX <= rect.right &&
                       t.clientY >= rect.top && t.clientY <= rect.bottom
      return inBounds && (!s._touchIds || s._touchIds.has(t.identifier))
    })
    if (validTouches.length === 0) return

    const touches = validTouches.map(t => ({ x: t.clientX, y: t.clientY }))
    const result = s.touchHandler.handleMove(touches)
    if (!result || !result.type) return

    this._handleGestureResult(result)
  }

  _onTouchEnd(e) {
    const s = this._state
    if (!s.touchHandler) return
    const gesture = s.touchHandler.handleEnd()

    if (gesture === 'tap' && s.scene && s.camera) {
      const touch = e.changedTouches[0]
      if (touch) this._hitTest({ x: touch.clientX, y: touch.clientY })
    } else if (gesture === 'doubleTap') {
      this.resetView()
      this._triggerEvent('resetview')
    }
  }

  _handleGestureResult(result) {
    const s = this._state
    switch (result.type) {
      case 'rotate': {
        const { deltaTheta, deltaPhi } = result.data
        if (!s.crystalRoot) return
        // ★ 用户一拖就停自动旋转：否则松手后它继续转，学生说"我手动转它又自己转回去"
        this._stopAutoRotate()
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(s.orbitQuat).normalize()
        const qH = new THREE.Quaternion().setFromAxisAngle(up, deltaTheta)
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(s.orbitQuat).normalize()
        const qV = new THREE.Quaternion().setFromAxisAngle(right, deltaPhi)
        s.crystalRoot.quaternion.copy(qH.multiply(qV).multiply(s.crystalRoot.quaternion)).normalize()
        // 把这次拖拽的新角度写回状态（供 getViewState / 快照读取）
        s._rotationThetaDeg = normalizeDeg(s._rotationThetaDeg + THREE.MathUtils.radToDeg(deltaTheta))
        s._rotationPhiDeg = clampDeg(s._rotationPhiDeg + THREE.MathUtils.radToDeg(deltaPhi), 0, 180, s._rotationPhiDeg)
        updateWorldClipPlanes(s.atomsGroup, s.crystalRoot, THREE)
        // ★ 与 `_onMouseMove` 同源的问题：这条路径**不动相机**，必须自己触发重绘，
        //   否则画面只能靠 1 Hz 兜底更新——手感就是"旋转一顿一顿"。
        this.invalidate()
        break
      }
      case 'zoom': {
        const ratio = result.data.ratio
        s._frustumSize /= ratio
        if (s._frustumSize < 0.1) s._frustumSize = 0.1
        s.panOffset.x /= ratio; s.panOffset.y /= ratio; s.panOffset.z /= ratio
        const aspect = s.canvas.width / (s.canvas.height || 1)
        s.camera.left = s._frustumSize * aspect / -2
        s.camera.right = s._frustumSize * aspect / 2
        s.camera.top = s._frustumSize / 2
        s.camera.bottom = s._frustumSize / -2
        s.camera.updateProjectionMatrix()
        this._updateCameraPosition()
        break
      }
      case 'pan': {
        const { deltaX, deltaY } = result.data
        const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(s.orbitQuat)
        const camUp = new THREE.Vector3(0, 1, 0).applyQuaternion(s.orbitQuat)
        s.panOffset.x += -camRight.x * deltaX + camUp.x * deltaY
        s.panOffset.y += -camRight.y * deltaX + camUp.y * deltaY
        s.panOffset.z += -camRight.z * deltaX + camUp.z * deltaY
        this._updateCameraPosition()
        break
      }
    }

    if (result.data.deltaAngle && Math.abs(result.data.deltaAngle) > 0.0001) {
      if (!s.crystalRoot) return
      const look = new THREE.Vector3(0, 0, 1).applyQuaternion(s.orbitQuat).normalize()
      const qRoll = new THREE.Quaternion().setFromAxisAngle(look, -result.data.deltaAngle)
      s.crystalRoot.quaternion.copy(qRoll.multiply(s.crystalRoot.quaternion)).normalize()
      updateWorldClipPlanes(s.atomsGroup, s.crystalRoot, THREE)
    }
    // ★ reason 让对比页能"旋转只同步姿态、缩放才同步视景体"（见 _notifyViewChange）
    const reason = result.type === 'zoom' ? 'zoom'
      : result.type === 'pan' ? 'pan'
        : result.type === 'rotate' ? 'rotate' : 'view'
    this._notifyViewChange(reason)
  }

  // ==================== 鼠标交互 ====================

  _onMouseDown(e) {
    const s = this._state
    // 抑制按下之后的**浏览器默认动作**（原生拖拽、文字选择的起手）——拖拽时视野两侧的
    // 面板上有大量文字，不抑制的话拖动会顺带拉起一片选择高亮。
    // ★ 它管不到浏览器/扩展层面的**鼠标手势**（那是应用拦不到的），
    //   只能保证"应用自己这一侧不再产生额外动作"。
    e.preventDefault()
    s._mouseState = { isDown: true, button: e.button || 0, lastX: e.clientX, lastY: e.clientY, _startX: e.clientX, _startY: e.clientY }
  }

  _onMouseMove(e) {
    const s = this._state
    const ms = s._mouseState
    if (!ms || !ms.isDown || !s.camera) return

    const dx = e.clientX - ms.lastX
    const dy = e.clientY - ms.lastY
    ms.lastX = e.clientX; ms.lastY = e.clientY

    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return

    const MOUSE_ROTATE_SENSITIVITY = 0.005
    const MOUSE_PAN_SENSITIVITY = 0.02

    if (ms.button === 0 && s.crystalRoot) {
      const deltaTheta = dx * MOUSE_ROTATE_SENSITIVITY
      const deltaPhi = dy * MOUSE_ROTATE_SENSITIVITY
      // ★ 同触摸：用户开始拖拽 ⇒ 关掉自动旋转
      this._stopAutoRotate()
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(s.orbitQuat).normalize()
      const qH = new THREE.Quaternion().setFromAxisAngle(up, deltaTheta)
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(s.orbitQuat).normalize()
      const qV = new THREE.Quaternion().setFromAxisAngle(right, deltaPhi)
      s.crystalRoot.quaternion.copy(qH.multiply(qV).multiply(s.crystalRoot.quaternion)).normalize()
      s._rotationThetaDeg = normalizeDeg(s._rotationThetaDeg + THREE.MathUtils.radToDeg(deltaTheta))
      s._rotationPhiDeg = clampDeg(s._rotationPhiDeg + THREE.MathUtils.radToDeg(deltaPhi), 0, 180, s._rotationPhiDeg)
      updateWorldClipPlanes(s.atomsGroup, s.crystalRoot, THREE)
    } else if (ms.button === 2) {
      // 右键拖动：平移（dy 屏幕向下为正，场景应跟随鼠标 → panY 取正）
      const panX = dx * MOUSE_PAN_SENSITIVITY
      const panY = dy * MOUSE_PAN_SENSITIVITY
      const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(s.orbitQuat)
      const camUp = new THREE.Vector3(0, 1, 0).applyQuaternion(s.orbitQuat)
      s.panOffset.x += -camRight.x * panX + camUp.x * panY
      s.panOffset.y += -camRight.y * panX + camUp.y * panY
      s.panOffset.z += -camRight.z * panX + camUp.z * panY
      this._updateCameraPosition()
    }
    // ★ **旋转是唯一"不动相机"的画面变更路径**：它改的是 `crystalRoot.quaternion`，
    //   因此不经过 `_updateCameraPosition`，也就没人调 `invalidate()`。
    //   漏掉它的后果**不是**"画面不动"——1 Hz 兜底重绘会补上一帧——而是
    //   **每秒只更新一帧**，表现为"旋转一顿一顿"。那个兜底"保险"恰好把它
    //   掩盖成"卡"而不是"停"，所以从现象上很难联想到是"漏了一次 invalidate"。
    this.invalidate()
    // ★ 左键=旋转、右键=平移；reason 让对比页只同步姿态（绝不改缩放）
    this._notifyViewChange(ms.button === 2 ? 'pan' : 'rotate')
  }

  _onMouseUp(e) {
    const s = this._state
    const ms = s._mouseState
    if (!ms) return

    const dx = Math.abs(e.clientX - (ms._startX || e.clientX))
    const dy = Math.abs(e.clientY - (ms._startY || e.clientY))
    // ★ 抬起现在绑在 window 上（见 _bindEvents），所以"点一下看原子"这个动作要自己判定
    //   落点是否还在画布内：否则从画布上按下、在下方控制面板上松开也会去射线检测，
    //   在画布之外弹出原子信息卡。
    const r = s.canvas ? s.canvas.getBoundingClientRect() : null
    const inside = r && e.clientX >= r.left && e.clientX <= r.right
      && e.clientY >= r.top && e.clientY <= r.bottom

    /**
     * ★★ 2026-10-12（用户："对比模式点击原子，没触发原子信息弹窗，反而使得鼠标一动晶体就跟着旋转"）：
     *
     *   原先这两步的顺序是"**先射线检测、后复位拖拽状态**"，而检测会触发宿主的
     *   `atomTap` 回调 —— 宿主一抛异常（对比页那次调了宿主里并不存在的 `window.wx` ✗），
     *   后面那行 `ms.isDown = false` 就**永远执行不到** ⇒ 拖拽状态一直停在"按下" ⇒
     *   此后不按任何键、只要移动鼠标，画面就跟着转（用户描述的正是这个）✗。
     *
     *   修法两条，都写在这里：
     *     ① **先复位状态，再做可能抛异常的事**（状态复位不该依赖外部回调成功）；
     *     ② 触发外部回调包进 try/catch —— 宿主写坏了也不该把交互卡死。
     *   ★ 判据同第 13 轮那条：给"状态复位"和"外部回调"排顺序时，永远是"先复位、后回调"。
     */
    ms.isDown = false
    if (inside && dx < 5 && dy < 5 && ms.button === 0 && s.scene && s.camera) {
      try {
        this._hitTest({ x: e.clientX, y: e.clientY })
      } catch (err) {
        console.warn('[viewer-canvas] 原子点击回调抛错（不影响交互）：', err)
      }
    }
  }

  _onMouseWheel(e) {
    e.preventDefault()
    const s = this._state
    if (!s.camera) return

    const delta = e.deltaY
    const zoomFactor = delta > 0 ? 1.1 : 0.9

    if (s._frustumSize) {
      s._frustumSize *= zoomFactor
      if (s._frustumSize < 0.1) s._frustumSize = 0.1
      s.panOffset.x *= zoomFactor; s.panOffset.y *= zoomFactor; s.panOffset.z *= zoomFactor
      const aspect = s.canvas.width / (s.canvas.height || 1)
      s.camera.left = s._frustumSize * aspect / -2
      s.camera.right = s._frustumSize * aspect / 2
      s.camera.top = s._frustumSize / 2
      s.camera.bottom = s._frustumSize / -2
      s.camera.updateProjectionMatrix()
    }
    this._updateCameraPosition()
    // ★ 滚轮才是真正的"缩放"：只有这类事件该把 frustumSize 联动到另一侧
    this._notifyViewChange('zoom')
  }

  // ==================== 射线检测 ====================

  _hitTest(screenPos) {
    const s = this._state
    const canvas = s.canvas
    const rect = canvas.getBoundingClientRect()

    const raycaster = new THREE.Raycaster()
    const mouse = new THREE.Vector2()
    mouse.x = ((screenPos.x - rect.left) / rect.width) * 2 - 1
    mouse.y = -((screenPos.y - rect.top) / rect.height) * 2 + 1

    raycaster.setFromCamera(mouse, s.camera)

    const targets = []
    if (s.groups && s.groups.atoms && s.groups.atoms.visible) {
      s.groups.atoms.traverse(child => {
        if (child.isMesh && child._element) targets.push(child)
      })
    }
    if (s.groups && s.groups.polyhedra && s.groups.polyhedra.visible) {
      s.groups.polyhedra.traverse(child => {
        if (child.isMesh && child._element) targets.push(child)
      })
    }
    if (s.groups && s.groups.interstices) {
      for (const typeGroup of Object.values(s.groups.interstices)) {
        if (typeGroup && typeGroup.visible) {
          typeGroup.traverse(child => {
            if (child.isSprite && child._voidType) targets.push(child)
          })
        }
      }
    }
    if (s.groups && s.groups.latticePoints && s.groups.latticePoints.visible) {
      s.groups.latticePoints.traverse(child => {
        if (child.isMesh && child._element === '_latticePoint') targets.push(child)
      })
    }

    const intersects = raycaster.intersectObjects(targets)
    if (intersects.length > 0) {
      const obj = intersects[0].object
      const position = obj._position || null

      if (obj._element === '_latticePoint') {
        this._triggerEvent('latticePointTap', {
          position, latticeType: obj._latticeType || '',
          latticeTypeName: obj._latticeTypeName || ''
        })
      } else if (obj._element) {
        this._triggerEvent('atomTap', { element: obj._element, position })
      } else if (obj._voidType) {
        this._triggerEvent('voidTap', { type: obj._voidType, position: obj._position || null })
      }
    }
  }

  // ==================== 视角方法 ====================

  /**
   * 由 `(thetaDeg, phiDeg)` 构造晶体自身的旋转四元数：
   *   q = Ry(theta) · Rx(phi)
   * 与 setView/resetView 一样**只设 quaternion**，不另造一套矩阵。
   * ★ 用显式角度（而不是每帧从四元数反解）是有意的：自动旋转时 theta 要能
   *   连续累加，反解在 phi≈0/180 的万向锁附近会跳变。
   */
  _rotationQuaternion(thetaDeg, phiDeg) {
    const qY = new THREE.Quaternion().setFromAxisAngle(WORLD_Y_AXIS, THREE.MathUtils.degToRad(thetaDeg))
    const qX = new THREE.Quaternion().setFromAxisAngle(WORLD_X_AXIS, THREE.MathUtils.degToRad(phiDeg))
    return qY.multiply(qX)
  }

  /**
   * 自动旋转推进一帧（由 `invalidate()` 的 rAF 回调调用）。
   * ★ 用**时间差**推进，而不是"每帧固定角度"：帧率高低不会改变转速。
   *   页面从后台回来时 dt 可能很大，夹到 0.1s，避免画面突然跳半圈。
   * @returns {boolean} 这一帧是否真的转了
   */
  _advanceAutoRotate(now) {
    const s = this._state
    if (!s._autoRotate || !s.crystalRoot) return false
    if (!s._autoRotateLast) {
      s._autoRotateLast = now
      return false
    }
    const dt = Math.min(Math.max((now - s._autoRotateLast) / 1000, 0), 0.1)
    s._autoRotateLast = now
    if (dt <= 0) return false
    const delta = s._autoRotateSpeed * dt
    const q = new THREE.Quaternion().setFromAxisAngle(WORLD_Y_AXIS, THREE.MathUtils.degToRad(delta))
    s.crystalRoot.quaternion.copy(q.multiply(s.crystalRoot.quaternion)).normalize()
    s._rotationThetaDeg = normalizeDeg(s._rotationThetaDeg + delta)
    updateWorldClipPlanes(s.atomsGroup, s.crystalRoot, THREE)
    return true
  }

  /** 用户自己开始拖拽时调用：关掉自动旋转并清掉计时，避免"手动转它又自己转回去" */
  _stopAutoRotate() {
    const s = this._state
    if (!s._autoRotate) return
    s._autoRotate = false
    s._autoRotateLast = 0
  }

  /**
   * 自动旋转（turntable）开关。
   * @param {boolean} on
   * @param {number} [speedDegPerSec] 2~60 度/秒，缺省保持当前值（默认 12）
   * @param {{silent?:boolean}} [opts] silent=true 时不派发 viewstatechange
   *        （对比页逐侧动作要靠它避免被"联动"复制到另一侧）
   */
  setAutoRotate(on, speedDegPerSec, opts = {}) {
    const s = this._state
    if (speedDegPerSec != null) {
      s._autoRotateSpeed = clampDeg(speedDegPerSec, AUTO_ROTATE_MIN_SPEED, AUTO_ROTATE_MAX_SPEED, s._autoRotateSpeed)
    }
    const next = !!on
    const changed = s._autoRotate !== next
    s._autoRotate = next
    s._autoRotateLast = 0
    if (next) this.invalidate()
    // ★ 自动旋转属于"姿态"，联动时不能顺带改缩放
    if (changed && !(opts && opts.silent)) this._notifyViewChange('auto')
    return true
  }

  /**
   * 把晶体转到指定方位角/极角（**度**）。
   *   theta 0~360（水平绕一圈，自动归一），phi 0~180（从上到下倾斜，超界夹紧）
   * @param {{theta?:number, phi?:number}} angles
   * @param {{silent?:boolean}} [opts]
   */
  setRotation(angles = {}, opts = {}) {
    const s = this._state
    const theta = angles.theta != null ? normalizeDeg(angles.theta) : s._rotationThetaDeg
    const phi = angles.phi != null
      ? clampDeg(angles.phi, 0, 180, s._rotationPhiDeg)
      : s._rotationPhiDeg
    s._rotationThetaDeg = theta
    s._rotationPhiDeg = phi
    if (s.crystalRoot) {
      s.crystalRoot.quaternion.copy(this._rotationQuaternion(theta, phi))
      updateWorldClipPlanes(s.atomsGroup, s.crystalRoot, THREE)
    }
    this.invalidate()
    // ★ 任意角度旋转只改姿态，联动时绝不改缩放
    if (!(opts && opts.silent)) this._notifyViewChange('rotate')
    return true
  }

  _makeOrbitQuat(theta, phi) {
    const qY = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), theta)
    const qX = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), phi - Math.PI / 2)
    return qY.clone().multiply(qX)
  }

  _getDefaultPanOffset(radius) {
    const r = radius || DEFAULT_RADIUS
    return { x: 0, y: -r * DEFAULT_PAN_Y_FACTOR, z: 0 }
  }

  /**
   * 记下"**进入这块晶体时的原视角**"。
   *
   * ★★ 2026-10-12（用户："对比模式中，双击应该恢复到原本视角（图1），而不是现在的双击变小（图2）"）：
   *   进入时的视角是**按晶体拟合**出来的（`suggestedRadius` ⇒ radius≈19、frustumSize≈17），
   *   而 `resetView()` 原先回到的是**写死的** `DEFAULT_RADIUS = 35` 与 `× 1.2` 的 frustum ✗
   *   ⇒ 双击不是"回到原样"，而是**把模型缩小**（还改变了取景）。
   *   修法：拟合时把这一套记下来（原视角），复位时回到它。
   *   ★ 只记 `{ theta, phi, radius }`，**frustumSize 复位时按当前宽高比重算**：
   *     面板开合 / 布局切换都会改变画布宽高比，记死一个数会在那时错位
   *     （公式与拟合处同一份，见 VIEW_FIT_MARGIN）。
   */
  _captureHomeView(radius) {
    const s = this._state
    s._homeView = {
      theta: Math.PI / 4,
      phi: Math.atan(Math.sqrt(2)),
      radius: radius || DEFAULT_RADIUS
    }
  }

  /** 按当前画布宽高比重算并写入投影（拟合与复位共用同一式子） */
  _applyFrustumFor(radius) {
    const s = this._state
    if (!s.camera || !s.canvas) return
    const aspect = s.canvas.width / (s.canvas.height || 1)
    s._frustumSize = 2 * (radius || DEFAULT_RADIUS) * VIEW_FIT_MARGIN / Math.min(1, aspect)
    s.camera.left = s._frustumSize * aspect / -2
    s.camera.right = s._frustumSize * aspect / 2
    s.camera.top = s._frustumSize / 2
    s.camera.bottom = s._frustumSize / -2
    s.camera.updateProjectionMatrix()
  }

  _resetViewParams(theta, phi, radius) {
    const s = this._state
    s._theta = theta; s._phi = phi
    s.orbitQuat = this._makeOrbitQuat(theta, phi)
    s.radius = radius
    s.target = { x: 0, y: 0, z: 0 }
    s.panOffset = this._getDefaultPanOffset(radius)
  }

  resetView() {
    const s = this._state
    /**
     * ★★ 2026-10-12（用户："对比模式中，双击应该恢复到原本视角，而不是现在的双击变小"）：
     *   回到 `_homeView`（进入这块晶体时**拟合**出来的那一套视角），而不是写死的 DEFAULT_RADIUS。
     *   原先两行都写死（`DEFAULT_RADIUS` 与 `DEFAULT_RADIUS * 1.2`）⇒ 双击后模型反而变小 ✗。
     */
    const home = s._homeView || { theta: Math.PI / 4, phi: Math.atan(Math.sqrt(2)), radius: DEFAULT_RADIUS }
    this._resetViewParams(home.theta, home.phi, home.radius)
    // ★ frustum 用**当前**宽高比重算（面板开合 / 布局切换会改宽高比），与拟合同一式子
    this._applyFrustumFor(home.radius)
    if (s.crystalRoot) s.crystalRoot.quaternion.set(0, 0, 0, 1)
    // 复位也把"晶体自身旋转"归零，并停掉自动旋转（否则刚复位就又转走了）
    s._rotationThetaDeg = 0
    s._rotationPhiDeg = 0
    this._stopAutoRotate()
    /**
     * ★★ 2026-12-03（用户："裁剪后部分原子变成薄片，尤其切换/复位之后"）：
     *   裁剪平面是**世界空间**的，必须跟着 `crystalRoot` 的四元数走。
     *   这里把四元数复位成单位阵、却漏了刷新平面 ⇒ 平面仍停在"复位前那个旋转"
     *   的位姿上：原子已经转回去，平面没转回去。结果就是**切错位置** ——
     *   球心落到胞壁外侧的原子被整颗切掉、只留一个切面（薄片），
     *   而本该切到的原子又整颗露在胞外。
     *   凡是改 `crystalRoot.quaternion` 的地方都必须紧跟这一句
     *   （拖拽/手势那三处已有；这里是复位/换视角两条路径）。
     */
    updateWorldClipPlanes(s.atomsGroup, s.crystalRoot, THREE)
    this._updateCameraPosition()
    // ★ 双击复位是"整份视角"（姿态 + 缩放）：两侧要一起回到同一套
    this._notifyViewChange('reset')
  }

  setView(direction) {
    const s = this._state
    let theta, phi
    switch (direction) {
      case 'top': theta = 0; phi = 0.05; break
      case 'front': theta = 0; phi = Math.PI / 2; break
      case 'side': theta = Math.PI / 2; phi = Math.PI / 2; break
      case 'iso': default: theta = Math.PI / 4; phi = Math.atan(Math.sqrt(2)); break
    }
    this._resetViewParams(theta, phi, DEFAULT_RADIUS)
    if (s.crystalRoot) s.crystalRoot.quaternion.set(0, 0, 0, 1)
    // 预置视角把晶体自身旋转也归零；自动旋转可继续（若开着，从 0 开始转）
    s._rotationThetaDeg = 0
    s._rotationPhiDeg = 0
    // 同上：复位旋转后必须同步世界裁剪平面，否则裁剪与原子错位（薄片）
    updateWorldClipPlanes(s.atomsGroup, s.crystalRoot, THREE)
    this._updateCameraPosition()
    // ★ 预置视角是"整份视角"：对比页按 view 全量同步
    this._notifyViewChange('view')
  }

  getViewState() {
    const s = this._state
    if (!s.camera) return null
    return {
      theta: s._theta, phi: s._phi, radius: s.radius,
      panOffset: { x: s.panOffset.x, y: s.panOffset.y, z: s.panOffset.z },
      crystalQuat: s.crystalRoot
        ? { x: s.crystalRoot.quaternion.x, y: s.crystalRoot.quaternion.y, z: s.crystalRoot.quaternion.z, w: s.crystalRoot.quaternion.w }
        : { x: 0, y: 0, z: 0, w: 1 },
      /** 晶体自身旋转（度）：theta 水平绕一圈、phi 从上到下倾斜 */
      thetaDeg: +s._rotationThetaDeg.toFixed(2),
      phiDeg: +s._rotationPhiDeg.toFixed(2),
      autoRotate: !!s._autoRotate,
      autoRotateSpeed: s._autoRotateSpeed,
      frustumSize: s._frustumSize || null,
      target: { x: s.target.x, y: s.target.y, z: s.target.z }
    }
  }

  /**
   * 读取当前**属性状态**（只读快照）。
   *
   * ★ 为什么需要它：智能体侧的 facade 必须读视图的**真实**状态，而不是自己维护
   *   一份副本——因为页面上的图层控件也在改同一批属性，副本会漂移。
   *   `getViewState()` 给的是视角/相机状态，不含图层与外观，二者互补。
   *
   * 返回的是浅拷贝（atomVisibility 再拷一层），调用方改它不会影响视图。
   */
  getProps() {
    return {
      crystalId: this._crystalId,
      showAtoms: this._showAtoms,
      showWireframe: this._showWireframe,
      showInterstices: this._showInterstices,
      showOctahedral: this._showOctahedral,
      showTetrahedral: this._showTetrahedral,
      showSymmetry: this._showSymmetry,
      showBonds: this._showBonds,
      showAxes: this._showAxes,
      showAuxiliaryBody: this._showAuxiliaryBody,
      showAuxiliaryFace: this._showAuxiliaryFace,
      showAtomLabels: this._showAtomLabels,
      showHydrogenBonds: this._showHydrogenBonds,
      showLatticePoints: this._showLatticePoints,
      atomVisibility: Object.assign({}, this._atomVisibility),
      atomScale: this._atomScale,
      stickRadius: this._stickRadius,
      cellDisplayMode: this._cellDisplayMode,
      opacity: this._opacity,
    }
  }

  applyViewState(state) {
    const s = this._state
    if (!state || !s.camera) return false

    s._suppressViewEvent = true

    if (state.theta != null) s._theta = state.theta
    if (state.phi != null) s._phi = state.phi
    if (state.radius != null) s.radius = state.radius
    if (state.panOffset != null) s.panOffset = { x: state.panOffset.x, y: state.panOffset.y, z: state.panOffset.z }
    if (state.target != null) s.target = { x: state.target.x, y: state.target.y, z: state.target.z }
    // 晶体自身旋转（度）也随视角状态一起回设/联动；旧快照没有这两项时保持现状
    if (state.thetaDeg != null) s._rotationThetaDeg = normalizeDeg(state.thetaDeg)
    if (state.phiDeg != null) s._rotationPhiDeg = clampDeg(state.phiDeg, 0, 180, s._rotationPhiDeg)
    if (state.autoRotate != null) {
      // silent：这里本来就处于 _suppressViewEvent 的联动/回设上下文，不应再派发事件
      this.setAutoRotate(!!state.autoRotate, state.autoRotateSpeed, { silent: true })
    }

    if (state.theta != null && state.phi != null) {
      s.orbitQuat = this._makeOrbitQuat(state.theta, state.phi)
    }

    if (s.crystalRoot && state.crystalQuat) {
      s.crystalRoot.quaternion.set(state.crystalQuat.x, state.crystalQuat.y, state.crystalQuat.z, state.crystalQuat.w)
      updateWorldClipPlanes(s.atomsGroup, s.crystalRoot, THREE)
    }

    if (state.frustumSize != null && s._frustumSize !== undefined) {
      s._frustumSize = state.frustumSize
      const aspect = s.canvas.width / (s.canvas.height || 1)
      s.camera.left = s._frustumSize * aspect / -2
      s.camera.right = s._frustumSize * aspect / 2
      s.camera.top = s._frustumSize / 2
      s.camera.bottom = s._frustumSize / -2
      s.camera.updateProjectionMatrix()
    }

    this._updateCameraPosition()
    s._suppressViewEvent = false
    return true
  }

  /**
   * 派发视角变化。
   *
   * ★★ 2026-12-06（用户："对比模式两侧大小不一致，手动旋转后变糟"）：
   *   `reason` 是给对比页的**联动分流依据**：旋转/平移绝不能把缩放一起抄走，
   *   滚轮缩放才该抄 frustumSize，双击复位则要整份回设。
   *   原先这里不带来源，对比页只能"整份 applyViewState" ⇒ 旋转一次就把
   *   被操作侧的视景体抄给另一侧，另一侧的缩放被悄悄改写。
   *
   * @param {'rotate'|'pan'|'auto'|'zoom'|'view'|'reset'} [reason]
   */
  _notifyViewChange(reason) {
    const s = this._state
    if (s._suppressViewEvent) return
    const state = this.getViewState()
    if (!state) return
    state.reason = reason || 'view'
    this._triggerEvent('viewstatechange', state)
  }

  /** 调整尺寸 */
  resize() {
    // ResizeObserver handles this
  }

  // ==================== 事件发射 ====================

  _triggerEvent(name, detail = {}) {
    const handler = this._events[name]
    if (handler) handler({ detail })
    // 同时触发 DOM 自定义事件
    if (this._container) {
      this._container.dispatchEvent(new CustomEvent(name, { bubbles: true, detail }))
    }
  }

  // ==================== 销毁 ====================

  _destroy() {
    if (this._sweepId) { clearInterval(this._sweepId); this._sweepId = 0 }
    const s = this._state
    if (s.animFrameId) {
      cancelAnimationFrame(s.animFrameId)
      s.animFrameId = 0
    }
    this._clearCrystalGroup()
    if (s.scene) clearScene(s.scene, THREE)
    // ★ 环境贴图是 RenderTarget（占显存），必须显式释放。
    //   它与 renderer 同生命周期，但 dispose() 不会连带释放它。
    if (s.envRT) { s.envRT.dispose(); s.envRT = null }
    if (s.renderer) s.renderer.dispose()
    if (this._resizeObserver) this._resizeObserver.disconnect()
    // ★ window 上的监听必须显式摘掉：它们不随 canvas 元素一起消失，漏摘就会每进出
    //   一次 viewer 多留一份——旧实例还会继续响应鼠标移动（表现为"拖一下动了两个视图"）。
    if (this._onMouseMoveWin) window.removeEventListener('mousemove', this._onMouseMoveWin)
    if (this._onMouseUpWin) window.removeEventListener('mouseup', this._onMouseUpWin)
    if (this._onBlurWin) window.removeEventListener('blur', this._onBlurWin)
    this._onMouseMoveWin = this._onMouseUpWin = this._onBlurWin = null
    s.renderer = null; s.scene = null; s.camera = null; s.canvas = null
    s.groups = null; s.touchHandler = null
    console.log('[viewer-canvas] 资源已释放')
  }
}
