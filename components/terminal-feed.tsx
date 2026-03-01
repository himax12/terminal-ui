'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { TerminalLogLine, type TerminalLogLineProps } from './terminal-log-line'

// ── Types ─────────────────────────────────────────────────────────────────────

/**
 * A single entry in the feed. Identical to `LogEntry` from `terminal-log` but
 * exported independently so `TerminalFeed` can be used without importing the
 * older component.
 */
export interface FeedEntry {
  /** Unique key for React reconciliation. Falls back to array index. */
  id?: string
  /** Log message body. */
  message: string
  /** Severity level — controls badge color (default: 'info'). */
  level?: TerminalLogLineProps['level']
  /** Optional timestamp string (e.g. "10:23:45"). */
  timestamp?: string
  /** Optional source / subsystem label (e.g. "server", "db"). */
  source?: string
}

export interface TerminalFeedProps {
  // ── Data ───────────────────────────────────────────────────────────────────

  /**
   * Structured log entries rendered with level badges, timestamps and sources.
   * Takes precedence over `lines` when both are supplied.
   */
  entries?: FeedEntry[]
  /**
   * Plain string lines (simpler/backward-compatible path).
   * Ignored when `entries` is provided.
   */
  lines?: string[]
  /**
   * Hard cap on the number of rows kept in the render buffer.
   * Oldest rows are discarded when the buffer exceeds this limit.
   * Default: `50_000` (virtualized) / `200` (non-virtualized).
   * Override to match your expected stream volume.
   */
  maxLines?: number

  // ── Virtualization ─────────────────────────────────────────────────────────

  /**
   * Enable windowed rendering.  Only the rows visible inside the scroll
   * viewport (plus `overscan`) are mounted in the DOM.
   *
   * **Trade-offs**
   * - ✅ Constant DOM node count regardless of buffer size — stays fast at
   *   100 k lines.
   * - ✅ `autoScroll` and jump-to-latest work identically.
   * - ⚠️  Assumes a fixed `rowHeight` for all rows.  Rows with wrapped text
   *   that exceeds one line will appear taller than the allocated slot,
   *   causing minor mis-alignment of the spacer heights.  Use
   *   `rowHeight` to tune this if your messages commonly wrap.
   * - ⚠️  CSS `Ctrl+F` browser search will only find text in the rendered
   *   window (~10–30 visible + overscan rows), not the full buffer.
   *
   * Default: `false` — standard DOM rendering (identical to `TerminalLog`).
   */
  virtualize?: boolean
  /**
   * Height in pixels of a single rendered row.
   * Defaults to `20` (matches `text-xs leading-5`, 0.75 rem × 20/12 ≈ 20 px).
   * Increase to `24` if you add extra padding between rows.
   */
  rowHeight?: number
  /**
   * Number of extra rows rendered above and below the visible viewport.
   * Higher values reduce blank-flash on fast scroll at the cost of more nodes.
   * Default: `5`.
   */
  overscan?: number

  // ── Viewport ───────────────────────────────────────────────────────────────

  /**
   * CSS height of the scroll container (any valid CSS length or `'auto'`).
   * Default: `'16rem'` (≈ `max-h-64`).
   */
  height?: string | number

  // ── Behavior ───────────────────────────────────────────────────────────────

  /**
   * Automatically scroll to the newest row when new entries arrive.
   * Pauses automatically while the user has scrolled upwards, and
   * resumes once they scroll back to the bottom.
   * Default: `false`.
   */
  autoScroll?: boolean

  // ── Style ──────────────────────────────────────────────────────────────────

  /** Additional classes for the outer scroll container. */
  className?: string

  // ── Controls toolbar ───────────────────────────────────────────────────────

  /**
   * Render a control toolbar with **Pause / Resume**, **Tail-lock**, and
   * **Jump-to-latest** buttons above the log view.
   *
   * Default: `false` — no toolbar, identical to the legacy behaviour so
   * existing usages are completely unaffected.
   */
  showControls?: boolean
  /**
   * Initial state of the Tail-lock toggle when `showControls` is true.
   * While tail-lock is on the feed auto-scrolls to the newest entry.
   * Default: `true`.
   */
  defaultTailLocked?: boolean
  /**
   * Feed title shown in the left slot of the toolbar.
   * Omit to leave the slot empty.
   */
  title?: string
}

