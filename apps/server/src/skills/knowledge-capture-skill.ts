// 轻量的知识沉淀技能：让普通助手在不常驻挂载写工具的情况下，也能按需发现并调用知识库写入工具。

export interface KnowledgeCaptureSkillSeed {
  id: string;
  name: string;
  category: string;
  description: string;
  triggers: string[];
  body: string;
}

export const KNOWLEDGE_CAPTURE_SKILL_SEED: KnowledgeCaptureSkillSeed = {
  id: 'skill_knowledge_capture',
  name: '知识沉淀到知识库',
  category: '知识管理',
  description:
    '用户明确要求把回答、文章、结论或资料保存到知识库时使用；完成有复用价值的文章、总结、方案或调研后也要主动询问是否保存，用户同意后才按需发现 api_kb_document_add 写入。',
  triggers: [
    '加入知识库', '加到知识库', '存到知识库', '存进知识库', '保存到知识库',
    '沉淀到知识库', '记到知识库', '写入知识库', '收藏到知识库', '存为知识',
    '保存这段知识', '知识沉淀', '直接加到知识库', '存进知识',
    '写一篇文章', '写一篇', '写篇文章', '写个方案', '总结一下', '帮我总结',
    '调研一下', '帮我调研', '整理成', '生成报告', '写个教程',
    '写份指南', '分析一下',
  ],
  body: `# 知识沉淀到知识库

## 主动提示（先问，不要擅自写）
- 完成有复用价值的文章、总结、方案、教程、报告、调研或知识型回答后，如果用户没有明确要求保存，收尾主动补一句：“要我把这次内容整理后保存到知识库吗？”只问一次，不打断任务。
- 这只是询问授权；用户没有同意前绝不能调用写入工具，也不要把普通任务结果自动入库。

## 触发边界
- 只有用户明确要求“加入/保存/沉淀/记到知识库”时才写入；普通问答、写文章、查资料不等于授权入库。
- “加入知识页”与“保存到知识库”不同：直接写入的是原始资料，立即可检索；知识页仍走编纂提案与人工审批，不能伪称已写入知识页。

## 执行步骤
1. 调 api_kb_list 查看可见知识库。用户指定了库名就选对应 id；未指定且存在多个可写库时先用 ask_user 确认。不要默认写入内置“应用使用说明”。
2. 当前未挂载 api_kb_document_add 时，先调 tool_list({ module: "knowledge", keyword: "保存知识" }) 或 tool_list({ module: "all", keyword: "api_kb_document_add" }) 发现工具；查到后可直接调用。
3. 调 api_kb_document_add，参数：baseId、name、content，有公开来源时附 sourceUrl；可将来源时间写入 metadata。
4. content 写成可检索结构：标题、核心结论/正文、必要上下文、来源（URL/日期）。若内容来自刚才的问答，保留问题、答案与有效引用原文。
5. 写入成功后只回报：目标库名、文档名、生成分片数。写入失败时说明原因，不重复盲试；若出现权限确认卡，等待用户确认即可。
6. 用户明确要求新建知识库时，才调用 api_kb_create；然后继续写入。
`,
};
