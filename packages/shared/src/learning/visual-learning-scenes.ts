export type VisualLearningSceneId =
  | 'quadratic'
  | 'kinematics'
  | 'linear-transform'
  | 'surface'
  | 'electromagnetic-field'
  | 'medical-anatomy'
  | 'circuit'
  | 'probability-distribution'
  | 'optics'
  // 参数化教学模型（ygeo 内核按 sceneId 现场生成，不预置 GLB 资产库）
  | 'mechanical-fit'
  | 'prism-geometry';

export type VisualLearningSceneKind = 'graph' | 'simulation' | 'three' | 'model';

/**
 * 场景类型的中文标签。
 *
 * ★ 为什么收口在 shared：总览页与作者台各写一套三元表达式时，
 *   新增 kind 必然漏一处（早期两处都把 model 显示成「2D」）。
 */
export function visualLearningSceneKindLabel(kind: VisualLearningSceneKind): string {
  return { graph: '2D', simulation: '动态', three: '3D', model: '模型' }[kind];
}
export type VisualLearningSubject = '数学' | '物理' | '医学';

export type VisualLearningSceneStep = {
  readonly title: string;
  readonly body: string;
  readonly observe: string;
  readonly checkpoint: string;
};

export type VisualLearningScene = {
  readonly id: VisualLearningSceneId;
  readonly subject: VisualLearningSubject;
  readonly label: string;
  readonly title: string;
  readonly description: string;
  readonly question: string;
  readonly output: string;
  readonly boundary: string;
  readonly fallback: string;
  readonly source: string;
  readonly accent: string;
  readonly tint: string;
  readonly kind: VisualLearningSceneKind;
  readonly steps: readonly VisualLearningSceneStep[];
  /**
   * kind === 'model' 时的 YGeo-Pipe 脚本。
   * ★ 脚本即真相源：同一 sceneId 必然生成同一模型（可复现、可 diff）。
   *   缺省时由 visual-learning-models.ts 按 sceneId 提供。
   */
  readonly modelScript?: string;
};

export type QuadraticParameters = {
  readonly a: number;
  readonly h: number;
  readonly k: number;
};

export type QuadraticPoint = {
  readonly x: number;
  readonly y: number;
};

export type QuadraticSummary = {
  readonly vertex: QuadraticPoint;
  readonly axis: string;
  readonly direction: '向上' | '向下';
  readonly stretch: '更窄' | '相同宽度' | '更宽';
};

export type KinematicsParameters = {
  readonly initialPosition: number;
  readonly initialVelocity: number;
  readonly acceleration: number;
  readonly duration: number;
  readonly samples: number;
};

export type KinematicsSample = {
  readonly t: number;
  readonly position: number;
  readonly velocity: number;
};

export type LinearTransformParameters = {
  readonly rotation: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly shear: number;
};

export type VisualPoint3 = {
  readonly x: number;
  readonly y: number;
  readonly z: number;
};

export type SurfaceParameters = {
  readonly curvature: number;
  readonly cross: number;
  readonly offset: number;
};

export type ElectromagneticParameters = {
  readonly current: number;
  readonly fieldScale: number;
};

export type MagneticFieldVector = VisualPoint3 & {
  readonly magnitude: number;
};

export type CircuitMode = 'series' | 'parallel';

export type CircuitParameters = {
  readonly mode: CircuitMode;
  readonly voltage: number;
  readonly resistance1: number;
  readonly resistance2: number;
};

export type CircuitSolution = {
  readonly equivalentResistance: number;
  readonly totalCurrent: number;
  readonly branchCurrents: readonly [number, number];
  readonly branchVoltages: readonly [number, number];
};

export type BinomialParameters = {
  readonly trials: number;
  readonly probability: number;
};

export type BinomialSummary = {
  readonly probabilities: readonly number[];
  readonly expectedValue: number;
  readonly variance: number;
  readonly mostLikely: number;
};

export type OpticsParameters = {
  readonly objectDistance: number;
  readonly focalLength: number;
  readonly objectHeight: number;
};

