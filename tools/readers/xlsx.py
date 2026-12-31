"""Excel files: one sheet at a time, a window of rows, each value as Excel would show it."""
import datetime, html, re
from .common import MOST, Package, Refused, around, attr, clean, fold, local, many, number

ROWS = 200        # rows to a window
COLUMNS = 120
CELL_CHARS = 1200

LAST_ROW, LAST_COLUMN = 1 << 20, 1 << 14
# A run of text is cut here before it is read any further: a cell holds 32,767 letters, and shows fewer.
RUN_BYTES = 20000

# A sheet is read as text, since a tree of it would be huge. Each pattern stops at the next tag, and a tag's own words have an end, so that
# the time this takes grows with the file and no faster: a few kilobytes of tags that never close could otherwise take hours.
TAGS = r'<(?:\w{1,40}:)?%s(?![\w:.-])([^<>]{0,4000})>'
ENDS = r'</(?:\w{1,40}:)?%s\s{0,9}>'
ROW, CELL, STRING, SOUND = ((re.compile((TAGS % name).encode()), re.compile((ENDS % name).encode())) for name in ('row', 'c', 'si', 'rPh'))
VALUE, FORMULA, INLINE = (re.compile((TAGS % name + '([^<]*)</').encode()) for name in 'vft')
COLUMN = re.compile((TAGS % 'col').encode())
ATTR = re.compile(rb'(?<![\w:])([\w:]+)="([^"]*)"')

BUILTIN = {0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?',
           13: '# ??/??', 14: 'd/m/yyyy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM',
           20: 'h:mm', 21: 'h:mm:ss', 22: 'd/m/yyyy h:mm', 37: '#,##0;(#,##0)', 38: '#,##0;(#,##0)', 39: '#,##0.00;(#,##0.00)',
           40: '#,##0.00;(#,##0.00)', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 48: '##0.0E+0', 49: '@'}


def elements(kind, data, at=0):
    """(its attributes, what it holds, where it starts, where it ends) of every element of one kind, in their order. One that never ends is the last."""
    opens, ends = kind
    while True:
        tag = opens.search(data, at)
        if tag is None:
            return
        if tag.group(1).endswith(b'/'):
            end, held = tag.end(), None
        else:
            close = ends.search(data, tag.end())
            if close is None:
                return
            end, held = close.end(), data[tag.end():close.start()]
        yield tag.group(1), held, tag.start(), end
        at = end


def text_of(raw):
    text = html.unescape(raw[:RUN_BYTES].decode('utf-8', 'replace'))
    return clean(re.sub('_x([0-9A-Fa-f]{4})_', lambda m: chr(int(m.group(1), 16)), text))


def letters(n):
    out = ''
    while n >= 0:
        out, n = chr(65 + n % 26) + out, n // 26 - 1
    return out


def column(ref):
    n = 0
    for c in re.match('[A-Za-z]{0,3}', ref).group():
        n = n * 26 + ord(c.upper()) - 64
    return min(n, LAST_COLUMN) - 1


# ---- numbers and dates

TOKEN = re.compile(r'"([^"]*)"|\\(.)|\[([^\]]*)\]|_(.)|\*(.)|(AM/PM|A/P)|(y+|m+|d+|h+|s+)|(0?\.0+(?=$|[^0#?]))|(.)', re.I | re.S)


def is_date(code):
    bare = re.sub(r'"[^"]*"|\\.|\[(?!h+\]|m+\]|s+\])[^\]]*\]|_.|\*.', '', code.split(';')[0], flags=re.I)
    return bool(re.search(r'[ymdhs]', bare, re.I)) and not re.search(r'general|[#?]|0+E', bare, re.I)