// ── Constants ─────────────────────────────────────────────────────────────────

const DEFAULT_ROW_HEIGHT = 20 // px — text-xs leading-5
const DEFAULT_OVERSCAN = 5
const DEFAULT_HEIGHT = '16rem'

// ── Virtual-row window hook ───────────────────────────────────────────────────

interface VirtualWindow {
  startIndex: number
  endIndex: number
  paddingTop: number
  paddingBottom: number
}

function useVirtualWindow(
  totalItems: number,
  rowHeight: number,
  overscan: number,
  containerRef: React.RefObject<HTMLDivElement | null>,
  scrollTick: number // incremented on each scroll event to trigger re-derive
): VirtualWindow {
  const [clientHeight, setClientHeight] = useState(0)
  const [scrollTop, setScrollTop] = useState(0)

  // Measure container height once on mount, and again if it resizes.
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      setClientHeight(entry.contentRect.height)
    })
    ro.observe(el)
    setClientHeight(el.clientHeight)
    return () => ro.disconnect()
  }, [containerRef])

  // Read scrollTop whenever the scroll event fires (scrollTick changes).
  useEffect(() => {
    if (containerRef.current) {
      setScrollTop(containerRef.current.scrollTop)
    }
  }, [scrollTick, containerRef])

  return useMemo<VirtualWindow>(() => {
    if (totalItems === 0 || clientHeight === 0) {
      return { startIndex: 0, endIndex: -1, paddingTop: 0, paddingBottom: 0 }
    }
    const start = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan)
    const visibleCount = Math.ceil(clientHeight / rowHeight)
    const end = Math.min(totalItems - 1, start + visibleCount + overscan * 2)
    const paddingTop = start * rowHeight
    const paddingBottom = Math.max(0, (totalItems - 1 - end) * rowHeight)
    return { startIndex: start, endIndex: end, paddingTop, paddingBottom }
  }, [totalItems, rowHeight, overscan, scrollTop, clientHeight])
}

// ── Component ─────────────────────────────────────────────────────────────────

/**
 * A high-performance terminal log feed with optional windowed virtualization.
 *
 * **Non-virtualized mode** (`virtualize={false}`, default):
 * Renders all buffered rows as real DOM nodes, capped at `maxLines` (200).
 * Behaviour is identical to `TerminalLog` — safe drop-in, supports `Ctrl+F`.
 *
 * **Virtualized mode** (`virtualize={true}`):
 * Only the rows currently visible in the viewport (± `overscan`) are mounted.
 * Handles 10 k–100 k+ entries while keeping frame budget well under 16 ms.
 * `autoScroll` and programmatic jump-to-latest both function correctly.
 *
 * ```tsx
 * // Non-virtualized (default, max 200 rows)
 * <TerminalFeed entries={logs} autoScroll />
 *
 * // Virtualized — handles very large streams
 * <TerminalFeed entries={hugeLog} virtualize maxLines={100_000} autoScroll />
 * ```
 *
 * See the `virtualize` prop for a full trade-off breakdown.
 */
