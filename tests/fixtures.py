"""fixtures.py DIR: made-up files for the tests and pictures. Nothing in them is about anyone.

  uv run -q --with openpyxl==3.1.5 --with python-pptx==1.0.2 --with python-docx==1.2.0 --with fpdf2==2.9.0 python tests/fixtures.py DIR"""
import datetime, os, sys
out = sys.argv[1]; os.makedirs(out, exist_ok=True)
at = lambda name: os.path.join(out, name)
LINE = 'The harbour sensors report every ten minutes, and the log keeps each reading with the hour it was taken. '


def pdf(name, pages, columns=1):
    from fpdf import FPDF
    d = FPDF(format='A4'); d.set_auto_page_break(False); heads = {1: 'Harbour survey', 2: 'Methods', 4: 'Results', 6: 'What follows'}
    for n in range(1, pages + 1):
        d.add_page(); d.set_font('Times', size=9); d.text(20, 10, 'Harbour survey, working paper'); d.text(105, 290, str(n))
        d.set_xy(20, 20)
        if n in heads:
            d.start_section(heads[n]); d.set_font('Times', 'B', 20 if n == 1 else 15); d.multi_cell(170, 9, heads[n], new_x='LMARGIN', new_y='NEXT'); d.ln(3)
        d.set_font('Times', size=11); top = d.get_y(); wide = 170 if columns == 1 else 80
        for c in range(columns):
            d.set_xy(20 + c * 90, top)
            for k in range(5 if columns == 1 else 4):
                d.set_x(20 + c * 90); d.multi_cell(wide, 5.2, 'Page %d column %d paragraph %d. ' % (n, c + 1, k + 1) + LINE * 3 + ('A lighthouse needle sits here.' if n in (3, 9) and k == 2 and c == 0 else ''), align='J'); d.ln(2.6)
        if n == 2:
            for item in ('calm water', 'a rising tide', 'fog'):
                d.set_x(24); d.multi_cell(150, 5.2, '- ' + item, new_x='LMARGIN', new_y='NEXT')
    d.output(at(name))


def xlsx(name):
    import openpyxl
    from openpyxl.styles import Font
    b = openpyxl.Workbook(); s = b.active; s.title = 'Readings'; s.freeze_panes = 'A2'
    s.append(['Station', 'Date', 'Level (m)', 'Change', 'Cost', 'Checked', 'Remarks', *('Sensor %d' % k for k in range(1, 15))])
    for c in s[1]: c.font = Font(bold=True)
    for k in range(1, 621):
        s.append(['Pier %d' % (k % 7 + 1), datetime.date(2026, 1, 1) + datetime.timedelta(days=k), 1.5 + (k % 40) / 13, (k % 9 - 4) / 50, 1200.5 * (k % 5), k % 3 == 0,
                  'Readings were taken twice because the first pass ran during fog and two of the sensors disagreed.' if k % 11 == 0 else 'ok', *((k * j) % 97 / 10 for j in range(1, 15))])
        r = s[k + 1]; r[1].number_format = 'd mmm yyyy'; r[2].number_format = '0.00'; r[3].number_format = '+0.0%;-0.0%;0.0%'; r[4].number_format = '"USD "#,##0.00'
    s['G300'] = 'a lighthouse needle'
    t = b.create_sheet('Totals'); t.append(['Station', 'Sum']); t.append(['Pier 1', '=SUM(Readings!C2:C90)']); t.append(['\u6e2f\u53e3\u4e00\u53f7', 41.5]); t.append(['Late', '#N/A'])
    h = b.create_sheet('Old'); h.append(['kept', 'hidden']); h.sheet_state = 'hidden'
    b.save(at(name))


def frozen(name):
    import openpyxl
    b = openpyxl.Workbook(); s = b.active; s.freeze_panes = 'A6'
    for row in (['Harbour totals'], ['Checked weekly'], ['Updated in March'], ['Place'], ['Station', 'Days'], *(['Pier %d' % k, k * 3] for k in range(1, 90))): s.append(row)
    b.save(at(name))