def as_date(value, code, from1904):
    if value < 0:
        return plain(value)
    days = int(value)
    seconds = round((value - days) * 86400, 3)
    if seconds >= 86399.9995:
        days, seconds = days + 1, 0
    # Excel counts a 29 February 1900 that never was.
    base = datetime.datetime(1904, 1, 1) if from1904 else datetime.datetime(1899, 12, 31 if days < 60 else 30)
    try:
        when = base + datetime.timedelta(days=days, seconds=seconds)
    except (OverflowError, ValueError):
        return plain(value)
    section = code.split(';')[0]
    half = bool(re.search('AM/PM|A/P', section, re.I))
    found = [m for m in TOKEN.finditer(section)]
    out = []
    for k, m in enumerate(found):
        quoted, escaped, bracket, skip, fill, noon, part, fraction, other = m.groups()
        if quoted is not None or escaped is not None:
            out.append(quoted if quoted is not None else escaped)
        elif bracket is not None:
            if re.fullmatch('h+', bracket, re.I):
                out.append(str(int(value * 24 + 1e-9)))
            elif re.fullmatch('m+', bracket, re.I):
                out.append(str(int(value * 1440 + 1e-9)))
        elif skip is not None:
            out.append(' ')
        elif noon is not None:
            out.append('AM' if when.hour < 12 else 'PM')
        elif part is not None:
            c, n = part[0].lower(), len(part)
            if c == 'm':
                near = lambda list_, want: next((q.group(7)[0].lower() for q in list_ if q.group(7)), '') == want
                minutes = near(reversed(found[:k]), 'h') or near(found[k + 1:], 's') or (
                    any(re.fullmatch('h+', q.group(3) or '', re.I) for q in found[:k]) and not any(q.group(7) for q in found[:k]))
                out.append('%0*d' % (min(n, 2), when.minute) if minutes else
                           str(when.month) if n == 1 else '%02d' % when.month if n == 2 else when.strftime('%b' if n == 3 else '%B'))
            elif c == 'y':
                out.append('%04d' % when.year if n > 2 else '%02d' % (when.year % 100))
            elif c == 'd':
                out.append(str(when.day) if n == 1 else '%02d' % when.day if n == 2 else when.strftime('%a' if n == 3 else '%A'))
            elif c == 'h':
                hour = (when.hour % 12 or 12) if half else when.hour
                out.append('%0*d' % (min(n, 2), hour))
            else:
                out.append('%0*d' % (min(n, 2), when.second))
        elif other is not None and other != '@':
            out.append(other)
    return ''.join(out).strip()


def plain(value):
    if value == int(value) and abs(value) < 1e15:
        return str(int(value))
    return '%.10g' % value


def as_number(value, code):
    sections = code.split(';')
    section = sections[0]
    if value < 0 and len(sections) > 1 and sections[1].strip():
        section, value = sections[1], -value
    elif value == 0 and len(sections) > 2:
        section = sections[2]
    if re.search('general', section, re.I) or not section or section.strip() == '@':
        return plain(value)
    section = re.sub(r'\[\$([^\]-]*)[^\]]*\]', lambda m: '"%s"' % m.group(1), section)
    section = re.sub(r'\[[^\]]*\]', '', section)
    parts, digits = [], ''
    for m in re.finditer(r'"([^"]*)"|\\(.)|_.|\*.|([0#?.,/ ]*[0#?][0#?.,/ ]*(?:E[+-]0+)?)|(.)', section, re.S):
        quoted, escaped, number, other = m.groups()
        if number is not None and not digits:
            digits = number
            parts.append(None)
        elif number is None:
            parts.append(quoted if quoted is not None else escaped if escaped is not None else other or (' ' if m.group()[0] == '_' else ''))
    if '/' in digits:
        return plain(value)
    percent = any(p == '%' for p in parts)
    shown = value * 100 if percent else value
    core = digits.strip()
    if not digits:
        return ''.join(p for p in parts if p).strip()
    if 'E' in core:
        places = len(re.sub('[^0#?]', '', core.split('E')[0].partition('.')[2]))
        text = '%.*E' % (places, shown)
    else:
        whole, _, after = core.partition('.')
        while whole.endswith(','):
            whole, shown = whole[:-1], shown / 1000
        while after.endswith(','):
            after, shown = after[:-1], shown / 1000
        least = after.count('0')
        text = format(round(abs(shown), len(after)) if after else round_half(abs(shown)), ('%s.%df' % (',' if ',' in whole else '', len(after))))
        if '.' in text and len(after) > least:
            head, tail = text.split('.')
            tail = tail[:least] + tail[least:].rstrip('0')
            text = head + ('.' + tail if tail else '')
        zeros = whole.replace(',', '').count('0')
        head = text.split('.')[0]
        if len(head.replace(',', '')) < zeros:
            text = '0' * (zeros - len(head)) + text
        if shown < 0 and re.search('[1-9]', text):
            text = '-' + text
    if digits.startswith(' ') and parts[0] is not None:
        text = ' ' + text
    out = ''.join(text if p is None else p for p in parts).strip()
    return re.sub(r'^([^\d-]+)-', r'-\1', out) if out[:1] not in '(-' else out


