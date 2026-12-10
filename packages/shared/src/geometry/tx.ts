// ygeo · 约束校验与事务（快照 / 回滚 / 提交）。
//
// 严格模式（硬约束 8）：违反声明约束时拒绝执行并回滚，不产出半成品。
// 快照用不可变克隆实现 —— 内核所有变换都返回新网格，所以克隆成本低且不会串改历史。

import {
  type Constraint,
  type Model,
  cloneModel,
  findPart,
} from './model';
import { analyzeManifold, boundingBox } from './mesh';
import { clearance, wallThickness } from './measure';

export interface ConstraintViolation {
  constraintKind: Constraint['kind'];
  /** 涉及的部件（间隙约束时为 "a|b"） */
  part: string;
  message: string;
  measured?: number;
  limit?: number;
}

/**
 * 约束作用的部件名。
 *
 * ★ 部件名写错时**不能静默丢掉**（早期用 filter 过滤不存在的名字）——
 *   拼错一个名字 = 约束彻底消失，而严格模式的卖点正是「约束不满足就拒绝执行」。
 *   所以这里把未知部件名单独返回，由 checkConstraints 产出 violation。
 */
function scopedParts(model: Model, constraint: Constraint): { names: string[]; unknown: string[] } {
  if (constraint.parts.length === 0) {
    return { names: model.parts.map((p) => p.name), unknown: [] };
  }
  const names: string[] = [];
  const unknown: string[] = [];
  for (const name of constraint.parts) {
    if (findPart(model, name)) names.push(name);
    else unknown.push(name);
  }
  return { names, unknown };
}

export function checkConstraints(model: Model): ConstraintViolation[] {
  const out: ConstraintViolation[] = [];
  for (const c of model.constraints) {
    const { names, unknown } = scopedParts(model, c);
    for (const name of unknown) {
      out.push({
        constraintKind: c.kind,
        part: name,
        message: `约束 ${c.kind} 引用了不存在的部件 "${name}"；已定义：${model.parts.map((p) => p.name).join('、') || '(无)'}`,
      });
    }
    if (names.length === 0) continue;
    switch (c.kind) {
      case 'minWallThickness': {
        for (const name of names) {
          const part = findPart(model, name)!;
          const stats = wallThickness(part.mesh);
          if (stats.samples === 0) {
            // ★ 采不到样不能算通过：无法判定就要说清楚
            out.push({
              constraintKind: c.kind,
              part: name,
              message: `部件 ${name} 无法测量壁厚（开口曲面或无背面），最小壁厚约束无法判定`,
            });
            continue;
          }
          if (stats.min < c.value) {
            out.push({
              constraintKind: c.kind,
              part: name,
              measured: stats.min,
              limit: c.value,
              message: `部件 ${name} 最小壁厚 ${stats.min.toFixed(4)} 小于下限 ${c.value}`,
            });
          }
        }
        break;
      }
      case 'minClearance': {
        for (let i = 0; i < names.length; i++) {
          for (let j = i + 1; j < names.length; j++) {
            const a = findPart(model, names[i])!;
            const b = findPart(model, names[j])!;
            const d = clearance(a.mesh, b.mesh);
            if (d < c.value) {
              out.push({
                constraintKind: c.kind,
                part: `${a.name}|${b.name}`,
                measured: d,
                limit: c.value,
                message: `部件 ${a.name} 与 ${b.name} 间隙 ${d.toFixed(4)} 小于下限 ${c.value}`,
              });
            }
          }
        }
        break;
      }
      case 'requireWatertight': {
        for (const name of names) {
          const part = findPart(model, name)!;
          const report = analyzeManifold(part.mesh);
          if (!report.watertight) {
            out.push({
              constraintKind: c.kind,
              part: name,
              message: `部件 ${name} 不是水密流形（边界边 ${report.boundaryEdges}、非流形边 ${report.nonManifoldEdges}、定向不一致 ${report.inconsistentEdges}）`,
            });
          }
        }
        break;
      }
      case 'maxBoundingBox': {
        for (const name of names) {
          const part = findPart(model, name)!;
          const size = boundingBox(part.mesh).size;
          const axes = ['x', 'y', 'z'] as const;
          for (let k = 0; k < 3; k++) {
            if (size[k] > c.value[k]) {
              out.push({
                constraintKind: c.kind,
                part: name,
                measured: size[k],
                limit: c.value[k],
                message: `部件 ${name} 的 ${axes[k]} 向尺寸 ${size[k].toFixed(4)} 超过上限 ${c.value[k]}`,
              });
            }
          }
        }
        break;
      }
    }
  }
  return out;
}

/** 模型事务：栈式快照，回滚即丢弃栈顶之上的快照 */
export class ModelTx {
  private stack: Model[];

  constructor(initial: Model) {
    this.stack = [cloneModel(initial)];
  }

  current(): Model {
    return this.stack[this.stack.length - 1];
  }

  depth(): number {
    return this.stack.length;
  }

  /** 压入一份快照，返回快照深度 */
  snapshot(): number {
    this.stack.push(cloneModel(this.current()));
    return this.stack.length - 1;
  }

  /** 回滚到指定快照（缺省回滚到上一层） */
  rollback(toDepth?: number): void {
    const target = toDepth ?? this.stack.length - 2;
    if (target < 0 || target >= this.stack.length) {
      throw new Error(`回滚目标 ${target} 越界（当前深度 ${this.stack.length}）`);
    }
    this.stack.length = target + 1;
  }

  /** 提交：把栈压平，返回最终模型 */
  commit(): Model {
    const top = this.stack[this.stack.length - 1];
    this.stack = [top];
    return top;
  }
}

export interface TxOptions {
  /** 严格模式：违反约束时回滚并抛错 */
  strict?: boolean;
}

/**
 * 在事务里改模型并校验约束。
 * 严格模式下有违反就回滚到初始模型并抛错，绝不返回半成品。
 */
export function withTx(
  model: Model,
  mutate: (draft: Model) => void,
  options: TxOptions = {},
): { model: Model; violations: ConstraintViolation[] } {
  const tx = new ModelTx(model);
  tx.snapshot();
  mutate(tx.current());
  const violations = checkConstraints(tx.current());
  if (options.strict && violations.length > 0) {
    tx.rollback();
    throw new Error(`事务已回滚：${violations.map((v) => v.message).join('；')}`);
  }
  return { model: tx.commit(), violations };
}
