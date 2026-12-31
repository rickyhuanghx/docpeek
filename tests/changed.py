"""changed.py: what counts as a change between two versions of a file's words. Random edits have to come out whole, and an edit made to be slow
has to be given up in time. Takes about twenty seconds.

  python3 tests/changed.py"""
import os, random, sys, time
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools'))
from readers import changes
bad = 0


def check(title, ok, said=''):
    global bad
    bad += not ok
    print('ok  ' if ok else 'FAIL', title, said)


def marked(was, now):
    blocks = [{'text': t} for t in now]
    return blocks, changes.mark(blocks, was)


def drawn(was, now):
    """The new version as one line: {+new+}, [-gone-], and what went as a paragraph of its own."""
    blocks, _ = marked(was, now)
    out = []
    for b in blocks:
        out += ['[-%s-]' % t for t in b.get('above', {}).get('gone', [])]
        out.append(''.join({0: '%s', 1: '{+%s+}', -1: '[-%s-]'}[n] % t for n, t in b.get('diff', [[0, b['text']]])))
        out += ['[-%s-]' % t for t in b.get('cut', {}).get('gone', [])]
    return out


A, B, C = 'Newton knew the pull was right and the timing was wrong.', 'Coasts turn the wave, and shallow water slows it.', 'Tide tables come from records.'
for title, was, now, want in (
    ('nothing', [A, B], [A, B], [A, B]),
    ('a space more', [A], [A.replace('the pull', 'the  pull')], [A.replace('the pull', 'the  pull')]),
    ('a word', [A], [A.replace('knew', 'saw that')], ['Newton [-knew-]{+saw that+} the pull was right and the timing was wrong.']),
    ('two words side by side', ['A big red car stood there all day.'], ['A small blue car stood there all day.'], ['A [-big red-]{+small blue+} car stood there all day.']),
    ('words added at the end', [C], [C[:-1] + ', harbour by harbour.'], ['Tide tables come from records{+, harbour by harbour+}.']),
    ('words taken out', [A], ['Newton knew the pull was right.'], ['Newton knew the pull was right[- and the timing was wrong-].']),
    ('a paragraph added', [A, B], [A, C, B], [A, '{+%s+}' % C, B]),
    ('a paragraph taken out', [A, C, B], [A, B], [A, '[-%s-]' % C, B]),
    ('the first one taken out', [C, A, B], [A, B], ['[-%s-]' % C, A, B]),
    ('the last one taken out', [A, B, C], [A, B], [A, B, '[-%s-]' % C]),
    ('another in its place', [A, C, B], [A, 'Nobody has yet measured this harbour.', B], [A, '[-%s-]' % C, '{+Nobody has yet measured this harbour.+}', B]),
    ('one added before one edited', [A, B], [A, C, B.replace('slows', 'brakes')], [A, '{+%s+}' % C, 'Coasts turn the wave, and shallow water [-slows-]{+brakes+} it.']),
    ('Chinese', ['\u6708\u4eae\u5f15\u8d77\u6f6e\u6c50\uff0c\u5341\u5206\u51c6\u65f6\u3002'], ['\u6708\u4eae\u5f15\u8d77\u6f6e\u6c50\uff0c\u5e76\u4e0d\u51c6\u65f6\u3002'],
     ['\u6708\u4eae\u5f15\u8d77\u6f6e\u6c50\uff0c[-\u5341\u5206-]{+\u5e76\u4e0d+}\u51c6\u65f6\u3002']),
    ('all of it gone', [A, B], [], []), ('all of it new', [], [A], ['{+%s+}' % A])):
    said = drawn(was, now)
    check(title, said == want, '' if said == want else repr(said))
check('changes are counted by the paragraph, and those side by side that are new or gone as one',
      marked([A, B, C, 'x y z', 'end'], [A.replace('knew', 'saw'), B, 'one two', 'three four', 'x y z', 'end'])[1] == [(0, 0), (1, 1)], marked([A, B, C, 'x y z', 'end'], [A.replace('knew', 'saw'), B, 'one two', 'three four', 'x y z', 'end'])[1])
check('of many paragraphs taken out some are shown and the rest counted', marked([A] + [C + str(k) for k in range(20)], [A])[0][0]['cut']['more'] == 14)