def round_half(x):
    """Halves go up, as in Excel; Python's own rounding sends them to the even side."""
    return float(int(x + 0.5 + 1e-9))


# ---- the file

class Book:
    def __init__(self, path):
        self.p = Package(path)
        main = self.p.main('xl/workbook.xml')
        rels = self.p.rels(main)
        if main.endswith('.bin'):
            raise Refused('This is a binary workbook (.xlsb), which cannot be previewed here.')
        root = self.p.xml(main)
        self.from1904 = any(local(e) == 'workbookPr' and attr(e, 'date1904') in ('1', 'true') for e in root)
        self.sheets, self.at = [], 0
        for part in root:
            if local(part) == 'sheets':
                for s in part:
                    ref = next((v for k, v in s.attrib.items() if k.endswith('}id')), None)
                    kind, target = rels.get(ref, ('', ''))
                    self.sheets.append({'name': clean(s.get('name') or ''), 'hidden': (s.get('state') or 'visible') != 'visible',
                                        'part': target if kind == 'worksheet' and target in self.p.names else None})
            elif local(part) == 'bookViews':
                self.at = number(next((attr(v, 'activeTab') for v in part), None), 0, 1 << 16)
        if not self.sheets:
            raise Refused('This workbook has no sheets.')
        self.strings = next((self.p.bytes(t) for t in self.p.of(rels, 'sharedStrings')), b'')
        self.formats = self.styles(next(iter(self.p.of(rels, 'styles')), None))
        self._shared = None

    @property
    def shared(self):
        if self._shared is None:
            self._shared = []
            for _, raw, _, _ in elements(STRING, self.strings):
                kept, at = [], 0
                for _, _, begin, end in elements(SOUND, raw or b''):  # how to say it, not what it says
                    kept, at = kept + [raw[at:begin]], end
                self._shared.append(''.join(text_of(m.group(2)) for part in [*kept, (raw or b'')[at:]] for m in INLINE.finditer(part)))
        return self._shared

    def styles(self, part):
        if part is None:
            return []
        codes, out = dict(BUILTIN), []
        root = self.p.xml(part)
        for group in root:
            if local(group) == 'numFmts':
                for f in group:
                    codes[number(attr(f, 'numFmtId'), 0, 1 << 16)] = (attr(f, 'formatCode') or 'General')[:255]
        for group in root:
            if local(group) == 'cellXfs':
                out = [codes.get(number(attr(x, 'numFmtId'), 0, 1 << 16), 'General') for x in group]
        return out

    def rows(self, data):
        """(row number, is it hidden, its cells' XML) for every row holding anything."""
        n = 0
        start = re.search(rb'<(?:\w+:)?sheetData\b[^>]*>', data)
        for tag, inside, _, _ in elements(ROW, data, start.end() if start else 0):
            said = dict(ATTR.findall(tag))
            n = number(said.get(b'r'), 1, LAST_ROW, n + 1)
            if inside and (b'v>' in inside or b't>' in inside or b'<v ' in inside or b'f>' in inside or b't ' in inside):
                yield n, said.get(b'hidden') in (b'1', b'true'), inside

    def format(self, said):
        style = number(said.get(b's'), 0, 1 << 20)
        return self.formats[style] if style < len(self.formats) else 'General'

    def iso(self, text, said):
        """A date some programs write out in words, 2026-10-26T12:00:00Z, set in its cell's own format."""
        m = re.match(r'(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d)(?::(\d\d))?)?', text)
        code = self.format(said)
        if not m or not is_date(code):
            return text
        try:
            when = datetime.datetime(*(int(g or 0) for g in m.groups()))
        except ValueError:
            return text
        since = when - (datetime.datetime(1904, 1, 1) if self.from1904 else datetime.datetime(1899, 12, 30))
        return as_date(since.days + since.seconds / 86400, code, self.from1904)

    def cells(self, inside):
        """[column, text, kind, formula]; kind is n for a number, d for a date, s for words, b, or e for an error."""
        out, c = [], -1
        for tag, raw, _, _ in elements(CELL, inside):
            said = dict(ATTR.findall(tag))
            c = column(said[b'r'].decode('ascii', 'replace')) if b'r' in said else c + 1
            if not raw:
                continue
            t = said.get(b't', b'n')
            value, formula = VALUE.search(raw), FORMULA.search(raw)
            formula = '=' + text_of(formula.group(2))[:CELL_CHARS] if formula and formula.group(2) else None
            value = value and value.group(2)[:RUN_BYTES]
            if formula and value is not None and t == b'n' and not value.strip():
                value = None  # written by a program that does not work formulas out: there is no result to show
            text, kind = '', 's'
            if t == b'inlineStr':
                text = ''.join(text_of(m.group(2)) for m in INLINE.finditer(raw))
            elif value is None:
                text = formula or ''
            elif t == b's':
                k = number(value, 0, 1 << 40)
                text = self.shared[k] if k < len(self.shared) else ''
            elif t == b'str':
                text = text_of(value)
            elif t == b'd':
                text, kind = self.iso(text_of(value), said), 'd'
            elif t == b'b':
                text, kind = 'TRUE' if value.strip() == b'1' else 'FALSE', 'b'
            elif t == b'e':
                text, kind = text_of(value), 'e'
            else:
                try:
                    n = float(value)
                except ValueError:
                    n = None
                if n is None or n != n or abs(n) == float('inf'):
                    text = text_of(value)
                else:
                    code = self.format(said)
                    kind = 'd' if is_date(code) else 'n'
                    text = as_date(n, code, self.from1904) if kind == 'd' else as_number(n, code)
            text = clean(text).strip()  # a number's format can hold any character too
            if text:
                out.append([c, text[:CELL_CHARS], kind, formula])
        return out


