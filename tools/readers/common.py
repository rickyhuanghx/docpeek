"""What every reader shares: refusals in plain words, tidy text, safe unzipping, and cutting a file into windows.

A file is not to be trusted: whoever made it may want it to do harm. So sizes, counts and numbers taken from one are held to limits here,
and `tests/hostile.py` makes files that try to pass them."""
import ctypes, os, re, resource, subprocess, time, zipfile, zlib
import xml.etree.ElementTree as ET
from xml.parsers import expat

# One drawing in the panel holds 100,000 characters, its own markup included.
WINDOW_CHARS = 60000
WINDOW_BLOCKS = 450
# A part that unpacks past this is refused, not read: a small zip can hold a huge one. The largest sheet in some hundred real workbooks had 22 MB.
MAX_PART = 200 << 20
# A part made into a tree takes many times its size, so it gets less, and so many tags. The largest in five thousand real files had 2 MB.
MAX_TREE = 40 << 20
MAX_TAGS = 4_000_000
MAX_PARTS = 20_000
# What one reading may take of the Mac. The panel stops a reader that is still there some seconds later.
SECONDS = 18
MEMORY = 1200 << 20
BORN = time.time()
# A search hands over this many matches, each with this many characters on either side, and counts the rest.
MOST = 500
BEFORE, AFTER = 40, 90


class Refused(Exception):
    """Said to the person as it stands."""


def check(*_):
    """Raises once a reading has taken more than its share. Called between steps, and by a timer that `peek.py` sets."""
    if time.time() - BORN > SECONDS:
        raise Refused('This file takes too long to read, so peek stopped.')
    if resource.getrusage(resource.RUSAGE_SELF).ru_maxrss > MEMORY:  # bytes on a Mac
        raise Refused('This file takes too much memory to read, so peek stopped.')


# The programs started to help with a reading, and the memory each has: together they get as much as the reader itself.
HELPERS = {}


def footprint(pid):
    """The memory of a running program in bytes, as the Mac counts it; 0 where it does not say."""
    said = (ctypes.c_uint64 * 64)()
    try:
        return said[9] if ctypes.CDLL('/usr/lib/libproc.dylib').proc_pid_rusage(pid, 0, ctypes.byref(said)) == 0 else 0
    except (OSError, AttributeError):
        return 0


def helped(argv):
    """What another program writes out. It is ended where it takes too long or too much."""
    p = subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    HELPERS[p] = 0
    try:
        while True:
            try:
                return p.communicate(timeout=0.2)[0]
            except subprocess.TimeoutExpired:
                check()
            HELPERS[p] = footprint(p.pid)
            each = list(HELPERS.values())
            if sum(each) > MEMORY and HELPERS[p] == max(each):
                raise Refused('This file takes too much memory to read, so peek stopped.')
    finally:
        del HELPERS[p]
        if p.poll() is None:
            p.kill()
            p.wait()


def number(text, low, high, other=0):
    """A whole number a file gives, held between two limits; `other` where it gives none."""
    try:
        return max(low, min(high, int(float(text))))
    except (TypeError, ValueError):
        return other
    except OverflowError:
        return high


CONTROL = re.compile('[\x00-\x08\x0b-\x1f\x7f-\x9f\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff\ufffe\uffff\ud800-\udfff\U000e0000-\U000e007f]')
LIGATURES = {'\ufb00': 'ff', '\ufb01': 'fi', '\ufb02': 'fl', '\ufb03': 'ffi', '\ufb04': 'ffl', '\u00ad': '', '\ufffc': ''}


def clean(text):
    """No control or direction characters: they would move the cursor or reorder the line."""
    text = CONTROL.sub('', text.replace('\t', ' ').replace('\r', '\n'))
    return re.sub('[\ufb00-\ufb04\u00ad\ufffc]', lambda m: LIGATURES[m.group()], text)


def fold(text):
    """How text is compared in a search: any case, straight quotes, plain dashes and spaces."""
    text = re.sub('[\u2018\u2019]', "'", re.sub('[\u201c\u201d]', '"', text))
    return re.sub(r'\s+', ' ', re.sub('[\u2010-\u2014]', '-', text)).lower()


