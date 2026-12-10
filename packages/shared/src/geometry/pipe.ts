// ygeo · YGeo-Pipe 建模语言（分词 / 解析 / 执行）。
//
// 语法：
//   flange = box(4, 2, 0.4)
//   | mat("steel", color=(0.55, 0.68, 0.85), metallic=0.9, roughness=0.25)
//   | hole(0.5, at=[(-1.4, -0.5, 0), (1.4, 0.5, 0)])
//   | bevel(outer_rim, 0.05)
//   base = cyl(2, 0.2) | translate((0, 0, -0.3))
//   units("mm")
//   section(flange, 0.0)
//   constraint("minWallThickness", 0.2, parts=["flange"])
//
// 设计要点：
//   · 选择器是**语义**的（top / sides / outer_rim…），脚本里不出现任何面或顶点编号；
//   · 管道里的每个操作都拿到上一个操作的结果，参数里可以再嵌套调用（hole(cyl(...))）；
//   · 任何错误都带行列号，模型拿不到「静默产出错几何」的机会。

import {
  type Material,
  type Model,
  type Part,
  type PartFeature,
  type SourceSpan,
  emptyModel,
  findPart,
  unitToMeter,
} from './model';
import { type Mesh, boundingBox } from './mesh';
import { type Vec2, type Vec3 } from './vec';
import * as prim from './primitives';
import { MAX_PARTS, MAX_TRIANGLES } from './primitives';
import * as tf from './transform';
import { type SelectorSpec, simpleSelector, SIMPLE_SELECTORS } from './selectors';
import { bevel, hole, shell } from './features';
import { clearance, section } from './measure';
import { contactGraph } from './contact';
import { type ConstraintViolation, checkConstraints } from './tx';

export class PipeError extends Error {
  readonly line: number;
  readonly column: number;

  constructor(message: string, span: SourceSpan) {
    super(`第 ${span.line} 行第 ${span.column} 列：${message}`);
    this.name = 'PipeError';
    this.line = span.line;
    this.column = span.column;
  }
}

// ───────────────────────── 分词 ─────────────────────────

type Token =
  | { kind: 'number'; value: number; span: SourceSpan }
  | { kind: 'string'; value: string; span: SourceSpan }
  | { kind: 'ident'; value: string; span: SourceSpan }
  | { kind: 'punct'; value: string; span: SourceSpan }
  | { kind: 'eof'; span: SourceSpan };

const PUNCT = new Set(['(', ')', '[', ']', ',', '|', '=']);

function tokenize(source: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  let line = 1;
  let column = 1;
  const span = (): SourceSpan => ({ line, column });
  const advance = (n = 1): void => {
    for (let k = 0; k < n; k++) {
      if (source[i] === '\n') { line++; column = 1; } else column++;
      i++;
    }
  };

  while (i < source.length) {
    const ch = source[i];
    if (ch === '#' || (ch === '/' && source[i + 1] === '/')) {
      while (i < source.length && source[i] !== '\n') advance();
      continue;
    }
    if (ch === '\n' || ch === '\r' || ch === ' ' || ch === '\t') { advance(); continue; }
    const at = span();
    if (ch === '"' || ch === "'") {
      const quote = ch;
      advance();
      let text = '';
      while (i < source.length && source[i] !== quote) {
        if (source[i] === '\\' && i + 1 < source.length) { advance(); text += source[i]; advance(); continue; }
        text += source[i];
        advance();
      }
      if (i >= source.length) throw new PipeError('字符串没有闭合', at);
      advance();
      out.push({ kind: 'string', value: text, span: at });
      continue;
    }
    if (/[0-9]/.test(ch) || ((ch === '-' || ch === '+') && /[0-9.]/.test(source[i + 1] ?? ''))) {
      let text = '';
      if (ch === '-' || ch === '+') { text += ch; advance(); }
      while (i < source.length && /[0-9]/.test(source[i])) { text += source[i]; advance(); }
      if (source[i] === '.') { text += '.'; advance(); while (i < source.length && /[0-9]/.test(source[i])) { text += source[i]; advance(); } }
      if (source[i] === 'e' || source[i] === 'E') {
        text += source[i]; advance();
        if (source[i] === '+' || source[i] === '-') { text += source[i]; advance(); }
        while (i < source.length && /[0-9]/.test(source[i])) { text += source[i]; advance(); }
      }
      const value = Number(text);
      if (!Number.isFinite(value)) throw new PipeError(`无法解析数字 "${text}"`, at);
      out.push({ kind: 'number', value, span: at });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let text = '';
      while (i < source.length && /[A-Za-z0-9_]/.test(source[i])) { text += source[i]; advance(); }
      out.push({ kind: 'ident', value: text, span: at });
      continue;
    }
    if (PUNCT.has(ch)) { out.push({ kind: 'punct', value: ch, span: at }); advance(); continue; }
    throw new PipeError(`无法识别的字符 "${ch}"`, at);
  }
  out.push({ kind: 'eof', span: span() });
  return out;
}