def header(first):
    """The row that names the columns: the first nearly full one that is all words."""
    if len(first) < 2:
        return None
    widest = max(len(cells) for _, cells in first)
    for k, (r, cells) in enumerate(first[:12]):
        if k + 1 < len(first) and len(cells) >= max(1, 0.6 * widest) and all(c[2] == 's' and len(c[1]) < 80 for c in cells):
            return r
    return None


def top_rows(book, sheet, rows):
    """The rows that stay in view, which of them names the columns, and the sheet's first rows: frozen ones where it has them."""
    front = book.p.bytes(sheet['part'])[:20000].split(b'sheetData')[0]
    pane = re.search((TAGS % 'pane').encode(), front)
    pane = dict(ATTR.findall(pane.group(1))) if pane else {}
    frozen = number(pane.get(b'ySplit'), 0, LAST_ROW) if pane.get(b'state', b'').startswith(b'frozen') else 0
    first = [(n, book.cells(inside)) for n, inside in rows[:20]]
    first = [(n, cells) for n, cells in first if cells]
    names = header(first)
    top = [n for n, _ in first if n <= frozen]
    if top:
        # All of them, in their order, or the one that names the columns alone: some of them would put row 3 above row 1.
        names = names if names in top else top[-1]
        return top if len(top) <= 6 else [names], names, first
    return [names] if names is not None else [], names, first


