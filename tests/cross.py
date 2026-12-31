"""cross.py EXT [HOW_MANY]: the readers' words against openpyxl, python-pptx and python-docx, over real files. Prints counts, file names, and a few
words wherever the two differ, so look before you show its output to anyone.

  uv run -q --with openpyxl==3.1.5 --with python-pptx==1.0.2 --with python-docx==1.2.0 python tests/cross.py xlsx"""
import collections, os, random, re, subprocess, sys, warnings
sys.dont_write_bytecode = True
from concurrent.futures import ProcessPoolExecutor
here = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.join(here, '..', 'tools'))
from readers import docx, pptx, xlsx
from readers.common import Refused, clean
warnings.filterwarnings('ignore')
squash = lambda t: re.sub(r'\s+', '', clean(str(t)))


def sheets(path):
    import openpyxl
    if os.path.getsize(path) > 3_000_000:
        return None
    a = openpyxl.load_workbook(path, data_only=True); bad = []; seen = 0
    book = xlsx.Book(path)
    for s in book.sheets:
        if s['part'] is None: continue
        ws = a[next(n for n in a.sheetnames if clean(n) == s['name'])]
        mine = {(r, c[0] + 1): c for r, _, inside in book.rows(book.p.bytes(s['part'])) for c in book.cells(inside)}
        for line in ws.iter_rows():
            for cell in line:
                v = cell.value
                if v is None or (isinstance(v, str) and not squash(v)): continue
                seen += 1
                got = mine.get((cell.row, cell.column))
                if got is None: bad.append(('missing', cell.coordinate, repr(v)[:40])); continue
                if isinstance(v, str) and squash(v)[:500] != squash(got[1])[:500]: bad.append(('words', cell.coordinate, v[:30], got[1][:30]))
                elif isinstance(v, bool): pass
                elif isinstance(v, (int, float)) and got[2] == 'n':
                    n = re.sub(r'[^\d.+-]|(?<!\d)E', '', got[1].replace('(', '-').replace('\u2014', '0')) if 'E+' not in got[1] and 'E-' not in got[1] else got[1]
                    try: shown = float(n) / (100 if '%' in got[1] else 1)
                    except ValueError: bad.append(('number', cell.number_format, v, got[1])); continue
                    if abs(shown - v) > max(0.51, abs(v) * 0.01): bad.append(('number', cell.number_format, v, got[1]))
                elif hasattr(v, 'year') and got[2] != 'd': bad.append(('date', cell.number_format, str(v), got[1]))
                elif hasattr(v, 'year') and 'd' in cell.number_format.lower() and str(v.day) not in got[1]: bad.append(('date', cell.number_format, str(v), got[1]))
    return seen, bad


def words_in(want, have):
    have = squash(' '.join(have)); want = [squash(w) for w in want if squash(w)]
    return len(want), [('missing', w[:60]) for w in want if w not in have]


def slides(path):
    import pptx as lib
    from pptx.util import Emu
    want = []
    def walk(shapes):
        for s in shapes:
            if s.shape_type == 6: walk(s.shapes); continue
            if s.is_placeholder and s.placeholder_format.type is not None and s.placeholder_format.type.name in ('DATE', 'FOOTER', 'SLIDE_NUMBER'): continue
            if s._element.xpath('.//p:cNvPr[@hidden="1"]'): continue
            if s.has_text_frame: want.extend(''.join(r.text for r in p.runs) for p in s.text_frame.paragraphs)
            if getattr(s, 'has_table', False) and s.has_table: want.extend(c.text for row in s.table.rows for c in row.cells if not c.is_spanned)
    deck = lib.Presentation(path)
    for s in deck.slides:
        walk(s.shapes)
        if s.has_notes_slide and s.notes_slide.notes_text_frame: want.extend(p.text for p in s.notes_slide.notes_text_frame.paragraphs)
    have = [b['text'] for s in pptx.read(path) for b in s['blocks']] + [n['text'] for s in pptx.read(path) for b in s['blocks'] for n in b['notes']]
    return words_in(want, have)


def words(path):
    import docx as lib
    d = lib.Document(path)
    want = [p.text for p in d.paragraphs if not any(r.font.hidden for r in p.runs)]
    want += [p.text for t in d.tables for row in t.rows for c in row.cells for p in c.paragraphs]
    # The reader marks footnotes [3] and pictures; a text can have such brackets of its own, so they go from both sides.
    bare = lambda t: re.sub(r'\[-?\d+\]|\[picture\]', '', t)
    return words_in([bare(w) for w in want], [bare(b['text']) for b in docx.read(path)[0]])


def one(path):
    try: return path, {'xlsx': sheets, 'pptx': slides, 'docx': words}[path.rsplit('.', 1)[1].lower()](path)
    except Refused as e: return path, 'refused: %s' % e
    except Exception as e: return path, 'library or test stopped: %s %s' % (type(e).__name__, str(e)[:80])


if __name__ == '__main__':
    ext, many = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 80
    out = subprocess.run(['/usr/bin/mdfind', '-onlyin', os.path.expanduser('~'), 'kMDItemFSName == "*.%s"c' % ext], capture_output=True, text=True).stdout.splitlines()
    out = [f for f in out if '/node_modules/' not in f and '/Library/' not in f and not os.path.basename(f).startswith(('~$', '.'))]
    random.seed(11); files = random.sample(out, min(many, len(out))); seen = wrong = 0; kinds = collections.Counter()
    with ProcessPoolExecutor(3) as pool:
        for path, said in pool.map(one, files):
            if said is None: kinds['skipped, large'] += 1; continue
            if isinstance(said, str): kinds[said] += 1; continue
            seen += said[0]; wrong += len(said[1]); kinds['clean' if not said[1] else 'with differences'] += 1
            if said[1]: print('  %d of %d differ in %s, e.g. %s' % (len(said[1]), said[0], os.path.basename(path)[:60], said[1][:2]))
    print(ext, dict(kinds), 'pieces compared:', seen, 'different:', wrong)
