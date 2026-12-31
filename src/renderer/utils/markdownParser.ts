export type InlineNode =
  | { type: 'text'; value: string }
  | { type: 'strong'; children: InlineNode[] }
  | { type: 'em'; children: InlineNode[] }
  | { type: 'strike'; children: InlineNode[] }
  | { type: 'code'; value: string }
  | { type: 'link'; label: InlineNode[]; href: string | null; rawHref: string }

export interface ListItemNode {
  checked: boolean | null
  lineIndex: number
  inlines: InlineNode[]
}

export type TableAlign = 'left' | 'center' | 'right' | null

export type BlockNode =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; inlines: InlineNode[] }
  | { type: 'paragraph'; inlines: InlineNode[] }
  | { type: 'code_block'; lang: string; code: string }
  | { type: 'blockquote'; blocks: BlockNode[] }
  | { type: 'list'; ordered: boolean; start: number; items: ListItemNode[] }
  | { type: 'table'; headers: InlineNode[][]; alignments: TableAlign[]; rows: InlineNode[][][] }
  | { type: 'hr' }

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])

/**
 * Validates Markdown link URLs strictly. Rejects javascript:, data:, vbscript:,
 * file:, protocol-relative, control-char obfuscated, and malformed URLs.
 */
export function sanitizeMarkdownUrl(rawUrl: string): string | null {
  if (typeof rawUrl !== 'string') return null
  // Reject control characters / embedded tabs or newlines used for scheme obfuscation
  if (/[\x00-\x1f\x7f]/.test(rawUrl)) return null
  const trimmed = rawUrl.trim()
  if (!trimmed) return null
  // Reject protocol-relative URLs or bare relative paths
  if (trimmed.startsWith('//')) return null
  try {
    const parsed = new URL(trimmed)
    if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
      return null
    }
    return parsed.href
  } catch {
    return null
  }
}