def load(path, start=None, until=None, sheet=None, row=None):
    """`start` counts the shown rows of the sheet from 1, `row` is a row by its own number, and `sheet` counts sheets from 1."""
    book = Book(path)
    seen = [k for k, s in enumerate(book.sheets) if not s['hidden']]
    at = sheet - 1 if sheet else book.at if book.at in seen else (seen or [0])[0]
    at = max(0, min(len(book.sheets) - 1, at))
    one = book.sheets[at]
    grid = {'at': at + 1, 'sheets': [{'name': s['name'], 'hidden': s['hidden']} for s in book.sheets],
            'head': [], 'names': None, 'rows': [], 'from': 1, 'to': 0, 'rowsTotal': 0, 'columns': []}
    facts, warn = [many(len(book.sheets), 'sheet')], None
    if one['part'] is None:
        warn = 'This sheet is a chart, so there are no cells to show.'
    else:
        data = book.p.bytes(one['part'])
        begin = data.find(b'sheetData')
        front = data[:begin if begin >= 0 else 0]
        gone = set()
        for col in COLUMN.findall(front):
            said = dict(ATTR.findall(col))
            if said.get(b'hidden') in (b'1', b'true'):
                gone.update(range(number(said.get(b'min'), 1, LAST_COLUMN, 1) - 1, number(said.get(b'max'), 0, LAST_COLUMN)))
        rows = list(book.rows(data))
        hidden = sum(1 for _, h, _ in rows if h)
        rows = [(n, inside) for n, h, inside in rows if not h]
        head, names, first = top_rows(book, one, rows)
        keep = lambda cells: [c for c in cells if c[0] not in gone and c[0] < COLUMNS]
        grid['head'] = [{'r': n, 'cells': keep(cells)} for n, cells in first if n in head]
        grid['names'] = names
        body = [(n, inside) for n, inside in rows if n not in head]
        grid['rowsTotal'] = len(body)
        if row:
            start = max(1, next((k for k, (n, _) in enumerate(body, 1) if n >= row), len(body)) - 5)
        if until:
            until = max(1, min(len(body), until))
            begin, end = max(0, until - ROWS), until
        else:
            begin = max(0, min(len(body) - 1, (start or 1) - 1)) if body else 0
            end = min(len(body), begin + ROWS)
        grid['from'], grid['to'] = begin + 1, end
        grid['rows'] = [{'r': n, 'cells': keep(book.cells(inside))} for n, inside in body[begin:end]]
        grid['columns'] = sorted({c[0] for row in grid['rows'] + grid['head'] for c in row['cells']})
        facts.append(many(len(body), 'row'))
        if hidden:
            facts.append('%s hidden' % many(hidden, 'row'))
        if gone & set(range(COLUMNS)) and len(gone) < 1000:
            facts.append('%s hidden' % many(len(gone), 'column'))
        if not rows:
            warn = 'This sheet is empty.'
    return {'unit': 'sheet', 'total': len(book.sheets), 'from': at + 1, 'to': at + 1, 'blocks': [], 'facts': ', '.join(facts), 'noted': 0,
            'warn': warn, 'grid': grid,
            'outline': [{'u': k, 'k': 0, 'level': 1, 'text': s['name'] + (' (hidden)' if s['hidden'] else '')} for k, s in enumerate(book.sheets, 1)]}


def find(path, query):
    """Every row that holds the query, by its place among the shown rows, and every heading that does, as row 0."""
    book, want, hits, total, held = Book(path), fold(query).strip(), [], 0, 0
    for k, s in enumerate(book.sheets, 1) if want else ():
        if s['part'] is None or s['hidden']:
            continue
        rows = [(n, inside) for n, gone, inside in book.rows(book.p.bytes(s['part'])) if not gone]
        head, names, first = top_rows(book, s, rows)
        called = {c[0]: ' '.join(c[1].split()) for n, cells in first if n == names for c in cells}
        at, before = 0, total
        for n, inside in rows:
            isHead = n in head
            at += not isHead
            cells = [c for c in book.cells(inside) if want in fold(c[1])]
            for c in cells if isHead else cells[:1]:
                total += 1
                if len(hits) == MOST:
                    continue
                text = ' '.join(c[1].split())
                low = fold(text)
                text, spot = text if len(text) == len(low) else low, max(0, low.find(want))
                said = around(text, spot, spot + len(want))
                name = 'heading of column %s: ' % letters(c[0]) if isHead else called[c[0]] + ': ' if called.get(c[0]) else ''
                hits.append({'u': k, 'n': 0, 'k': 0 if isHead else at, 'r': n, 'c': c[0], **said, 'pre': name + said['pre']})
        held += total > before
    return {'hits': hits, 'total': total, 'held': held}
