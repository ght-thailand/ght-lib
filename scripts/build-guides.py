"""แปลงคู่มือ Markdown เป็น Word (A4, TH Sarabun New) ลง docs/guides/
   python scripts/build-guides.py        ต้องมี: pip install python-docx pythainlp pillow
แก้เนื้อหาที่ไฟล์ .md เท่านั้น แล้วรันใหม่ รองรับเฉพาะ Markdown ที่คู่มือสองเล่มนี้ใช้"""
import re
from copy import deepcopy
from pathlib import Path

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor
from PIL import Image
from pythainlp import word_tokenize

DOCS = Path(__file__).resolve().parent.parent / 'docs'
OUT = DOCS / 'guides'
GUIDES = [('05-admin-guide.md', 'คู่มือติดตั้งระบบห้องสมุด (ผู้ดูแล)'), ('06-user-guide.md', 'คู่มือใช้งานระบบห้องสมุด (ครู)'), ('07-quick-register.md', 'วิธีลงทะเบียนหนังสือแบบเร็ว'), ('08-pilot-checklist.md', 'ใบเช็กลิสต์ทดสอบระบบห้องสมุด')]
FONT, SIZE, BRAND, WIDTH = 'TH Sarabun New', 16, '0B6E6E', 16.5
MAX_IMG_WIDTH, MAX_IMG_HEIGHT = 13.5, 9.5
INLINE = re.compile(r'(\*\*.+?\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))')


def thai(text):
    """แทรก zero-width space ระหว่างคำไทย ให้ Word ตัดบรรทัดถูกที่"""
    return re.sub(r'[฀-๿]+', lambda m: '​'.join(word_tokenize(m[0], engine='newmm')), text)


def el(tag, **attrs):
    e = OxmlElement(tag)
    for k, v in attrs.items():
        e.set(qn('w:' + k), str(v))
    return e


def set_font(rpr, size):
    fonts = rpr.get_or_add_rFonts()
    for k in list(fonts.attrib):
        del fonts.attrib[k]
    for k in ('ascii', 'hAnsi', 'cs', 'eastAsia'):
        fonts.set(qn('w:' + k), FONT)
    for old in rpr.findall(qn('w:szCs')):
        rpr.remove(old)
    sz = rpr.find(qn('w:sz'))
    cs = el('w:szCs', val=int(size * 2))
    sz.addnext(cs) if sz is not None else rpr.append(cs)


def shade(pr, fill):
    pr.append(el('w:shd', val='clear', color='auto', fill=fill))


def add_text(p, text, bold=False, color=None):
    for part in INLINE.split(text):
        if not part:
            continue
        b, c = bold, color
        if part.startswith('**'):
            part, b = part[2:-2], True
        elif part.startswith('`'):
            part, c = part[1:-1], '8A3B12'
        elif part.startswith('['):
            part = re.match(r'\[([^\]]+)\]', part)[1]
        part = part.replace('`', '')
        run = p.add_run(thai(part))
        if b:
            run.bold = True
            run.font.cs_bold = True
        if c:
            run.font.color.rgb = RGBColor.from_string(c)


def field(p, code):
    r = p.add_run()
    r._r.append(el('w:fldChar', fldCharType='begin'))
    t = el('w:instrText')
    t.text = code
    r._r.append(t)
    r._r.append(el('w:fldChar', fldCharType='end'))


