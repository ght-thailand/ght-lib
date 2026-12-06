"""ไฟล์ Excel แม่แบบให้โรงเรียนแบ่งกันกรอกหนังสือและสมาชิก แล้วคัดลอกไปวางในหน้า "นำเข้าจากไฟล์"
หัวคอลัมน์อ่านจาก app/registry.js จึงตรงกับตัวนำเข้าเสมอ
    python scripts/build-template.py      → docs/guides/แม่แบบกรอกหนังสือและสมาชิก.xlsx"""
import json
import re
from pathlib import Path

from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.worksheet.datavalidation import DataValidation

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'docs' / 'guides' / 'แม่แบบกรอกหนังสือและสมาชิก.xlsx'
ROWS = 500
BRAND = '0E6B6B'
FONT = 'TH Sarabun New'

registry = (ROOT / 'app' / 'registry.js').read_text(encoding='utf-8')
reports = (ROOT / 'app' / 'reports.js').read_text(encoding='utf-8')
generated = (ROOT / 'src' / 'GeneratedData.js').read_text(encoding='utf-8')


def js_array(src, pattern):
    return json.loads(re.search(pattern, src, re.S)[1].replace("'", '"'))


book_headers = js_array(registry, r'BOOK_TEMPLATE = \{\s*headers: (\[.*?\])')
member_headers = js_array(registry, r'MEMBER_TEMPLATE = \{\s*headers: (\[.*?\])')
member_types = js_array(registry, r"member_type: (\['นักเรียน'.*?\])")
classes = js_array(reports, r'CLASS_ORDER = (\[.*?\])')
classes = [c for c in classes if '.' in c]
dewey = js_array(reports, r'var DEWEY = (\[\[.*?\]\]);')
colors = {m[1]: (m[2], m[3]) for m in re.finditer(r'"key":"color_([^"]+)","value":"#(\w{6})","description":"[^"]*\(([^—)]+)', generated)}

DEWEY_HINT = {'000': 'สารานุกรม คอมพิวเตอร์', '100': 'จิตวิทยา จริยธรรม', '200': 'พุทธศาสนา ศาสนาอื่น', '300': 'สังคม การเมือง กฎหมาย การศึกษา ประเพณี',
              '400': 'ภาษาไทย ภาษาอังกฤษ พจนานุกรมภาษา', '500': 'คณิตศาสตร์ ดาราศาสตร์ ฟิสิกส์ เคมี พืช สัตว์', '600': 'การแพทย์ สุขภาพ เกษตร อาหาร งานช่าง',
              '700': 'ศิลปะ ดนตรี กีฬา เกม', '800': 'วรรณคดี กวีนิพนธ์', '900': 'ประวัติศาสตร์ ภูมิศาสตร์ ชีวประวัติ ท่องเที่ยว',
              'ด': 'นิทานภาพ หนังสือภาพสำหรับเด็กเล็ก', 'ย': 'หนังสือเยาวชน การ์ตูนความรู้', 'น': 'นวนิยาย', 'รส': 'รวมเรื่องสั้น',
              'อ': 'พจนานุกรม สารานุกรม (อ่านในห้องเท่านั้น ระบบไม่ให้ยืม)'}
NOTES = {'ชื่อเรื่อง': 'ต้องมี', 'เลขหมู่': 'ดูแท็บ "ตารางหมวด" ใส่แค่หมวดใหญ่ก็ได้ เช่น 500', 'จำนวนเล่ม': 'เว้นว่าง = 1 เล่ม',
         'ชื่อ': 'ต้องมี', 'ชั้น': 'เลือกจากรายการ', 'ประเภท': 'เว้นว่างได้ถ้าเป็นนักเรียนที่มีชั้น'}
WIDTH = {'ชื่อเรื่อง': 40, 'ผู้แต่ง': 22, 'สำนักพิมพ์': 20, 'ที่เก็บ': 14, 'แหล่งที่มา': 14, 'ชื่อ': 16, 'นามสกุล': 18, 'รหัสนักเรียน': 13}

base = Font(name=FONT, size=16)
head = Font(name=FONT, size=16, bold=True, color='FFFFFF')
fill = PatternFill('solid', fgColor=BRAND)