class Package:
    """An Office file: a zip of XML parts that point at each other through relationships."""

    def __init__(self, path):
        with open(path, 'rb') as f:
            head = f.read(8)
        if head.startswith(b'\xd0\xcf\x11\xe0'):
            raise Refused('This file is password protected, or in the older Office format.')
        try:
            self.zip = zipfile.ZipFile(path)
            self.names = set(self.zip.namelist())
        except (zipfile.BadZipFile, ValueError, NotImplementedError, RuntimeError):
            raise Refused('This file is damaged, or is not the kind its name says.')
        if len(self.names) > MAX_PARTS:
            raise Refused('This file is too large to preview.')
        self.trees = {}

    def bytes(self, name, most=MAX_PART):
        check()
        try:
            info = self.zip.getinfo(name)
            if info.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):  # Office uses no other, and these alone unpack a piece at a time
                raise Refused('Part of this file is not as an Office file should be, so peek left it alone.')
            pieces, size = [], info.file_size
            with self.zip.open(info) as part:
                while size <= most:
                    pieces.append(part.read(1 << 20))  # the size a file says it has may be a lie
                    check()
                    if not pieces[-1]:
                        return b''.join(pieces)
            raise Refused('This file is too large to preview.')
        except (zipfile.BadZipFile, zlib.error, RuntimeError, NotImplementedError, EOFError, OSError):
            raise Refused('Part of this file is damaged or encrypted.')

    def xml(self, name):
        """A part as a tree. The same one is made only once, however often the file names it."""
        if name not in self.trees:
            data = self.bytes(name, MAX_TREE)
            if data.count(b'<') > MAX_TAGS:
                raise Refused('This file is too large to preview.')
            try:
                undeclared(data)
                parser = ET.XMLParser()
                for at in range(0, len(data), 1 << 20):
                    parser.feed(data[at:at + (1 << 20)])
                    check()
                self.trees[name] = parser.close()
            except (ET.ParseError, expat.ExpatError, LookupError, ValueError):
                raise Refused('Part of this file is damaged.')
        return self.trees[name]

    def rels(self, part):
        """Relationship id -> (the last word of its type, the part it names)."""
        folder, name = os.path.split(part)
        where = '%s/_rels/%s.rels' % (folder, name) if folder else '_rels/%s.rels' % name
        if where not in self.names:
            return {}
        out = {}
        for rel in self.xml(where):
            if rel.get('TargetMode') == 'External':
                continue
            target = rel.get('Target') or ''
            full = target[1:] if target.startswith('/') else os.path.normpath(os.path.join(folder, target)) if folder else target
            out[rel.get('Id')] = ((rel.get('Type') or '').rsplit('/', 1)[-1], full)
        return out

    def of(self, rels, kind):
        """The parts of one kind, each once."""
        return list(dict.fromkeys(target for said, target in rels.values() if said == kind and target in self.names))

    def main(self, other):
        for kind, target in self.rels('').values():
            if kind == 'officeDocument' and target in self.names:
                return target
        if other in self.names:
            return other
        raise Refused('This file is damaged, or is not the kind its name says.')


class Begun(Exception):
    """The first element is there."""


def undeclared(data):
    """Refuses a part with a document type. An Office file never has one, and a few lines in it can unfold into gigabytes.
    It is looked for with the parser itself, in small pieces up to the first element, so that no other encoding hides it."""
    parser = expat.ParserCreate()

    def declared(*_):
        raise Refused('Part of this file is not as an Office file should be, so peek left it alone.')

    def begun(*_):
        raise Begun
    parser.StartDoctypeDeclHandler, parser.StartElementHandler = declared, begun
    try:
        for at in range(0, min(len(data), 1 << 16), 64):
            parser.Parse(data[at:at + 64], False)
    except Begun:
        return
    raise Refused('Part of this file is damaged.')


def local(el):
    return el.tag.rpartition('}')[2] if isinstance(el.tag, str) else ''