// ───────────────────────── 解析 ─────────────────────────

type Expr =
  | { kind: 'number'; value: number; span: SourceSpan }
  | { kind: 'string'; value: string; span: SourceSpan }
  | { kind: 'ident'; name: string; span: SourceSpan }
  | { kind: 'tuple'; items: Expr[]; span: SourceSpan }
  | { kind: 'array'; items: Expr[]; span: SourceSpan }
  | { kind: 'call'; name: string; args: Arg[]; span: SourceSpan };

interface Arg {
  name?: string;
  value: Expr;
}

type PipelineOp = { name: string; args: Arg[]; span: SourceSpan; partRef?: boolean };

type Statement =
  | { kind: 'assign'; name: string; pipeline: PipelineOp[]; span: SourceSpan }
  /** `local name = 形状 | ...`：只定义形状，**不进模型**（供后续派生引用） */
  | { kind: 'local'; name: string; pipeline: PipelineOp[]; span: SourceSpan }
  | { kind: 'call'; call: { name: string; args: Arg[]; span: SourceSpan } };

class Parser {
  private pos = 0;

  constructor(private readonly tokens: Token[]) {}

  private peek(): Token { return this.tokens[this.pos]; }

  private next(): Token { return this.tokens[this.pos++]; }

  private expectPunct(value: string): Token {
    const t = this.next();
    if (t.kind !== 'punct' || t.value !== value) {
      throw new PipeError(`期望 "${value}"，实际是 ${describe(t)}`, t.span);
    }
    return t;
  }

  parseProgram(): Statement[] {
    const out: Statement[] = [];
    while (this.peek().kind !== 'eof') out.push(this.parseStatement());
    return out;
  }

  private parseStatement(): Statement {
    const start = this.peek();
    // local name = ... ：只定义形状，不产出部件
    if (start.kind === 'ident' && start.value === 'local') {
      const nameTok = this.tokens[this.pos + 1];
      const eqTok = this.tokens[this.pos + 2];
      if (nameTok && nameTok.kind === 'ident'
        && eqTok && eqTok.kind === 'punct' && eqTok.value === '=') {
        this.next();
        this.next();
        this.next();
        const pipeline = this.parsePipeline();
        return { kind: 'local', name: nameTok.value, pipeline, span: start.span };
      }
    }
    if (start.kind === 'ident') {
      const after = this.tokens[this.pos + 1];
      if (after && after.kind === 'punct' && after.value === '=') {
        this.next();
        this.next();
        const pipeline = this.parsePipeline();
        return { kind: 'assign', name: start.value, pipeline, span: start.span };
      }
    }
    const call = this.parseCall();
    return { kind: 'call', call };
  }

  private parsePipeline(): PipelineOp[] {
    const pipeline: PipelineOp[] = [];
    // 管道首段既可以是形状调用，也可以是**已定义部件/局部形状的引用**（rib1 = rib | translate(...)）
    const head = this.peek();
    const afterHead = this.tokens[this.pos + 1];
    const headIsCall = head.kind === 'ident'
      && afterHead !== undefined
      && afterHead.kind === 'punct'
      && afterHead.value === '(';
    if (head.kind === 'ident' && !headIsCall) {
      this.next();
      pipeline.push({ name: head.value, args: [], span: head.span, partRef: true });
    } else {
      pipeline.push(this.parseCall());
    }
    while (this.peek().kind === 'punct' && (this.peek() as { value: string }).value === '|') {
      this.next();
      pipeline.push(this.parseCall());
    }
    return pipeline;
  }

  private parseCall(): { name: string; args: Arg[]; span: SourceSpan } {
    const head = this.next();
    if (head.kind !== 'ident') throw new PipeError(`期望操作名，实际是 ${describe(head)}`, head.span);
    this.expectPunct('(');
    const args: Arg[] = [];
    if (!(this.peek().kind === 'punct' && (this.peek() as { value: string }).value === ')')) {
      for (;;) {
        args.push(this.parseArg());
        const t = this.peek();
        if (t.kind === 'punct' && t.value === ',') { this.next(); continue; }
        break;
      }
    }
    this.expectPunct(')');
    return { name: head.value, args, span: head.span };
  }

  private parseArg(): Arg {
    const t = this.peek();
    if (t.kind === 'ident') {
      const after = this.tokens[this.pos + 1];
      if (after && after.kind === 'punct' && after.value === '=') {
        this.next();
        this.next();
        return { name: t.value, value: this.parseExpr() };
      }
    }
    return { value: this.parseExpr() };
  }

