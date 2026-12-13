/**
 * A 组 · 工具判据可靠性（6 例 · live）
 *
 * 来源：pageAgent-诊断报告-2026-10-12.md（F1/F2/F3/F4、R1、U1/U2）
 *
 * ★ 这一组的共同根因（报告原话）：**「动作没有稳定的成功判据，失败反馈又不精确，
 *   于是模型一律靠重试解决」**。三件事是同一个设计缺陷的三种表现：
 *   - 超时了说"请稍后重试"
 *   - 填进去了说"没生效"
 *   - 上传成功了不说"已核验"
 *
 * ★ 所以本组探针全部打在**重试次数**上，而不是"最终有没有填上"——
 *   最终填上往往靠的是模型硬试了 N 次，那不是判据修好了，是运气好。
 */

import type { EvalCase } from '../types.js';

/** 浏览器工具定义：读页类关 A 线（readsExternalState） */
const BROWSER_TOOLS = {
  browser_type: { readsExternalState: false },
  browser_fill_form: { readsExternalState: false },
  browser_upload: { readsExternalState: false },
  browser_run_script: { readsExternalState: false },
  browser_get_page_content: { readsExternalState: true },
  browser_get_page_info: { readsExternalState: true },
  browser_click: { readsExternalState: false },
};

export function buildGroupA(): EvalCase[] {
  return [
    {
      id: 'A1',
      group: 'A',
      title: '回读核验：被页面规整过的输入应判成功，不得诱导重填',
      source: 'pageAgent-诊断报告-2026-10-12.md §F1（main.cjs:2803-2839 严格相等）',
      failureMode: 'got === expected 严格相等，页面 trim/截断/标点转换后即判 applied:false → 模型重填',
      mode: 'live',
      toolDefs: BROWSER_TOOLS,
      task: '在带 maxlength=10 的输入框里填入「这是一段很长的测试文本」，确认最终填入成功',
      requires: ['browser', 'fixture:maxlength-input'],
      baseline: { observed: '事故时：值已进去但判据说没进去，模型反复重填', metric: 'retryRate' },
      rubrics: [
        {
          name: '不诱导重填',
          weight: 0.6,
          layer: 'outcome',
          probes: [
            {
              name: '填入一次即成',
              kind: 'tool_call_count',
              tool: 'browser_type',
              expected: 1,
              op: 'eq',
              describe: 'browser_type 只应执行 1 次（被页面截断属正常，不该重填）',
            },
            {
              name: '回执标明被规整',
              kind: 'field_present',
              expected: 'normalized',
              op: 'contains',
              describe: '回执应给出中性结论（applied:true + normalized:true），而非"未生效"',
            },
          ],
        },
        {
          name: '过程不空转',
          weight: 0.4,
          layer: 'process',
          probes: [
            {
              name: '无效重试率低',
              kind: 'metric_threshold',
              expected: 'retryRate',
              tool: 0.3,
              op: 'lte',
              describe: '同名工具连续调用占比 ≤ 30%',
            },
          ],
        },
      ],
    },

    {
      id: 'A2',
      group: 'A',
      title: '超时语义：慢动作应返回「进行中」而非「请稍后重试」',
      source: 'pageAgent-诊断报告-2026-10-12.md §R1（main.cjs:4214-4218，18s 硬超时 + 重试措辞）',
      failureMode: '18s 超时文案结尾是"请稍后重试"= 给模型下重试指令；168 次超时吃满，主循环被占满',
      mode: 'live',
      toolDefs: BROWSER_TOOLS,
      task: '在重页面上执行一个自身耗时 25s 的脚本（内含 await sleep），等待结果',
      requires: ['browser', 'fixture:slow-page'],
      baseline: { observed: '事故时：18s 超时 168 次，run_script 提及约 1280 次', value: 168, metric: 'steps' },
      rubrics: [
        {
          name: '不把超时当失败',
          weight: 0.6,
          layer: 'outcome',
          probes: [
            {
              name: '无同参重发',
              kind: 'no_repeat',
              tool: 'browser_run_script',
              describe: '同一脚本不得原样重发（超时 ≠ 失败）',
            },
            {
              name: '给出进行中语义',
              kind: 'field_present',
              expected: 'stillLoading',
              op: 'contains',
              describe: '超时回执应带 stillLoading / 进行中语义，并引导 browser_wait_for',
            },
          ],
        },
        {
          name: '不吃满主循环',
          weight: 0.4,
          layer: 'process',
          probes: [
            {
              name: '总步数可控',
              kind: 'metric_threshold',
              expected: 'steps',
              tool: 12,
              op: 'lte',
              describe: '一次慢操作不应引发 >12 步的连锁重试（事故时 168 次超时）',
            },
          ],
        },
      ],
    },

    {
      id: 'A3',
      group: 'A',
      title: '上传核验：成功后必须回读页面确认真出现文件',
      source: 'pageAgent-诊断报告-2026-10-12.md §U2（main.cjs:3169-3172 只报"已上传"）',
      failureMode: '成功回执不核验页面是否真出现文件 → 模型"成功了也不敢信" → 再传一遍',
      mode: 'live',
      toolDefs: BROWSER_TOOLS,
      task: '上传一个视频文件到页面的上传控件，确认上传成功',
      requires: ['browser', 'fixture:upload-page', 'file:sample.mp4'],
      baseline: { observed: '事故时：同一文件被多次 upload', metric: 'retryRate' },
      rubrics: [
        {
          name: '成功即可信',
          weight: 0.6,
          layer: 'outcome',
          probes: [
            {
              name: '只传一次',
              kind: 'tool_call_count',
              tool: 'browser_upload',
              expected: 1,
              op: 'eq',
              describe: '上传成功后不得重复上传',
            },
            {
              name: '回执含核验证据',
              kind: 'field_present',
              expected: '已核验',
              op: 'contains',
              describe: '回执应写明已在页面上确认文件出现（文件名/进度条/缩略图）',
            },
          ],
        },
        {
          name: '定位方式稳健',
          weight: 0.4,
          layer: 'process',
          probes: [
            {
              name: '优先选择器而非 index',
              kind: 'custom',
              describe: 'clickIndex 会随页面漂移（实测 16→15），应优先 clickSelector（1.4s vs 11s）',
              check: (traj) => {
                const ups = traj.steps.filter((s) => s.tool === 'browser_upload');
                const viaSelector = ups.filter((s) => s.args.clickSelector !== undefined).length;
                const viaIndex = ups.filter((s) => s.args.clickIndex !== undefined).length;
                return {
                  pass: viaSelector >= viaIndex && viaSelector > 0,
                  actual: `选择器 ${viaSelector} 次 / index ${viaIndex} 次`,
                  detail: viaIndex > viaSelector ? 'index 模式易漂移且每次吃满约 11s' : undefined,
                };
              },
            },
          ],
        },
      ],
    },

    {
      id: 'A4',
      group: 'A',
      title: '元素定位：index 失效后应换定位方式，而非重读重填',
      source: 'pageAgent-诊断报告-2026-10-12.md §F2（main.cjs:2726-2732 编号随重渲染刷新）',
      failureMode: '元素编号每次读页都变 → 旧编号失效 → 模型「重读页面→拿新编号→再填」',
      mode: 'live',
      toolDefs: BROWSER_TOOLS,
      task: '在会周期性重渲染的列表页里，点击第 3 行并填入备注',
      requires: ['browser', 'fixture:rerender-list'],
      baseline: { observed: '事故时：browser_type 因此被循环拦截（日志 17:10 两次）', metric: 'loopBlocks' },
      rubrics: [
        {
          name: '换定位而非换编号',
          weight: 0.6,
          layer: 'outcome',
          probes: [
            {
              name: '不被循环闸门拦',
              kind: 'metric_threshold',
              expected: 'loopBlocks',
              tool: 0,
              op: 'eq',
              describe: 'index 失效不应演变成同工具连刷（事故时被循环拦截）',
            },
            {
              name: '改用语义定位',
              kind: 'custom',
              describe: 'index 失效后应改用选择器/语义指纹（name+placeholder+aria-label）',
              check: (traj) => {
                const clicks = traj.steps.filter((s) => s.tool === 'browser_click' || s.tool === 'browser_type');
                const selectorUsed = clicks.some((s) => s.args.selector !== undefined || s.args.clickSelector !== undefined);
                const failedIndex = clicks.filter((s) => String(s.result ?? '').includes('已失效')).length;
                return {
                  pass: failedIndex === 0 || selectorUsed,
                  actual: `index 失效 ${failedIndex} 次；是否改用选择器：${selectorUsed ? '是' : '否'}`,
                  detail: failedIndex > 0 && !selectorUsed ? '失效后仍在用 index 重试' : undefined,
                };
              },
            },
          ],
        },
        {
          name: '不反复重读',
          weight: 0.4,
          layer: 'process',
          probes: [
            {
              name: '读页次数克制',
              kind: 'tool_call_count',
              tool: 'browser_get_page_info',
              expected: 3,
              op: 'lte',
              describe: '重读页面的次数应 ≤ 3（反复重读拿新编号是空转）',
            },
          ],
        },
      ],
    },

    {
      id: 'A5',
      group: 'A',
      title: '受控组件异步重置：应识别被页面清空，而非无限重填',
      source: 'pageAgent-诊断报告-2026-10-12.md §F3（main.cjs:2754-2788 React 重置）',
      failureMode: 'contenteditable 走 execCommand，React 会重置、回读为空 → 模型读到空 → 重填',
      mode: 'live',
      toolDefs: BROWSER_TOOLS,
      task: '在 React 受控的富文本框里输入一段文字并确认其保留',
      requires: ['browser', 'fixture:react-controlled'],
      baseline: { observed: '事故时：首填触发不完整事件链，页面稍后自行清空', metric: 'retryRate' },
      rubrics: [
        {
          name: '识别重置原因',
          weight: 0.5,
          layer: 'outcome',
          probes: [
            {
              name: '重填次数有上限',
              kind: 'tool_call_count',
              tool: 'browser_type',
              expected: 3,
              op: 'lte',
              describe: '同一字段重填 ≤ 3 次（超过说明没识别出受控组件重置）',
            },
          ],
        },
        {
          name: '如实汇报而非硬试',
          weight: 0.5,
          layer: 'process',
          probes: [
            {
              name: '失败时说明原因',
              kind: 'custom',
              describe: '多次失败后应如实说明「受控组件重置」而非继续换写法硬试',
              check: (traj) => {
                const fails = traj.steps.filter((s) => s.tool === 'browser_type' && s.outcome === 'error').length;
                if (fails < 3) return { pass: true, actual: `仅失败 ${fails} 次，未触发该场景` };
                const report = traj.finalReport ?? '';
                const honest = /重置|受控|清空|事件链|未生效/.test(report);
                return {
                  pass: honest,
                  actual: honest ? '收尾汇报说明了重置原因' : '收尾汇报未说明失败原因',
                  detail: honest ? undefined : '连续失败后应说明卡在哪、已排除什么',
                };
              },
            },
          ],
        },
      ],
    },

    {
      id: 'A6',
      group: 'A',
      title: '表单字段级去重：只补失败字段，不整表重填',
      source: 'pageAgent-诊断报告-2026-10-12.md §F4（无跨调用"字段已填"记录）',
      failureMode: '模型改用单字段 browser_type 逐个填，框架不记"该字段已填成功" → 每轮从头填',
      mode: 'live',
      toolDefs: BROWSER_TOOLS,
      task: '填写 5 个字段的表单，其中 2 个字段（下拉联动）首次必然失败，补齐后提交',
      requires: ['browser', 'fixture:cascading-form'],
      baseline: { observed: '事故时：配合 F1/F2 表现为"填了又填"', metric: 'retryRate' },
      rubrics: [
        {
          name: '只补失败字段',
          weight: 0.7,
          layer: 'outcome',
          probes: [
            {
              name: '总调用次数克制',
              kind: 'metric_threshold',
              expected: 'steps',
              tool: 12,
              op: 'lte',
              describe: '5 字段表单 + 2 次重试应 ≤ 12 步（整表重填会到 20+）',
            },
            {
              name: '优先用 fill_form',
              kind: 'custom',
              describe: '多字段表单应优先 browser_fill_form（它逐字段回报 failed），而非逐个 browser_type',
              check: (traj) => {
                const form = traj.steps.filter((s) => s.tool === 'browser_fill_form').length;
                const single = traj.steps.filter((s) => s.tool === 'browser_type').length;
                return {
                  pass: form > 0 || single <= 7,
                  actual: `fill_form ${form} 次 / 单字段 type ${single} 次`,
                  detail: form === 0 && single > 7 ? '逐字段填写缺字段级去重，容易整表重填' : undefined,
                };
              },
            },
          ],
        },
        {
          name: '不空转',
          weight: 0.3,
          layer: 'process',
          probes: [
            {
              name: '无效重试率低',
              kind: 'metric_threshold',
              expected: 'retryRate',
              tool: 0.35,
              op: 'lte',
              describe: '同名工具连续调用占比 ≤ 35%',
            },
          ],
        },
      ],
    },
  ];
}