def attr(el, name):
    """An attribute whatever its namespace: strict files spell them differently."""
    if name in el.attrib:
        return el.attrib[name]
    return next((v for k, v in el.attrib.items() if k.endswith('}' + name)), None)


def block(kind, spans, **more):
    """One paragraph as the panel draws it. `spans` are (text, bold, italic)."""
    out = []
    for text, bold, italic in spans:
        if not text:
            continue
        span = {'t': text, **({'b': 1} if bold else {}), **({'i': 1} if italic else {})}
        if out and {k: v for k, v in out[-1].items() if k != 't'} == {k: v for k, v in span.items() if k != 't'}:
            out[-1]['t'] += text
        else:
            out.append(span)
    return {'kind': kind, 'text': ''.join(s['t'] for s in out), 'spans': out, 'mark': None, 'level': 0, 'indent': 0,
            'cell': None, 'notes': [], **more}


def cost(unit):
    return sum(len(b['text']) + 40 + sum(len(n['text']) + len(n['who']) + 20 for n in b['notes']) + marks(b) for b in unit) + 60


def marks(b):
    """What the marks of a change add: each piece its own markup, and what went its words too."""
    return (sum(40 + (len(text) if sign < 0 else 0) for sign, text in b.get('diff', ()))
            + sum(40 + sum(len(text) + 60 for text in b[k]['gone']) for k in ('above', 'cut') if k in b))


def window(units, around=None):
    """The run of units on both sides of one of them (counted from 1) that fits one drawing."""
    if not units:
        return 1, 0, []
    first = last = max(1, min(len(units), around or 1))
    size, count = cost(units[first - 1]), len(units[first - 1])
    ahead, behind = True, True
    while ahead or behind:
        for step in (1, -1):
            at = last + 1 if step == 1 else first - 1
            if not (ahead if step == 1 else behind):
                continue
            if not 1 <= at <= len(units) or size + cost(units[at - 1]) > WINDOW_CHARS or count + len(units[at - 1]) > WINDOW_BLOCKS:
                ahead, behind = (False, behind) if step == 1 else (ahead, False)
                continue
            size, count = size + cost(units[at - 1]), count + len(units[at - 1])
            first, last = min(first, at), max(last, at)
    blocks = []
    for u in range(first, last + 1):
        for k, b in enumerate(units[u - 1]):
            blocks.append({**b, 'u': u, 'k': k})
    return first, last, blocks


def around(text, at, end):
    """A match cut out of its text: the words before it, itself, and the words after."""
    begin = max(0, at - BEFORE)
    if begin:
        space = text.find(' ', begin, at)
        begin = space + 1 if space >= 0 else begin
    stop = min(len(text), end + AFTER)
    if stop < len(text):
        space = text.rfind(' ', end, stop)
        stop = space if space > end else stop
    return {'pre': ('\u2026' if begin else '') + text[begin:at], 'hit': text[at:end], 'post': text[end:stop] + ('\u2026' if stop < len(text) else '')}


def find_units(texts, query):
    """Every match in reading order, with the words around it. `n` counts the matches inside one unit from 0; `held` is how many units have any."""
    want = fold(query).strip()
    hits, total, held = [], 0, 0
    for u, t in enumerate(texts, 1) if want else ():
        text = re.sub(r'\s+', ' ', t)
        low = fold(text)
        count = low.count(want)
        if not count:
            continue
        total, held = total + count, held + 1
        # A few letters change length in lower case; there the words are shown in lower case, so that the cut still falls right.
        text = text if len(text) == len(low) else low
        at = low.find(want)
        for n in range(count):
            if len(hits) == MOST:
                break
            hits.append({'u': u, 'n': n, **around(text, at, at + len(want))})
            at = low.find(want, at + len(want))
    return {'hits': hits, 'total': total, 'held': held}


def size(n):
    for unit, name in ((1 << 30, 'GB'), (1 << 20, 'MB'), (1 << 10, 'KB')):
        if n >= unit:
            v = n / unit
            return '%.1f %s' % (v, name) if v < 10 else '%d %s' % (round(v), name)
    return '%d bytes' % n


def many(n, word):
    return '%s %s%s' % (format(n, ','), word, '' if n == 1 else 's')