def data_sheet(ws, headers, required, lists):
    ws.append(headers)
    for c in ws[1]:
        c.font, c.fill, c.alignment = head, fill, Alignment(horizontal='center')
        if c.value in NOTES:
            c.comment = Comment(NOTES[c.value], 'GHT', width=220, height=60)
    for i, h in enumerate(headers, 1):
        col = ws.cell(1, i).column_letter
        ws.column_dimensions[col].width = WIDTH.get(h, 11)
        if h in required:
            ws.cell(1, i).fill = PatternFill('solid', fgColor='B23B3B')
        for r in range(2, ROWS + 2):
            cell = ws.cell(r, i)
            cell.font = base
            if h in ('เลขหมู่', 'ปีพิมพ์', 'รหัสนักเรียน', 'ห้อง'):
                cell.number_format = '@'  # กัน Excel ตัดเลข 0 นำหน้า เช่น 004
        if h in lists:
            dv = DataValidation(type='list', formula1='"' + ','.join(lists[h]) + '"', allow_blank=True)
            ws.add_data_validation(dv)
            dv.add(f'{col}2:{col}{ROWS + 1}')
    ws.freeze_panes = 'A2'


wb = Workbook()
how = wb.active
how.title = 'วิธีใช้'
steps = ['วิธีใช้ไฟล์นี้',
         '1. กรอกหนังสือในแท็บ "กรอกหนังสือ" แถวละ 1 ชื่อเรื่อง ช่องหัวสีแดงต้องมี ช่องอื่นเว้นว่างได้',
         '2. เรื่องเดียวกันหลายเล่ม กรอกแถวเดียว แล้วใส่ "จำนวนเล่ม"',
         '3. แบ่งกันกรอกได้ ให้แต่ละคนใช้สำเนาไฟล์ของตัวเอง หรืออัปโหลดขึ้น Google Drive แล้วเปิดด้วย Google ชีตเพื่อกรอกพร้อมกัน',
         '4. ตอนนำเข้า เลือกตั้งแต่หัวตาราง (แถว 1) ถึงแถวสุดท้ายที่กรอก แล้วกด Ctrl+C (ชี้ที่หัวคอลัมน์เพื่อดูคำอธิบาย)',
         '5. ในหน้าเว็บห้องสมุด แท็บหนังสือ → 📥 นำเข้าจากไฟล์ → คลิกช่องว่าง กด Ctrl+V → ตรวจตัวอย่าง → นำเข้า',
         '6. นำเข้าซ้ำได้ ระบบข้ามเรื่องที่มีอยู่แล้ว ถ้าเน็ตหลุดกลางทางให้นำเข้าอีกครั้ง',
         '7. รายชื่อนักเรียนใช้แท็บ "กรอกสมาชิก" แล้วนำเข้าที่แท็บสมาชิกในหน้าเว็บแบบเดียวกัน',
         '',
         'ตัวอย่างการกรอกหนังสือ',
         ]
for s in steps:
    how.append([s])
how.append(book_headers)
how.append(['คอมพิวเตอร์สำหรับเด็ก', 'วิทยา เก่งกล้า', 'สำนักพิมพ์ตัวอย่าง', '2565', '004', '2', '160', 'ตู้ 1 ชั้น 2', 'บริจาค'][:len(book_headers)])
how.append(['กระต่ายกับเต่า', '', '', '', 'ด', '3'] + [''] * (len(book_headers) - 6))
for row in how.iter_rows():
    for c in row:
        c.font = base
how['A1'].font = Font(name=FONT, size=22, bold=True, color=BRAND)
how['A10'].font = Font(name=FONT, size=18, bold=True, color=BRAND)
for c in how[11]:
    c.font, c.fill = head, fill
how.column_dimensions['A'].width = 30
for col in 'BCDEFGHI':
    how.column_dimensions[col].width = 14

data_sheet(wb.create_sheet('กรอกหนังสือ'), book_headers, {'ชื่อเรื่อง'}, {})
data_sheet(wb.create_sheet('กรอกสมาชิก'), member_headers, {'ชื่อ'}, {'ชั้น': classes, 'ประเภท': member_types})

ref = wb.create_sheet('ตารางหมวด')
ref.append(['เลขหมู่', 'หมวด', 'ตัวอย่างหนังสือ', 'สีแถบ'])
for code, name in dewey:
    hexc, cname = colors[code]
    ref.append([code, name, DEWEY_HINT[code], cname.strip()])
    ref.cell(ref.max_row, 4).fill = PatternFill('solid', fgColor=hexc)
    ref.cell(ref.max_row, 1).number_format = '@'
ref.append([])
ref.append(['ใส่แค่หมวดใหญ่ก่อนได้ (เช่น 500) แล้วค่อยแก้ให้ละเอียดทีหลัง (เช่น 595.7) ที่แท็บหนังสือ → แก้ไข'])
for row in ref.iter_rows():
    for c in row:
        c.font = base
for c in ref[1]:
    c.font, c.fill = head, fill
for col, w in zip('ABCD', (10, 28, 48, 16)):
    ref.column_dimensions[col].width = w

wb.active = 1
OUT.parent.mkdir(exist_ok=True)
wb.save(OUT)
print(OUT.relative_to(ROOT).as_posix())