export function TerminalFeed({
  entries,
  lines = [],
  maxLines,
  virtualize = false,
  rowHeight = DEFAULT_ROW_HEIGHT,
  overscan = DEFAULT_OVERSCAN,
  height = DEFAULT_HEIGHT,
  autoScroll = false,
  className = '',
  showControls = false,
  defaultTailLocked = true,
  title,
}: TerminalFeedProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const effectiveMaxLines = maxLines ?? (virtualize ? 50_000 : 200)
  const safeMaxLines = Math.max(1, Math.floor(effectiveMaxLines))

  // ── Controls state (only meaningful when showControls=true) ──────────────

  /** True while the user has pressed Pause — view is frozen. */
  const [paused, setPaused] = useState(false)
  /**
   * Entry-count watermark captured at pause time.
   * `null` = not paused.  Entries are sliced at this index to show the frozen view.
   */
  const [pausedAt, setPausedAt] = useState<number | null>(null)
  /** Whether the feed auto-scrolls to the newest entry (tail-lock). */
  const [tailLocked, setTailLocked] = useState(defaultTailLocked)

  // Track whether the user has scrolled away from the bottom.
  const isAtBottomRef = useRef(true)

  // Tick counter incremented on every scroll event — drives virtual window re-derive.
  const [scrollTick, setScrollTick] = useState(0)

  // ── Live length of the incoming data (used for pending count) ────────────

  const currentLen = entries !== undefined ? entries.length : lines.length

  /** Entries that arrived after the view was frozen (visible while paused). */
  const pendingCount = pausedAt !== null ? Math.max(0, currentLen - pausedAt) : 0

  // ── Control handlers ─────────────────────────────────────────────────────

  const handlePause = useCallback(() => {
    setPausedAt(entries !== undefined ? entries.length : lines.length)
    setPaused(true)
  }, [entries, lines])

  const handleResume = useCallback(() => {
    setPaused(false)
    setPausedAt(null)
  }, [])

  const handleJumpToLatest = useCallback(() => {
    setPaused(false)
    setPausedAt(null)
    setTailLocked(true)
    requestAnimationFrame(() => {
      if (containerRef.current) {
        containerRef.current.scrollTop = containerRef.current.scrollHeight
      }
    })
  }, [])

  // ── Data normalization ──────────────────────────────────────────────────────

  const structured = entries !== undefined

  const allItems: Array<FeedEntry | string> = useMemo(() => {
    // When paused, slice at the watermark to freeze the view.
    if (structured) {
      const arr = entries as FeedEntry[]
      return pausedAt !== null ? arr.slice(0, pausedAt) : arr
    }
    return pausedAt !== null ? lines.slice(0, pausedAt) : lines
  }, [structured, entries, lines, pausedAt])

  const visibleItems = useMemo(
    () => allItems.slice(Math.max(0, allItems.length - safeMaxLines)),
    [allItems, safeMaxLines]
  )

  const totalItems = visibleItems.length

  // ── Scroll handling ─────────────────────────────────────────────────────────

  const handleScroll = useCallback(() => {
    const el = containerRef.current
    if (!el) return
    // Consider "at bottom" within 4px tolerance to absorb sub-pixel rounding.
    isAtBottomRef.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 4
    setScrollTick((t) => t + 1)
  }, [])

  // Auto-scroll to bottom when new items arrive, but only if user is at bottom.
  // When controls are shown, tailLocked replaces the autoScroll prop.
  const effectiveAutoScroll = showControls ? tailLocked && !paused : autoScroll
  useEffect(() => {
    if (!effectiveAutoScroll || !isAtBottomRef.current || !containerRef.current) return
    containerRef.current.scrollTop = containerRef.current.scrollHeight
  }, [effectiveAutoScroll, totalItems])

  // ── Virtual window (only computed when virtualize=true) ─────────────────────

  const vw = useVirtualWindow(
    virtualize ? totalItems : 0,
    rowHeight,
    overscan,
    containerRef,
    scrollTick
  )

  // ── Styles ──────────────────────────────────────────────────────────────────

  const containerStyle: CSSProperties = {
    height: typeof height === 'number' ? `${height}px` : height,
  }

  // ── Render helpers ──────────────────────────────────────────────────────────

  function renderEntry(item: FeedEntry | string, index: number) {
    if (typeof item === 'string') {
      return (
        <div
          key={`line-${index}`}
          className="whitespace-pre-wrap break-all text-(--term-fg-dim) leading-5 py-0.5"
        >
          {item}
        </div>
      )
    }
    return (
      <TerminalLogLine
        key={item.id ?? index}
        message={item.message}
        level={item.level}
        timestamp={item.timestamp}
        source={item.source}
      />
    )
  }

  // ── Non-virtualized render ──────────────────────────────────────────────────

  if (!virtualize) {
    const logEl = (
      <div
        ref={containerRef}
        onScroll={handleScroll}
        style={containerStyle}
        className={`overflow-auto bg-(--term-bg)/40 p-3 font-mono text-xs ${
          showControls
            ? 'border-0 rounded-none'
            : `rounded border border-(--glass-border) ${className}`
        }`.trim()}
        role="log"
        aria-live={effectiveAutoScroll ? 'polite' : 'off'}
        aria-relevant="additions text"
      >
        {visibleItems.map((item, i) => renderEntry(item, i))}
      </div>
    )
    if (!showControls) return logEl
    return (
      <div
        className={`flex flex-col rounded border border-(--glass-border) bg-(--term-bg)/60 overflow-hidden ${className}`.trim()}
      >
        <FeedToolbar
          paused={paused}
          tailLocked={tailLocked}
          pendingCount={pendingCount}
          totalLen={currentLen}
          bufferCap={safeMaxLines}
          title={title}
          onPause={handlePause}
          onResume={handleResume}
          onJumpToLatest={handleJumpToLatest}
          onTailLockToggle={() => setTailLocked((v) => !v)}
        />
        {logEl}
      </div>
    )
  }

  // ── Virtualized render ──────────────────────────────────────────────────────

  const windowSlice =
    vw.endIndex >= vw.startIndex ? visibleItems.slice(vw.startIndex, vw.endIndex + 1) : []

  const virtuoLog = (
    <div
      ref={containerRef}
      onScroll={handleScroll}
      style={containerStyle}
      className={`overflow-auto bg-(--term-bg)/40 font-mono text-xs ${
        showControls
          ? 'border-0 rounded-none'
          : `rounded border border-(--glass-border) ${className}`
      }`.trim()}
      role="log"
      aria-live={effectiveAutoScroll ? 'polite' : 'off'}
      aria-relevant="additions text"
    >
      {/* Total-height container so the scrollbar thumb reflects the full buffer. */}
      <div style={{ height: totalItems * rowHeight, position: 'relative' }}>
        {/* Positioned window — floats at startIndex * rowHeight from the top. */}
        <div
          style={{ position: 'absolute', top: vw.paddingTop, left: 0, right: 0 }}
          className="px-3"
        >
          {windowSlice.map((item, i) => renderEntry(item, vw.startIndex + i))}
        </div>
      </div>
    </div>
  )

  if (!showControls) return virtuoLog
  return (
    <div
      className={`flex flex-col rounded border border-(--glass-border) bg-(--term-bg)/60 overflow-hidden ${className}`.trim()}
    >
      <FeedToolbar
        paused={paused}
        tailLocked={tailLocked}
        pendingCount={pendingCount}
        totalLen={currentLen}
        bufferCap={safeMaxLines}
        title={title}
        onPause={handlePause}
        onResume={handleResume}
        onJumpToLatest={handleJumpToLatest}
        onTailLockToggle={() => setTailLocked((v) => !v)}
      />
      {virtuoLog}
    </div>
  )
}