cells = lambda *texts: [{'text': t, 'cell': [0, k // 2, k % 2]} for k, t in enumerate(texts)]
table = cells('Item', 'Cost', 'Boat', '195')
told = changes.mark(table, ['Item', 'Cost', 'Boat', '186'])
check('a figure replaced in a table stands in its own cell', table[3].get('diff') == [[-1, '186'], [1, '195']] and told == [(3, 0)] and not any('cut' in b for b in table), told)
table = cells('Item', 'Cost', 'Hut', '195')
check('two cells side by side are two changes', changes.mark(table, ['Item', 'Cost', 'Boat', '186']) == [(2, 0), (3, 0)])

random.seed(7)
WORDS = 'tide wave moon coast harbour the a of and, in it. is was slow 3.5 don\u2019t \u6f6e \u6c50\u6c34 \U0001d4d0 \U0001f30a - ( ) water-level  '.split(' ')
line = lambda: ' '.join(random.choice(WORDS) for _ in range(random.randint(1, 30)))
wrong = 0
for n in range(3000):
    was = [line() for _ in range(random.randint(0, 12))]
    now = list(was)
    for _ in range(random.randint(0, 6)):
        how, at = random.random(), random.randrange(len(now) + 1)
        if how < .25: now.insert(at, line())
        elif now and how < .45: now.pop(at % len(now))
        elif now:
            text = now[at % len(now)].split(' ')
            k = random.randrange(len(text) + 1)
            text[k:k + random.randint(0, 3)] = [random.choice(WORDS) for _ in range(random.randint(0, 3))]
            now[at % len(now)] = ' '.join(text)
    blocks, found = marked(was, now)
    new_ok = all(''.join(t for s, t in b['diff'] if s >= 0) == b['text'] for b in blocks if 'diff' in b)
    # Every old paragraph is still there, edited, or told of as gone.
    old = [t for b in blocks for t in b.get('above', {}).get('gone', []) + [''.join(t for s, t in b.get('diff', [[0, b['text']]]) if s <= 0)] + b.get('cut', {}).get('gone', [])]
    tidy = lambda all: [t for t in (' '.join(x.split()) for x in all) if t]
    more = sum(b.get(k, {}).get('more', 0) for b in blocks for k in ('above', 'cut'))
    old_ok = not blocks or more or tidy(old) == tidy(was)
    told = {k for k, b in enumerate(blocks) if any(x in b for x in ('diff', 'cut', 'above'))}
    # A run of new paragraphs is one change, looked for at its first.
    order_ok = found == sorted(found, key=lambda f: (f[0], f[1])) and all(k in told for k, _ in found) and bool(found) == bool(told)
    if not (new_ok and old_ok and order_ok):
        wrong += 1
        if wrong < 4: print(was, now, blocks, found, new_ok, old_ok, order_ok, sep='\n   ')
check('3,000 random edits come out whole', wrong == 0, '%d wrong' % wrong)

for title, was, now in (
    ('a long file with a word replaced all through', [line() + ' colour %d' % k for k in range(6000)], None),
    ('one sentence over and over', ['the same'] * 20000, ['the same'] * 9000 + ['other'] + ['the same'] * 10500),
    ('two sentences by turns, out of step', ['a', 'b'] * 10000, ['b', 'a', 'a'] * 6000),
    ('everything back to front', ['p %d' % k for k in range(20000)], ['p %d' % k for k in range(20000)][::-1]),
    ('one endless paragraph', ['x y ' * 100000], ['y y x ' * 70000]),
    ('nothing alike', ['aa%d bb%d cc' % (k, k) for k in range(15000)], ['dd%d ee%d ff' % (k, k) for k in range(15000)]),
    ('paragraphs of one word, all different', [' '.join('w%d' % (k * j) for j in range(60)) for k in range(3000)], [' '.join('w%d' % (k * j + 1) for j in range(60)) for k in range(3000)])):
    now = now or [t.replace('colour', 'color') for t in was]
    began = time.time()
    blocks, found = marked(was, now)
    took = time.time() - began
    check(title, took < 6 and all(''.join(t for s, t in b['diff'] if s >= 0) == b['text'] for b in blocks if 'diff' in b), '%.1fs, %d changes' % (took, len(found)))
sys.exit(1 if bad else 0)
