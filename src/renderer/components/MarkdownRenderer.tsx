import React, { useState } from 'react'
import { BlockNode, InlineNode, parseMarkdown } from '../utils/markdownParser'
import { toast } from './Toast'
import { IconCheck, IconCopy } from './Icons'

interface MarkdownRendererProps {
  content: string
  onToggleChecklistLine?: (lineIndex: number) => void
  onExternalLinkClick?: (url: string) => void
  className?: string
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      toast('Could not copy code block', 'error')
    }
  }

  return (
    <div className="my-3 rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0b0d12] overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-slate-200/70 dark:border-white/[0.06] bg-slate-100/70 dark:bg-[#13161f]/80">
        <span className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {lang || 'code'}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
        >
          {copied ? <IconCheck size={12} className="text-emerald-500" /> : <IconCopy size={12} />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="p-3.5 overflow-x-auto text-xs leading-relaxed font-mono text-slate-800 dark:text-slate-200 m-0">
        <code>{code}</code>
      </pre>
    </div>
  )
}

function renderInlines(
  nodes: InlineNode[],
  onLinkClick: (href: string) => void,
  keyPrefix = 'in'
): React.ReactNode[] {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`
    switch (node.type) {
      case 'text':
        return <React.Fragment key={key}>{node.value}</React.Fragment>
      case 'strong':
        return (
          <strong key={key} className="font-semibold text-slate-900 dark:text-slate-100">
            {renderInlines(node.children, onLinkClick, key)}
          </strong>
        )
      case 'em':
        return (
          <em key={key} className="italic">
            {renderInlines(node.children, onLinkClick, key)}
          </em>
        )
      case 'strike':
        return (
          <del key={key} className="line-through text-slate-500 dark:text-slate-400">
            {renderInlines(node.children, onLinkClick, key)}
          </del>
        )
      case 'code':
        return (
          <code
            key={key}
            className="px-1.5 py-0.5 mx-0.5 rounded-md bg-slate-100 dark:bg-[#1a1f2e] border border-slate-200/70 dark:border-white/[0.08] font-mono text-[0.85em] text-indigo-700 dark:text-indigo-300"
          >
            {node.value}
          </code>
        )
      case 'link': {
        if (!node.href) {
          return (
            <span
              key={key}
              title="Blocked unsafe or invalid URL"
              className="text-slate-500 dark:text-slate-400 underline decoration-dotted cursor-not-allowed"
            >
              {renderInlines(node.label, onLinkClick, key)}
            </span>
          )
        }
        const safeHref = node.href
        return (
          <a
            key={key}
            href={safeHref}
            title={safeHref}
            rel="noopener noreferrer"
            onClick={(e) => {
              e.preventDefault()
              onLinkClick(safeHref)
            }}
            className="text-[#4f46e5] dark:text-indigo-400 underline underline-offset-2 hover:text-[#4338ca] dark:hover:text-indigo-300 break-words"
          >
            {renderInlines(node.label, onLinkClick, key)}
          </a>
        )
      }
    }
  })
}

function renderBlock(
  block: BlockNode,
  idx: number,
  onLinkClick: (href: string) => void,
  onToggleChecklistLine?: (lineIndex: number) => void
): React.ReactNode {
  const key = `blk-${idx}`
  switch (block.type) {
    case 'heading': {
      const clsByLevel: Record<1 | 2 | 3 | 4 | 5 | 6, string> = {
        1: 'text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 mt-5 mb-2.5 pb-1.5 border-b border-slate-200/70 dark:border-white/[0.08] first:mt-0',
        2: 'text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 mt-5 mb-2 first:mt-0',
        3: 'text-base font-semibold text-slate-900 dark:text-slate-100 mt-4 mb-1.5 first:mt-0',
        4: 'text-sm font-semibold text-slate-800 dark:text-slate-200 mt-3.5 mb-1 first:mt-0',
        5: 'text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300 mt-3 mb-1 first:mt-0',
        6: 'text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400 mt-3 mb-1 first:mt-0',
      }
      const Tag = `h${block.level}` as keyof JSX.IntrinsicElements
      return (
        <Tag key={key} className={clsByLevel[block.level]}>
          {renderInlines(block.inlines, onLinkClick, key)}
        </Tag>
      )
    }

    case 'paragraph':
      return (
        <p key={key} className="text-sm leading-7 text-slate-700 dark:text-slate-300 my-2.5 first:mt-0">
          {renderInlines(block.inlines, onLinkClick, key)}
        </p>
      )

    case 'code_block':
      return <CodeBlock key={key} lang={block.lang} code={block.code} />

    case 'blockquote':
      return (
        <blockquote
          key={key}
          className="my-3 pl-4 border-l-3 border-indigo-400 dark:border-indigo-500/70 bg-slate-50/70 dark:bg-[#1a1f2e]/40 py-2 pr-3 rounded-r-lg text-slate-600 dark:text-slate-300"
        >
          {block.blocks.map((child, childIdx) =>
            renderBlock(child, childIdx, onLinkClick, onToggleChecklistLine)
          )}
        </blockquote>
      )

    case 'hr':
      return <hr key={key} className="my-5 border-slate-200/80 dark:border-white/[0.08]" />

    case 'list': {
      const hasCheckboxes = block.items.some((item) => item.checked !== null)
      const ListTag = block.ordered ? 'ol' : 'ul'
      return (
        <ListTag
          key={key}
          start={block.ordered ? block.start : undefined}
          className={`my-2.5 space-y-1.5 text-sm leading-6 text-slate-700 dark:text-slate-300 ${
            hasCheckboxes
              ? 'list-none pl-1'
              : block.ordered
              ? 'list-decimal pl-6'
              : 'list-disc pl-6'
          }`}
        >
          {block.items.map((item, itemIdx) => (
            <li key={`${key}-li-${itemIdx}`} className="leading-6">
              {item.checked !== null ? (
                <label className="inline-flex items-start gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={item.checked}
                    disabled={!onToggleChecklistLine}
                    onChange={() => onToggleChecklistLine?.(item.lineIndex)}
                    className="mt-1 rounded border-slate-300 dark:border-white/20 text-[#4f46e5] focus:ring-[#4f46e5] disabled:cursor-default"
                  />
                  <span className={item.checked ? 'line-through text-slate-400 dark:text-slate-500' : ''}>
                    {renderInlines(item.inlines, onLinkClick, `${key}-li-${itemIdx}`)}
                  </span>
                </label>
              ) : (
                renderInlines(item.inlines, onLinkClick, `${key}-li-${itemIdx}`)
              )}
            </li>
          ))}
        </ListTag>
      )
    }

    case 'table':
      return (
        <div
          key={key}
          className="my-3.5 overflow-x-auto rounded-xl border border-slate-200/80 dark:border-white/[0.08]"
        >
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-[#1a1f2e]/70 border-b border-slate-200/80 dark:border-white/[0.08]">
                {block.headers.map((headerCell, cIdx) => {
                  const align = block.alignments[cIdx]
                  return (
                    <th
                      key={`${key}-th-${cIdx}`}
                      style={align ? { textAlign: align } : undefined}
                      className="px-3 py-2 text-left font-semibold text-slate-800 dark:text-slate-200 border-r last:border-r-0 border-slate-200/70 dark:border-white/[0.06]"
                    >
                      {renderInlines(headerCell, onLinkClick, `${key}-th-${cIdx}`)}
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
              {block.rows.map((row, rIdx) => (
                <tr key={`${key}-tr-${rIdx}`} className="hover:bg-slate-50/50 dark:hover:bg-[#1a1f2e]/30">
                  {row.map((cell, cIdx) => {
                    const align = block.alignments[cIdx]
                    return (
                      <td
                        key={`${key}-td-${rIdx}-${cIdx}`}
                        style={align ? { textAlign: align } : undefined}
                        className="px-3 py-2 text-slate-700 dark:text-slate-300 border-r last:border-r-0 border-slate-100 dark:border-white/[0.06]"
                      >
                        {renderInlines(cell, onLinkClick, `${key}-td-${rIdx}-${cIdx}`)}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
  }
}

export default function MarkdownRenderer({
  content,
  onToggleChecklistLine,
  onExternalLinkClick,
  className = '',
}: MarkdownRendererProps) {
  const blocks = parseMarkdown(content)

  const handleLinkClick = (url: string) => {
    if (onExternalLinkClick) {
      onExternalLinkClick(url)
      return
    }
    if (typeof window !== 'undefined' && window.api?.notes?.openExternalLink) {
      void window.api.notes.openExternalLink(url).catch(() => {
        toast('Could not open external link', 'error')
      })
    }
  }

  if (blocks.length === 0) {
    return (
      <p className={`text-sm italic text-slate-400 dark:text-slate-500 ${className}`}>
        Nothing written yet. Switch to Edit to start writing Markdown…
      </p>
    )
  }

  return (
    <div className={`markdown-preview ${className}`}>
      {blocks.map((block, idx) => renderBlock(block, idx, handleLinkClick, onToggleChecklistLine))}
    </div>
  )
}