  private parseExpr(): Expr {
    const t = this.next();
    if (t.kind === 'number') return { kind: 'number', value: t.value, span: t.span };
    if (t.kind === 'string') return { kind: 'string', value: t.value, span: t.span };
    if (t.kind === 'ident') {
      const after = this.peek();
      if (after.kind === 'punct' && after.value === '(') {
        // 回退一格复用 parseCall
        this.pos--;
        const call = this.parseCall();
        return { kind: 'call', name: call.name, args: call.args, span: call.span };
      }
      return { kind: 'ident', name: t.value, span: t.span };
    }
    if (t.kind === 'punct' && t.value === '(') {
      const items: Expr[] = [];
      if (!(this.peek().kind === 'punct' && (this.peek() as { value: string }).value === ')')) {
        for (;;) {
          items.push(this.parseExpr());
          const n = this.peek();
          if (n.kind === 'punct' && n.value === ',') { this.next(); continue; }
          break;
        }
      }
      this.expectPunct(')');
      return { kind: 'tuple', items, span: t.span };
    }
    if (t.kind === 'punct' && t.value === '[') {
      const items: Expr[] = [];
      if (!(this.peek().kind === 'punct' && (this.peek() as { value: string }).value === ']')) {
        for (;;) {
          items.push(this.parseExpr());
          const n = this.peek();
          if (n.kind === 'punct' && n.value === ',') { this.next(); continue; }
          break;
        }
      }
      this.expectPunct(']');
      return { kind: 'array', items, span: t.span };
    }
    throw new PipeError(`期望参数，实际是 ${describe(t)}`, t.span);
  }
}

function describe(t: Token): string {
  if (t.kind === 'eof') return '文件结尾';
  if (t.kind === 'number') return `数字 ${t.value}`;
  if (t.kind === 'string') return `字符串 "${t.value}"`;
  return `"${t.value}"`;
}

// ───────────────────────── 求值 ─────────────────────────

type Value =
  | { kind: 'number'; v: number }
  | { kind: 'string'; v: string }
  | { kind: 'bool'; v: boolean }
  | { kind: 'vec'; v: number[] }
  | { kind: 'list'; v: Value[] }
  | { kind: 'selector'; v: SelectorSpec }
  | { kind: 'mesh'; v: Mesh }
  | { kind: 'profile'; v: Vec2[] }
  | { kind: 'part'; v: string }
  /** 认不出来的裸标识符：交给消费方报更贴切的错（未定义部件 / 不是选择器） */
  | { kind: 'unknown'; v: string };

interface Draft {
  mesh: Mesh;
  material: Material | null;
  features: PartFeature[];
}

interface ExecContext {
  model: Model;
  /**
   * `local` 定义的形状：只作为管道起点被引用，**不进 model.parts**。
   *
   * ★ 为什么需要：`rib = box(...)` 会真的产出一个部件，
   *   `rib1 = rib | translate(...)` 只是派生副本 —— 基件会作为「幽灵部件」留在模型里，
   *   渲染、图纸、接触图全都会被它污染。
   */
  locals: Map<string, Draft>;
  /** 当前语句里已定义的部件（用于 on / clearance 等引用） */
  partMesh(name: string, span: SourceSpan): Mesh;
}

/** 轮廓辅助函数：返回 2D 点列表 */
const PROFILE_OPS: Record<string, (a: Args) => Vec2[]> = {
  circle: (a) => prim.circleProfile(a.num(0, 'r'), a.optNum(1, 'segs', 32)),
  rect: (a) => prim.rectProfile(a.num(0, 'w'), a.num(1, 'd')),
  ngon: (a) => prim.ngonProfile(a.num(0, 'n'), a.num(1, 'r')),
};

/** 选择器辅助函数（带参数） */
const SELECTOR_OPS: Record<string, (a: Args) => SelectorSpec> = {
  faces_by_normal: (a) => ({
    kind: 'faces_by_normal',
    normal: a.vec3(0, 'normal'),
    toleranceDeg: a.optNum(1, 'tolerance', 1),
  }),
  edges_by_angle: (a) => ({
    kind: 'edges_by_angle',
    minDeg: a.num(0, 'min'),
    maxDeg: a.optNum(1, 'max', 180),
  }),
  within_box: (a) => ({
    kind: 'within_box',
    min: a.vec3(0, 'min'),
    max: a.vec3(1, 'max'),
  }),
};