export type OpticsSolution = {
  readonly imageDistance: number;
  readonly magnification: number;
  readonly imageHeight: number;
  readonly kind: '实像' | '虚像' | '不成像';
  readonly orientation: '倒立' | '正立' | '无';
};

export const VISUAL_LEARNING_SCENES: readonly VisualLearningScene[] = [
  {
    id: 'mechanical-fit',
    subject: '物理',
    label: '孔与轴配合',
    title: '孔与轴：间隙从哪里来',
    description: '用一个带孔的支架和两根销轴，直接量出孔半径、轴半径与单边间隙。',
    question: '孔比轴大 0.5mm 时，单边间隙是多少？为什么不能只看直径差？',
    output: '孔半径、轴半径与单边间隙的对应关系',
    boundary: '几何间隙只是装配事实之一；配合是否合适还要看公差带、载荷与热膨胀。',
    fallback: '数值与结论始终以文字同步给出，不依赖三维模型渲染。',
    source: '机械制图 · 孔轴配合与间隙（几何口径）',
    accent: '#5b6f77',
    tint: '#eaeff1',
    kind: 'model',
    steps: [
      {
        title: '先量孔与轴的半径',
        body: '支架上有两个通孔，两根销轴各穿过一个。先读出孔半径与轴半径。',
        observe: '孔半径 10mm、轴半径 9.5mm',
        checkpoint: '能说出孔径与轴径的差值。',
      },
      {
        title: '把直径差换算成单边间隙',
        body: '直径差是 1mm，但间隙分布在圆周一整圈，所以单边间隙是直径差的一半。',
        observe: '单边间隙 0.5mm',
        checkpoint: '能解释为什么单边间隙不是直径差。',
      },
      {
        title: '用接触图确认它们没有穿入',
        body: '内核的接触图会给出每个零件对的关系：贴合、留缝还是穿入。',
        observe: '支架与销轴的关系',
        checkpoint: '能区分 CONTACT / NEAR_GAP / INTERSECTING 三种关系。',
      },
      {
        title: '回到边界：几何不等于配合',
        body: '间隙 0.5mm 只是一个几何事实。配合能不能用，还要看公差带、载荷和热膨胀。',
        observe: '本场景只回答「间隙是多少」',
        checkpoint: '能说出还有哪些因素不在本场景范围内。',
      },
    ],
  },
  {
    id: 'prism-geometry',
    subject: '数学',
    label: '正棱柱与外接圆',
    title: '正棱柱：外接圆半径决定边长',
    description: '把正六棱柱与它的外接圆环摆在一起，看外接圆半径如何决定每条边长。',
    question: '外接圆半径固定时，正六边形的边长是多少？换成正八边形呢？',
    output: '外接圆半径与正多边形边长的关系',
    boundary: '这里只讨论几何关系，不涉及加工与测量误差。',
    fallback: '边长与外接圆半径的数值始终以文字给出，不依赖三维模型渲染。',
    source: '平面几何 · 正多边形与外接圆',
    accent: '#2b6f77',
    tint: '#e7f2f1',
    kind: 'model',
    steps: [
      {
        title: '先认外接圆',
        body: '外接圆过正多边形的所有顶点。正棱柱的侧面边长就等于底面正多边形的边长。',
        observe: '外接圆半径 30mm',
        checkpoint: '能指出哪一圈是外接圆。',
      },
      {
        title: '把半径换算成边长',
        body: '正 n 边形的边长 = 2R·sin(π/n)。六边形时边长等于半径。',
        observe: '六边形边长与半径的关系',
        checkpoint: '能代入公式算出边长。',
      },
      {
        title: '换多边形再核对',
        body: '半径不变，把六边形换成八边形，边长会变短。用公式核对变化方向。',
        observe: '边数越多边长越短',
        checkpoint: '能说明边数与边长的变化方向。',
      },
      {
        title: '用模型尺寸验证公式',
        body: '读出模型里棱柱的包围盒尺寸，代入 2R·sin(π/n) 核对边长是否一致。',
        observe: '模型尺寸与公式结果',
        checkpoint: '能用模型数据独立验证一次公式。',
      },
    ],
  },
  {
    id: 'quadratic',
    subject: '数学',
    label: '函数图像',
    title: '二次函数：参数如何改变图像',
    description: '直接拖动 a、h、k，把开口、顶点和对称轴的变化与公式一一对应。',
    question: '哪个参数只改变左右位置，哪个参数只改变上下位置？',
    output: '三条参数结论与一张顶点式对照图',
    boundary: '图像帮助形成直觉，最终结论仍要用配方和代数等式核对。',
    fallback: '函数图像与参数结论始终以文字和表格同步呈现，不依赖动画。',
    source: 'OpenStax College Algebra 2e · 二次函数与顶点式',
    accent: '#2b6f77',
    tint: '#e7f2f1',
    kind: 'graph',
    steps: [
      {
        title: '先看图像怎么移动',
        body: '改变一个参数，其他两个保持不动。先描述顶点、开口和宽窄，再解释符号。',
        observe: '顶点坐标、开口方向和图像宽窄',
        checkpoint: '能指出本次只改动了哪一个参数。',
      },
      {
        title: '把参数与结构对应起来',
        body: '顶点式 y = a(x - h)² + k 把伸缩与平移拆开。a 管方向和宽窄，h 管左右，k 管上下。',
        observe: 'a 的符号、h 的符号与顶点坐标的对应',
        checkpoint: '能从公式直接写出顶点，而不依赖图像猜测。',
      },
      {
        title: '只改一个变量再核对',
        body: '固定两个参数，只滑动第三个。记录图像变化，再用公式验证变化是否与记录一致。',
        observe: '每次只变一个参数后的图像差异',
        checkpoint: '能用一个参数变化解释整张图像的移动。',
      },
      {
        title: '用代数完成验证',
        body: '从一般式配方可以得到顶点式。图像是验证工具，配方过程才说明为什么顶点会出现在那里。',
        observe: '配后方括号内外常数与顶点坐标的关系',
        checkpoint: '能写出配方步骤，并标出两个不能省略的等价变形。',
      },
    ],
  },
  {
    id: 'kinematics',
    subject: '物理',
    label: '运动与图像',
    title: '运动学：位置、速度与加速度',
    description: '让物体运动，同时观察位置、速度和时间的关系，不再把三条公式分开背。',
    question: '速度在增加，但加速度为什么可以是恒定的？',
    output: '一组运动数据、位置曲线和速度曲线',
    boundary: '模型只描述匀加速直线运动，不把教学图像当作真实道路测量结果。',
    fallback: '运动过程同时提供数据表和两条曲线，暂停动画也能读取当前状态。',
    source: 'OpenStax College Physics 2e · 匀加速直线运动',
    accent: '#9b5d32',
    tint: '#f5ece5',
    kind: 'simulation',
    steps: [
      {
        title: '先观察物体怎样运动',
        body: '从静止开始加速时，相同时间间隔内的位置变化越来越大。先描述现象，不急着套公式。',
        observe: '小车位置变化与时间刻度',
        checkpoint: '能区分“位置变大”和“速度变大”。',
      },
      {
        title: '从位置变化读出速度',
        body: '速度描述位置随时间变化的快慢。速度曲线上升，表示每个单位时间增加的速度更多。',
        observe: '位置曲线的斜率与速度曲线的高度',
        checkpoint: '能说明速度曲线在某一时刻的读数含义。',
      },
      {
        title: '把速度变化写成加速度',
        body: '加速度是速度随时间的变化率。速度持续增加时，只要增加得同样快，加速度就保持不变。',
        observe: '速度曲线斜率与加速度数值',
        checkpoint: '能区分速度大小、速度变化量与加速度。',
      },
      {
        title: '用数据核对模型',
        body: '读取同一时刻的位置、速度和加速度，代入公式检查结果是否一致。',
        observe: '时间、位置、速度三项数据是否同步',
        checkpoint: '能用一组数据说明公式与图像没有互相矛盾。',
      },
    ],
  },
  {
    id: 'linear-transform',
    subject: '数学',
    label: '空间几何',
    title: '线性变换：网格怎样被拉伸和旋转',
    description: '在三维空间里观察坐标网格、基向量和平面如何被同一组矩阵参数改变。',
    question: '为什么线性变换始终保持原点不动？',
    output: '一张原网格与变换后网格的对照记录',
    boundary: '模型只演示线性变换，不包含平移，也不替代一般仿射变换的完整讨论。',
    fallback: 'WebGL 不可用时显示三维坐标轴与变换后基向量的二维投影。',
    source: 'OpenStax College Algebra 2e · 线性变换与矩阵',
    accent: '#4c5f93',
    tint: '#eceef7',
    kind: 'three',
    steps: [
      {
        title: '建立空间坐标感',
        body: '先转动视角，辨认三条坐标轴、原点和一个单位网格。三维图像需要主动选择观察方向。',
        observe: 'x、y、z 三条轴和原点',
        checkpoint: '能从不同视角指出三个基向量各自的长度。',
      },
      {
        title: '只做伸缩',
        body: '把伸缩参数设为不相等的值，观察网格沿不同方向被拉开。基向量仍然从原点出发。',
        observe: '两条轴上的单位长度变化',
        checkpoint: '能说明伸缩后哪些方向改变，哪些关系保持不变。',
      },
      {
        title: '加入旋转与斜切',
        body: '旋转改变方向，斜切让一条轴沿另一条轴倾斜。组合后仍保持原点和直线为直线。',
        observe: '坐标轴夹角、网格平行性和原点位置',
        checkpoint: '能举出至少一个保持不变的几何性质。',
      },
      {
        title: '从图像回到矩阵',
        body: '把变换后的两个基向量写回矩阵，用同一点的原坐标与变换后坐标核对。',
        observe: '两个基向量与变换矩阵列向量的对应',
        checkpoint: '能说明矩阵每一列为什么代表一个基向量的去向。',
      },
    ],
  },
  {
    id: 'surface',
    subject: '数学',
    label: '空间曲面',
    title: '空间曲面：偏导与切平面',
    description: '改变曲率、交叉项和高度，观察三维曲面与局部切平面的关系。',
    question: '为什么偏导只描述沿一个坐标轴的局部变化？',
    output: '一张曲面、两条切线和一个切平面的对照记录',
    boundary: '切平面由局部线性化得到，只在一个兴趣点附近近似曲面。',
    fallback: 'WebGL 不可用时显示等高线、曲面公式和切平面斜率表。',
    source: 'OpenStax Calculus Volume 3 · 偏导数与切平面',
    accent: '#705084',
    tint: '#f1ebf5',
    kind: 'three',
    steps: [
      {
        title: '先看曲面怎样起伏',
        body: '从不同方向观察马鞍形曲面，分清两个方向的弯曲方向并不相同。',
        observe: '曲面在 x 方向与 y 方向的起伏',
        checkpoint: '能指出曲面最高、最低和鞍点附近的区域。',
      },
      {
        title: '固定一个变量读切线',
        body: '固定 y，只沿 x 方向穿过兴趣点；固定 x，只沿 y 方向穿过。两条切线分别对应两个偏导。',
        observe: '两条切线与各自坐标轴方向',
        checkpoint: '能区分 fx 与 fy 各自描述了哪个方向的变化。',
      },
      {
        title: '由两条切线确定切平面',
        body: '两条切线张成一个平面。切平面保留兴趣点附近的一阶变化，但会忽略更高阶弯曲。',
        observe: '切平面与曲面在兴趣点附近的贴合程度',
        checkpoint: '能说明切平面为什么不能代表整张曲面。',
      },
      {
        title: '把画面翻译成线性近似',
        body: '用 z = z0 + fx(x-x0) + fy(y-y0) 写出局部近似，并回到图像核对。',
        observe: '公式中的 fx、fy 与两条切线斜率',
        checkpoint: '能写出一个兴趣点的切平面表达式。',
      },
    ],
  },
  {
    id: 'electromagnetic-field',
    subject: '物理',
    label: '电磁场',
    title: '直导线磁场：电流、方向与右手定则',
    description: '改变电流和观察位置，观察环形磁感线如何随电流方向反转。',
    question: '为什么磁场方向与电流方向垂直，却围绕导线闭合？',
    output: '一组电流方向、磁感线方向与右手定则记录',
    boundary: '模型是无限长直导线的理想化磁场，不用于真实设备安全距离计算。',
    fallback: 'WebGL 不可用时显示俯视磁感线、电流方向和右手定则文字说明。',
    source: 'OpenStax College Physics 2e · 直导线磁场',
    accent: '#3d6f95',
    tint: '#e8f0f6',
    kind: 'three',
    steps: [
      {
        title: '先看电流旁发生了什么',
        body: '电流沿导线方向流动，磁场在导线周围形成闭合圆环，而不是沿导线方向延伸。',
        observe: '导线方向与环形磁感线',
        checkpoint: '能区分电流方向和磁场方向。',
      },
      {
        title: '用右手定则判断方向',
        body: '右手拇指指向电流方向，四指弯曲方向表示磁感线方向。反转电流时，磁感线方向一起反转。',
        observe: '拇指、四指与箭头方向是否一致',
        checkpoint: '能根据电流方向说出任意一侧的磁场方向。',
      },
      {
        title: '比较不同位置的磁场',
        body: '同一条磁感线上方向连续变化。靠近导线的位置磁场更强，远离导线时变弱。',
        observe: '箭头长度和环形半径',
        checkpoint: '能说明磁场大小为什么会随距离改变。',
      },
      {
        title: '改变电流再做一次判断',
        body: '只改变电流大小，磁感线方向不变但长度改变；只反转电流，方向整体反转。',
        observe: '电流符号、箭头方向和箭头长度',
        checkpoint: '能分别说明“改变大小”和“改变方向”的结果。',
      },
    ],
  },
  {
    id: 'medical-anatomy',
    subject: '医学',
    label: '三维图鉴',
    title: '人体三维图鉴：骨骼、器官与方位',
    description: '旋转、隔离和切换解剖层，建立器官相邻关系与体表方位的空间理解。',
    question: '为什么同一器官的位置需要同时用体表方位和相邻结构描述？',
    output: '一张带标签的解剖层对照与方位记录',
    boundary: '模型为教学简化，不用于诊断、影像判读、穿刺或真实解剖操作。',
    fallback: 'WebGL 不可用时显示带标签的前视解剖示意图和层级列表。',
    source: 'OpenStax Anatomy and Physiology 2e · MedlinePlus',
    accent: '#8b4c4c',
    tint: '#f4eaea',
    kind: 'three',
    steps: [
      {
        title: '先建立三维方位',
        body: '旋转人体模型，区分左右、前后、上下和深浅。病例里的方位词默认描述病例本人。',
        observe: '前、后、左、右与靠近体表或深层',
        checkpoint: '能从后视图指出病例的左侧。',
      },
      {
        title: '逐层查看骨骼与器官',
        body: '先只显示骨骼，再打开器官层。观察胸腔、腹腔和盆腔中哪些结构相邻或被保护。',
        observe: '骨骼支架与器官所在体腔',
        checkpoint: '能说出一个器官及其相邻的保护结构。',
      },
      {
        title: '隔离一个结构看关系',
        body: '只保留一个器官和其周围结构，减少视觉干扰，再恢复完整图层。',
        observe: '选中结构的上下、左右和前后关系',
        checkpoint: '能用两个相邻结构描述目标器官的位置。',
      },
      {
        title: '把空间关系写进病例',
        body: '用体表方位、所在腔隙和相邻结构三项共同描述位置，避免只写一个模糊方向。',
        observe: '标签、体腔和相邻结构是否能互相核对',
        checkpoint: '能写出不含诊断结论的规范位置描述。',
      },
    ],
  },
  {
    id: 'circuit',
    subject: '物理',
    label: '电路实验',
    title: '串并联电路：电压、电流与电阻',
    description: '切换串联与并联，改变电压和电阻，观察总电阻、电流分配和元件电压。',
    question: '为什么并联增加支路后会降低总电阻？',
    output: '一组串并联电路计算与电流分配记录',
    boundary: '采用理想电源与理想导线模型，不包含内阻、温升和真实元件误差。',
    fallback: '电路图、公式和数据表始终同步显示，不依赖动画。',
    source: 'OpenStax College Physics 2e · 串并联电路',
    accent: '#356d52',
    tint: '#e9f3ed',
    kind: 'simulation',
    steps: [
      {
        title: '先看电流怎样走',
        body: '串联只有一条主路径，并联在节点处分流。先用箭头判断电流路径，再写公式。',
        observe: '主路电流和支路电流',
        checkpoint: '能指出串并联中电流在哪一点分叉或汇合。',
      },
      {
        title: '比较总电阻',
        body: '串联总电阻直接相加；并联倒数相加，因此新增支路会提供更多通路。',
        observe: '等效电阻随连接方式的变化',
        checkpoint: '能解释并联后总电阻为什么小于任一支路电阻。',
      },
      {
        title: '读每个元件的电压',
        body: '串联电流相同、电压分配；并联电压相同、电流分配。观察数据与电路图是否一致。',
        observe: 'R1 与 R2 的电压和电流',
        checkpoint: '能根据连接方式判断哪一个物理量相同。',
      },
      {
        title: '改变一个参数再核对',
        body: '只改变一个电阻，记录总电阻、总电流和另一支路的变化，再用公式验证。',
        observe: '单参数变化对整体电路的影响',
        checkpoint: '能说明变化是通过哪条公式传播到整体电路。',
      },
    ],
  },
  {
    id: 'probability-distribution',
    subject: '数学',
    label: '概率分布',
    title: '二项分布：试验次数如何改变分布',
    description: '改变试验次数和单次成功概率，观察概率柱、期望和方差如何一起变化。',
    question: '为什么随机变量每次只取整数值，但期望可以是小数？',
    output: '一张概率分布图与均值、方差对照记录',
    boundary: '模型要求每次试验相互独立且成功概率相同，不适用于不独立事件。',
    fallback: '概率表、期望和方差始终以文字同步显示。',
    source: 'OpenStax Statistics · Binomial Distribution',
    accent: '#8a5d2f',
    tint: '#f6efe6',
    kind: 'graph',
    steps: [
      {
        title: '先读离散概率柱',
        body: '二项随机变量只能取 0 到 n 的整数。先观察峰值位置，再计算概率。',
        observe: '峰值对应的成功次数与尾部概率',
        checkpoint: '能说明概率柱高度总和为什么等于 1。',
      },
      {
        title: '改变成功概率',
        body: '固定试验次数，只改变 p。峰值会随之移动，分布可能由偏斜接近对称。',
        observe: 'p 变化后峰值和左右尾部',
        checkpoint: '能描述偏斜方向与 p 的关系。',
      },
      {
        title: '用期望定位中心',
        body: '期望 np 是长期平均，不一定等于某个可取得的整数结果。',
        observe: '期望线与最高概率柱的位置',
        checkpoint: '能区分“最可能取值”和“期望”。',
      },
      {
        title: '比较方差与波动',
        body: '方差 np(1-p) 描述分布宽度。固定 p 时增加 n，中心移动，波动也随之改变。',
        observe: '分布宽度和标准差',
        checkpoint: '能解释 n 与 p 分别怎样影响方差。',
      },
    ],
  },
  {
    id: 'optics',
    subject: '物理',
    label: '透镜成像',
    title: '凸透镜成像：物距如何改变像',
    description: '改变物距、焦距和物高，观察像距、放大率和实像或虚像的变化。',
    question: '为什么物体位于焦点以内时，凸透镜会形成虚像？',
    output: '一张光线图与透镜公式核对记录',
    boundary: '采用近轴薄透镜模型，不处理像差、镜片厚度和真实光路误差。',
    fallback: '成像公式、数值表和关键光线示意始终同步呈现。',
    source: 'OpenStax College Physics 2e · Thin Lenses',
    accent: '#9a5a39',
    tint: '#f6ece7',
    kind: 'graph',
    steps: [
      {
        title: '先找焦点与光心',
        body: '光线穿过光心不偏折，平行主光轴的光线经透镜后通过焦点。先建立三条关键光线。',
        observe: '焦点、光心与主光轴',
        checkpoint: '能画出至少两条决定像位置的关键光线。',
      },
      {
        title: '改变物距观察像距',
        body: '物体从远处靠近焦点时，像的位置和大小持续改变。不要只看像在左还是在右。',
        observe: '物距、像距和像高',
        checkpoint: '能读出某一物距对应的像距数值。',
      },
      {
        title: '跨越焦点检查边界',
        body: '物距大于焦距时形成实像；物距小于焦距时，出射光线发散，反向延长形成虚像。',
        observe: '实线与反向延长线',
        checkpoint: '能解释虚像为什么不能直接投在光屏上。',
      },
      {
        title: '用薄透镜公式核对',
        body: '使用 1/f = 1/do + 1/di 和放大率 m = -di/do 验证图中的位置和方向。',
        observe: '公式结果与光线图是否一致',
        checkpoint: '能正确解释像距正负号和像的倒立或正立。',
      },
    ],
  },
] as const;