def new_doc(title):
    d = Document()
    s = d.sections[0]
    s.page_width, s.page_height = Cm(21), Cm(29.7)
    s.left_margin = s.right_margin = Cm((21 - WIDTH) / 2)
    s.top_margin = s.bottom_margin = Cm(2)
    d.core_properties.title, d.core_properties.author = title, 'มูลนิธิ Global Hope Thailand'
    for name, size, before, after in [('Normal', SIZE, 0, 4), ('Title', 30, 0, 6), ('Heading 1', 22, 16, 4), ('Heading 2', 18, 10, 2),
                                      ('List Bullet', SIZE, 0, 2), ('List Bullet 2', SIZE, 0, 2), ('List Number', SIZE, 0, 2), ('Caption', 14, 0, 10)]:
        st = d.styles[name]
        st.font.size = Pt(size)
        set_font(st.element.get_or_add_rPr(), size)
        f = st.paragraph_format
        f.space_before, f.space_after, f.line_spacing = Pt(before), Pt(after), 1.0
        if name in ('Title', 'Heading 1', 'Heading 2'):
            st.font.bold = st.font.cs_bold = True
            st.font.color.rgb = RGBColor.from_string(BRAND)
            f.keep_with_next = True
    d.styles['Caption'].font.bold = False
    d.styles['Caption'].font.color.rgb = RGBColor(0x55, 0x55, 0x55)
    border = d.styles['Title'].element.pPr.find(qn('w:pBdr'))
    if border is not None:
        d.styles['Title'].element.pPr.remove(border)
    s.header_distance = Cm(0.6)
    head = s.header.paragraphs[0]
    head.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    head.add_run().add_picture(str(DOCS / 'img/ght-logo.png'), width=Cm(1.2))
    foot = s.footer.paragraphs[0]
    foot.add_run(thai(title) + ' · หน้า ')
    field(foot, 'PAGE')
    return d


def new_numbering(d):
    """รายการเลขชุดใหม่ที่เริ่มที่ 1 (แยก abstractNum ต่อรายการ เพราะ Word นับผิดเมื่อหลายรายการใช้ตัวเดียวกัน)"""
    numbering = d.part.numbering_part.numbering_definitions._numbering
    base = numbering.num_having_numId(d.styles['List Number'].element.pPr.numPr.numId.val).abstractNumId.val
    abstracts = numbering.findall(qn('w:abstractNum'))
    a = deepcopy(next(x for x in abstracts if x.get(qn('w:abstractNumId')) == str(base)))
    a.set(qn('w:abstractNumId'), str(len(abstracts)))
    for tag in ('w:nsid', 'w:tmpl'):
        e = a.find(qn(tag))
        if e is not None:
            e.set(qn('w:val'), f'{0x51000000 + len(abstracts):08X}')
    for lvl in a.findall(qn('w:lvl')):
        for e in lvl.findall(qn('w:pStyle')):
            lvl.remove(e)
    abstracts[-1].addnext(a)
    return numbering.add_num(len(abstracts)).numId


def use_number(p, num_id):
    pr = p._p.get_or_add_pPr().get_or_add_numPr()
    pr.get_or_add_ilvl().val = 0
    pr.get_or_add_numId().val = num_id


def add_table(d, rows):
    head, body = rows[0], rows[2:]
    blank = all(not r[-1] for r in body)
    t = d.add_table(rows=0, cols=len(head), style='Table Grid')
    t.alignment, t.autofit = WD_TABLE_ALIGNMENT.CENTER, False
    longest = [max(len(r[i]) for r in [head] + body) for i in range(len(head))]
    weight = [1, 2] if blank else [min(max(n, 10), 60) ** 0.7 for n in longest]
    widths = [WIDTH * w / sum(weight) for w in weight]
    for n, r in enumerate([head] + body):
        row = t.add_row()
        row._tr.get_or_add_trPr().append(el('w:cantSplit'))
        if n and not any(r):
            row._tr.trPr.append(el('w:trHeight', val=int(Cm(1).twips), hRule='atLeast'))  # แถวว่างให้เขียนด้วยมือ
        if n == 0:
            row._tr.trPr.append(el('w:tblHeader'))
        for cell, text, w in zip(row.cells, r, widths):
            cell.width = Cm(w)
            p = cell.paragraphs[0]
            p.paragraph_format.space_after = Pt(2)
            p.paragraph_format.keep_with_next = n == 0 or (len(body) <= 7 and n < len(body))
            add_text(p, text, bold=n == 0, color='FFFFFF' if n == 0 else None)
            if n == 0:
                shade(cell._tc.get_or_add_tcPr(), BRAND)
    for col, w in zip(t.columns, widths):
        col.width = Cm(w)
    gap = d.add_paragraph().paragraph_format
    gap.space_after, gap.line_spacing = Pt(0), Pt(8)