/** 形状构造：既可作管道首段，也可作参数（如 hole(cyl(0.5, 1))） */
const SHAPE_OPS: Record<string, (a: Args, span: SourceSpan) => Mesh> = {
  box: (a) => prim.box(a.num(0, 'w'), a.num(1, 'd'), a.num(2, 'h')),
  cyl: (a) => prim.cyl(a.num(0, 'r'), a.num(1, 'h'), { segs: a.optNum(2, 'segs', 32) }),
  sphere: (a) => prim.sphere(a.num(0, 'r'), { segs: a.optNum(1, 'segs', 24) }),
  cone: (a) => prim.cone(a.num(0, 'r'), a.num(1, 'h'), { segs: a.optNum(2, 'segs', 32) }),
  torus: (a) => prim.torus(a.num(0, 'R'), a.num(1, 'r'), { segs: a.optNum(2, 'segs', 32) }),
  prism: (a) => prim.prism(a.num(0, 'n'), a.num(1, 'r'), a.num(2, 'h')),
  pipe: (a) => prim.pipe(a.num(0, 'rOuter'), a.num(1, 'rInner'), a.num(2, 'h'), {
    segs: a.optNum(3, 'segs', 32),
  }),
  extrude: (a) => prim.extrude(a.profile(0, 'profile'), a.num(1, 'depth')),
  revolve: (a) => prim.revolve(a.profile(0, 'profile'), { segs: a.optNum(1, 'segs', 32) }),
  thread: (a) => prim.thread({
    pitch: a.num(0, 'pitch'),
    turns: a.num(1, 'turns'),
    rMajor: a.num(2, 'rMajor'),
    rMinor: a.num(3, 'rMinor'),
    segs: a.optNum(4, 'segs', 24),
    duty: a.optNum(5, 'duty', 0.5),
  }),
};

class Args {
  constructor(
    private readonly ctx: ExecContext,
    private readonly positional: Value[],
    private readonly named: Map<string, Value>,
    readonly span: SourceSpan,
    private readonly opName: string,
  ) {}

  pick(index: number, name?: string): Value | undefined {
    if (name && this.named.has(name)) return this.named.get(name);
    return this.positional[index];
  }

  private require(index: number, name?: string): Value {
    const v = this.pick(index, name);
    if (v === undefined) {
      const label = name ?? `第 ${index + 1} 个参数`;
      throw new PipeError(`${this.opName} 缺少参数 ${label}`, this.span);
    }
    return v;
  }

  private asNumber(v: Value, label: string): number {
    if (v.kind !== 'number') throw new PipeError(`${this.opName} 的 ${label} 必须是数字`, this.span);
    return v.v;
  }

  num(index: number, name?: string): number {
    return this.asNumber(this.require(index, name), name ?? `第 ${index + 1} 个参数`);
  }

  optNum(index: number, name: string, fallback: number): number {
    const v = this.pick(index, name);
    return v === undefined ? fallback : this.asNumber(v, name);
  }

  str(index: number, name?: string, fallback?: string): string {
    const v = this.pick(index, name);
    if (v === undefined) {
      if (fallback !== undefined) return fallback;
      throw new PipeError(`${this.opName} 缺少字符串参数 ${name ?? index + 1}`, this.span);
    }
    if (v.kind !== 'string') throw new PipeError(`${this.opName} 的 ${name ?? index + 1} 必须是字符串`, this.span);
    return v.v;
  }

  vec(index: number, name?: string): number[] {
    const v = this.require(index, name);
    if (v.kind === 'vec') return v.v;
    if (v.kind === 'number') return [v.v];
    throw new PipeError(`${this.opName} 的 ${name ?? index + 1} 必须是元组`, this.span);
  }

  vec3(index: number, name?: string): Vec3 {
    const raw = this.vec(index, name);
    if (raw.length !== 3) {
      throw new PipeError(`${this.opName} 的 ${name ?? index + 1} 必须是三元组，收到 ${raw.length} 个分量`, this.span);
    }
    return [raw[0], raw[1], raw[2]];
  }

  vec3List(index: number, name?: string): Vec3[] {
    const v = this.require(index, name);
    return this.toVec3List(v, name);
  }

  optVec3List(index: number, name?: string): Vec3[] | undefined {
    const v = this.pick(index, name);
    return v === undefined ? undefined : this.toVec3List(v, name);
  }

  private toVec3List(v: Value, name?: string): Vec3[] {
    // ★ 单个元组按「一个元素的数组」处理：hole(5, (0,0,0)) 是常见写法，
    //   强制要求写方括号只会让人绕远路。
    if (v.kind === 'vec') return [this.toVec3(v, name)];
    if (v.kind !== 'list') throw new PipeError(`${this.opName} 的 ${name ?? '参数'} 必须是数组`, this.span);
    return v.v.map((item) => this.toVec3(item, name));
  }

  private toVec3(v: Value, name?: string): Vec3 {
    if (v.kind === 'vec' && v.v.length === 3) return [v.v[0], v.v[1], v.v[2]] as Vec3;
    if (v.kind === 'vec' && v.v.length === 2) return [v.v[0], v.v[1], 0] as Vec3;
    throw new PipeError(`${this.opName} 的 ${name ?? '参数'} 数组元素必须是三元组`, this.span);
  }

  selector(index: number, name?: string): SelectorSpec {
    const v = this.require(index, name);
    if (v.kind === 'unknown') {
      throw new PipeError(
        `${this.opName} 的 ${name ?? index + 1} 不是选择器（未知标识符 "${v.v}"；可选：${SIMPLE_SELECTORS.join(' / ')}）`,
        this.span,
      );
    }
    if (v.kind !== 'selector') {
      throw new PipeError(`${this.opName} 的 ${name ?? index + 1} 必须是选择器（如 top / outer_rim / faces_by_normal(...)）`, this.span);
    }
    return v.v;
  }