export function getVisualLearningScene(
  id: VisualLearningSceneId,
): VisualLearningScene {
  return VISUAL_LEARNING_SCENES.find((scene) => scene.id === id) || VISUAL_LEARNING_SCENES[0];
}

export function visualLearningSubjectForKey(subjectKey: string): VisualLearningSubject | null {
  if (subjectKey === 'math') return '数学';
  if (subjectKey === 'physics') return '物理';
  if (subjectKey === 'medicine') return '医学';
  return null;
}

export function visualLearningSceneForCourse(
  subjectKey: string,
  courseName: string,
): VisualLearningSceneId | null {
  const subject = visualLearningSubjectForKey(subjectKey);
  if (!subject) return null;
  if (subject === '医学') return 'medical-anatomy';
  if (subject === '物理') {
    if (/磁|电场|电荷|电磁/.test(courseName)) return 'electromagnetic-field';
    if (/电路|电流|电阻/.test(courseName)) return 'circuit';
    if (/光|透镜|折射|反射|成像/.test(courseName)) return 'optics';
    if (/运动|速度|加速度|力与/.test(courseName)) return 'kinematics';
    return null;
  }
  if (/概率|随机变量|分布|统计/.test(courseName)) return 'probability-distribution';
  if (/二次函数|函数：参数/.test(courseName)) return 'quadratic';
  if (/向量|矩阵|线性/.test(courseName)) return 'linear-transform';
  if (/曲面|偏导|空间几何/.test(courseName)) return 'surface';
  return null;
}

