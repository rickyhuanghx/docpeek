"""PDF files: the lines PDFKit finds, set back into headings, paragraphs and lists."""
import json, os, re
from collections import Counter
from .common import Refused, block, clean, find_units, helped

PAGES, CHARS = 14, 50000
BULLET = re.compile(r'^\s*([\u2022\u25cf\u25aa\u25a0\u25e6\u2023\u2043\u00b7\u2013*-])\s+(?=\S)')
NUMBER = re.compile(r'^\s*(\(?(?:\d{1,2}|[a-z]|[ivx]{1,4})[.)])\s+(?=\S)')
CJK = re.compile('[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]')


def ask(*args):
    try:
        ran = helped(['/usr/bin/osascript', '-l', 'JavaScript', os.path.join(os.path.dirname(__file__), 'pdf.js'), *map(str, args)])
    except FileNotFoundError:
        raise Refused('PDF previews need macOS.')
    try:
        said = json.loads(ran.decode('utf-8', 'replace'))
    except ValueError:
        raise Refused('This PDF could not be read.')
    if said.get('error'):
        raise Refused(said['error'])
    return said


class Line:
    def __init__(self, x, y, w, h, text, bold):
        self.x, self.y, self.w, self.h, self.text, self.bold = x, y, w, h, text, bool(bold)
        self.loose = False  # pieces set far apart on one line, as in a table

    @property
    def right(self):
        return self.x + self.w

    @property
    def size(self):
        # A line holding a tall symbol measures too high, so its words' own width has a say.
        return min(self.h, 3.2 * self.w / max(1, len(self.text)))


def tidy(page, body):
    """One Line a printed line: pieces that stand on the same baseline are joined."""
    out = []
    for x, y, w, h, text, bold in page['lines']:
        text = ' '.join(clean(text).split())
        if not text or (h > 8 * body and w < 3 * body):  # text set sideways in a margin
            continue
        line = Line(x, y, w, h, text, bold)
        last = out[-1] if out else None
        if last and abs(last.y - y) < 0.35 * max(h, last.h) and x >= last.right - 1:
            gap = x - last.right
            last.loose = last.loose or gap > 1.6 * body
            last.text += ('   ' if gap > 1.6 * body else ' ' if gap > 0.12 * body else '') + text
            last.w, last.h, last.bold = x + w - last.x, max(last.h, h), last.bold and line.bold
            continue
        out.append(line)
    return out


def is_number(key):
    """Whether a line says no more than which page this is."""
    return re.findall(r'[^\W#]+', key) in ([], ['page'], ['of'], ['page', 'of'])


