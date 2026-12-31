"""PowerPoint files: each slide's words in the order the eye takes them, its tables, and its speaker notes."""
import re
from .common import Package, attr, block, clean, find_units, local, many, number, window


def child(el, *names):
    for name in names:
        el = next((c for c in el if local(c) == name), None) if el is not None else None
    return el


def box_of(shape):
    """(x, y, width, height) in slide units, where the shape states them."""
    for holder in ('spPr', 'grpSpPr', None):
        x = child(shape, holder, 'xfrm') if holder else child(shape, 'xfrm')
        if x is not None and child(x, 'off') is not None and child(x, 'ext') is not None:
            a, b = child(x, 'off'), child(x, 'ext')
            return tuple(number(v, -(1 << 40), 1 << 40) for v in (a.get('x'), a.get('y'), b.get('cx'), b.get('cy')))
    return None


def holder_of(shape):
    """(type, idx) when the shape fills a placeholder of its layout."""
    ph = next((e for e in shape.iter() if local(e) == 'ph'), None)
    return (ph.get('type') or 'body', ph.get('idx') or '0') if ph is not None else None


class Deck:
    def __init__(self, path):
        self.p = Package(path)
        self.main = self.p.main('ppt/presentation.xml')
        rels = self.p.rels(self.main)
        root = self.p.xml(self.main)
        self.slides, seen = [], set()
        for el in root:
            if local(el) == 'sldIdLst':
                for s in el:
                    kind, target = rels.get(next((v for k, v in s.attrib.items() if k.endswith('}id')), None), ('', ''))
                    if kind == 'slide' and target in self.p.names and target not in seen:
                        seen.add(target)
                        self.slides.append(target)
        self._places = {}

    def places(self, part):
        """Placeholder -> its box, from a slide's layout and then the master behind that."""
        if part not in self._places:
            out = {}
            rels = self.p.rels(part)
            for target in self.p.of(rels, 'slideMaster'):
                if 'slideLayout' in part and 'slideLayout' not in target:
                    out.update(self.places(target))
            for shape in self.p.xml(part).iter():
                if local(shape) == 'sp' and holder_of(shape) and box_of(shape):
                    kind, idx = holder_of(shape)
                    out[(kind, None)] = out[(None, idx)] = box_of(shape)
            self._places[part] = out
        return self._places[part]

    def words(self, body, titled=False, listed=False):
        """The paragraphs of one text body, with bullets and the size of the largest words."""
        out, count, top = [], {}, 0
        for q in body:
            if local(q) != 'p':
                continue
            props = child(q, 'pPr')
            level = number(props.get('lvl'), 0, 8) if props is not None else 0
            spans, size = [], 0
            for r in q:
                tag = local(r)
                if tag in ('r', 'fld'):
                    look = child(r, 'rPr')
                    get = (lambda name: look.get(name)) if look is not None else (lambda name: None)
                    words = clean(''.join(t.text or '' for t in r if local(t) == 't'))
                    spans.append((words, get('b') in ('1', 'true'), get('i') in ('1', 'true')))
                    size = max(size, number(get('sz'), 0, 400000) if words.strip() else 0)
                elif tag == 'br':
                    spans.append((' ', False, False))
                elif tag == 'm' or tag == 'AlternateContent':
                    spans.append((clean(''.join(t.text or '' for t in r.iter() if local(t) == 't')), False, True))
            marks = {local(c): c for c in props} if props is not None else {}
            mark = None
            if 'buAutoNum' in marks:
                count[level] = count.get(level, number(marks['buAutoNum'].get('startAt'), 0, 32767, 1) - 1) + 1
                mark = '%d.' % count[level]
            elif 'buChar' in marks or 'buBlip' in marks or (listed and 'buNone' not in marks):
                mark = '\u2022'
            made = block('li' if mark else 'p', spans, mark=mark, level=level)
            if made['text'].strip():
                top = max(top, size)
                out.append((made, size))
        return out, top

    def shapes(self, tree, part, count):
        """Every shape that says something: (box, kind, what it holds)."""
        rels = self.p.rels(part)
        layout = next((t for k, t in rels.values() if k == 'slideLayout' and t in self.p.names), None)
        places = self.places(layout) if layout else {}
        for el in tree:
            tag = local(el)
            if any(local(e) == 'cNvPr' and e.get('hidden') in ('1', 'true') for n in el if local(n).startswith('nv') for e in n):
                continue
            if tag == 'grpSp':
                inner = list(self.shapes(el, part, count))
                outer, x = box_of(el), child(el, 'grpSpPr', 'xfrm')
                off, ext = (child(x, 'chOff'), child(x, 'chExt')) if x is not None else (None, None)
                if outer and off is not None and ext is not None:  # a group has its own ruler
                    ox, oy = number(off.get('x'), -(1 << 40), 1 << 40), number(off.get('y'), -(1 << 40), 1 << 40)
                    sx, sy = outer[2] / number(ext.get('cx'), 1, 1 << 40, 1), outer[3] / number(ext.get('cy'), 1, 1 << 40, 1)
                    inner = [((outer[0] + (b[0] - ox) * sx, outer[1] + (b[1] - oy) * sy, b[2] * sx, b[3] * sy), k, w) for b, k, w in inner]
                yield from inner
            elif tag == 'AlternateContent':
                pick = child(el, 'Choice')
                if pick is not None:
                    yield from self.shapes(pick, part, count)
            elif tag == 'sp':
                holder = holder_of(el)
                if holder and holder[0] in ('dt', 'ftr', 'sldNum'):
                    continue
                body = child(el, 'txBody')
                if body is None:
                    continue
                box = box_of(el) or (places.get((None, holder[1])) or places.get((holder[0], None)) if holder else None) or (0, 0, 0, 0)
                said, top = self.words(body, listed=bool(holder and holder[0] in ('body', 'obj') and box[3] > 900000))
                if said:
                    yield box, 'title' if holder and holder[0] in ('title', 'ctrTitle') else 'words', (said, top)
            elif tag == 'pic':
                about = next((clean(e.get('descr') or '') for n in el for e in n if local(e) == 'cNvPr'), '')
                count['picture'] = count.get('picture', 0) + 1
                about = ' '.join(about.split())
                if about and not re.search(r'\.(png|jpe?g|gif|svg|emf|wmf|tiff?|webp)$', about, re.I):
                    yield box_of(el) or (0, 0, 0, 0), 'about', about
            elif tag == 'graphicFrame':
                table = next((e for e in el.iter() if local(e) == 'tbl'), None)
                uri = next((e.get('uri') or '' for e in el.iter() if local(e) == 'graphicData'), '')
                if table is not None:
                    yield box_of(el) or (0, 0, 0, 0), 'table', table
                elif 'chart' in uri:
                    count['chart'] = count.get('chart', 0) + 1
                elif 'diagram' in uri:
                    ref = next((v for e in el.iter() if local(e) == 'relIds' for k, v in e.attrib.items() if k.endswith('}dm')), None)
                    target = rels.get(ref, ('', ''))[1]
                    texts = []
                    if target in self.p.names:
                        for t in self.p.xml(target).iter():
                            if local(t) == 'p':
                                words = clean(''.join(q.text or '' for q in t.iter() if local(q) == 't')).strip()
                                texts += [words] if words else []
                    if texts:
                        yield box_of(el) or (0, 0, 0, 0), 'diagram', texts
                else:
                    count['object'] = count.get('object', 0) + 1

    def notes(self, part):
        for target in self.p.of(self.p.rels(part), 'notesSlide'):
            for sp in self.p.xml(target).iter():
                if local(sp) == 'sp' and (holder_of(sp) or ('', ''))[0] == 'body' and child(sp, 'txBody') is not None:
                    return [b for b, _ in self.words(child(sp, 'txBody'))[0]]
        return []

    def slide(self, part, number, tables):
        root = self.p.xml(part)
        count, out = {}, []
        found = list(self.shapes(child(root, 'cSld', 'spTree'), part, count))
        title = next((s for s in found if s[1] == 'title'), None)
        if title is None:  # many decks draw their titles as plain boxes: the clearly largest words stand in
            sized = sorted((s for s in found if s[1] == 'words' and s[2][1]), key=lambda s: -s[2][1])
            wordy = [s for s in sized if sum(len(b['text']) for b, _ in s[2][0]) < 140 and re.search(r'[^\W\d_]{2}', s[2][0][0][0]['text'])]
            if wordy and (len(sized) == 1 or wordy[0][2][1] >= 1.15 * next((s[2][1] for s in sized if s is not wordy[0]), 0)):
                title = wordy[0]
        name = ' '.join(b['text'].strip() for b, _ in title[2][0]) if title else ''
        if name:
            out.append(block('h1', [(name, False, False)]))
        sizes = sorted(z for s in found if s[1] == 'words' for b, z in s[2][0] for _ in range(1 + len(b['text']) // 20) if z)
        usual = sizes[len(sizes) // 2] if sizes else 0
        for group in order([s for s in found if s is not title]):
            for k, (box, kind, held) in enumerate(group):
                before = len(out)
                if kind in ('words', 'title'):
                    said, top = held
                    out += [{**b, **({'kind': 'h3'} if n == 0 and len(b['text']) < 90 and b['kind'] == 'p' and size and size > 1.15 * min([z or size for _, z in said[1:]] or [1.1 * usual]) else {})}
                            for n, (b, size) in enumerate(said)]
                elif kind == 'table':
                    tables[0] += 1
                    for r, row in enumerate(x for x in held if local(x) == 'tr'):
                        for c, tc in enumerate(x for x in row if local(x) == 'tc'):
                            body = child(tc, 'txBody')
                            for b, _ in self.words(body)[0] if body is not None else ():
                                out.append({**b, 'kind': 'cell', 'cell': [tables[0], r, c]})
                elif kind == 'diagram':
                    out += [block('li', [(t, False, False)], mark='\u2022') for t in held]
                else:
                    out.append(block('info', [('Picture: ' + held[:200], False, False)]))
                if len(out) > before:
                    out[before]['gap'] = 1
        extras = [many(count[k], k) for k in ('picture', 'chart', 'object') if count.get(k)]
        if extras:
            out.append(block('info', [('Also on this slide: ' + ', '.join(extras) + '.', False, False)], gap=1))
        if not out:
            out.append(block('info', [('An empty slide.', False, False)]))
        said = self.notes(part)
        if said:
            out[-1]['notes'] = [{'who': 'Notes', 'text': '\n'.join((b['mark'] + ' ' if b['mark'] else '') + b['text'].strip() for b in said)}]
        return {'title': name, 'blocks': out, 'hidden': root.get('show') in ('0', 'false')}


def order(shapes):
    """Reading order: cut the slide at its widest clear gap, across or down, and again inside each piece."""
    if len(shapes) < 2:
        return [shapes] if shapes else []

    def gaps(lo, span):
        runs = sorted((s[0][lo], s[0][lo] + s[0][span], s) for s in shapes)
        best, at, reach = 0, None, runs[0][1]
        for a, b, _ in runs[1:]:
            if a - reach > best:
                best, at = a - reach, (a + reach) / 2
            reach = max(reach, b)
        return best, at

    down, y = gaps(1, 3)
    across, x = gaps(0, 2)
    slack = 60000  # boxes often overlap a little, so a touch counts as a gap
    if y is None and x is None:
        ranked = sorted(shapes, key=lambda s: (round(s[0][1] / 400000), s[0][0]))
        return [ranked]
    lo, at = (0, x) if x is not None and (y is None or across > down + slack) else (1, y)
    return order([s for s in shapes if s[0][lo] < at]) + order([s for s in shapes if s[0][lo] >= at])


def read(path):
    deck, tables = Deck(path), [0]
    return [deck.slide(part, n, tables) for n, part in enumerate(deck.slides, 1)]


def load(path, around=None, **_):
    slides = read(path)
    first, last, shown = window([s['blocks'] for s in slides], around)
    noted, hidden = sum(1 for s in slides if s['blocks'][-1]['notes']), [n for n, s in enumerate(slides, 1) if s['hidden']]
    facts = [many(sum(len(b['text'].split()) for s in slides for b in s['blocks'] if b['kind'] != 'info'), 'word')]
    if noted:
        facts.append('notes on %d' % noted)
    if hidden:
        facts.append('%d hidden' % len(hidden))
    return {'unit': 'slide', 'total': len(slides), 'from': first, 'to': last, 'blocks': shown, 'facts': ', '.join(facts), 'noted': noted,
            'hidden': hidden, 'warn': None if slides else 'This file has no slides.',
            'outline': [{'u': n, 'k': 0, 'level': 1, 'text': '%d  %s' % (n, s['title'][:110] or '(no title)')} for n, s in enumerate(slides, 1)]}


def find(path, query):
    return find_units([' '.join([b['text'] for b in s['blocks']] + [n['text'] for b in s['blocks'] for n in b['notes']]) for s in read(path)], query)