  optSelector(index: number, name?: string): SelectorSpec | undefined {
    const v = this.pick(index, name);
    if (v === undefined) return undefined;
    if (v.kind !== 'selector') throw new PipeError(`${this.opName} 的 ${name ?? index + 1} 必须是选择器`, this.span);
    return v.v;
  }

  mesh(index: number, name?: string): Mesh {
    const v = this.require(index, name);
    if (v.kind !== 'mesh') throw new PipeError(`${this.opName} 的 ${name ?? index + 1} 必须是形状`, this.span);
    return v.v;
  }

  optMesh(index: number, name?: string): Mesh | undefined {
    const v = this.pick(index, name);
    if (v === undefined) return undefined;
    if (v.kind !== 'mesh') throw new PipeError(`${this.opName} 的 ${name ?? index + 1} 必须是形状`, this.span);
    return v.v;
  }

  profile(index: number, name?: string): Vec2[] {
    const v = this.require(index, name);
    if (v.kind !== 'profile') {
      throw new PipeError(`${this.opName} 的 ${name ?? index + 1} 必须是轮廓（circle / rect / ngon）`, this.span);
    }
    return v.v;
  }

  partRef(index: number, name?: string): string {
    const v = this.require(index, name);
    if (v.kind === 'unknown') {
      throw new PipeError(
        `${this.opName} 引用了未定义的部件 "${v.v}"；已定义：${this.ctx.model.parts.map((p) => p.name).join('、') || '(无)'}`,
        this.span,
      );
    }
    if (v.kind !== 'part') throw new PipeError(`${this.opName} 的 ${name ?? index + 1} 必须是部件名`, this.span);
    return v.v;
  }

  has(name: string): boolean {
    return this.named.has(name);
  }
}

function evaluate(ctx: ExecContext, expr: Expr): Value {
  switch (expr.kind) {
    case 'number': return { kind: 'number', v: expr.value };
    case 'string': return { kind: 'string', v: expr.value };
    case 'tuple': return { kind: 'vec', v: expr.items.map((it) => {
      const v = evaluate(ctx, it);
      if (v.kind !== 'number') throw new PipeError('元组元素必须是数字', expr.span);
      return v.v;
    }) };
    case 'array': return { kind: 'list', v: expr.items.map((it) => evaluate(ctx, it)) };
    case 'ident': {
      if (expr.name === 'true') return { kind: 'bool', v: true };
      if (expr.name === 'false') return { kind: 'bool', v: false };
      // 轴名按字符串处理（rotate(x, 45) / mirror(z)）
      if (expr.name === 'x' || expr.name === 'y' || expr.name === 'z') {
        return { kind: 'string', v: expr.name };
      }
      const sel = simpleSelector(expr.name);
      if (sel) return { kind: 'selector', v: sel };
      if (findPart(ctx.model, expr.name)) return { kind: 'part', v: expr.name };
      // 不在这里报错：消费方（partRef / selector）能给出更贴切的提示
      return { kind: 'unknown', v: expr.name };
    }
    case 'call': {
      const args = buildArgs(ctx, expr.name, expr.args, expr.span);
      if (expr.name in PROFILE_OPS) return { kind: 'profile', v: PROFILE_OPS[expr.name](args) };
      if (expr.name in SELECTOR_OPS) return { kind: 'selector', v: SELECTOR_OPS[expr.name](args) };
      if (expr.name in SHAPE_OPS) return { kind: 'mesh', v: SHAPE_OPS[expr.name](args, expr.span) };
      throw new PipeError(`"${expr.name}" 不能用作参数`, expr.span);
    }
  }
}

function buildArgs(ctx: ExecContext, opName: string, args: Arg[], span: SourceSpan): Args {
  const positional: Value[] = [];
  const named = new Map<string, Value>();
  for (const a of args) {
    const v = evaluate(ctx, a.value);
    if (a.name) named.set(a.name, v);
    else positional.push(v);
  }
  return new Args(ctx, positional, named, span, opName);
}

// ───────────────────────── 管道操作 ─────────────────────────

type PipeOp = (ctx: ExecContext, draft: Draft | null, a: Args, span: SourceSpan) => Draft;

const SHAPE_PIPE_OPS: Record<string, PipeOp> = Object.fromEntries(
  Object.entries(SHAPE_OPS).map(([name, fn]) => [
    name,
    ((_ctx, _draft, a, span) => ({ mesh: fn(a, span), material: null, features: [] })) as PipeOp,
  ]),
);

