'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { TerminalFeed, type FeedEntry } from '@/components/terminal-feed'
import { Terminal, TerminalCommand } from '@/components/terminal'

// ── Log generators ────────────────────────────────────────────────────────────

const SOURCES = ['server', 'db', 'cache', 'worker', 'auth', 'queue', 'cdn']
const LEVELS: FeedEntry['level'][] = ['debug', 'info', 'info', 'info', 'warn', 'error', 'success']
const MESSAGES = [
  'Request received from 203.0.113.{n}',
  'Cache {hit} for key session:{n}',
  'Query executed in {n}ms — SELECT * FROM events',
  'Worker thread spawned (pid {n})',
  'Retrying connection attempt {n}/3',
  'Token validated for user:{n}',
  'Queue depth: {n} pending jobs',
  'CDN edge hit ratio: {n}%',
  'Rate limit: {n}/1000 req/min',
  'Compiled module chunk-{n}.js in 1.{n}s',
]

function makeEntry(seq: number): FeedEntry {
  const level = LEVELS[seq % LEVELS.length]
  const source = SOURCES[seq % SOURCES.length]
  const msgTemplate = MESSAGES[seq % MESSAGES.length]
  const message = msgTemplate.replace(/\{n\}/g, String(seq % 1000))
  const hh = String(Math.floor((seq / 3600) % 24)).padStart(2, '0')
  const mm = String(Math.floor((seq / 60) % 60)).padStart(2, '0')
  const ss = String(seq % 60).padStart(2, '0')
  return { id: String(seq), level, source, message, timestamp: `${hh}:${mm}:${ss}` }
}

/** Generate an initial batch synchronously. */
function makeBatch(start: number, count: number): FeedEntry[] {
  return Array.from({ length: count }, (_, i) => makeEntry(start + i))
}

// ── Demo ──────────────────────────────────────────────────────────────────────

const STREAM_INTERVAL_MS = 60   // ~16 entries/s
const BURST_SIZE = 1_000        // "burst 1 k" button

/**
 * Playground demo for `TerminalFeed`.
 *
 * Two side-by-side panels share the same live entry stream:
 *
 * **Left — standard (non-virtualized)**
 * Identical to `TerminalLog` — last `maxLines` entries in the DOM.
 * Safe for moderate streams (< 500 visible entries).
 *
 * **Right — virtualized**
 * Only ~10–30 DOM rows regardless of buffer size.
 * Handles 10 k–100 k lines without frame-rate degradation.
 */
export function FeedDemo() {
  const [entries, setEntries] = useState<FeedEntry[]>(() => makeBatch(0, 120))
  const seqRef = useRef(120)
  const [streaming, setStreaming] = useState(true)

  // Steady stream
  useEffect(() => {
    if (!streaming) return
    const id = window.setInterval(() => {
      const seq = seqRef.current++
      setEntries((prev) => [...prev, makeEntry(seq)])
    }, STREAM_INTERVAL_MS)
    return () => window.clearInterval(id)
  }, [streaming])

  const burst = useCallback(() => {
    const start = seqRef.current
    seqRef.current += BURST_SIZE
    setEntries((prev) => [...prev, ...makeBatch(start, BURST_SIZE)])
  }, [])

  const total = entries.length

  return (
    <div className="flex flex-col gap-3">
      {/* ── Controls ── */}
      <div className="flex flex-wrap items-center gap-3 font-mono text-xs text-(--term-fg-dim)">
        <span className="tabular-nums">
          total entries: <span className="text-(--term-fg)">{total.toLocaleString()}</span>
        </span>
        <button
          type="button"
          onClick={() => setStreaming((s) => !s)}
          className="rounded border border-(--glass-border) px-2 py-0.5
            hover:border-(--term-blue)/40 hover:text-(--term-blue) transition-colors"
        >
          {streaming ? '⏸ pause stream' : '▶ resume stream'}
        </button>
        <button
          type="button"
          onClick={burst}
          className="rounded border border-(--glass-border) px-2 py-0.5
            hover:border-(--term-yellow)/40 hover:text-(--term-yellow) transition-colors"
        >
          ⚡ burst +1 000
        </button>
        <button
          type="button"
          onClick={() => {
            seqRef.current = 0
            setEntries(makeBatch(0, 120))
          }}
          className="rounded border border-(--glass-border) px-2 py-0.5
            hover:border-(--term-red)/40 hover:text-(--term-red) transition-colors"
        >
          ✕ reset
        </button>
      </div>

      {/* ── Side-by-side panels ── */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">

        {/* Non-virtualized */}
        <div className="flex flex-col gap-1">
          <p className="font-mono text-[11px] text-(--term-fg-dim)">
            <span className="text-(--term-fg)">standard</span>
            {' '}— last 200 entries in the DOM
          </p>
          <Terminal title="feed-standard.log">
            <TerminalCommand>tail -n 200 stream.log</TerminalCommand>
            <div className="px-3 pb-3">
              <TerminalFeed
                entries={entries}
                maxLines={200}
                autoScroll
                height="14rem"
              />
            </div>
          </Terminal>
        </div>

        {/* Virtualized */}
        <div className="flex flex-col gap-1">
          <p className="font-mono text-[11px] text-(--term-fg-dim)">
            <span className="text-(--term-fg)">virtualized</span>
            {' '}— ~20 DOM nodes regardless of buffer size
          </p>
          <Terminal title="feed-virtual.log">
            <TerminalCommand>tail -n ∞  stream.log</TerminalCommand>
            <div className="px-3 pb-3">
              <TerminalFeed
                entries={entries}
                virtualize
                maxLines={100_000}
                autoScroll
                height="14rem"
                rowHeight={20}
                overscan={8}
              />
            </div>
          </Terminal>
        </div>
      </div>

      {/* ── Trade-off note ── */}
      <p className="font-mono text-[11px] text-(--term-fg-dim) leading-relaxed">
        <span className="text-(--term-yellow)">⚠</span>
        {' '}Virtualization assumes a fixed <code className="text-(--term-fg)">rowHeight</code>.
        Lines that wrap to multiple rows will appear taller than the allocated slot.
        Browser <kbd className="text-(--term-fg)">Ctrl+F</kbd> only searches visible rows.
        For short, bounded streams use the standard mode.
      </p>
    </div>
  )
}
