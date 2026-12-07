export type VisualLearningSceneId =
  | 'quadratic'
  | 'kinematics'
  | 'linear-transform'
  | 'surface'
  | 'electromagnetic-field'
  | 'medical-anatomy';

export type VisualLearningSceneKind = 'graph' | 'simulation' | 'three';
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

export const VISUAL_LEARNING_SCENES: readonly VisualLearningScene[] = [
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
    if (/运动|速度|加速度|力与/.test(courseName)) return 'kinematics';
    return null;
  }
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
