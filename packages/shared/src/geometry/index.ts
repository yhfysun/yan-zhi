// ygeo · 自研无头参数化几何内核。
//
// 定位：Agent 写 DSL → 内核出**几何事实**与产物（GLB / SVG / OBJ / STL）。
// 明确不做：通用 CSG 布尔、B-Rep 与 STEP、像素光栅化。
// 硬约束：零新增建模依赖；产物必须带 geometryOnly 标记，不得被说成可制造/可施工。

export * from './vec';
export * from './mesh';
export * from './triangulate';
export * from './bvh';
export * from './primitives';
export * from './transform';
export * from './selectors';
export * from './model';
export * from './features';
export * from './measure';
export * from './contact';
export * from './tx';
export * from './pipe';
export * from './blueprint';
export * from './export-glb';
export * from './export-mesh';
export * from './spec';
export * from './persist';
export * from './asset';
