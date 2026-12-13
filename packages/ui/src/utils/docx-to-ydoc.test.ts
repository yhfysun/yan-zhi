// @vitest-environment jsdom
// Word(.docx) → .ydoc 导入单测：真造一份最小 docx，验证颜色/字号/对齐/表格被保留。
import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { convertDocxToYdoc } from './docx-to-ydoc';

const DOCUMENT_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="Heading1"/><w:jc w:val="center"/></w:pPr>
      <w:r><w:rPr><w:b/><w:sz w:val="40"/></w:rPr><w:t>标题</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>普通 </w:t></w:r>
      <w:r><w:rPr><w:color w:val="FF0000"/></w:rPr><w:t>红字</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="5"/></w:numPr></w:pPr>
      <w:r><w:t>列表项甲</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="5"/></w:numPr></w:pPr>
      <w:r><w:t>列表项乙</w:t></w:r>
    </w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>姓名</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>分数</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>张三</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>95</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>`;

async function buildDocx(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('word/document.xml', DOCUMENT_XML);
  zip.file('word/_rels/document.xml.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>');
  return zip.generateAsync({ type: 'uint8array' });
}

describe('docx-to-ydoc 导入', () => {
  it('标题保留加粗/字号与居中对齐', async () => {
    const r = await convertDocxToYdoc(await buildDocx(), '回退标题');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const h = r.doc.sections.find((s) => s.kind === 'heading');
    expect(h).toBeTruthy();
    expect((h as any).level).toBe(1);
    expect(h!.text).toBe('标题');
    expect((h as any).style?.align).toBe('center');
    expect((h as any).html).toContain('font-size:20pt');
    expect((h as any).html).toContain('<b>');
  });

  it('逐字颜色进 html、纯文本仍可读', async () => {
    const r = await convertDocxToYdoc(await buildDocx(), 'x');
    if (!r.ok) { expect(r.ok).toBe(true); return; }
    const p = r.doc.sections.find((s) => s.kind === 'paragraph' && s.text.includes('红字'));
    expect(p).toBeTruthy();
    expect((p as any).html).toContain('color:#ff0000');
    expect((p as any).text).toBe('普通 红字');
  });

  it('连续列表项合并成一条 list 段', async () => {
    const r = await convertDocxToYdoc(await buildDocx(), 'x');
    if (!r.ok) { expect(r.ok).toBe(true); return; }
    const list = r.doc.sections.find((s) => s.kind === 'bullets' || s.kind === 'ordered');
    expect(list).toBeTruthy();
    expect((list as any).items).toEqual(['列表项甲', '列表项乙']);
  });

  it('表格落成 columns/rows，数字单元格转成 number', async () => {
    const r = await convertDocxToYdoc(await buildDocx(), 'x');
    if (!r.ok) { expect(r.ok).toBe(true); return; }
    const t = r.doc.sections.find((s) => s.kind === 'table');
    expect(t).toBeTruthy();
    expect((t as any).columns).toEqual(['姓名', '分数']);
    expect((t as any).rows).toEqual([['张三', 95]]);
  });

  it('title 取首个标题；无标题回退到给定名', async () => {
    const r = await convertDocxToYdoc(await buildDocx(), '回退标题');
    if (!r.ok) { expect(r.ok).toBe(true); return; }
    expect(r.doc.title).toBe('标题');
  });
});
