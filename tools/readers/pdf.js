// Reads a PDF with the Mac's own PDFKit. Run by osascript, so there is nothing to install.
//   pdf.js load PATH PAGE MAX_PAGES MAX_CHARS    (that page and those on both sides of it, counted from 1)
//   pdf.js text PATH                             (each page's plain text, for searching)
ObjC.import('PDFKit')
ObjC.import('AppKit')

// The reader that started this ends it sooner. Should that one be gone, this one still ends.
const END = Date.now() + 20000

const r1 = x => Math.round(Number(x) * 10) / 10

function lines(page) {
  const all = page.selectionForRange($.NSMakeRange(0, Number(page.numberOfCharacters)))
  if (all.isNil()) return []
  const out = []
  let widest = 0
  for (const s of ObjC.unwrap(all.selectionsByLine)) {
    const text = s.string.isNil() ? '' : ObjC.unwrap(s.string)
    if (!text.trim()) continue
    const b = s.boundsForPage(page)
    widest = Math.max(widest, Number(b.size.width))
    out.push([r1(b.origin.x), r1(b.origin.y), r1(b.size.width), r1(b.size.height), text, 0, s])
  }
  // A font lookup is slow, so only lines short enough to be a heading get one.
  for (const line of out) {
    const s = line.pop()
    if (line[4].length > 90 || line[2] > widest * 0.8) continue
    const a = s.attributedString
    if (a.isNil() || !Number(a.length)) continue
    const font = a.attributeAtIndexEffectiveRange('NSFont', Math.floor(Number(a.length) / 2), null)
    if (!font.isNil() && /bold|black|heavy|semibold|CMBX/i.test(ObjC.unwrap(font.fontName))) line[5] = 1
  }
  return out
}

function outline(doc) {
  const out = []
  const walk = (item, level) => {
    for (let k = 0; k < Number(item.numberOfChildren) && out.length < 600; k++) {
      const one = item.childAtIndex(k)
      const to = one.destination
      const label = one.label.isNil() ? '' : ObjC.unwrap(one.label)
      if (!to.isNil() && !to.page.isNil() && label.trim()) out.push([Number(doc.indexForPage(to.page)) + 1, level, label])
      if (level < 3) walk(one, level + 1)
    }
  }
  if (!doc.outlineRoot.isNil()) walk(doc.outlineRoot, 1)
  return out
}

function run([what, path, around, maxPages, maxChars]) {
  const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(path))
  if (doc.isNil()) return JSON.stringify({ error: 'This file is damaged, or is not a PDF.' })
  if (doc.isLocked) return JSON.stringify({ error: 'This PDF needs a password.' })
  const total = Number(doc.pageCount)
  if (what === 'text') {
    const out = []
    for (let k = 0; k < total && Date.now() < END; k++) {
      const s = doc.pageAtIndex(k).string
      out.push(s.isNil() ? '' : ObjC.unwrap(s))
    }
    return JSON.stringify({ pages: out })
  }
  const pages = []
  let chars = 0
  const take = at => {
    if (at < 1 || at > total || pages.length >= Number(maxPages) || Date.now() > END) return false
    const page = doc.pageAtIndex(at - 1)
    const size = Number(page.numberOfCharacters)
    if (pages.length && chars + size > Number(maxChars)) return false
    const box = page.boundsForBox($.kPDFDisplayBoxCropBox)
    pages.push({ n: at, w: r1(box.size.width), h: r1(box.size.height), x: r1(box.origin.x), y: r1(box.origin.y), lines: lines(page) })
    chars += size
    return true
  }
  const middle = Math.max(1, Math.min(total, Number(around) || 1))
  take(middle)
  for (let k = 1, isAhead = true, isBehind = true; isAhead || isBehind; k++) {
    isAhead = isAhead && take(middle + k)
    isBehind = isBehind && take(middle - k)
  }
  pages.sort((a, b) => a.n - b.n)
  const title = doc.documentAttributes.isNil() ? null : doc.documentAttributes.objectForKey('Title')
  return JSON.stringify({
    total, pages, outline: outline(doc), title: title && !title.isNil() ? String(ObjC.unwrap(title)) : '',
  })
}
