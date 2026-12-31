"""Word files: paragraphs, headings, lists, tables and comments, in reading order. Read only."""
import re
from . import changes
from .common import Package, attr, block, clean, find_units, local, many, number, window

PART = 40  # paragraphs to a part, in a file with no headings


def twips(text):
    """A measure in twentieths of a point. Google Docs writes some with decimals; one in another unit counts as none."""
    return number(text, -31680, 31680)  # 22 inches, the widest page Word makes


def alignment(props):
    """'center', 'right', 'left' or None where these properties do not say. Justified lines start at the left too."""
    said = {local(c): attr(c, 'val') for c in props if local(c) in ('jc', 'bidi')}
    if 'jc' not in said:
        return None
    # In a paragraph that runs from right to left, the two sides change places.
    return 'center' if said['jc'] == 'center' else 'right' if said['jc'] in ('right', 'end') and 'bidi' not in said else 'left'


def style_names(p, rels):
    """Style id -> its name, and -> how it sets its lines. The id None stands for a paragraph that names no style."""
    names, own, base = {}, {}, {}
    for target in p.of(rels, 'styles'):
        for s in p.xml(target):
            if local(s) == 'style':
                key = attr(s, 'styleId')
                name = next((attr(c, 'val') for c in s if local(c) == 'name'), None)
                names[key] = (name or key or '').lower()
                base[key] = next((attr(c, 'val') for c in s if local(c) == 'basedOn'), None)
                own[key] = next((alignment(c) for c in s if local(c) == 'pPr'), None)
                if attr(s, 'type') == 'paragraph' and attr(s, 'default') in ('1', 'true', 'on'):
                    base[None] = key
    aligns = {}
    for key in [None, *names]:
        at, seen = key, set()
        while at not in seen and own.get(at) is None and base.get(at) is not None:
            seen.add(at)
            at = base[at]
        aligns[key] = own.get(at)
    return names, aligns


def list_formats(p, rels):
    """numId -> level -> (format, pattern, first number)."""
    kinds, out = {}, {}
    for target in p.of(rels, 'numbering'):
        for a in p.xml(target):
            if local(a) == 'abstractNum':
                levels = {}
                for l in a:
                    if local(l) == 'lvl':
                        v = {local(c): attr(c, 'val') for c in l}
                        levels[number(attr(l, 'ilvl'), 0, 8)] = (v.get('numFmt') or 'bullet', clean(v.get('lvlText') or '')[:40], number(v.get('start'), 0, 1 << 31, 1))
                kinds[attr(a, 'abstractNumId')] = levels
            elif local(a) == 'num':
                out[attr(a, 'numId')] = kinds.get(next((attr(c, 'val') for c in a if local(c) == 'abstractNumId'), None), {})
    return out