const PIPE_OPS: Record<string, PipeOp> = {
  ...SHAPE_PIPE_OPS,

  mat: (_ctx, draft, a) => {
    if (!draft) throw new PipeError('mat 必须用在形状之后', a.span);
    const colorArg = a.pick(1, 'color');
    const color: Vec3 = colorArg === undefined ? [0.8, 0.8, 0.8] : a.vec3(1, 'color');
    return {
      ...draft,
      material: {
        name: a.str(0, 'name', 'default'),
        color,
        metallic: a.optNum(2, 'metallic', 0),
        roughness: a.optNum(3, 'roughness', 0.6),
      },
    };
  },

  translate: (_ctx, draft, a) => {
    if (!draft) throw new PipeError('translate 必须用在形状之后', a.span);
    return { ...draft, mesh: tf.translate(draft.mesh, a.vec3(0, 'offset')) };
  },

  rotate: (_ctx, draft, a) => {
    if (!draft) throw new PipeError('rotate 必须用在形状之后', a.span);
    const axisRaw = a.pick(0, 'axis');
    let axis: tf.Axis | Vec3;
    if (axisRaw && axisRaw.kind === 'string' && ['x', 'y', 'z'].includes(axisRaw.v)) {
      axis = axisRaw.v as tf.Axis;
    } else {
      axis = a.vec3(0, 'axis');
    }
    return { ...draft, mesh: tf.rotate(draft.mesh, axis, a.num(1, 'angle')) };
  },

  scale: (_ctx, draft, a) => {
    if (!draft) throw new PipeError('scale 必须用在形状之后', a.span);
    const raw = a.vec(0, 'factor');
    const factor: number | Vec3 = raw.length === 1
      ? raw[0]
      : [raw[0] ?? 1, raw[1] ?? 1, raw[2] ?? 1];
    return { ...draft, mesh: tf.scaleMesh(draft.mesh, factor) };
  },

  mirror: (_ctx, draft, a) => {
    if (!draft) throw new PipeError('mirror 必须用在形状之后', a.span);
    const axis = a.str(0, 'axis');
    if (axis !== 'x' && axis !== 'y' && axis !== 'z') {
      throw new PipeError('mirror 的 axis 必须是 x / y / z', a.span);
    }
    return { ...draft, mesh: tf.mirror(draft.mesh, axis) };
  },

  pattern_linear: (_ctx, draft, a) => {
    if (!draft) throw new PipeError('pattern_linear 必须用在形状之后', a.span);
    const axis = a.str(0, 'axis');
    if (axis !== 'x' && axis !== 'y' && axis !== 'z') {
      throw new PipeError('pattern_linear 的 axis 必须是 x / y / z', a.span);
    }
    return {
      ...draft,
      mesh: tf.patternLinear(draft.mesh, axis, a.num(1, 'count'), a.num(2, 'spacing')),
    };
  },

  pattern_radial: (_ctx, draft, a) => {
    if (!draft) throw new PipeError('pattern_radial 必须用在形状之后', a.span);
    const axis = a.str(0, 'axis');
    if (axis !== 'x' && axis !== 'y' && axis !== 'z') {
      throw new PipeError('pattern_radial 的 axis 必须是 x / y / z', a.span);
    }
    return {
      ...draft,
      mesh: tf.patternRadial(draft.mesh, axis, a.num(1, 'count'), a.optNum(2, 'total', 360)),
    };
  },

  on: (ctx, draft, a) => {
    if (!draft) throw new PipeError('on 必须用在形状之后', a.span);
    const baseName = a.partRef(0, 'base');
    const base = ctx.partMesh(baseName, a.span);
    return { ...draft, mesh: tf.on(draft.mesh, base, a.optNum(1, 'gap', 0)) };
  },

  align: (_ctx, draft, a) => {
    if (!draft) throw new PipeError('align 必须用在形状之后', a.span);
    const axis = a.str(0, 'axis');
    if (axis !== 'x' && axis !== 'y' && axis !== 'z') {
      throw new PipeError('align 的 axis 必须是 x / y / z', a.span);
    }
    const mode = a.str(1, 'mode');
    if (mode !== 'min' && mode !== 'center' && mode !== 'max') {
      throw new PipeError('align 的 mode 必须是 min / center / max', a.span);
    }
    return { ...draft, mesh: tf.align(draft.mesh, axis, mode, a.num(2, 'value')) };
  },

  place_at: (_ctx, draft, a) => {
    if (!draft) throw new PipeError('place_at 必须用在形状之后', a.span);
    return { ...draft, mesh: tf.placeAt(draft.mesh, a.vec3List(0, 'positions')) };
  },

  hole: (_ctx, draft, a) => {
    if (!draft) throw new PipeError('hole 必须用在形状之后', a.span);
    // 两种写法：hole(0.5, at=[...]) 或 hole(cyl(0.5, 1), at=[...])
    // 第一个位置参数既可能是半径也可能是刀具形状，所以这里按 kind 分支而不是直接 optMesh。
    //
    // ★ 参数一律走 pick(index, name)（命名优先、否则取位置）。
    //   早期用 a.has('depth') / a.has('at') 判断存在性，位置参数被**静默丢弃**：
    //   hole(5, 5) 会静默变成通孔而不是 5mm 盲孔。
    let radius: number;
    const first = a.pick(0, 'tool');
    const tool = first && first.kind === 'mesh' ? first.v : undefined;
    const depthArg = a.pick(2, 'depth');
    let depth: number | undefined = depthArg === undefined ? undefined : a.num(2, 'depth');
    if (tool) {
      const bb = boundingBox(tool);
      // ★ 只接受圆柱刀具：包围盒 x/y 尺寸必须相等（回转体），否则 hole(box(...)) 会静默变成圆孔
      if (Math.abs(bb.size[0] - bb.size[1]) > 1e-6 * Math.max(1, bb.size[0])) {
        throw new PipeError(
          `hole 的刀具只支持圆柱（包围盒 x/y 尺寸必须相等），收到 ${bb.size[0]} × ${bb.size[1]}`,
          a.span,
        );
      }
      radius = bb.size[0] / 2;
      if (depth === undefined) depth = bb.size[2];
    } else {
      radius = a.num(0, 'radius');
    }
    const at = a.optVec3List(1, 'at');
    const result = hole(draft.mesh, {
      radius,
      at,
      depth,
      selector: a.optSelector(3, 'selector'),
      segs: a.optNum(4, 'segs', 24),
    });
    return { ...draft, mesh: result.mesh, features: [...draft.features, ...result.features] };
  },

  bevel: (_ctx, draft, a) => {
    if (!draft) throw new PipeError('bevel 必须用在形状之后', a.span);
    const result = bevel(draft.mesh, a.selector(0, 'selector'), {
      width: a.num(1, 'width'),
      segments: a.optNum(2, 'segments', 1),
    });
    return { ...draft, mesh: result.mesh, features: [...draft.features, result.feature] };
  },

  chamfer: (_ctx, draft, a) => {
    if (!draft) throw new PipeError('chamfer 必须用在形状之后', a.span);
    const result = bevel(draft.mesh, a.selector(0, 'selector'), {
      width: a.num(1, 'width'),
      segments: 1,
    });
    return { ...draft, mesh: result.mesh, features: [...draft.features, result.feature] };
  },

  fillet: (_ctx, draft, a) => {
    if (!draft) throw new PipeError('fillet 必须用在形状之后', a.span);
    const result = bevel(draft.mesh, a.selector(0, 'selector'), {
      width: a.num(1, 'width'),
      segments: a.optNum(2, 'segments', 4),
    });
    return { ...draft, mesh: result.mesh, features: [...draft.features, result.feature] };
  },

  shell: (_ctx, draft, a) => {
    if (!draft) throw new PipeError('shell 必须用在形状之后', a.span);
    const result = shell(draft.mesh, a.num(0, 'thickness'), a.optSelector(1, 'open'));
    return { ...draft, mesh: result.mesh, features: [...draft.features, result.feature] };
  },
};