export function quadraticValue(parameters: QuadraticParameters, x: number): number {
  return parameters.a * (x - parameters.h) ** 2 + parameters.k;
}

export function sampleQuadratic(
  parameters: QuadraticParameters,
  xs: readonly number[],
): QuadraticPoint[] {
  return xs.map((x) => ({ x, y: quadraticValue(parameters, x) }));
}

export function describeQuadratic(parameters: QuadraticParameters): QuadraticSummary {
  const size = Math.abs(parameters.a);
  return {
    vertex: { x: parameters.h, y: parameters.k },
    axis: `x = ${parameters.h}`,
    direction: parameters.a >= 0 ? '向上' : '向下',
    stretch: size > 1 ? '更窄' : size < 1 ? '更宽' : '相同宽度',
  };
}

export function sampleKinematics(parameters: KinematicsParameters): KinematicsSample[] {
  const count = Math.max(2, Math.round(parameters.samples));
  return Array.from({ length: count }, (_, index) => {
    const t = parameters.duration * index / (count - 1);
    return {
      t,
      position: parameters.initialPosition
        + parameters.initialVelocity * t
        + 0.5 * parameters.acceleration * t ** 2,
      velocity: parameters.initialVelocity + parameters.acceleration * t,
    };
  });
}

export function transformLinearPoint(
  parameters: LinearTransformParameters,
  point: VisualPoint3,
): VisualPoint3 {
  const shearedX = point.x + parameters.shear * point.y;
  const scaledX = shearedX * parameters.scaleX;
  const scaledY = point.y * parameters.scaleY;
  const cos = Math.cos(parameters.rotation);
  const sin = Math.sin(parameters.rotation);
  return {
    x: scaledX * cos - scaledY * sin,
    y: scaledX * sin + scaledY * cos,
    z: point.z,
  };
}

