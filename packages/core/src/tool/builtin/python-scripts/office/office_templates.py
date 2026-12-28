#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Render structured built-in office templates into real DOCX/XLSX/PPTX files.

CLI:
  python office_templates.py render --json-file payload.json --path output.docx

The payload is trusted server data:
  {"kind": "doc|sheet|slides", "renderSpec": {...}, "values": {...}}
"""
import argparse
import datetime as _dt
import json
import math
import os
import re
import sys


def _fail(message):
    print(json.dumps({"ok": False, "error": str(message)}, ensure_ascii=False))
    sys.exit(1)


def _text(value):
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


_PLACEHOLDER_RE = re.compile(r"\{\{\s*([A-Za-z0-9_]+)\s*\}\}")


def _resolve(template, values):
    raw = _text(template)

    def repl(match):
        return _text(values.get(match.group(1), ""))

    return _PLACEHOLDER_RE.sub(repl, raw)


def _lines(value):
    return [line.strip(" \t-•") for line in _text(value).splitlines() if line.strip(" \t-•")]


def _as_number(value):
    if value is None or value == "":
        return None
    if isinstance(value, (int, float)):
        return float(value)
    try:
        return float(str(value).replace(",", "").strip())
    except Exception:
        return None


def _parse_date(value):
    if isinstance(value, _dt.datetime):
        return value.date()
    if isinstance(value, _dt.date):
        return value
    raw = _text(value)
    if not raw:
        return None
    for fmt in ("%Y-%m-%d", "%Y/%m/%d", "%Y.%m.%d"):
        try:
            return _dt.datetime.strptime(raw[:10], fmt).date()
        except Exception:
            pass
    return None


def _rgb(value, fallback="1F2937"):
    raw = str(value or fallback).strip().lstrip("#")
    if len(raw) == 3:
        raw = "".join(ch * 2 for ch in raw)
    if not re.fullmatch(r"[0-9a-fA-F]{6}", raw):
        raw = fallback
    return raw.upper()


# ---------------------------------------------------------------------------
# Word
# ---------------------------------------------------------------------------

def _doc_set_font(run, name, size_pt, bold=False, color=None):
    from docx.oxml.ns import qn
    from docx.shared import Pt, RGBColor

    run.font.name = name
    run.font.size = Pt(size_pt)
    run.font.bold = bool(bold)
    if color:
        run.font.color.rgb = RGBColor.from_string(_rgb(color))
    rpr = run._element.get_or_add_rPr()
    rfonts = rpr.rFonts
    if rfonts is None:
        rfonts = rpr.get_or_add_rFonts()
    rfonts.set(qn("w:eastAsia"), name)


def _doc_add_page_number(paragraph, font_name, size_pt=10):
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = paragraph.add_run("- ")
    _doc_set_font(run, font_name, size_pt, color="64748B")
    field = OxmlElement("w:fldSimple")
    field.set(qn("w:instr"), "PAGE")
    paragraph._p.append(field)
    run2 = paragraph.add_run(" -")
    _doc_set_font(run2, font_name, size_pt, color="64748B")


def _doc_set_cell_shading(cell, fill):
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    tc_pr = cell._tc.get_or_add_tcPr()
    shd = tc_pr.find(qn("w:shd"))
    if shd is None:
        shd = OxmlElement("w:shd")
        tc_pr.append(shd)
    shd.set(qn("w:fill"), _rgb(fill, "FFFFFF"))


def _doc_set_cell_margins(cell, top=80, start=100, bottom=80, end=100):
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    tc = cell._tc
    tc_pr = tc.get_or_add_tcPr()
    tc_mar = tc_pr.first_child_found_in("w:tcMar")
    if tc_mar is None:
        tc_mar = OxmlElement("w:tcMar")
        tc_pr.append(tc_mar)
    for edge, value in (("top", top), ("start", start), ("bottom", bottom), ("end", end)):
        node = tc_mar.find(qn(f"w:{edge}"))
        if node is None:
            node = OxmlElement(f"w:{edge}")
            tc_mar.append(node)
        node.set(qn("w:w"), str(value))
        node.set(qn("w:type"), "dxa")


def _doc_remove_table_borders(table):
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    tbl_pr = table._tbl.tblPr
    borders = tbl_pr.first_child_found_in("w:tblBorders")
    if borders is None:
        borders = OxmlElement("w:tblBorders")
        tbl_pr.append(borders)
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        el = OxmlElement(f"w:{edge}")
        el.set(qn("w:val"), "nil")
        borders.append(el)


def _doc_add_divider(doc, color):
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Pt

    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(2)
    p.paragraph_format.space_after = Pt(8)
    p_pr = p._p.get_or_add_pPr()
    p_bdr = OxmlElement("w:pBdr")
    bottom = OxmlElement("w:bottom")
    bottom.set(qn("w:val"), "single")
    bottom.set(qn("w:sz"), "18")
    bottom.set(qn("w:space"), "1")
    bottom.set(qn("w:color"), _rgb(color, "B91C1C"))
    p_bdr.append(bottom)
    p_pr.append(p_bdr)


def _doc_add_table(doc, block, values, layout, accent, body_font, body_size):
    from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT, WD_TABLE_ALIGNMENT
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Pt

    rows = values.get(block.get("field") or "")
    if not isinstance(rows, list):
        rows = []
    clean_rows = [r for r in rows if isinstance(r, dict) and any(_text(v) for v in r.values())]
    if block.get("optional") and not clean_rows:
        return
    columns = block.get("columns") or []
    if not columns:
        return
    empty_rows = max(0, int(block.get("emptyRows") or 0))
    if not clean_rows and empty_rows:
        clean_rows = [{} for _ in range(empty_rows)]
    if not clean_rows:
        return

    table = doc.add_table(rows=1 + len(clean_rows), cols=len(columns))
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.style = "Table Grid"
    table.autofit = True
    header_fill = block.get("headerFill") or ("E5E7EB" if layout == "gov" else accent)
    header_color = "111827" if layout == "gov" and not block.get("headerFill") else "FFFFFF"

    header = table.rows[0]
    tr_pr = header._tr.get_or_add_trPr()
    tbl_header = OxmlElement("w:tblHeader")
    tbl_header.set(qn("w:val"), "true")
    tr_pr.append(tbl_header)
    for c, column in enumerate(columns):
        cell = header.cells[c]
        _doc_set_cell_shading(cell, header_fill)
        _doc_set_cell_margins(cell)
        cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
        p = cell.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_after = Pt(0)
        run = p.add_run(str(column.get("label") or column.get("key") or ""))
        _doc_set_font(run, body_font, 10.5, bold=True, color=header_color)

    for r_idx, row in enumerate(clean_rows, start=1):
        for c, column in enumerate(columns):
            cell = table.rows[r_idx].cells[c]
            _doc_set_cell_margins(cell)
            if r_idx % 2 == 0:
                _doc_set_cell_shading(cell, "F8FAFC")
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            p = cell.paragraphs[0]
            p.paragraph_format.space_after = Pt(0)
            val = _text(row.get(column.get("key")))
            run = p.add_run(val)
            _doc_set_font(run, body_font, max(9.5, body_size - 2.5), color="111827")
    doc.add_paragraph().paragraph_format.space_after = Pt(2)


def _doc_add_signature(doc, block, values, body_font, accent):
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.shared import Pt

    left = _resolve(block.get("left") or "", values)
    right = _resolve(block.get("right") or "", values)
    if not left and not right:
        return
    table = doc.add_table(rows=1, cols=2)
    _doc_remove_table_borders(table)
    for idx, (text_value, align) in enumerate(((left, WD_ALIGN_PARAGRAPH.LEFT), (right, WD_ALIGN_PARAGRAPH.RIGHT))):
        cell = table.rows[0].cells[idx]
        cell.text = ""
        p = cell.paragraphs[0]
        p.alignment = align
        p.paragraph_format.space_before = Pt(16 if idx == 0 else 16)
        run = p.add_run(text_value)
        _doc_set_font(run, body_font, 12, color="334155")


def render_doc(spec, values, path):
    from docx import Document
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.shared import Mm, Pt

    layout = spec.get("layout") or "modern"
    accent = _rgb(spec.get("accent"), "0F766E")
    doc = Document()
    section = doc.sections[0]
    section.page_width = Mm(210)
    section.page_height = Mm(297)
    if layout == "gov":
        section.top_margin = Mm(37)
        section.bottom_margin = Mm(35)
        section.left_margin = Mm(28)
        section.right_margin = Mm(26)
        body_font = "仿宋_GB2312"
        title_font = "方正小标宋简体"
        body_size = 16
    elif layout == "contract":
        section.top_margin = Mm(25)
        section.bottom_margin = Mm(25)
        section.left_margin = Mm(28)
        section.right_margin = Mm(28)
        body_font = "宋体"
        title_font = "宋体"
        body_size = 12
    else:
        section.top_margin = Mm(24)
        section.bottom_margin = Mm(24)
        section.left_margin = Mm(24)
        section.right_margin = Mm(24)
        body_font = "宋体"
        title_font = "微软雅黑"
        body_size = 11.5

    normal = doc.styles["Normal"]
    normal.font.name = body_font
    normal.font.size = Pt(body_size)
    normal.paragraph_format.space_after = Pt(0 if layout == "gov" else 5)
    if layout == "gov":
        normal.paragraph_format.line_spacing = Pt(28)
    else:
        normal.paragraph_format.line_spacing = 1.5

    doc.core_properties.title = _resolve("{{title}}", values) or _resolve("{{projectName}}", values) or "办公文档"
    footer_p = section.footer.paragraphs[0]
    _doc_add_page_number(footer_p, body_font, 9 if layout == "gov" else 10)

    for block in spec.get("blocks") or []:
        kind = block.get("type")
        if kind == "meta":
            content = _resolve(block.get("text") or "", values)
            if not content:
                continue
            p = doc.add_paragraph()
            align = block.get("align") or "left"
            p.alignment = {
                "left": WD_ALIGN_PARAGRAPH.LEFT,
                "center": WD_ALIGN_PARAGRAPH.CENTER,
                "right": WD_ALIGN_PARAGRAPH.RIGHT,
            }.get(align, WD_ALIGN_PARAGRAPH.LEFT)
            p.paragraph_format.space_after = Pt(2)
            run = p.add_run(content)
            _doc_set_font(
                run,
                title_font if block.get("bold") else body_font,
                float(block.get("sizePt") or body_size),
                bold=bool(block.get("bold")),
                color=block.get("color"),
            )
        elif kind == "title":
            content = _resolve(block.get("text") or "", values)
            if not content:
                continue
            p = doc.add_paragraph()
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER if layout in ("gov", "contract") else WD_ALIGN_PARAGRAPH.LEFT
            p.paragraph_format.space_before = Pt(6)
            p.paragraph_format.space_after = Pt(12 if layout == "gov" else 10)
            run = p.add_run(content)
            _doc_set_font(run, title_font, 22 if layout == "gov" else 20, bold=True, color="111827")
        elif kind == "heading":
            content = _resolve(block.get("text") or "", values)
            if not content:
                continue
            p = doc.add_paragraph()
            p.paragraph_format.space_before = Pt(12)
            p.paragraph_format.space_after = Pt(5)
            run = p.add_run(content)
            _doc_set_font(
                run,
                "黑体" if layout == "gov" else title_font,
                16 if layout == "gov" else 13.5,
                bold=True,
                color="111827" if layout == "gov" else accent,
            )
        elif kind == "paragraph":
            resolved = _resolve(block.get("text") or "", values)
            if not resolved:
                continue
            for line in [x.strip() for x in resolved.splitlines() if x.strip()]:
                p = doc.add_paragraph()
                align = block.get("align") or "justify"
                p.alignment = {
                    "left": WD_ALIGN_PARAGRAPH.LEFT,
                    "center": WD_ALIGN_PARAGRAPH.CENTER,
                    "right": WD_ALIGN_PARAGRAPH.RIGHT,
                    "justify": WD_ALIGN_PARAGRAPH.JUSTIFY,
                }.get(align, WD_ALIGN_PARAGRAPH.JUSTIFY)
                p.paragraph_format.space_after = Pt(0 if layout == "gov" else 4)
                if layout == "gov":
                    p.paragraph_format.line_spacing = Pt(28)
                size = float(block.get("sizePt") or body_size)
                if block.get("indent"):
                    p.paragraph_format.first_line_indent = Pt(size * 2)
                run = p.add_run(line)
                _doc_set_font(
                    run,
                    body_font,
                    size,
                    bold=bool(block.get("bold")),
                    color=block.get("color") or "111827",
                )
        elif kind == "bullets":
            for line in _lines(_resolve(block.get("text") or "", values)):
                p = doc.add_paragraph()
                p.paragraph_format.left_indent = Pt(body_size * 2)
                p.paragraph_format.first_line_indent = Pt(-body_size)
                p.paragraph_format.space_after = Pt(3)
                run = p.add_run(f"• {line}")
                _doc_set_font(run, body_font, body_size, color="111827")
        elif kind == "table":
            _doc_add_table(doc, block, values, layout, accent, body_font, body_size)
        elif kind == "divider":
            _doc_add_divider(doc, block.get("color") or accent)
        elif kind == "spacer":
            p = doc.add_paragraph()
            p.paragraph_format.space_after = Pt(int(block.get("pt") or 8))
        elif kind == "signature":
            _doc_add_signature(doc, block, values, body_font, accent)

    doc.save(path)
    check = Document(path)
    return {"kind": "doc", "paragraphs": len(check.paragraphs), "tables": len(check.tables)}


# ---------------------------------------------------------------------------
# Excel
# ---------------------------------------------------------------------------

def _xlsx_border(color="CBD5E1"):
    from openpyxl.styles import Border, Side

    side = Side(style="thin", color=color)
    return Border(left=side, right=side, top=side, bottom=side)


def _xlsx_style_range(ws, min_col, min_row, max_col, max_row, fill=None, border=None, alignment=None):
    from openpyxl.styles import Alignment, PatternFill
    from openpyxl.utils import get_column_letter

    for row in ws.iter_rows(min_row=min_row, max_row=max_row, min_col=min_col, max_col=max_col):
        for cell in row:
            if fill:
                cell.fill = PatternFill("solid", fgColor=_rgb(fill, "FFFFFF"))
            if border:
                cell.border = border
            if alignment:
                cell.alignment = alignment
    return [get_column_letter(i) for i in range(min_col, max_col + 1)]


def _xlsx_col_letter(index):
    from openpyxl.utils import get_column_letter

    return get_column_letter(index)


def _xlsx_replace_refs(template, columns, row_num):
    text = str(template or "").replace("{row}", str(row_num))
    for idx, column in enumerate(columns, start=1):
        text = text.replace("{" + column["key"] + "}", _xlsx_col_letter(idx))
    return text


def _xlsx_eval_formula(formula, numeric_cells):
    """Evaluate the small, trusted formula subset used by built-in templates."""
    expr = str(formula or "").lstrip("=").replace(" ", "")
    match = re.fullmatch(r"IF\(([A-Z]+\d+)=0,0,([A-Z]+\d+)/([A-Z]+\d+)\)", expr)
    if match:
        denom = numeric_cells.get(match.group(1))
        numerator = numeric_cells.get(match.group(2))
        divisor = numeric_cells.get(match.group(3))
        if denom is None or numerator is None or divisor is None:
            return None
        return 0 if denom == 0 or divisor == 0 else numerator / divisor
    match = re.fullmatch(r"([A-Z]+\d+)-([A-Z]+\d+)", expr)
    if match and match.group(1) in numeric_cells and match.group(2) in numeric_cells:
        return numeric_cells[match.group(1)] - numeric_cells[match.group(2)]
    return None


def _xlsx_inject_cached_values(path, cached_values):
    """Add cached formula results so in-app previews can display them before Excel recalculates."""
    if not cached_values:
        return
    import shutil
    import tempfile
    import zipfile

    def cell_pattern(coord):
        return re.compile(
            r'(<c\b[^>]*\br="' + re.escape(coord) + r'"[^>]*>)(.*?)(</c>)',
            re.DOTALL,
        )

    patterns = {coord: cell_pattern(coord) for coord in cached_values}
    tmp_path = path + ".cache.tmp"
    with zipfile.ZipFile(path, "r") as zin, zipfile.ZipFile(tmp_path, "w", zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            data = zin.read(item.filename)
            if item.filename == "xl/worksheets/sheet1.xml":
                xml = data.decode("utf-8")
                for coord, value in cached_values.items():
                    if value is None:
                        continue

                    def repl(match, cached=value):
                        attrs, inner, close = match.groups()
                        if "<f" not in inner:
                            return match.group(0)
                        inner = re.sub(r"<v>.*?</v>|<v\s*/>", "", inner, flags=re.DOTALL)
                        if isinstance(cached, float) and cached.is_integer():
                            text = str(int(cached))
                        else:
                            text = str(cached)
                        return f"{attrs}{inner}<v>{text}</v>{close}"

                    xml = patterns[coord].sub(repl, xml, count=1)
                data = xml.encode("utf-8")
            zout.writestr(item, data)
    shutil.move(tmp_path, path)


def render_sheet(spec, values, path):
    from openpyxl import Workbook, load_workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.worksheet.datavalidation import DataValidation
    from openpyxl.worksheet.page import PageMargins

    wb = Workbook()
    ws = wb.active
    ws.title = str(spec.get("sheetName") or "Sheet1")[:31]
    ws.sheet_view.showGridLines = False
    accent = _rgb(spec.get("accent"), "15803D")
    table_spec = spec.get("table") or {}
    columns = table_spec.get("columns") or []
    col_count = max(1, len(columns))
    last_col = _xlsx_col_letter(col_count)

    for idx, column in enumerate(columns, start=1):
        ws.column_dimensions[_xlsx_col_letter(idx)].width = float(column.get("width") or 16)

    title = _resolve(spec.get("title") or "", values) or "未命名表格"
    subtitle = _resolve(spec.get("subtitle") or "", values)
    ws.merge_cells(f"A1:{last_col}1")
    ws["A1"] = title
    ws["A1"].fill = PatternFill("solid", fgColor=accent)
    ws["A1"].font = Font(name="微软雅黑", size=18, bold=True, color="FFFFFF")
    ws["A1"].alignment = Alignment(horizontal="left", vertical="center")
    ws.row_dimensions[1].height = 34
    if subtitle:
        ws.merge_cells(f"A2:{last_col}2")
        ws["A2"] = subtitle
        ws["A2"].font = Font(name="微软雅黑", size=10, color="64748B")
        ws["A2"].alignment = Alignment(horizontal="left", vertical="center")

    meta = spec.get("meta") or []
    items_per_row = 3 if col_count >= 6 else 2
    block_size = max(2, math.ceil(col_count / items_per_row))
    meta_start = 4
    for i, item in enumerate(meta):
        row_num = meta_start + i // items_per_row
        slot = i % items_per_row
        label_col = 1 + slot * block_size
        value_col = label_col + 1
        if value_col > col_count:
            break
        label_cell = ws.cell(row=row_num, column=label_col, value=_resolve(item.get("label") or "", values))
        label_cell.fill = PatternFill("solid", fgColor="E2E8F0")
        label_cell.font = Font(name="微软雅黑", size=10, bold=True, color="334155")
        label_cell.alignment = Alignment(horizontal="center", vertical="center")
        label_cell.border = _xlsx_border()
        value_end = min(col_count, label_col + block_size - 1)
        if value_end > value_col:
            ws.merge_cells(start_row=row_num, start_column=value_col, end_row=row_num, end_column=value_end)
        value_cell = ws.cell(row=row_num, column=value_col, value=_resolve(item.get("text") or "", values))
        value_cell.font = Font(name="微软雅黑", size=10, color="111827")
        value_cell.alignment = Alignment(horizontal="left", vertical="center")
        for c in range(value_col, value_end + 1):
            ws.cell(row=row_num, column=c).border = _xlsx_border()

    meta_rows = math.ceil(len(meta) / items_per_row) if meta else 0
    header_row = meta_start + max(1, meta_rows) + 1
    ws.row_dimensions[header_row].height = 28
    for idx, column in enumerate(columns, start=1):
        cell = ws.cell(row=header_row, column=idx, value=str(column.get("label") or column.get("key") or ""))
        cell.fill = PatternFill("solid", fgColor=accent)
        cell.font = Font(name="微软雅黑", size=10.5, bold=True, color="FFFFFF")
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = _xlsx_border("FFFFFF")

    raw_rows = values.get(table_spec.get("field") or "")
    if not isinstance(raw_rows, list):
        raw_rows = []
    rows = [r for r in raw_rows if isinstance(r, dict) and any(_text(v) for v in r.values())]
    default_rows = max(0, int(table_spec.get("defaultRows") or 0))
    if not rows and default_rows:
        rows = [{} for _ in range(default_rows)]
    if not rows:
        rows = [{}]

    numeric_cells = {}
    cached_formula_values = {}
    first_data_row = header_row + 1
    for r_idx, row in enumerate(rows, start=first_data_row):
        ws.row_dimensions[r_idx].height = 23
        for c_idx, column in enumerate(columns, start=1):
            cell = ws.cell(row=r_idx, column=c_idx)
            if column.get("formula"):
                cell.value = _xlsx_replace_refs(column.get("formula"), columns, r_idx)
                cached = _xlsx_eval_formula(cell.value, numeric_cells)
                if cached is not None:
                    cached_formula_values[cell.coordinate] = cached
                    numeric_cells[cell.coordinate] = cached
            else:
                value = row.get(column.get("key"), "")
                col_type = column.get("type") or "text"
                if col_type == "date":
                    cell.value = _parse_date(value) or _text(value)
                elif col_type in ("number", "currency", "percent"):
                    number = _as_number(value)
                    if number is not None and col_type == "percent" and abs(number) > 1:
                        number = number / 100.0
                    cell.value = number if number is not None else _text(value)
                else:
                    cell.value = _text(value)
                if isinstance(cell.value, (int, float)) and not isinstance(cell.value, bool):
                    numeric_cells[cell.coordinate] = float(cell.value)
            col_type = column.get("type") or "text"
            if col_type == "date":
                cell.number_format = "yyyy-mm-dd"
                cell.alignment = Alignment(horizontal="center", vertical="center")
            elif col_type == "currency":
                cell.number_format = '¥#,##0.00'
                cell.alignment = Alignment(horizontal="right", vertical="center")
            elif col_type == "percent":
                cell.number_format = "0.0%"
                cell.alignment = Alignment(horizontal="right", vertical="center")
            elif col_type in ("number",):
                cell.number_format = "#,##0.##"
                cell.alignment = Alignment(horizontal="right", vertical="center")
            else:
                cell.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
            cell.font = Font(name="微软雅黑", size=10.5, color="111827")
            cell.border = _xlsx_border()
            if (r_idx - first_data_row) % 2 == 1:
                cell.fill = PatternFill("solid", fgColor="F8FAFC")

    last_data_row = first_data_row + len(rows) - 1
    for c_idx, column in enumerate(columns, start=1):
        if column.get("type") == "status":
            dv = DataValidation(type="list", formula1='"未开始,进行中,已完成,已延期"', allow_blank=True)
            ws.add_data_validation(dv)
            dv.add(f"{_xlsx_col_letter(c_idx)}{first_data_row}:{_xlsx_col_letter(c_idx)}{last_data_row}")

    current_row = last_data_row + 1
    for summary in spec.get("summary") or []:
        ws.row_dimensions[current_row].height = 26
        label_cell = ws.cell(row=current_row, column=1, value=_resolve(summary.get("label") or "合计", values))
        label_cell.fill = PatternFill("solid", fgColor="F1F5F9")
        label_cell.border = _xlsx_border()
        label_cell.font = Font(name="微软雅黑", size=10.5, bold=True, color="111827")
        label_cell.alignment = Alignment(horizontal="center", vertical="center")

        for c_idx, column in enumerate(columns, start=1):
            cell_spec = (summary.get("cells") or {}).get(column.get("key"))
            if not cell_spec or c_idx <= 1:
                continue
            cell = ws.cell(row=current_row, column=c_idx)
            kind = cell_spec.get("kind")
            col_letter = _xlsx_col_letter(c_idx)
            if kind == "sum":
                cell.value = f"=SUM({col_letter}{first_data_row}:{col_letter}{last_data_row})"
                values_in_range = [
                    numeric_cells.get(f"{col_letter}{r_idx}")
                    for r_idx in range(first_data_row, last_data_row + 1)
                ]
                cached = sum(v for v in values_in_range if v is not None)
                cached_formula_values[cell.coordinate] = cached
                numeric_cells[cell.coordinate] = cached
            elif kind == "average":
                cell.value = f"=AVERAGE({col_letter}{first_data_row}:{col_letter}{last_data_row})"
                values_in_range = [
                    numeric_cells.get(f"{col_letter}{r_idx}")
                    for r_idx in range(first_data_row, last_data_row + 1)
                ]
                numbers = [v for v in values_in_range if v is not None]
                cached = sum(numbers) / len(numbers) if numbers else 0
                cached_formula_values[cell.coordinate] = cached
                numeric_cells[cell.coordinate] = cached
            elif kind == "formula":
                cell.value = _xlsx_replace_refs(cell_spec.get("formula"), columns, current_row)
                cached = _xlsx_eval_formula(cell.value, numeric_cells)
                if cached is not None:
                    cached_formula_values[cell.coordinate] = cached
                    numeric_cells[cell.coordinate] = cached
            else:
                cell.value = _resolve(cell_spec.get("text") or "", values)
            cell.number_format = cell_spec.get("format") or "General"
            cell.font = Font(name="微软雅黑", size=10.5, bold=True, color="111827")
            cell.fill = PatternFill("solid", fgColor="F1F5F9")
            cell.border = _xlsx_border()
            cell.alignment = Alignment(horizontal="right" if kind != "text" else "left", vertical="center")
        for c in range(1, col_count + 1):
            cell = ws.cell(row=current_row, column=c)
            if not cell.fill.fgColor.rgb or cell.fill.fgColor.rgb == "00000000":
                cell.fill = PatternFill("solid", fgColor="F1F5F9")
            cell.border = _xlsx_border()
        current_row += 1

    notes = spec.get("notes") or []
    if notes:
        current_row += 1
        for note in notes:
            ws.merge_cells(start_row=current_row, start_column=1, end_row=current_row, end_column=col_count)
            cell = ws.cell(row=current_row, column=1, value=_resolve(note, values))
            cell.font = Font(name="微软雅黑", size=9.5, italic=True, color="64748B")
            cell.alignment = Alignment(horizontal="left", vertical="center")
            current_row += 1

    ws.freeze_panes = f"A{header_row + 1}"
    if len(columns) > 0:
        ws.auto_filter.ref = f"A{header_row}:{last_col}{last_data_row}"

    ws.page_setup.orientation = "landscape" if col_count >= 6 else "portrait"
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_margins = PageMargins(left=0.35, right=0.35, top=0.5, bottom=0.5, header=0.2, footer=0.2)
    ws.print_area = f"A1:{last_col}{max(1, current_row - 1)}"
    ws.oddFooter.center.text = "第 &[Page] 页，共 &[Pages] 页"
    ws.oddFooter.center.size = 9
    ws.oddFooter.center.color = "64748B"

    try:
        wb.calculation.fullCalcOnLoad = True
        wb.calculation.forceFullCalc = True
        wb.calculation.calcMode = "auto"
    except Exception:
        pass
    wb.save(path)
    _xlsx_inject_cached_values(path, cached_formula_values)
    check = load_workbook(path, data_only=False, read_only=False)
    try:
        summary = {
            "kind": "sheet",
            "sheets": check.sheetnames,
            "maxRow": check[check.sheetnames[0]].max_row,
            "maxColumn": check[check.sheetnames[0]].max_column,
        }
    finally:
        check.close()
    return summary


# ---------------------------------------------------------------------------
# PowerPoint
# ---------------------------------------------------------------------------

def _ppt_font(run, name="微软雅黑", size=16, bold=False, color="111827"):
    from pptx.dml.color import RGBColor
    from pptx.oxml.ns import qn
    from pptx.util import Pt

    run.font.name = name
    run.font.size = Pt(size)
    run.font.bold = bool(bold)
    run.font.color.rgb = RGBColor.from_string(_rgb(color))
    rpr = run._r.get_or_add_rPr()
    ea = rpr.find(qn("a:ea"))
    if ea is None:
        ea = rpr.makeelement(qn("a:ea"), {"typeface": name})
        rpr.append(ea)
    else:
        ea.set("typeface", name)


def _ppt_rect(slide, x, y, w, h, fill, line=None, radius=False):
    from pptx.dml.color import RGBColor
    from pptx.enum.shapes import MSO_SHAPE

    shape_type = MSO_SHAPE.ROUNDED_RECTANGLE if radius else MSO_SHAPE.RECTANGLE
    shape = slide.shapes.add_shape(shape_type, x, y, w, h)
    shape.fill.solid()
    shape.fill.fore_color.rgb = RGBColor.from_string(_rgb(fill, "FFFFFF"))
    if line:
        shape.line.color.rgb = RGBColor.from_string(_rgb(line))
        shape.line.width = 12700
    else:
        shape.line.fill.background()
    if radius:
        try:
            shape.adjustments[0] = 0.08
        except Exception:
            pass
    return shape


def _ppt_text(slide, x, y, w, h, text, size=18, color="111827", bold=False, align="left", valign="middle", margin=0.04):
    from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
    from pptx.util import Inches

    box = slide.shapes.add_textbox(x, y, w, h)
    tf = box.text_frame
    tf.clear()
    tf.word_wrap = True
    tf.margin_left = Inches(margin)
    tf.margin_right = Inches(margin)
    tf.margin_top = Inches(margin)
    tf.margin_bottom = Inches(margin)
    tf.vertical_anchor = {
        "top": MSO_ANCHOR.TOP,
        "middle": MSO_ANCHOR.MIDDLE,
        "bottom": MSO_ANCHOR.BOTTOM,
    }.get(valign, MSO_ANCHOR.MIDDLE)
    p = tf.paragraphs[0]
    p.alignment = {"left": PP_ALIGN.LEFT, "center": PP_ALIGN.CENTER, "right": PP_ALIGN.RIGHT}.get(align, PP_ALIGN.LEFT)
    run = p.add_run()
    run.text = _text(text)
    _ppt_font(run, size=size, bold=bold, color=color)
    return box


def _ppt_add_footer(slide, deck_title, page_num, accent):
    from pptx.util import Inches

    _ppt_rect(slide, Inches(0.62), Inches(7.08), Inches(12.08), Inches(0.012), "E2E8F0")
    _ppt_text(slide, Inches(0.64), Inches(7.1), Inches(9.0), Inches(0.24), deck_title, 9, "64748B", align="left", margin=0)
    _ppt_text(slide, Inches(11.72), Inches(7.1), Inches(0.9), Inches(0.24), str(page_num), 9, _rgb(accent), bold=True, align="right", margin=0)


def _ppt_add_content_title(slide, title, accent, deck_title, page_num):
    from pptx.util import Inches

    _ppt_rect(slide, Inches(0.62), Inches(0.56), Inches(0.1), Inches(0.64), accent)
    _ppt_text(slide, Inches(0.86), Inches(0.46), Inches(11.2), Inches(0.68), title, 24, "111827", bold=True, margin=0)
    _ppt_rect(slide, Inches(0.86), Inches(1.18), Inches(1.1), Inches(0.04), accent)
    _ppt_add_footer(slide, deck_title, page_num, accent)


def _ppt_bullet_lines(value):
    lines = _lines(value)
    if not lines:
        return ["请填写相关内容"]
    return lines[:8]


def _ppt_add_table(slide, x, y, w, h, columns, rows, accent):
    from pptx.dml.color import RGBColor
    from pptx.util import Inches

    max_rows = max(1, min(len(rows), 8))
    if not rows:
        rows = [{}]
    actual_rows = min(len(rows), max_rows)
    shape = slide.shapes.add_table(actual_rows + 1, len(columns), x, y, w, h)
    table = shape.table
    for c, column in enumerate(columns):
        table.cell(0, c).text = str(column.get("label") or column.get("key") or "")
        cell = table.cell(0, c)
        cell.fill.solid()
        cell.fill.fore_color.rgb = RGBColor.from_string(_rgb(accent))
        for p in cell.text_frame.paragraphs:
            p.alignment = 2
            for run in p.runs:
                _ppt_font(run, size=11, bold=True, color="FFFFFF")
    for r_idx in range(actual_rows):
        row = rows[r_idx] if isinstance(rows[r_idx], dict) else {}
        for c, column in enumerate(columns):
            cell = table.cell(r_idx + 1, c)
            cell.text = _text(row.get(column.get("key")))
            cell.fill.solid()
            cell.fill.fore_color.rgb = RGBColor.from_string("F8FAFC" if r_idx % 2 == 0 else "FFFFFF")
            for p in cell.text_frame.paragraphs:
                for run in p.runs:
                    _ppt_font(run, size=10.5, color="111827")
    return table


def render_slides(spec, values, path):
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
    from pptx.util import Inches, Pt

    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)
    accent = _rgb(spec.get("accent"), "0F766E")
    accent2 = _rgb(spec.get("accent2"), "D97706")
    deck_title = _text(values.get("title") or values.get("projectName") or "汇报")

    def add_slide():
        return prs.slides.add_slide(prs.slide_layouts[6])

    for page_index, item in enumerate(spec.get("slides") or [], start=1):
        layout = item.get("layout") or "bullets"
        slide = add_slide()

        if layout == "cover":
            _ppt_rect(slide, 0, 0, Inches(0.22), prs.slide_height, accent)
            _ppt_rect(slide, Inches(10.8), 0, Inches(2.53), prs.slide_height, "F8FAFC")
            _ppt_rect(slide, Inches(10.8), Inches(0.75), Inches(2.53), Inches(0.12), accent2)
            kicker = _resolve(item.get("kicker") or "", values)
            title = _resolve(item.get("title") or "", values) or deck_title
            subtitle = _resolve(item.get("subtitle") or "", values)
            presenter = _resolve(item.get("presenter") or "", values)
            date_text = _resolve(item.get("date") or "", values)
            if kicker:
                _ppt_text(slide, Inches(0.78), Inches(0.95), Inches(8.8), Inches(0.36), kicker, 13, accent, bold=True, margin=0)
            _ppt_text(slide, Inches(0.78), Inches(1.5), Inches(9.45), Inches(1.55), title, 34, "111827", bold=True, margin=0)
            _ppt_rect(slide, Inches(0.8), Inches(3.28), Inches(1.35), Inches(0.055), accent)
            if subtitle:
                _ppt_text(slide, Inches(0.8), Inches(3.58), Inches(8.9), Inches(0.64), subtitle, 18, "475569", margin=0)
            meta = "  |  ".join(x for x in (presenter, date_text) if x)
            if meta:
                _ppt_text(slide, Inches(0.8), Inches(6.38), Inches(8.9), Inches(0.34), meta, 11.5, "64748B", margin=0)
            _ppt_text(slide, Inches(11.25), Inches(2.75), Inches(1.55), Inches(1.25), "YANZHI", 12, "94A3B8", bold=True, align="center", margin=0)
            continue

        if layout == "section":
            _ppt_rect(slide, 0, 0, prs.slide_width, prs.slide_height, accent)
            number = _resolve(item.get("number") or "", values)
            title = _resolve(item.get("title") or "", values)
            subtitle = _resolve(item.get("subtitle") or "", values)
            if number:
                _ppt_text(slide, Inches(0.8), Inches(1.75), Inches(2.0), Inches(0.6), number, 20, "FFFFFF", bold=True, margin=0)
            _ppt_text(slide, Inches(0.8), Inches(2.35), Inches(11.2), Inches(1.25), title, 34, "FFFFFF", bold=True, margin=0)
            if subtitle:
                _ppt_text(slide, Inches(0.82), Inches(3.72), Inches(10.6), Inches(0.6), subtitle, 17, "E2E8F0", margin=0)
            continue

        title = _resolve(item.get("title") or "", values)
        _ppt_add_content_title(slide, title, accent, deck_title, page_index)

        if layout == "bullets":
            lines = _ppt_bullet_lines(_resolve(item.get("items") or "", values))
            _ppt_rect(slide, Inches(0.86), Inches(1.62), Inches(0.08), Inches(4.95), accent)
            box = slide.shapes.add_textbox(Inches(1.12), Inches(1.55), Inches(11.1), Inches(5.05))
            tf = box.text_frame
            tf.clear()
            tf.word_wrap = True
            for idx, line in enumerate(lines):
                p = tf.paragraphs[0] if idx == 0 else tf.add_paragraph()
                p.space_after = Pt(12)
                p.level = 0
                run = p.add_run()
                run.text = f"•  {line}"
                _ppt_font(run, size=18 if len(lines) <= 5 else 16, color="1F2937")
            footnote = _resolve(item.get("footnote") or "", values)
            if footnote:
                _ppt_text(slide, Inches(1.12), Inches(6.55), Inches(10.8), Inches(0.3), footnote, 10, "64748B", margin=0)

        elif layout == "twoCol":
            left_title = _resolve(item.get("leftTitle") or "", values)
            right_title = _resolve(item.get("rightTitle") or "", values)
            left_items = _ppt_bullet_lines(_resolve(item.get("left") or "", values))[:6]
            right_items = _ppt_bullet_lines(_resolve(item.get("right") or "", values))[:6]
            _ppt_rect(slide, Inches(0.86), Inches(1.58), Inches(5.74), Inches(4.95), "F8FAFC", line="E2E8F0", radius=True)
            _ppt_rect(slide, Inches(6.72), Inches(1.58), Inches(5.74), Inches(4.95), "FFF7ED", line="FED7AA", radius=True)
            _ppt_text(slide, Inches(1.12), Inches(1.84), Inches(5.1), Inches(0.42), left_title, 15, accent, bold=True, margin=0)
            _ppt_text(slide, Inches(6.98), Inches(1.84), Inches(5.1), Inches(0.42), right_title, 15, accent2, bold=True, margin=0)
            _ppt_text(slide, Inches(1.12), Inches(2.38), Inches(5.05), Inches(3.82), "\n".join(f"•  {x}" for x in left_items), 15, "334155", margin=0)
            _ppt_text(slide, Inches(6.98), Inches(2.38), Inches(5.05), Inches(3.82), "\n".join(f"•  {x}" for x in right_items), 15, "334155", margin=0)

        elif layout == "metrics":
            rows = values.get(item.get("field") or "")
            if not isinstance(rows, list):
                rows = []
            rows = [r for r in rows if isinstance(r, dict) and any(_text(v) for v in r.values())]
            rows = rows[:3] if rows else [{"value": "—", "label": "指标", "note": "请填写"}]
            gap = 0.28
            card_w = (11.6 - gap * (len(rows) - 1)) / len(rows)
            for idx, row in enumerate(rows):
                x = 0.86 + idx * (card_w + gap)
                _ppt_rect(slide, Inches(x), Inches(1.72), Inches(card_w), Inches(4.35), "F8FAFC", line="E2E8F0", radius=True)
                _ppt_rect(slide, Inches(x), Inches(1.72), Inches(card_w), Inches(0.08), accent if idx % 2 == 0 else accent2)
                _ppt_text(slide, Inches(x + 0.25), Inches(2.35), Inches(card_w - 0.5), Inches(1.15), _text(row.get("value")) or "—", 34, accent if idx % 2 == 0 else accent2, bold=True, align="center", margin=0)
                _ppt_text(slide, Inches(x + 0.25), Inches(3.75), Inches(card_w - 0.5), Inches(0.5), _text(row.get("label")), 16, "111827", bold=True, align="center", margin=0)
                _ppt_text(slide, Inches(x + 0.25), Inches(4.4), Inches(card_w - 0.5), Inches(0.8), _text(row.get("note")), 11.5, "64748B", align="center", valign="top", margin=0)

        elif layout == "table":
            columns = item.get("columns") or []
            rows = values.get(item.get("field") or "")
            if not isinstance(rows, list):
                rows = []
            rows = [r for r in rows if isinstance(r, dict) and any(_text(v) for v in r.values())]
            if not rows:
                rows = [{}]
            _ppt_add_table(slide, Inches(0.86), Inches(1.65), Inches(11.6), Inches(4.8), columns, rows, accent)

        elif layout == "closing":
            subtitle = _resolve(item.get("subtitle") or "", values)
            _ppt_rect(slide, 0, Inches(6.92), prs.slide_width, Inches(0.58), accent)
            _ppt_text(slide, Inches(1.0), Inches(2.45), Inches(11.33), Inches(1.15), title, 34, "111827", bold=True, align="center", margin=0)
            _ppt_rect(slide, Inches(5.82), Inches(3.82), Inches(1.7), Inches(0.06), accent2)
            if subtitle:
                _ppt_text(slide, Inches(1.0), Inches(4.12), Inches(11.33), Inches(0.55), subtitle, 16, "64748B", align="center", margin=0)

    prs.core_properties.title = deck_title
    prs.save(path)
    check = Presentation(path)
    return {"kind": "slides", "slides": len(check.slides)}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["render"])
    parser.add_argument("--json-file", required=True)
    parser.add_argument("--path", required=True)
    args = parser.parse_args()

    try:
        with open(args.json_file, "r", encoding="utf-8") as fh:
            payload = json.load(fh)
        spec = payload.get("renderSpec") or {}
        values = payload.get("values") or {}
        engine = spec.get("engine")
        target_dir = os.path.dirname(os.path.abspath(args.path))
        if target_dir:
            os.makedirs(target_dir, exist_ok=True)
        if engine == "doc":
            result = render_doc(spec, values, args.path)
        elif engine == "sheet":
            result = render_sheet(spec, values, args.path)
        elif engine == "slides":
            result = render_slides(spec, values, args.path)
        else:
            raise ValueError(f"不支持的模板引擎: {engine}")
        if not os.path.isfile(args.path) or os.path.getsize(args.path) <= 0:
            raise ValueError("模板渲染后未产生有效文件")
        result["path"] = args.path
        result["size"] = os.path.getsize(args.path)
        print(json.dumps({"ok": True, "result": result}, ensure_ascii=False))
    except Exception as exc:
        _fail(f"{type(exc).__name__}: {exc}")


if __name__ == "__main__":
    main()
