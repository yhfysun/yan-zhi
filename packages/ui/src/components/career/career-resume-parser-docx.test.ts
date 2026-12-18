// @vitest-environment jsdom
import JSZip from 'jszip';
import { Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow } from 'docx';
import { describe, expect, it } from 'vitest';
import { extractResumeTextFromBytes, parseResumeText } from './career-resume-parser';

describe('career resume DOCX parser', () => {
  it('keeps table rows together and joins text runs inside one paragraph', async () => {
    const zip = new JSZip();
    zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>工作经历</w:t></w:r></w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>2020.03 - 2023.06</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>知行智能</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>高级后端工程师</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
    <w:p><w:r><w:t>负责</w:t></w:r><w:r><w:t>模型网关</w:t></w:r></w:p>
  </w:body>
</w:document>`);
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const text = await extractResumeTextFromBytes(bytes, '个人简历.docx');
    expect(text).toContain('2020.03 - 2023.06 | 知行智能 | 高级后端工程师');
    expect(text).toContain('负责模型网关');
    const parsed = parseResumeText(text);
    expect(parsed.profile.experiences?.[0]).toMatchObject({
      company: '知行智能',
      role: '高级后端工程师',
      period: '2020.03 - 2023.06',
    });
  });

  it('uses the shared mammoth Markdown conversion for real Word tables', async () => {
    const doc = new Document({
      sections: [{
        children: [
          new Paragraph({ text: '工作经历', heading: HeadingLevel.HEADING_1 }),
          new Table({
            rows: [
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph('2020.03 - 2023.06')] }),
                  new TableCell({ children: [new Paragraph('知行智能')] }),
                  new TableCell({ children: [new Paragraph('高级后端工程师')] }),
                ],
              }),
            ],
          }),
          new Paragraph({ text: '教育经历', heading: HeadingLevel.HEADING_1 }),
          new Table({
            rows: [
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph('2016.09 - 2020.06')] }),
                  new TableCell({ children: [new Paragraph('某大学')] }),
                  new TableCell({ children: [new Paragraph('本科')] }),
                ],
              }),
            ],
          }),
        ],
      }],
    });
    const buffer = await Packer.toBuffer(doc);
    const text = await extractResumeTextFromBytes(new Uint8Array(buffer), '表格简历.docx');
    expect(text).toContain('知行智能');
    expect(text).toContain('高级后端工程师');
    const parsed = parseResumeText(text);
    expect(parsed.profile.experiences).toHaveLength(1);
    expect(parsed.profile.experiences?.[0]).toMatchObject({
      company: '知行智能',
      role: '高级后端工程师',
      period: '2020.03 - 2023.06',
    });
  });
});
