import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import MarkdownRenderer from '../src/renderer/components/MarkdownRenderer'
import {
  extractMarkdownExcerpt,
  parseMarkdown,
  sanitizeMarkdownUrl,
} from '../src/renderer/utils/markdownParser'

function renderMarkdownHtml(md: string): string {
  return renderToStaticMarkup(React.createElement(MarkdownRenderer, { content: md }))
}

describe('Markdown parser & XSS security', () => {
  it('renders headings, emphasis, lists, checklists, blockquotes, code blocks, links, and tables', () => {
    const md = [
      '# Lecture 1',
      '',
      'Summary with **bold**, *italic*, ~~strike~~, and `O(n log n)`.',
      '',
      '- Bullet one',
      '- [ ] Unchecked item',
      '- [x] Checked item',
      '',
      '1. Step one',
      '2. Step two',
      '',
      '> Important theorem',
      '',
      '```ts',
      'const x = 1 < 2 ? "ok" : "no"',
      '```',
      '',
      '| Col A | Col B |',
      '| :--- | ---: |',
      '| Left | 42 |',
      '',
      '[Docs](https://example.com/docs)',
    ].join('\n')

    const html = renderMarkdownHtml(md)
    expect(html).toContain('<h1')
    expect(html).toContain('Lecture 1')
    expect(html).toContain('<strong')
    expect(html).toContain('<em')
    expect(html).toContain('<del')
    expect(html).toContain('<code')
    expect(html).toContain('O(n log n)')
    expect(html).toContain('type="checkbox"')
    expect(html).toContain('checked=""')
    expect(html).toContain('<ol')
    expect(html).toContain('<blockquote')
    expect(html).toContain('<pre')
    expect(html).toContain('<table')
    expect(html).toContain('text-align:right')
    expect(html).toContain('<a ')
    expect(html).toContain('href="https://example.com/docs"')
    expect(html).toContain('rel="noopener noreferrer"')
  })

  it('escapes raw HTML and script/event payloads instead of executing or injecting DOM tags', () => {
    const xssPayloads = [
      '<script>window.__xss=1</script>',
      '<img src="x" onerror="alert(1)" />',
      '<svg onload="alert(1)"><circle /></svg>',
      '<iframe src="https://evil.example"></iframe>',
      '<a href="https://ok.example" onclick="alert(1)">bad</a>',
      '```html\n<script>alert(1)</script>\n```',
    ]

    for (const payload of xssPayloads) {
      const html = renderMarkdownHtml(payload)
      expect(html).not.toContain('<script')
      expect(html).not.toContain('<iframe')
      expect(html).not.toMatch(/<svg[^>]*onload/i)
      expect(html).not.toContain('<img')
      expect(html).not.toMatch(/<[^>]+\s(onerror|onload|onclick)\s*=/i)
    }
  })

  it('blocks unsafe link schemes and control-character obfuscated URLs', () => {
    expect(sanitizeMarkdownUrl('https://example.com/path?a=1')).toBe('https://example.com/path?a=1')
    expect(sanitizeMarkdownUrl('http://localhost:8080/test')).toBe('http://localhost:8080/test')
    expect(sanitizeMarkdownUrl('mailto:student@university.edu')).toBe('mailto:student@university.edu')

    expect(sanitizeMarkdownUrl('javascript:alert(1)')).toBeNull()
    expect(sanitizeMarkdownUrl('JaVaScRiPt:alert(1)')).toBeNull()
    expect(sanitizeMarkdownUrl('java\tscript:alert(1)')).toBeNull()
    expect(sanitizeMarkdownUrl('data:text/html,<script>alert(1)</script>')).toBeNull()
    expect(sanitizeMarkdownUrl('vbscript:msgbox(1)')).toBeNull()
    expect(sanitizeMarkdownUrl('file:///C:/Windows/System32/cmd.exe')).toBeNull()
    expect(sanitizeMarkdownUrl('//evil.example/phish')).toBeNull()
    expect(sanitizeMarkdownUrl('/relative/path')).toBeNull()

    const html = renderMarkdownHtml(
      '[bad1](javascript:alert(1)) and [bad2](data:text/html,hi) and [good](https://example.org)'
    )
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('data:text/html')
    expect(html).toContain('bad1')
    expect(html).toContain('bad2')
    expect(html).toContain('href="https://example.org/"')
  })

  it('tracks accurate source lineIndex for checklists and extracts clean excerpts', () => {
    const md = '# Title\n\n- [ ] First task\n- [x] Second task'
    const blocks = parseMarkdown(md)
    const listBlock = blocks.find((b) => b.type === 'list')
    expect(listBlock?.type).toBe('list')
    if (listBlock?.type === 'list') {
      expect(listBlock.items[0].checked).toBe(false)
      expect(listBlock.items[0].lineIndex).toBe(2)
      expect(listBlock.items[1].checked).toBe(true)
      expect(listBlock.items[1].lineIndex).toBe(3)
    }

    const excerpt = extractMarkdownExcerpt('# Heading\n> Quote with **bold** and [link](https://a.com)')
    expect(excerpt).toBe('Heading Quote with bold and link')
  })
})
