// 带货视频工作台 P0 守门（2026-12-23）。
// 钉住：AI 档必须走真实后台项目/进度/逐镜候选/成片预览，不能再退回 prompt 骨架或让用户手动跳剪辑。
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = readFileSync(resolve(__dirname, 'VideoCommerceWorkbench.vue'), 'utf8');

describe('VideoCommerceWorkbench · 真实视频生产闭环', () => {
  it('创建项目并轮询真实进度，不再只请求 prompt 骨架', () => {
    expect(SRC).toContain("`${PLUGIN}/projects`");
    expect(SRC).toContain("`${PLUGIN}/projects/${projectId.value}`");
    expect(SRC).toContain('schedulePoll');
    expect(SRC).toContain('project.progress?.percent');
    expect(SRC).not.toContain('由智能体回填画面');
    expect(SRC).not.toContain('打开「剪辑模式」即可预览并导出成片');
  });

  it('支持本机商品图上传与静帧/图生视频诚实选项', () => {
    expect(SRC).toContain('type="file"');
    expect(SRC).toContain('FileReader');
    expect(SRC).toContain('静帧动效（稳）');
    expect(SRC).toContain('尝试图生视频');
    expect(SRC).toContain('不含唇形同步');
  });

  it('逐镜预览、重做、候选切换与成片播放/下载都在工作台内完成', () => {
    expect(SRC).toContain('逐镜素材');
    expect(SRC).toContain('/shots/${encodeURIComponent(shotId)}/retry');
    expect(SRC).toContain('/shots/${encodeURIComponent(shotId)}/select');
    expect(SRC).toContain('成片预览');
    expect(SRC).toContain('<video');
    expect(SRC).toContain('下载成片');
    expect(SRC).toContain('withMediaAuthQuery');
  });

  it('失败/取消显示真实状态并可继续生产，不伪造成功', () => {
    expect(SRC).toContain("project?.status === 'failed'");
    expect(SRC).toContain("project?.status === 'cancelled'");
    expect(SRC).toContain('/resume');
    expect(SRC).toContain('shot.downgradeReason');
  });
});