export function parseInlines(input: string, depth = 0): InlineNode[] {
  if (!input) return []
  if (depth > 8) return [{ type: 'text', value: input }]

  const nodes: InlineNode[] = []
  let i = 0
  let textBuf = ''

  const flushText = () => {
    if (textBuf) {
      nodes.push({ type: 'text', value: textBuf })
      textBuf = ''
    }
  }

  while (i < input.length) {
    const ch = input[i]

    // Backslash escape
    if (ch === '\\' && i + 1 < input.length && /[\\`*_{}[\]()#+\-.!|>~]/.test(input[i + 1])) {
      textBuf += input[i + 1]
      i += 2
      continue
    }

    // Inline code: `...` (handles multi-backtick spans)
    if (ch === '`') {
      let ticks = 1
      while (i + ticks < input.length && input[i + ticks] === '`') ticks++
      const opener = '`'.repeat(ticks)
      const closeIdx = input.indexOf(opener, i + ticks)
      if (closeIdx !== -1) {
        flushText()
        const rawCode = input.slice(i + ticks, closeIdx)
        nodes.push({ type: 'code', value: rawCode.trim() || rawCode })
        i = closeIdx + ticks
        continue
      }
      textBuf += opener
      i += ticks
      continue
    }

    // Link: [label](url)
    if (ch === '[') {
      const closeBracket = findMatchingBracket(input, i)
      if (closeBracket !== -1 && input[closeBracket + 1] === '(') {
        const closeParen = findClosingParen(input, closeBracket + 1)
        if (closeParen !== -1) {
          const rawLabel = input.slice(i + 1, closeBracket)
          let rawTarget = input.slice(closeBracket + 2, closeParen).trim()
          // Strip optional title inside quotes: (https://x.com "title")
          const titleMatch = rawTarget.match(/^(\S+)\s+["'(].*["')]$/)
          if (titleMatch) {
            rawTarget = titleMatch[1]
          }
          if (rawTarget.startsWith('<') && rawTarget.endsWith('>')) {
            rawTarget = rawTarget.slice(1, -1)
          }
          flushText()
          nodes.push({
            type: 'link',
            label: parseInlines(rawLabel, depth + 1),
            href: sanitizeMarkdownUrl(rawTarget),
            rawHref: rawTarget,
          })
          i = closeParen + 1
          continue
        }
      }
    }

    // Bold: **...** or __...__
    if (
      (input.startsWith('**', i) || input.startsWith('__', i)) &&
      input[i + 2] &&
      input[i + 2] !== ' '
    ) {
      const marker = input.slice(i, i + 2)
      const closeIdx = findClosingEmphasis(input, i + 2, marker)
      if (closeIdx !== -1) {
        flushText()
        nodes.push({
          type: 'strong',
          children: parseInlines(input.slice(i + 2, closeIdx), depth + 1),
        })
        i = closeIdx + 2
        continue
      }
    }

    // Strikethrough: ~~...~~
    if (input.startsWith('~~', i) && input[i + 2] && input[i + 2] !== ' ') {
      const closeIdx = input.indexOf('~~', i + 2)
      if (closeIdx !== -1) {
        flushText()
        nodes.push({
          type: 'strike',
          children: parseInlines(input.slice(i + 2, closeIdx), depth + 1),
        })
        i = closeIdx + 2
        continue
      }
    }

    // Italic: *...* or _..._
    if ((ch === '*' || ch === '_') && input[i + 1] && input[i + 1] !== ' ' && input[i + 1] !== ch) {
      const prevChar = i > 0 ? input[i - 1] : ' '
      // Avoid breaking snake_case_identifiers with _
      if (ch === '_' && /[a-zA-Z0-9]/.test(prevChar)) {
        textBuf += ch
        i++
        continue
      }
      const closeIdx = findClosingSingleEmphasis(input, i + 1, ch)
      if (closeIdx !== -1) {
        flushText()
        nodes.push({
          type: 'em',
          children: parseInlines(input.slice(i + 1, closeIdx), depth + 1),
        })
        i = closeIdx + 1
        continue
      }
    }

    textBuf += ch
    i++
  }

  flushText()
  return nodes
}

function findMatchingBracket(str: string, openIdx: number): number {
  let depth = 0
  for (let i = openIdx; i < str.length; i++) {
    if (str[i] === '\\') {
      i++
      continue
    }
    if (str[i] === '[') depth++
    else if (str[i] === ']') {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

function findClosingParen(str: string, openIdx: number): number {
  let depth = 0
  for (let i = openIdx; i < str.length; i++) {
    if (str[i] === '\\') {
      i++
      continue
    }
    if (str[i] === '(') depth++
    else if (str[i] === ')') {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

function findClosingEmphasis(str: string, startIdx: number, marker: string): number {
  for (let i = startIdx; i < str.length - 1; i++) {
    if (str[i] === '\\') {
      i++
      continue
    }
    if (str.startsWith(marker, i) && str[i - 1] !== ' ') {
      return i
    }
  }
  return -1
}

function findClosingSingleEmphasis(str: string, startIdx: number, marker: string): number {
  for (let i = startIdx; i < str.length; i++) {
    if (str[i] === '\\') {
      i++
      continue
    }
    if (str[i] === marker && str[i + 1] !== marker && str[i - 1] !== ' ') {
      if (marker === '_' && i + 1 < str.length && /[a-zA-Z0-9]/.test(str[i + 1])) {
        continue
      }
      return i
    }
  }
  return -1
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim()
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1)
  const cells: string[] = []
  let current = ''
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\' && i + 1 < trimmed.length) {
      current += trimmed[i] + trimmed[i + 1]
      i++
      continue
    }
    if (trimmed[i] === '|') {
      cells.push(current.trim())
      current = ''
      continue
    }
    current += trimmed[i]
  }
  cells.push(current.trim())
  return cells
}

function parseTableSeparator(line: string): TableAlign[] | null {
  if (!line.includes('|')) return null
  const cells = splitTableRow(line)
  if (cells.length === 0) return null
  const aligns: TableAlign[] = []
  for (const cell of cells) {
    if (!/^:?-{3,}:?$/.test(cell)) return null
    const left = cell.startsWith(':')
    const right = cell.endsWith(':')
    if (left && right) aligns.push('center')
    else if (right) aligns.push('right')
    else if (left) aligns.push('left')
    else aligns.push(null)
  }
  return aligns
}

const HEADING_RE = /^(#{1,6})\s+(.*?)\s*#*$/
const HR_RE = /^(\s*[-*_]\s*){3,}$/
const UL_RE = /^[-*+]\s+(.*)$/
const OL_RE = /^(\d+)[.)]\s+(.*)$/
const CHECKLIST_RE = /^\[([ xX])\]\s*(.*)$/

export function parseMarkdown(markdown: string, baseLineOffset = 0): BlockNode[] {
  const normalized = (markdown ?? '').replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  const blocks: BlockNode[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()

    if (!trimmed) {
      i++
      continue
    }

    // Fenced code block: ```lang or ~~~lang
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})(.*)$/)
    if (fenceMatch) {
      const fence = fenceMatch[1]
      const fenceChar = fence[0]
      const lang = fenceMatch[2].trim()
      const codeLines: string[] = []
      i++
      while (i < lines.length) {
        const closeTrim = lines[i].trim()
        if (
          closeTrim.startsWith(fenceChar.repeat(fence.length)) &&
          closeTrim.replace(new RegExp(`\\${fenceChar}`, 'g'), '') === ''
        ) {
          i++
          break
        }
        codeLines.push(lines[i])
        i++
      }
      blocks.push({ type: 'code_block', lang, code: codeLines.join('\n') })
      continue
    }

    // Heading
    const headingMatch = trimmed.match(HEADING_RE)
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3 | 4 | 5 | 6
      blocks.push({ type: 'heading', level, inlines: parseInlines(headingMatch[2]) })
      i++
      continue
    }

    // Horizontal rule
    if (HR_RE.test(trimmed)) {
      blocks.push({ type: 'hr' })
      i++
      continue
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = []
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''))
        i++
      }
      blocks.push({
        type: 'blockquote',
        blocks: parseMarkdown(quoteLines.join('\n'), baseLineOffset + i - quoteLines.length),
      })
      continue
    }

    // Table (header row + separator row)
    if (
      i + 1 < lines.length &&
      line.includes('|') &&
      parseTableSeparator(lines[i + 1]) !== null
    ) {
      const alignments = parseTableSeparator(lines[i + 1])!
      const headers = splitTableRow(line).map((cell) => parseInlines(cell))
      const rows: InlineNode[][][] = []
      i += 2
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        const rowCells = splitTableRow(lines[i])
        const normalizedRow = alignments.map((_, idx) => parseInlines(rowCells[idx] ?? ''))
        rows.push(normalizedRow)
        i++
      }
      blocks.push({ type: 'table', headers, alignments, rows })
      continue
    }

    // Lists (unordered, checklist, ordered)
    const ulFirst = trimmed.match(UL_RE)
    const olFirst = trimmed.match(OL_RE)
    if (ulFirst || olFirst) {
      const ordered = Boolean(olFirst)
      const start = olFirst ? Number(olFirst[1]) : 1
      const items: ListItemNode[] = []

      while (i < lines.length) {
        const t = lines[i].trim()
        if (!t) break
        const m = ordered ? t.match(OL_RE) : t.match(UL_RE)
        if (!m) break
        const rawText = ordered ? m[2] : m[1]
        let checked: boolean | null = null
        let itemText = rawText
        if (!ordered) {
          const checkMatch = rawText.match(CHECKLIST_RE)
          if (checkMatch) {
            checked = checkMatch[1].toLowerCase() === 'x'
            itemText = checkMatch[2]
          }
        }
        items.push({
          checked,
          lineIndex: baseLineOffset + i,
          inlines: parseInlines(itemText),
        })
        i++
      }

      blocks.push({ type: 'list', ordered, start, items })
      continue
    }

    // Paragraph (coalesce contiguous plain text lines)
    const paraLines: string[] = []
    while (i < lines.length) {
      const cur = lines[i]
      const curTrim = cur.trim()
      if (!curTrim) break
      if (
        HEADING_RE.test(curTrim) ||
        /^(`{3,}|~{3,})/.test(curTrim) ||
        curTrim.startsWith('>') ||
        HR_RE.test(curTrim) ||
        UL_RE.test(curTrim) ||
        OL_RE.test(curTrim) ||
        (i + 1 < lines.length && cur.includes('|') && parseTableSeparator(lines[i + 1]) !== null)
      ) {
        break
      }
      paraLines.push(curTrim)
      i++
    }
    blocks.push({ type: 'paragraph', inlines: parseInlines(paraLines.join(' ')) })
  }

  return blocks
}

/**
 * Strips common Markdown syntax for clean single-line previews in note lists.
 */
export function extractMarkdownExcerpt(markdown: string, maxLen = 140): string {
  if (!markdown) return ''
  const plain = markdown
    .replace(/```[\s\S]*?```/g, ' [code] ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^[-*+]\s+\[[ xX]\]\s*/gm, '')
    .replace(/^[-*+]\s+/gm, '')
    .replace(/^\d+[.)]\s+/gm, '')
    .replace(/(\*\*|__|~~|\*|_)/g, '')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  if (plain.length <= maxLen) return plain
  return `${plain.slice(0, maxLen - 1).trimEnd()}…`
}