def pptx(name):
    from pptx import Presentation
    from pptx.util import Inches, Pt
    d = Presentation(); one = d.slides.add_slide(d.slide_layouts[0]); one.shapes.title.text = 'Harbour survey'; one.placeholders[1].text = 'What a year of readings shows'
    for n in range(2, 13):
        s = d.slides.add_slide(d.slide_layouts[1]); s.shapes.title.text = 'Finding %d' % (n - 1); body = s.placeholders[1].text_frame; body.text = 'Levels rose on %d days' % (n * 11)
        for k, text in enumerate(('Most of them in spring', 'None during fog')):
            p = body.add_paragraph(); p.text = text; p.level = k + 1 if k else 0
        if n % 2 == 0: s.notes_slide.notes_text_frame.text = 'Say why spring matters. A lighthouse needle hides in the notes.' if n == 8 else 'Pause here for questions.'
    s = d.slides.add_slide(d.slide_layouts[6])
    for c, (head, text) in enumerate((('Before', 'Readings by hand'), ('During', 'Both ways at once'), ('After', 'Sensors alone'))):
        for r, (words, size) in enumerate(((head, 24), (text, 14))):
            box = s.shapes.add_textbox(Inches(0.4 + 3.2 * c), Inches(2 + 0.75 * r), Inches(2.7), Inches(0.5)); box.text_frame.text = words; box.text_frame.paragraphs[0].runs[0].font.size = Pt(size)
    t = s.shapes.add_table(3, 3, Inches(0.5), Inches(4.5), Inches(8), Inches(1.5)).table
    for r, row in enumerate((('Pier', 'Days', 'Mean level'), ('One', '120', '2.41'), ('Two', '98', '2.07'))):
        for c, text in enumerate(row): t.cell(r, c).text = text
    d.save(at(name))


def docx(name):
    import docx
    d = docx.Document(); d.add_heading('Harbour survey', 0); p = d.add_paragraph('A first paragraph, '); p.add_run('partly bold').bold = True; p.add_run(' and plain at the end.')
    for n, head in enumerate(('Alpha', 'Beta', 'Gamma', 'Delta')):
        d.add_heading(head, 1)
        for k in range(10):
            p = d.add_paragraph('%s paragraph %d. ' % (head, k) + LINE * 2 + ('A lighthouse needle sits here.' if k == 5 and n in (1, 3) else ''))
            if k == 1: d.add_comment(p.runs, text='Check %s against the log.' % head, author='Reviewer', initials='R')
        d.add_paragraph('A list item.', style='List Bullet'); d.add_paragraph('Another.', style='List Bullet')
    t = d.add_table(2, 2)
    for r in range(2):
        for c in range(2): t.cell(r, c).text = 'cell %d %d' % (r, c)
    d.save(at(name))


def letter(name):
    """Lines in the middle and at the right: said by the paragraph, by its style, by the style behind that, and taken back."""
    import docx
    from docx.enum.text import WD_ALIGN_PARAGRAPH as at_
    d = docx.Document(); base = d.styles.add_style('Middle', 1); base.paragraph_format.alignment = at_.CENTER; d.styles.add_style('Middle too', 1).base_style = base
    for words, style, how in (('A harbour letter whose title is so long that it takes two rows of the page it stands on', 'Title', at_.CENTER), ('By its style', 'Middle too', None), ('Taken back', 'Middle too', at_.LEFT),
                              ('28 December 2026', None, at_.RIGHT), ('Justified. ' + LINE * 2, None, at_.JUSTIFY)):
        d.add_paragraph(words, style=style).alignment = how
    p = d.add_paragraph('Decimal indent. ' + LINE); p.paragraph_format.left_indent = 914400; p._p.pPr.ind.set(docx.oxml.ns.qn('w:hanging'), '708.66')
    d.add_comment(p.runs, text='Is this right? ' + LINE * 2, author='Reviewer', initials='R')
    d.save(at(name))


def article(name):
    from fpdf import FPDF
    d = FPDF(format='A4'); d.add_page(); d.set_y(30); line = dict(new_x='LMARGIN', new_y='NEXT')
    d.set_font('Times', 'B', 18); d.multi_cell(190, 9, 'Tides and their readers\na harbour study', align='C', **line); d.set_font('Times', size=11); d.ln(4); d.cell(190, 6, 'A. Writer', align='C', **line); d.ln(6)
    d.set_x(30); d.multi_cell(150, 5.5, 'Set in from both sides. ' + LINE * 4, align='J', **line); d.ln(4)
    for _ in range(4): d.multi_cell(190, 5.5, LINE * 5, align='J', **line); d.ln(3)
    d.output(at(name))


letter('Harbour letter.docx'); article('Harbour article.pdf'); pdf('Harbour survey.pdf', 30); pdf('Two columns.pdf', 4, 2); xlsx('Harbour readings.xlsx'); frozen('Frozen rows.xlsx'); pptx('Harbour deck.pptx'); docx('Harbour notes.docx')