// ───────────────────────── 语句级操作 ─────────────────────────

const STATEMENT_OPS: Record<string, (ctx: ExecContext, a: Args, span: SourceSpan) => void> = {
  units: (ctx, a) => {
    const u = a.str(0, 'units');
    unitToMeter(u); // 校验合法性
    ctx.model.units = u;
  },

  section: (ctx, a) => {
    const name = a.partRef(0, 'part');
    const mesh = ctx.partMesh(name, a.span);
    const result = section(mesh, a.num(1, 'z'));
    ctx.model.observations.push({
      kind: 'section',
      part: name,
      z: a.num(1, 'z'),
      loops: result.loopCount,
      area: result.area,
    });
  },

  clearance: (ctx, a) => {
    const aName = a.partRef(0, 'a');
    const bName = a.partRef(1, 'b');
    const d = clearance(ctx.partMesh(aName, a.span), ctx.partMesh(bName, a.span));
    ctx.model.observations.push({ kind: 'clearance', a: aName, b: bName, distance: d });
  },

  contact: (ctx) => {
    ctx.model.observations.push({ kind: 'contact', pairs: contactGraph(ctx.model.parts) });
  },

  constraint: (ctx, a, span) => {
    const kind = a.str(0, 'kind');
    // ★ parts 走 pick(2, 'parts')：早期用 a.has('parts') + pick(1,'parts')，
    //   位置参数会被静默丢弃（约束意外扩大到全部部件）。
    const partsArg = a.pick(2, 'parts');
    const parts = partsArg === undefined
      ? []
      : (() => {
        if (partsArg.kind !== 'list') throw new PipeError('constraint 的 parts 必须是字符串数组', span);
        return partsArg.v.map((item) => {
          if (item.kind !== 'string') throw new PipeError('constraint 的 parts 元素必须是字符串', span);
          return item.v;
        });
      })();
    switch (kind) {
      case 'minWallThickness':
        ctx.model.constraints.push({ kind, value: a.num(1, 'value'), parts, source: span });
        break;
      case 'minClearance':
        ctx.model.constraints.push({ kind, value: a.num(1, 'value'), parts, source: span });
        break;
      case 'requireWatertight':
        ctx.model.constraints.push({ kind, parts, source: span });
        break;
      case 'maxBoundingBox':
        ctx.model.constraints.push({ kind, value: a.vec3(1, 'value'), parts, source: span });
        break;
      default:
        throw new PipeError(
          `未知约束 "${kind}"（可选：minWallThickness / minClearance / requireWatertight / maxBoundingBox）`,
          span,
        );
    }
  },

  out: (ctx, a) => {
    const v = a.pick(0, 'formats');
    if (!v || v.kind !== 'list') throw new PipeError('out 的参数必须是字符串数组', a.span);
    for (const item of v.v) {
      if (item.kind !== 'string') throw new PipeError('out 的数组元素必须是字符串', a.span);
      if (!ctx.model.requestedOutputs.includes(item.v)) ctx.model.requestedOutputs.push(item.v);
    }
  },
};

