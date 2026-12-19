# AI 动画（huashu-art-motion）移植留档

> 目录 `build/ai-motion/huashu-source/` 是第三方开源项目的浅克隆，**仅供调研与移植，不进发行包**
> （已在根 `.gitignore` 忽略：`build/ai-motion/huashu-source/`）。真正入库的是生成物
> `apps/server/src/skills/huashu-motion-skills.generated.ts` 与同步脚本
> `scripts/sync-huashu-motion-seed.cjs`。

## 上游

- 项目：**huashu-art-motion**（「艺术动画 Agent Skill」，让 coding agent 用代码把画动起来）
- 作者：花叔（AlchainHust）
- 仓库：https://github.com/alchaincyf/huashu-art-motion
- 许可证：**MIT**（代码与文档；上游另有除外项——见下「许可与素材边界」）
- 移植版本：见生成物头部 `HUASHU_MOTION_SOURCE_VERSION` / `HUASHU_MOTION_SOURCE_COMMIT`

## 重新生成种子

```sh
git clone --depth 1 https://github.com/alchaincyf/huashu-art-motion.git build/ai-motion/huashu-source
node scripts/sync-huashu-motion-seed.cjs
```

改了桥接文案 / 精选参考 / 上游版本后重跑；`apps/server/test/huashu-motion-skills.test.ts` 会回读校验
（预算、死指针、挂载接线），防止「库里正文与上游漂移」或「读起来生效、实际没注入」。

## 移植范围（刻意收窄）

只移植**风格配方 + 方法文档**（按需 file_read 的参考），以及一份言智落地桥接（`references/言智落地.md`）。

**不移植上游的 Python 渲染农场作为默认路径**：huashu 的 `render.py`（Playwright-Chromium 驱动
`window.renderFrame(t)`）与言智现成的 `code_video_render`（本机 Chrome 驱动 `window.renderAt(t)` +
WebCodecs + ffmpeg）是同一类机制，且后者更省。场景 JS 与 `lib/` 代码**不进 DB 种子**（保持精简）；
需要像素级忠实时，按桥接文档的「路线 B」从本目录复制 `scripts/engine` 到工程再渲染。

## 许可与素材边界（务必知悉）

上游为 MIT，但**自带素材非 MIT**：

- `scripts/engine/demos/_shared/hero/`、`demos/long_scroll/frames/`、`assets/角色/` 等**花叔卡通形象**
  及其出现的总览图/示范视频：仅用于上游本 skill 的示范，**不随 MIT 授权用于其他用途**。
- `reference_films/.../strokes.js` 笔顺衍生数据沿用 **Arphic Public License**。
- `scripts/engine/lib/fonts/` 字体沿用各自 **SIL OFL** 许可。
- 「Clawd」形象权利归 Anthropic（上游的同人示范，不在 MIT 内）。

> 言智侧当前**只移植文档类知识**（风格配方卡、方法文档），不搬运上述角色素材/字体/笔顺数据入发行包，
> 也不把上述受限形象作为默认产物。若未来要 ship 上游引擎代码（路线 B），需单独过一遍素材许可再决定。