def numeral(n, fmt):
    if not 0 < n < 5000:  # in letters or in roman a large number is as long as it is large
        return str(n)
    if fmt in ('lowerLetter', 'upperLetter'):
        t = chr(97 + (n - 1) % 26) * ((n - 1) // 26 + 1)
    elif fmt in ('lowerRoman', 'upperRoman'):
        t = ''
        for v, r in zip((1000, 900, 500, 400, 100, 90, 50, 40, 10, 9, 5, 4, 1), 'm cm d cd c xc l xl x ix v iv i'.split()):
            t, n = t + r * (n // v), n % v
    else:
        return str(n)
    return t.upper() if fmt.startswith('upper') else t


def comments(p, rels):
    out = {}
    for target in p.of(rels, 'comments'):
        for c in p.xml(target):
            words = [''.join(t.text or '' for t in q.iter() if local(t) == 't') for q in c.iter() if local(q) == 'p']
            out[attr(c, 'id')] = {'who': clean(attr(c, 'author') or 'Comment')[:80], 'text': clean(' '.join(' '.join(words).split()))}
    return out


def paragraphs(p):
    main = p.main('word/document.xml')
    rels = p.rels(main)
    (styles, aligns), formats, said = style_names(p, rels), list_formats(p, rels), comments(p, rels)
    out, counts, tables = [], {}, [0]

    def words(node, spans, notes, bold=False, italic=False):
        for el in node:
            tag = local(el)
            if tag == 'r':
                look = next((c for c in el if local(c) == 'rPr'), None)
                on = {local(c): attr(c, 'val') not in ('0', 'false', 'off', 'none') for c in look} if look is not None else {}
                if not on.get('vanish'):
                    words(el, spans, notes, on.get('b', bold), on.get('i', italic))
            elif tag == 't':
                spans.append((clean(el.text or ''), bold, italic))
            elif tag in ('tab', 'br', 'cr'):
                spans.append((' ', bold, italic))
            elif tag == 'noBreakHyphen':
                spans.append(('-', bold, italic))
            elif tag in ('footnoteReference', 'endnoteReference'):
                spans.append(('[%d]' % number(attr(el, 'id'), -9, 99999), False, False))
            elif tag == 'commentReference':
                notes += [said[attr(el, 'id')]] if attr(el, 'id') in said else []
            elif tag == 'drawing' or tag == 'pict':
                spans.append(('[picture]', False, True))
            elif tag == 'oMath':
                spans.append((clean(''.join(t.text or '' for t in el.iter() if local(t) == 't')), False, True))
            elif tag not in ('del', 'moveFrom', 'pPr', 'rPr', 'p', 'tbl', 'instrText', 'delText', 'Fallback'):
                words(el, spans, notes, bold, italic)

    def paragraph(el, cell):
        kind, more, num, level = 'cell' if cell else 'p', {}, None, 0
        props = next((c for c in el if local(c) == 'pPr'), ())
        align = alignment(props) or aligns.get(next((attr(c, 'val') for c in props if local(c) == 'pStyle'), None))
        for prop in props:
            tag, val = local(prop), attr(prop, 'val')
            if tag == 'pStyle':
                name = styles.get(val, (val or '').lower())
                head = re.match(r'heading\s*(\d)', name)
                if head:
                    kind = 'h' + head.group(1)
                elif name in ('title', 'subtitle'):
                    kind = 'title' if name == 'title' else 'h3'
                elif name.startswith('list') and name != 'list paragraph' and not cell:
                    kind, num, level = 'li', 'number' if 'number' in name else 'bullet', number(name[-1], 1, 9, 1) - 1
            elif tag == 'outlineLvl' and kind == 'p' and number(val, 0, 9, 9) < 9:
                kind = 'h%d' % (number(val, 0, 8) + 1)
            elif tag == 'numPr':
                v = {local(c): attr(c, 'val') for c in prop}
                if v.get('numId') not in (None, '0') and kind in ('p', 'cell', 'li'):
                    kind, num, level = 'cell' if cell else 'li', v['numId'], number(v.get('ilvl'), 0, 8)
                elif v.get('numId') == '0' and kind == 'li':
                    kind = 'p'
            elif tag == 'ind':
                more['indent'] = max(0, twips(attr(prop, 'left') or attr(prop, 'start')) - twips(attr(prop, 'hanging')))
        if num is not None and kind in ('li', 'cell'):
            fmt, pattern, first = formats.get(num, {}).get(level, ('decimal' if num == 'number' else 'bullet', '%1.', 1))
            more['level'] = level
            if fmt in ('bullet', 'none'):
                more['mark'] = '\u2022'
            else:
                seen = counts.setdefault(num, {})
                seen[level] = seen.get(level, first - 1) + 1
                for deeper in [k for k in seen if k > level]:
                    del seen[deeper]
                more['mark'] = re.sub(r'%(\d)', lambda m: numeral(seen.get(int(m.group(1)) - 1, 1),
                                      formats.get(num, {}).get(int(m.group(1)) - 1, (fmt,))[0]), pattern) or numeral(seen[level], fmt) + '.'
        if align in ('center', 'right') and 'mark' not in more:
            more['align'] = align
        spans, notes = [], []
        words(el, spans, notes)
        made = block(kind, spans, cell=cell, notes=notes, **more)
        if made['text'].strip():
            out.append(made)
        for inner in boxes(el):
            body(inner, None)

    def boxes(node):
        """The text boxes that hang inside a paragraph. Those inside another come with that one, or each would double the work."""
        for el in node:
            if local(el) == 'txbxContent':
                yield el
            elif local(el) != 'Fallback':
                yield from boxes(el)

    def body(node, cell):
        for el in node:
            tag = local(el)
            if tag == 'p':
                paragraph(el, cell)
            elif tag == 'tbl':
                table(el) if cell is None else [body(c, cell) for r in el if local(r) == 'tr' for c in r if local(c) == 'tc']
            elif tag in ('sdt', 'sdtContent', 'ins', 'customXml', 'smartTag'):
                body(el, cell)

    def table(el):
        at = tables[0]
        tables[0] += 1
        rows = [r for r in el.iter() if local(r) == 'tr'] if not any(local(x) == 'tbl' for x in el.iter() if x is not el) else [r for r in el if local(r) == 'tr']
        for r, row in enumerate(rows):
            c = 0
            for tc in row:
                if local(tc) == 'tc':
                    # Word stops at 63 columns; the panel keeps a width for each, so a file cannot be let choose how many.
                    body(tc, [at, r, min(c, 99)])
                    c += next((number(attr(g, 'val'), 1, 99, 1) for q in tc if local(q) == 'tcPr' for g in q if local(g) == 'gridSpan'), 1)

    root = p.xml(main)
    body(next((el for el in root if local(el) == 'body'), root), None)
    return out


def units_of(blocks):
    """Cut at the headings of the highest level used more than once; without any, every so many paragraphs."""
    levels = [int(b['kind'][1]) for b in blocks if re.match(r'h\d', b['kind'])]
    top = next((n for n in range(1, 10) if levels.count(n) > 1), None)
    if top is None:
        cut, last = [[]], None
        for b in blocks:
            table = b['cell'][0] if b['cell'] else None
            if len(cut[-1]) >= PART and (table is None or table != last):
                cut.append([])
            cut[-1].append(b)
            last = table
        return 'part', [c for c in cut if c]
    cut = [[]]
    for b in blocks:
        if re.match(r'h\d', b['kind']) and int(b['kind'][1]) <= top and cut[-1] and any(not re.match(r'h\d|title', x['kind']) for x in cut[-1]):
            cut.append([])
        cut[-1].append(b)
    return 'section', [c for c in cut if c]


def read(path):
    blocks = paragraphs(Package(path))
    return blocks, *units_of(blocks)


def texts(path):
    """The words of each paragraph, to tell a later version by."""
    return [b['text'] for b in paragraphs(Package(path))]


def load(path, around=None, was=None, tell=False, **_):
    """`was` holds the `texts` of an earlier version: what changed since is then noted on the paragraphs. `tell`: hand over the `texts` of this one too."""
    blocks, word, units = read(path)
    told = changes.mark(blocks, [clean(str(t)) for t in was]) if was is not None else []
    places = [(u, k) for u, unit in enumerate(units, 1) for k in range(len(unit))] if told else []
    first, last, shown = window(units, around)
    heads = [(u, k, b) for u, unit in enumerate(units, 1) for k, b in enumerate(unit) if re.match(r'h\d|title', b['kind'])]
    if len(heads) < 2:  # short lines all in bold stand in
        heads = [(u, k, b) for u, unit in enumerate(units, 1) for k, b in enumerate(unit)
                 if b['kind'] == 'p' and len(b['text']) < 90 and all('b' in s or not s['t'].strip() for s in b['spans'])]
    said = sum(len(b['notes']) for b in blocks)
    count = sum(len(b['text'].split()) for b in blocks)
    return {'unit': word, 'total': len(units), 'from': first, 'to': last, 'blocks': shown,
            'facts': many(count, 'word') + (', ' + many(said, 'comment') if said else ''), 'noted': said,
            'outline': [{'u': u, 'k': k, 'level': 0 if b['kind'] == 'title' else int(b['kind'][1]) if b['kind'][0] == 'h' else 1,
                         'text': b['text'].strip()[:120]} for u, k, b in heads][:600],
            **({'texts': [b['text'] for b in blocks]} if tell else {}),
            **({} if was is None else {'changes': [{'u': places[n][0], 'k': places[n][1], 'in': where} for n, where in told]}),
            'warn': None if blocks else 'There is no text in this file.'}


def find(path, query):
    return find_units([' '.join([b['text'] for b in unit] + [n['text'] for b in unit for n in b['notes']]) for unit in read(path)[2]], query)