// ───────────────────────── 入口 ─────────────────────────

export interface PipeRunOptions {
  /** 严格模式：违反声明约束时抛错（不返回半成品） */
  strict?: boolean;
  /** 缺省单位（脚本没写 units 时用） */
  defaultUnits?: string;
}

export interface PipeRunResult {
  model: Model;
  violations: ConstraintViolation[];
}

export function runPipe(source: string, options: PipeRunOptions = {}): PipeRunResult {
  const model = emptyModel(options.defaultUnits ?? 'm');
  const statements = new Parser(tokenize(source)).parseProgram();

  const ctx: ExecContext = {
    model,
    locals: new Map<string, Draft>(),
    partMesh(name: string, span: SourceSpan): Mesh {
      const part = findPart(model, name);
      if (!part) {
        throw new PipeError(
          `未定义的部件 "${name}"；已定义：${model.parts.map((p) => p.name).join('、') || '(无)'}`,
          span,
        );
      }
      return part.mesh;
    },
  };

  for (const st of statements) {
    if (st.kind === 'call') {
      const handler = STATEMENT_OPS[st.call.name];
      if (!handler) {
        throw new PipeError(
          `未知语句 "${st.call.name}"（可用：${Object.keys(STATEMENT_OPS).join(' / ')}）`,
          st.call.span,
        );
      }
      handler(ctx, buildArgs(ctx, st.call.name, st.call.args, st.call.span), st.call.span);
      continue;
    }

    let draft: Draft | null = null;
    for (const op of st.pipeline) {
      if (op.partRef) {
        // 管道首段引用：先查 local（只定义形状、不进模型），再查已定义部件
        const local = ctx.locals.get(op.name);
        if (local) {
          draft = { mesh: local.mesh, material: local.material, features: local.features.slice() };
          continue;
        }
        const source = findPart(model, op.name);
        if (!source) {
          throw new PipeError(
            `未定义的部件或局部形状 "${op.name}"；已定义：${model.parts.map((p) => p.name).join('、') || '(无)'}`,
            op.span,
          );
        }
        draft = {
          mesh: source.mesh,
          material: source.material,
          features: source.features.slice(),
        };
        continue;
      }
      const handler = PIPE_OPS[op.name];
      if (!handler) {
        throw new PipeError(
          `未知操作 "${op.name}"（可用：${Object.keys(PIPE_OPS).join(' / ')}）`,
          op.span,
        );
      }
      const args = buildArgs(ctx, op.name, op.args, op.span);
      draft = handler(ctx, draft, args, op.span);
    }
    if (!draft) throw new PipeError(`部件 "${st.name}" 的管道没有产出形状`, st.span);

    if (st.kind === 'local') {
      // local 只登记形状，不进 model.parts（否则会留下幽灵基件）
      ctx.locals.set(st.name, draft);
      continue;
    }

    const part: Part = {
      name: st.name,
      mesh: draft.mesh,
      material: draft.material,
      features: draft.features,
    };
    const existing = model.parts.findIndex((p) => p.name === st.name);
    if (existing >= 0) model.parts[existing] = part;
    else {
      if (model.parts.length >= MAX_PARTS) {
        throw new PipeError(`部件数超过上限 ${MAX_PARTS}；请合并部件或减少数量`, st.span);
      }
      model.parts.push(part);
    }

    // ★ 三角形总量闸：segs / pattern 各自有上限，但组合起来仍可能爆内存
    let triangles = 0;
    for (const p of model.parts) {
      for (const face of p.mesh.faces) triangles += Math.max(0, face.length - 2);
    }
    if (triangles > MAX_TRIANGLES) {
      throw new PipeError(
        `模型三角形数 ${triangles} 超过上限 ${MAX_TRIANGLES}；请减小分段数或阵列数量`,
        st.span,
      );
    }
  }

  const violations = checkConstraints(model);
  if (options.strict && violations.length > 0) {
    throw new Error(`约束未满足，脚本被拒绝：${violations.map((v) => v.message).join('；')}`);
  }
  return { model, violations };
}