def running(pages, sets):
    """The lines repeated at the head or foot of page after page, and bare page numbers there."""
    seen, edge = Counter(), []
    for page, lines in zip(pages, sets):
        for line in lines:
            place = (line.y - page['y']) / max(1, page['h'])
            if 0.09 <= place <= 0.91:
                continue
            key = re.sub(r'\d+|\b[ivxlc]+\b', '#', line.text[:200].lower())
            # A running line stands clear of the words; the first line of a full page does not.
            inward = [abs(line.y - other.y) for other in lines if other is not line and (other.y < line.y - 1 if place > 0.5 else other.y > line.y + 1)]
            if is_number(key) or not inward or min(inward) > 1.5 * line.h:
                edge.append((line, key))
                seen[key] += 1
    often = max(3, len(pages) // 3)
    return {id(line) for line, key in edge if seen[key] >= often or is_number(key)}


def join(a, b, hyphened, whole):
    if CJK.match(b[:1]) and CJK.match(a[-1:]):
        return a + b
    if re.search(r'\w[-\u2010]$', a) and b[:1].islower():
        left, right = re.search(r'(\w+)[-\u2010]$', a).group(1), re.match(r'\w+', b).group()
        keep = (left + '-' + right).lower() in hyphened and (left + right).lower() not in whole
        return (a if keep else a[:-1]) + b
    return a + ' ' + b


def margin(sets):
    """Where lines start at the left of these pages: the leftmost place that several share."""
    starts = Counter(round(l.x) for lines in sets for l in lines)
    return min((x for x, n in starts.items() if n + starts[x + 1] + starts[x - 1] > 2), default=None)


def centred(group, page, left, most):
    """Whether every line stands about the middle of the page, and one starts well inside the margin, as no full line of text does.
    Lines that mostly start at one place are a block set in from both sides, as an abstract often is. None may be wider than `most`:
    a sentence set in a little can fall about the middle by chance, and one drawn there reads worse than a caption left at the side."""
    wide = max(1, page['w'])
    if max(l.w for l in group) > most:
        return False
    if len(group) > 1 and Counter(round(l.x) for l in group).most_common(1)[0][1] > len(group) / 2:
        return False
    if any(l.loose or abs(l.x + l.w / 2 - page['x'] - wide / 2) > 0.015 * wide for l in group):
        return False
    inset = max(l.x for l in group)
    return inset > left + 0.04 * wide if left is not None else inset > page['x'] + 0.15 * wide


def paragraphs(lines, body, first, hyphened, whole, page, left, column):
    if not lines:
        return []
    steps = [round(a.y - b.y, 1) for a, b in zip(lines, lines[1:]) if 0 < a.y - b.y < 4 * body]
    pitch = Counter(steps).most_common(1)[0][0] if steps else 1.3 * body
    edge = {id(a): max(b.right for b in lines if abs(b.x - a.x) < 3 * body) for a in lines}
    groups = []
    for line in lines:
        last = groups[-1][-1] if groups else None
        if last is None or line.loose or last.loose:
            groups.append([line])
            continue
        start = groups[-1][0]
        drop = last.y - line.y
        listed = BULLET.match(start.text) or NUMBER.match(start.text)
        ends = re.search(r'[.!?:;\u201d"\u2019)\]]$', last.text)
        short = last.right < edge[id(last)] - 0.18 * max(1, edge[id(last)] - last.x)
        ratio = max(line.size, last.size) / max(1, min(line.size, last.size))
        if drop < -2 * pitch:  # up to the head of the next column
            fresh = not (not short and (line.text[:1].islower() or last.text.endswith('-')))
        else:
            fresh = (
                drop > 1.45 * max(pitch, 1.05 * last.h)
                or ratio > 1.3
                or bool(BULLET.match(line.text))
                or bool(NUMBER.match(line.text) and (ends or listed or short))
                or (last.bold != line.bold and (short or ratio > 1.1))
                or (short and bool(ends) and not (listed and line.x > start.x + 0.5 * body))
                or (line.x > last.x + 0.7 * body and not listed and bool(ends) and drop > 0)
            )
        if fresh:
            groups.append([line])
        else:
            groups[-1].append(line)
    out = []
    for group in groups:
        text = group[0].text
        for line in group[1:]:
            text = join(text, line.text, hyphened, whole)
        size = sum(l.size * len(l.text) for l in group) / sum(len(l.text) for l in group) / body
        letters = len(re.findall(r'[^\W\d_]', text))
        kind, more = 'p', {}
        mark = BULLET.match(text) or NUMBER.match(text)
        if letters > 2 and len(text) < 160 and size > 1.55:
            kind = 'title' if first and not any(b['kind'] == 'title' for b in out) else 'h1'
        elif letters > 2 and len(text) < 140 and size > 1.18 and not group[0].loose:
            kind = 'h2'
        elif letters > 2 and len(text) < 100 and len(group) < 3 and all(l.bold for l in group) and not text.endswith(('.', ',')) and not group[0].loose:
            kind = 'h3'
        elif mark and len(text) > mark.end():
            kind, text, more = 'li', text[mark.end():], {'mark': '\u2022' if BULLET.match(mark.group()) else mark.group(1)}
        if kind != 'li' and centred(group, page, left, column if kind != 'p' else 0.7 * column):
            more['align'] = 'center'
        out.append(block(kind, [(text, False, False)], **more))
    return out


def load(path, around=None, **_):
    said = ask('load', path, around or 1, PAGES, CHARS)
    pages = said['pages']
    sizes = Counter()
    for page in pages:
        for line in page['lines']:
            sizes[round(line[3])] += len(line[4])
    body = max(4, sizes.most_common(1)[0][0]) if sizes else 10
    sets = [tidy(page, body) for page in pages]
    gone = running(pages, sets)
    text = ' '.join(l.text for lines in sets for l in lines).lower()
    hyphened, whole = set(re.findall(r'\w+-\w+', text)), set(re.findall(r'\w+', text))
    kept = [[l for l in lines if id(l) not in gone] for lines in sets]
    left, column = margin(kept), max((l.w for lines in kept for l in lines), default=0)
    blocks, empty = [], 0
    for page, lines in zip(pages, kept):
        made = paragraphs(lines, body, page['n'] == 1, hyphened, whole, page, left, column)
        if not made:
            empty += 1
            made = [block('info', [('No text on this page: it is blank or a picture.', False, False)])]
        blocks += [{**b, 'u': page['n'], 'k': k} for k, b in enumerate(made)]
    warn = None
    if pages and empty >= 0.8 * len(pages):
        warn = 'This PDF looks scanned: its pages are pictures, with no text to show here.'
    return {'unit': 'page', 'total': said['total'], 'from': pages[0]['n'] if pages else 1, 'to': pages[-1]['n'] if pages else 0,
            'blocks': blocks, 'facts': '', 'noted': 0, 'warn': warn,
            'outline': [{'u': u, 'k': 0, 'level': level, 'text': clean(t).strip()[:120]} for u, level, t in said['outline']]}


def find(path, query):
    pages = ask('text', path)['pages']
    return find_units([re.sub(r'(\w)[-\u2010]\n(?=[a-z])', r'\1', clean(t)) for t in pages], query)
