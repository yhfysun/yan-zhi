// ygeo · 语言参考（按主题查，避免整份文档挤占上下文）。
//
// 硬约束 3：参考里**不出现任何面/顶点编号**，只用语义选择器。

export const YGEO_SPEC_TOPICS = [
  'basics',
  'primitives',
  'transforms',
  'features',
  'selectors',
  'queries',
  'constraints',
  'exports',
] as const;

export type YGeoSpecTopic = typeof YGEO_SPEC_TOPICS[number];

export interface YGeoSpecEntry {
  topic: YGeoSpecTopic;
  summary: string;
}

export function specIndex(): YGeoSpecEntry[] {
  return [
    { topic: 'basics', summary: '管道语法、单位、部件命名' },
    { topic: 'primitives', summary: '基元与轮廓：box/cyl/sphere/cone/torus/prism/pipe/extrude/revolve/thread' },
    { topic: 'transforms', summary: '变换与阵列：translate/rotate/scale/mirror/pattern_*/on/align/place_at' },
    { topic: 'features', summary: '参数化特征：hole/bevel/chamfer/fillet/shell/mat' },
    { topic: 'selectors', summary: '语义选择器：top/bottom/sides/vertical/top_rim/bottom_rim/outer_rim 等' },
    { topic: 'queries', summary: '几何事实查询：section/clearance/contact' },
    { topic: 'constraints', summary: '约束声明与严格模式' },
    { topic: 'exports', summary: '产物请求：out([...])' },
  ];
}

const SPEC: Record<YGeoSpecTopic, string> = {
  basics: [
    '## 语法',
    'name = 形状 | 操作 | 操作 ...      # 一条语句定义一个部件',
    'units("mm")                       # 声明长度单位（mm/cm/m/in/ft）',
    '# 井号或 // 到行尾是注释',
    '',
    '管道从左到右执行，每个操作拿到上一个操作的结果。',
    '参数可以是数字、字符串、元组 (a,b,c)、数组 [..]、嵌套调用、选择器或已定义的部件名。',
    '命名参数写作 name=值，位置参数在前。',
    '',
    '坐标系：x 向右、y 向后、z 向上。基元默认以原点为中心。',
  ].join('\n'),

  primitives: [
    '## 基元',
    'box(w, d, h)                     长方体',
    'cyl(r, h, segs=32)               圆柱（轴线沿 z）',
    'sphere(r, segs=24)               球',
    'cone(r, h, segs=32)              圆锥（底面在 -h/2，顶点在 +h/2）',
    'torus(R, r, segs=32)             圆环（管半径必须小于主半径）',
    'prism(n, r, h)                   正 n 边形棱柱（r 为外接圆半径）',
    'pipe(rOuter, rInner, h, segs=32) 空心管',
    'extrude(profile, depth)          把 XY 轮廓沿 +z 挤出',
    'revolve(profile, segs=32)        把 (r,z) 轮廓绕 z 轴旋转（r 不能为负）',
    'thread(pitch, turns, rMajor, rMinor, segs=24, duty=0.5)  螺纹牙体',
    '',
    '## 轮廓（供 extrude / revolve 用）',
    'circle(r, segs=32)  rect(w, d)  ngon(n, r)',
  ].join('\n'),

  transforms: [
    '## 变换与阵列',
    'translate((x, y, z))',
    'rotate(x|y|z, 角度)   或   rotate((ax,ay,az), 角度)   # 绕过原点的轴',
    'scale(s)   或   scale((sx, sy, sz))   # 含负分量即镜像，自动保持外法线',
    'mirror(x|y|z)',
    'pattern_linear(x|y|z, count, spacing)',
    'pattern_radial(x|y|z, count, total=360)',
    'on(base部件名, gap=0)              # 叠放到另一部件顶面',
    'align(x|y|z, min|center|max, value)',
    'place_at([(x,y,z), ...])           # 复制到多个位置',
  ].join('\n'),

  features: [
    '## 参数化特征（解析构造，不做通用布尔）',
    'hole(radius, at=[(x,y,z), ...], depth=, selector=, segs=24)',
    'hole(cyl(r, h), at=[...])         # 用圆柱当刀具：半径取刀具半径，深度取刀具高度',
    '  · depth 缺省或 ≥ 厚度 = 通孔（同时改写出口面）',
    '  · 孔必须完全落在面内且互不相交，否则报错',
    'bevel(selector, width, segments=1)   # segments=1 即倒角',
    'chamfer(selector, width)',
    'fillet(selector, width, segments=4)',
    'shell(thickness, open=selector)      # open 缺省 = 封闭空腔',
    'mat("名称", color=(r,g,b), metallic=, roughness=)',
    '',
    '内核不做通用 CSG 布尔与 B-Rep/STEP；需要「任意两实体求交」时本语言不提供。',
  ].join('\n'),

  selectors: [
    '## 语义选择器（脚本里不出现面或顶点编号）',
    '面选择器：top  bottom  sides',
    '  top / bottom 只取最外层那一组 +z / -z 面（台阶零件不会把每一级都选中）',
    '边选择器：vertical  top_rim  bottom_rim  outer_rim',
    '  top_rim / bottom_rim = 该面组的全部边界边（外轮廓 + 孔口）',
    '  outer_rim           = 该面组里面积最大的边界环（只有外轮廓，不含孔口）',
    '带参选择器：',
    '  faces_by_normal((nx,ny,nz), tolerance=1)',
    '  edges_by_angle(minDeg, max=180)',
    '  within_box((x0,y0,z0), (x1,y1,z1))',
  ].join('\n'),

  queries: [
    '## 几何事实查询（结果进 observations，不改模型）',
    'section(部件名, z)          # z 平面截面：环数与净面积',
    'clearance(部件A, 部件B)     # 两零件表面最小距离（采样估计）',
    'contact()                   # 全部零件两两的接触图：INTERSECTING / CONTACT / NEAR_GAP / DISJOINT',
  ].join('\n'),

  constraints: [
    '## 约束',
    'constraint("minWallThickness", 值, parts=["a"])',
    'constraint("minClearance", 值, parts=["a","b"])',
    'constraint("requireWatertight", parts=["a"])',
    'constraint("maxBoundingBox", (x,y,z), parts=["a"])',
    '',
    '严格模式下违反任一约束会拒绝整条脚本，不产出半成品。',
  ].join('\n'),

  exports: [
    '## 产物请求',
    'out(["glb", "svg", "obj", "stl"])',
    '',
    '产物由工具层落盘；内核只记录请求。',
    '所有产物都带 geometryOnly 标记：只表达几何事实，不含公差、工艺与结构复核。',
  ].join('\n'),
};

/** 按主题取语言参考；不给主题时返回全部（按索引顺序拼接） */
export function specText(topic?: YGeoSpecTopic): string {
  if (topic) {
    const text = SPEC[topic];
    if (!text) {
      throw new Error(`未知主题 "${topic}"（可选：${YGEO_SPEC_TOPICS.join(' / ')}）`);
    }
    return text;
  }
  return YGEO_SPEC_TOPICS.map((t) => SPEC[t]).join('\n\n');
}