export function surfaceHeight(parameters: SurfaceParameters, point: { x: number; y: number }): number {
  return parameters.curvature * (point.x ** 2 - point.y ** 2)
    + parameters.cross * point.x * point.y
    + parameters.offset;
}

export function magneticFieldAt(
  parameters: ElectromagneticParameters,
  point: VisualPoint3,
): MagneticFieldVector {
  const radiusSquared = point.x ** 2 + point.y ** 2;
  if (radiusSquared < 0.0001) {
    return { x: 0, y: 0, z: 0, magnitude: 0 };
  }
  const scale = parameters.current * parameters.fieldScale / radiusSquared;
  const x = -point.y * scale;
  const y = point.x * scale;
  return {
    x,
    y,
    z: 0,
    magnitude: Math.hypot(x, y),
  };
}

export function solveCircuit(parameters: CircuitParameters): CircuitSolution {
  const r1 = Math.max(0.1, parameters.resistance1);
  const r2 = Math.max(0.1, parameters.resistance2);
  if (parameters.mode === 'series') {
    const equivalentResistance = r1 + r2;
    const totalCurrent = parameters.voltage / equivalentResistance;
    return {
      equivalentResistance,
      totalCurrent,
      branchCurrents: [totalCurrent, totalCurrent],
      branchVoltages: [totalCurrent * r1, totalCurrent * r2],
    };
  }
  const equivalentResistance = 1 / (1 / r1 + 1 / r2);
  const totalCurrent = parameters.voltage / equivalentResistance;
  return {
    equivalentResistance,
    totalCurrent,
    branchCurrents: [parameters.voltage / r1, parameters.voltage / r2],
    branchVoltages: [parameters.voltage, parameters.voltage],
  };
}

