"""What changed between two versions of a file's words: which paragraphs are new or gone, and which words inside the others. Opens nothing."""
import re
from collections import Counter
from difflib import SequenceMatcher

ALIKE = 0.5  # two paragraphs that share this much of their words are one paragraph, edited
SAME = 0.3  # and one that kept less than this of its letters is shown as another in its place
AHEAD = 8  # how many paragraphs further on the other half of a pair is looked for
WORK = 2_000_000  # comparisons for one file. Past that the rest counts as replaced, which is true, if less telling
SMALL = 40_000  # and for one stretch
PIECES = 120  # a paragraph in more pieces than this is hard to read, and to draw
SHOWN, LONG = 6, 600  # of the paragraphs that went from one place this many are shown, each up to this long
MOST = 2000

# Chinese and Japanese have no spaces between words, so each of their characters counts as one.
_ALONE = '\u2e80-\u30ff\u3400-\u9fff\uf900-\ufaff\U00020000-\U0003ffff'
_WORD = r'(?:(?![%s])\w)+' % _ALONE
TOKEN = re.compile(r"\s+|\d+(?:[.,]\d+)+|%s(?:['\u2019-]%s)*|[%s]|[^\w\s]" % (_WORD, _WORD, _ALONE))


def rising(spots):
    """The longest run of (i, j) in which both go up. The i do already."""
    ends, before = [], {}
    for spot in spots:
        low, high = 0, len(ends)
        while low < high:
            mid = (low + high) // 2
            low, high = (mid + 1, high) if ends[mid][1] < spot[1] else (low, mid)
        before[spot] = ends[low - 1] if low else None
        ends[low:low + 1] = [spot]
    out, at = [], ends[-1] if ends else None
    while at:
        out.append(at)
        at = before[at]
    return out[::-1]


def matched(a, b, left):
    """Pairs of places, in order, at which two lists say the same. What stands once in both holds the rest in place."""
    pairs, todo = [], [(0, len(a), 0, len(b))]
    while todo:
        i, m, j, n = todo.pop()
        while i < m and j < n and a[i] == b[j]:
            pairs.append((i, j))
            i, j = i + 1, j + 1
        while i < m and j < n and a[m - 1] == b[n - 1]:
            m, n = m - 1, n - 1
            pairs.append((m, n))
        left[0] -= m - i + n - j
        if i == m or j == n or left[0] < 0:
            continue
        mine, theirs = Counter(a[i:m]), Counter(b[j:n])
        where = {x: k for k, x in enumerate(b[j:n], j) if theirs[x] == 1 and mine[x] == 1}
        held = rising([(k, where[x]) for k, x in enumerate(a[i:m], i) if x in where])
        if held:
            pairs += held
            for (p, q), (r, s) in zip([(i - 1, j - 1), *held], [*held, (m, n)]):
                if p + 1 < r and q + 1 < s:
                    todo.append((p + 1, r, q + 1, s))
        elif (m - i) * (n - j) <= min(SMALL, left[0]):
            left[0] -= (m - i) * (n - j)
            for p, q, size in SequenceMatcher(None, a[i:m], b[j:n], False).get_matching_blocks():
                pairs += [(i + p + k, j + q + k) for k in range(size)]
    return sorted(pairs)


def runs(old, new, left):
    """[same, went, came] over and over: the words both have, then those between them and the next they share."""
    a, b = TOKEN.findall(old), TOKEN.findall(new)
    out, i, j, same = [], 0, 0, []
    for p, q in [*matched(a, b, left), (len(a), len(b))]:
        if p > i or q > j:
            out.append([''.join(same), ''.join(a[i:p]), ''.join(b[j:q])])
            same = []
        same += b[q:q + 1]
        i, j = p + 1, q + 1
    return [*out, [''.join(same), '', '']] if same or not out else out


def smooth(out):
    """Words kept between two larger changes make those harder to read, not easier: the whole then counts as one change."""
    for _ in range(6):
        made = out[:1]
        for same, went, came in out[1:]:
            _, was, now = made[-1]
            if same and (was or now) and (went or came) and len(same) <= max(len(was), len(now)) and len(same) <= max(len(went), len(came)):
                made[-1][1:] = [was + same + went, now + same + came]
            else:
                made.append([same, went, came])
        if len(made) == len(out):
            break
        out = made
    return out