// ── FeedToolbar ───────────────────────────────────────────────────────────────

interface FeedToolbarProps {
  paused: boolean
  tailLocked: boolean
  pendingCount: number
  totalLen: number
  bufferCap: number
  title?: string
  onPause: () => void
  onResume: () => void
  onJumpToLatest: () => void
  onTailLockToggle: () => void
}

function FeedToolbar({
  paused,
  tailLocked,
  pendingCount,
  totalLen,
  bufferCap,
  title,
  onPause,
  onResume,
  onJumpToLatest,
  onTailLockToggle,
}: FeedToolbarProps) {
  return (
    <div className="flex items-center gap-2 px-3 py-2 border-b border-(--glass-border)/40 bg-(--term-bg-light)/30 flex-wrap">
      {/* Feed title */}
      {title && (
        <span className="font-mono text-xs text-(--term-fg-dim) shrink-0 mr-1">{title}</span>
      )}

      {/* Pending-entries badge — animates while paused and new entries arrive */}
      {pendingCount > 0 && (
        <span className="inline-flex items-center rounded-full px-2 py-0.5 font-mono text-xs border border-(--term-yellow)/40 text-(--term-yellow) bg-[color-mix(in_oklab,var(--term-yellow)_12%,transparent)] tabular-nums animate-pulse shrink-0">
          +{pendingCount} pending
        </span>
      )}

      {/* Push controls to the right */}
      <div className="ml-auto flex items-center gap-2 flex-wrap">
        {/* ── Pause / Resume ── */}
        <button
          type="button"
          onClick={paused ? onResume : onPause}
          aria-pressed={paused}
          aria-label={paused ? 'Resume feed' : 'Pause feed'}
          className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-mono text-xs border transition-colors cursor-pointer ${
            paused
              ? 'border-(--term-yellow)/40 text-(--term-yellow) bg-[color-mix(in_oklab,var(--term-yellow)_14%,transparent)] hover:bg-[color-mix(in_oklab,var(--term-yellow)_22%,transparent)]'
              : 'border-(--glass-border) text-(--term-fg-dim) bg-[rgba(255,255,255,0.04)] hover:text-(--term-fg) hover:bg-[rgba(255,255,255,0.08)]'
          }`}
        >
          {paused ? (
            /* Play icon */
            <svg width="8" height="10" viewBox="0 0 8 10" fill="currentColor" aria-hidden="true">
              <polygon points="0,0 8,5 0,10" />
            </svg>
          ) : (
            /* Pause icon */
            <svg width="8" height="10" viewBox="0 0 8 10" fill="currentColor" aria-hidden="true">
              <rect x="0" y="0" width="2.5" height="10" />
              <rect x="4.5" y="0" width="2.5" height="10" />
            </svg>
          )}
          {paused ? 'Resume' : 'Pause'}
        </button>

        {/* ── Tail-lock toggle ── */}
        <button
          type="button"
          onClick={onTailLockToggle}
          aria-pressed={tailLocked}
          aria-label={tailLocked ? 'Disable tail-lock' : 'Enable tail-lock'}
          className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-mono text-xs border transition-colors cursor-pointer ${
            tailLocked
              ? 'border-(--term-blue)/40 text-(--term-blue) bg-[color-mix(in_oklab,var(--term-blue)_14%,transparent)] hover:bg-[color-mix(in_oklab,var(--term-blue)_22%,transparent)]'
              : 'border-(--glass-border) text-(--term-fg-dim) bg-[rgba(255,255,255,0.04)] hover:text-(--term-fg) hover:bg-[rgba(255,255,255,0.08)]'
          }`}
        >
          {/* Lock / unlock icon */}
          <svg width="8" height="10" viewBox="0 0 8 10" fill="currentColor" aria-hidden="true">
            <rect x="1" y="5" width="6" height="5" rx="0.8" />
            {tailLocked ? (
              <path
                d="M2 5V3.2a2 2 0 0 1 4 0V5"
                stroke="currentColor"
                strokeWidth="1.2"
                fill="none"
              />
            ) : (
              <path
                d="M2 5V3.2a2 2 0 0 1 4 0"
                stroke="currentColor"
                strokeWidth="1.2"
                fill="none"
                strokeLinecap="round"
              />
            )}
          </svg>
          Tail
        </button>

        {/* ── Jump-to-latest (only while paused) ── */}
        {paused && (
          <button
            type="button"
            onClick={onJumpToLatest}
            aria-label="Jump to latest entries"
            className="inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-mono text-xs border border-(--term-green)/40 text-(--term-green) bg-[color-mix(in_oklab,var(--term-green)_14%,transparent)] transition-colors hover:bg-[color-mix(in_oklab,var(--term-green)_22%,transparent)] cursor-pointer"
          >
            {/* Down-arrow-to-line icon */}
            <svg width="8" height="10" viewBox="0 0 8 10" fill="currentColor" aria-hidden="true">
              <polygon points="0,0 8,0 4,6" />
              <rect x="0" y="8" width="8" height="1.5" rx="0.5" />
            </svg>
            Latest
          </button>
        )}

        {/* ── Entry counter ── */}
        <span className="font-mono text-xs text-(--term-fg-dim)/60 tabular-nums select-none">
          {Math.min(totalLen, bufferCap)}/{bufferCap}
        </span>
      </div>
    </div>
  )
}