function combination(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  const count = Math.min(k, n - k);
  let value = 1;
  for (let index = 1; index <= count; index += 1) {
    value = value * (n - count + index) / index;
  }
  return value;
}

export function binomialDistribution(parameters: BinomialParameters): BinomialSummary {
  const trials = Math.max(1, Math.min(30, Math.round(parameters.trials)));
  const probability = Math.max(0.01, Math.min(0.99, parameters.probability));
  const probabilities = Array.from({ length: trials + 1 }, (_, success) =>
    combination(trials, success)
      * probability ** success
      * (1 - probability) ** (trials - success),
  );
  const maxProbability = Math.max(...probabilities);
  return {
    probabilities,
    expectedValue: trials * probability,
    variance: trials * probability * (1 - probability),
    mostLikely: probabilities.findIndex((value) => value === maxProbability),
  };
}

export function solveThinLens(parameters: OpticsParameters): OpticsSolution {
  const focalLength = Math.max(0.1, parameters.focalLength);
  const objectDistance = Math.max(0.1, parameters.objectDistance);
  const denominator = objectDistance - focalLength;
  if (Math.abs(denominator) < 0.0001) {
    return {
      imageDistance: Number.POSITIVE_INFINITY,
      magnification: Number.POSITIVE_INFINITY,
      imageHeight: Number.POSITIVE_INFINITY,
      kind: '不成像',
      orientation: '无',
    };
  }
  const imageDistance = focalLength * objectDistance / denominator;
  const magnification = -imageDistance / objectDistance;
  return {
    imageDistance,
    magnification,
    imageHeight: parameters.objectHeight * magnification,
    kind: imageDistance > 0 ? '实像' : '虚像',
    orientation: magnification < 0 ? '倒立' : '正立',
  };
}