def words(old, new, left):
    """The new text cut into pieces, with what went put in where it stood: [0 same, 1 new or -1 gone, text]. None where too little stayed."""
    out = smooth(runs(old, new, left))
    if sum(len(same.strip()) for same, _, _ in out) < SAME * max(len(old), len(new)):
        return None
    pieces = []
    for same, went, came in out:
        # Spaces at the ends of both are no part of the change.
        head = len(went) - len(went.lstrip()) if went[:1].isspace() and came[:1].isspace() else 0
        head = head if went[:head] == came[:head] else 0
        went, came, same = went[head:], came[head:], same + came[:head]
        tail = len(went) - len(went.rstrip()) if went[-1:].isspace() and came[-1:].isspace() else 0
        tail = tail if tail and went[-tail:] == came[-tail:] else 0
        after = came[len(came) - tail:]
        went, came = went[:len(went) - tail], came[:len(came) - tail]
        for sign, text in ((0, same), (-1, went), (1, came), (0, after)):
            if text and pieces and pieces[-1][0] == sign:
                pieces[-1][1] += text
            elif text:
                pieces.append([sign, text])
    return pieces if len(pieces) <= PIECES else None


def couples(old, new, left):
    """Which paragraph of the new ones is which of the old ones, edited."""
    a, b = ([Counter(re.findall(TOKEN, t.lower())) for t in side] for side in (old, new))
    for side in (a, b):
        for one in side:
            for space in [t for t in one if t.isspace()]:
                del one[space]
    of = [[sum(one.values()) for one in side] for side in (a, b)]

    def alike(i, j):
        left[0] -= 20 + min(len(a[i]), len(b[j]))
        return 2 * sum((a[i] & b[j]).values()) >= ALIKE * max(1, of[0][i] + of[1][j])

    out, i, j = [], 0, 0
    while i < len(a) and j < len(b) and left[0] > 0:
        spot = next(((i + d - e, j + e) for d in range(AHEAD + 1) for e in range(d + 1)
                     if i + d - e < len(a) and j + e < len(b) and alike(i + d - e, j + e)), None)
        if spot is None:
            i, j = i + 1, j + 1
            continue
        out.append(spot)
        i, j = spot[0] + 1, spot[1] + 1
    return out


def gone(texts):
    return {'gone': [t[:LONG] + ('\u2026' if len(t) > LONG else '') for t in texts[:SHOWN]], 'more': max(0, len(texts) - SHOWN)}


def mark(blocks, was):
    """Notes on each paragraph what is new in it (`diff`) and which paragraphs went from under it (`cut`), or from above the first (`above`).
    Returns the changes in reading order: (place in `blocks`, where to look: 0 the paragraph, 1 what went under it, -1 what went above it)."""
    left, changes = [WORK], []
    now = [b['text'] for b in blocks]
    tidy = lambda texts: [' '.join(t.split()) for t in texts]  # a space more or less is no change
    if not blocks:
        return changes

    def replaced(old, j, n):
        """`old` paragraphs went, and those from j to n came in their place."""
        if not old and j == n:
            return
        if len(old) == n - j and all(b.get('cell') for b in blocks[j:n]):
            # In a table the old figure belongs in the cell of the new one, or nobody could tell which column it stood in.
            for k, b in enumerate(blocks[j:n]):
                b['diff'] = [[-1, gone([old[k]])['gone'][0]], [1, b['text']]]
                changes.append((j + k, 0))
            return
        if old:
            blocks[max(0, j - 1)]['cut' if j else 'above'] = gone(old)
        for b in blocks[j:n]:
            b['diff'] = [[1, b['text']]]
        changes.append((max(0, j - 1), 1 if j else -1) if old else (j, 0))

    i = j = 0
    for p, q in [*matched(tidy(was), tidy(now), left), (len(was), len(now))]:
        if p > i or q > j:
            a, b = i, j  # from here on nothing has been told yet
            for r, s in couples(was[i:p], now[j:q], left):
                pieces = words(was[i + r], now[j + s], left)
                if pieces is None:
                    continue  # too little stayed: it goes with those around it
                replaced(was[a:i + r], b, j + s)
                if any(sign for sign, _ in pieces):
                    blocks[j + s]['diff'] = pieces
                    changes.append((j + s, 0))
                a, b = i + r + 1, j + s + 1
            replaced(was[a:p], b, q)
        i, j = p + 1, q + 1
    return changes[:MOST]