def add_image(d, alt, path):
    w, h = Image.open(path).size
    width = min(MAX_IMG_WIDTH, MAX_IMG_HEIGHT * w / h, w * 0.0095)  # ภาพเล็กไม่ขยายจนตัวหนังสือใหญ่กว่าภาพอื่นมาก
    p = d.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.keep_with_next = True
    p.paragraph_format.space_before = Pt(6)
    pic = p.add_run().add_picture(str(path), width=Cm(width))
    pic._inline.docPr.set('descr', alt)
    line = el('a:ln', )
    line.set('w', '6350')
    fill = OxmlElement('a:solidFill')
    color = OxmlElement('a:srgbClr')
    color.set('val', 'BBBBBB')
    fill.append(color)
    line.append(fill)
    pic._inline.graphic.graphicData.pic.spPr.append(line)
    c = d.add_paragraph(style='Caption')
    c.alignment = WD_ALIGN_PARAGRAPH.CENTER
    add_text(c, alt)


def build(md, title):
    d = new_doc(title)
    lines = re.sub(r'<!--.*?-->', '', (DOCS / md).read_text(encoding='utf-8'), flags=re.S).split('\n')
    i, num_id, para = 0, None, None
    while i < len(lines):
        line = lines[i]
        i += 1
        if not line.strip() or line == '---':
            para = None
            continue
        numbered = re.match(r'\d+\. (.+)', line)
        if not numbered and not line.startswith('   '):
            num_id = None
        if m := re.match(r'(#+) (.+)', line):
            d.add_paragraph(thai(m[2]), style=['Title', 'Heading 1', 'Heading 2'][len(m[1]) - 1])
            para = None
        elif m := re.match(r'!\[(.+)\]\((.+)\)', line):
            add_image(d, m[1], DOCS / m[2])
            para = None
        elif line.startswith('|'):
            rows = [line]
            while i < len(lines) and lines[i].startswith('|'):
                rows.append(lines[i])
                i += 1
            add_table(d, [[c.strip() for c in r.strip()[1:-1].split('|')] for r in rows])
            para = None
        elif m := re.match(r'- \[ \] (.+)', line):
            p = d.add_paragraph()
            p.paragraph_format.left_indent, p.paragraph_format.first_line_indent = Cm(0.8), Cm(-0.8)
            p.paragraph_format.line_spacing = Pt(SIZE * 1.25)  # ☐ ใช้ฟอนต์สำรองที่บรรทัดสูงกว่าปกติมาก ตรึงไว้ให้ใกล้บรรทัดปกติ
            add_text(p, '☐  ' + m[1])
        elif m := re.match(r'( *)- (.+)', line):
            add_text(d.add_paragraph(style='List Bullet 2' if m[1] else 'List Bullet'), m[2])
        elif numbered:
            p = d.add_paragraph(style='List Number')
            num_id = num_id or new_numbering(d)
            use_number(p, num_id)
            add_text(p, numbered[1])
        elif line.startswith('> '):
            p = d.add_paragraph()
            p.paragraph_format.left_indent = p.paragraph_format.right_indent = Cm(0.3)
            p.paragraph_format.space_before, p.paragraph_format.space_after = Pt(6), Pt(8)
            ppr = p._p.get_or_add_pPr()
            shd = el('w:shd', val='clear', color='auto', fill='FFF3D6')
            bdr = el('w:pBdr')
            bdr.append(el('w:left', val='single', sz=24, space=6, color='D08A00'))
            ppr.insert_element_before(bdr, 'w:shd', 'w:spacing', 'w:ind', 'w:jc', 'w:rPr')
            ppr.insert_element_before(shd, 'w:spacing', 'w:ind', 'w:jc', 'w:rPr')
            add_text(p, line[2:])
        else:
            if para is not None:
                para.add_run().add_break()
            else:
                para = d.add_paragraph()
                para.paragraph_format.keep_with_next = i < len(lines) - 1 and lines[i] == '' and lines[i + 1].startswith(('|', '- ', '1. '))
            add_text(para, line)
    OUT.mkdir(exist_ok=True)
    d.save(OUT / (title + '.docx'))
    print('docs/guides/' + title + '.docx')


for guide in GUIDES:
    build(*guide)
