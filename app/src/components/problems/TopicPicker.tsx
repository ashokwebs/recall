import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { LIMITS } from '../../data/validation'
import { cn } from '../../lib/cn'
import { Field } from '../ui/Field'
import { controlClasses } from '../ui/fieldStyles'

export interface TopicPickerProps {
  value: string
  onChange: (value: string) => void
  /** Topics derived from the current user's logged problems. */
  suggestions: readonly string[]
  id?: string
  label?: string
  placeholder?: string
  maxLength?: number
}

const LIST_GAP = 4
const VIEWPORT_MARGIN = 8
const LIST_MAX_HEIGHT = 176 // matches max-h-44
const MIN_OPEN_BELOW = 160
const LIST_MAX_WIDTH = 288 // matches max-w-72

interface ListPlacement {
  openUp: boolean
  top?: number
  bottom?: number
  right: number
  maxHeight: number
  minWidth: number
  maxWidth: number
}

function computePlacement(input: HTMLInputElement, optionCount: number): ListPlacement {
  const vv = window.visualViewport
  const vpTop = vv?.offsetTop ?? 0
  const vpLeft = vv?.offsetLeft ?? 0
  const vpHeight = vv?.height ?? window.innerHeight
  const vpWidth = vv?.width ?? window.innerWidth
  const vpBottom = vpTop + vpHeight
  const vpRight = vpLeft + vpWidth

  const rect = input.getBoundingClientRect()
  const spaceBelow = Math.max(0, vpBottom - rect.bottom - LIST_GAP - VIEWPORT_MARGIN)
  const spaceAbove = Math.max(0, rect.top - vpTop - LIST_GAP - VIEWPORT_MARGIN)
  const estimatedHeight = Math.min(LIST_MAX_HEIGHT, Math.max(optionCount * 44 + 8, 96))
  const openUp = spaceBelow < Math.min(estimatedHeight, MIN_OPEN_BELOW) && spaceAbove > spaceBelow
  const availableY = openUp ? spaceAbove : spaceBelow

  const right = Math.max(VIEWPORT_MARGIN, window.innerWidth - Math.min(rect.right, vpRight - VIEWPORT_MARGIN))
  const maxWidth = Math.max(120, Math.min(LIST_MAX_WIDTH, rect.right - vpLeft - VIEWPORT_MARGIN))
  const minWidth = Math.min(rect.width, maxWidth)
  const maxHeight = Math.max(44, Math.min(LIST_MAX_HEIGHT, Math.floor(availableY)))

  return {
    openUp,
    top: openUp ? undefined : Math.round(rect.bottom + LIST_GAP),
    bottom: openUp ? Math.round(window.innerHeight - rect.top + LIST_GAP) : undefined,
    right: Math.round(right),
    maxHeight,
    minWidth: Math.round(minWidth),
    maxWidth: Math.round(maxWidth),
  }
}

/**
 * Accessible combobox input for choosing an existing user topic or entering a new one.
 * Pressing Escape closes only the suggestions list when it is open, so a parent
 * native <dialog> stays open. Renders the suggestion list into the enclosing <dialog>
 * with fixed positioning so the dialog's scrolling body never clips it.
 */
export function TopicPicker({
  value,
  onChange,
  suggestions,
  id,
  label = 'Topic',
  placeholder = 'arrays, graphs, dp',
  maxLength = LIMITS.topic,
}: TopicPickerProps) {
  const autoId = useId()
  const inputId = id ?? autoId
  const listboxId = `${inputId}-suggestions`
  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const [portalTarget, setPortalTarget] = useState<HTMLDialogElement | null>(null)
  const [placement, setPlacement] = useState<ListPlacement>({
    openUp: false,
    top: 0,
    right: VIEWPORT_MARGIN,
    maxHeight: LIST_MAX_HEIGHT,
    minWidth: 160,
    maxWidth: LIST_MAX_WIDTH,
  })

  const normalized = useMemo(() => {
    const seen = new Set<string>()
    for (const raw of suggestions) {
      const topic = raw.trim().toLowerCase()
      if (topic) seen.add(topic)
    }
    return [...seen].sort((a, b) => a.localeCompare(b))
  }, [suggestions])

  const query = value.trim().toLowerCase()
  const filtered = useMemo(() => {
    if (!query) return normalized
    return normalized.filter((topic) => topic.includes(query) && topic !== query)
  }, [normalized, query])

  const isListOpen = open && filtered.length > 0
  const safeActiveIndex = isListOpen && activeIndex >= 0 && activeIndex < filtered.length ? activeIndex : -1
  const optionId = (index: number) => `${listboxId}-option-${index}`

  useLayoutEffect(() => {
    if (!isListOpen) return
    const input = inputRef.current
    if (!input) return

    const dialog = containerRef.current?.closest('dialog') ?? null
    setPortalTarget((current) => (current === dialog ? current : dialog))

    const update = () => {
      if (!inputRef.current) return
      setPlacement(computePlacement(inputRef.current, filtered.length))
    }
    update()

    const onScroll = (event: Event) => {
      if (event.target === listRef.current) return
      update()
    }
    window.addEventListener('scroll', onScroll, { capture: true, passive: true })
    window.addEventListener('resize', update, { passive: true })
    window.visualViewport?.addEventListener('resize', update, { passive: true })
    window.visualViewport?.addEventListener('scroll', update, { passive: true })
    dialog?.addEventListener('animationend', update)
    return () => {
      window.removeEventListener('scroll', onScroll, { capture: true })
      window.removeEventListener('resize', update)
      window.visualViewport?.removeEventListener('resize', update)
      window.visualViewport?.removeEventListener('scroll', update)
      dialog?.removeEventListener('animationend', update)
    }
  }, [isListOpen, filtered.length])

  useEffect(() => {
    if (!isListOpen) return
    const onOutside = (event: Event) => {
      const target = event.target as Node | null
      if (target && !containerRef.current?.contains(target) && !listRef.current?.contains(target)) {
        setOpen(false)
        setActiveIndex(-1)
      }
    }
    document.addEventListener('pointerdown', onOutside)
    return () => document.removeEventListener('pointerdown', onOutside)
  }, [isListOpen])

  useEffect(() => {
    if (!isListOpen || safeActiveIndex < 0) return
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [isListOpen, safeActiveIndex])

  const closeList = () => {
    setOpen(false)
    setActiveIndex(-1)
  }

  const selectTopic = (topic: string) => {
    onChange(topic)
    closeList()
    inputRef.current?.focus()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      if (isListOpen) {
        event.preventDefault()
        event.stopPropagation()
        closeList()
      }
      return
    }

    if (event.key === 'ArrowDown') {
      if (filtered.length === 0) return
      event.preventDefault()
      if (!isListOpen) {
        setOpen(true)
        setActiveIndex(0)
      } else {
        setActiveIndex((current) => (current + 1) % filtered.length)
      }
      return
    }

    if (event.key === 'ArrowUp') {
      if (filtered.length === 0) return
      event.preventDefault()
      if (!isListOpen) {
        setOpen(true)
        setActiveIndex(filtered.length - 1)
      } else {
        setActiveIndex((current) => (current <= 0 ? filtered.length - 1 : current - 1))
      }
      return
    }

    if (event.key === 'Enter' && isListOpen && safeActiveIndex >= 0) {
      const selected = filtered[safeActiveIndex]
      if (selected !== undefined) {
        event.preventDefault()
        selectTopic(selected)
      }
    }
  }

  const list = isListOpen ? (
    <ul
      ref={listRef}
      id={listboxId}
      role="listbox"
      aria-label="Topic suggestions"
      data-placement={placement.openUp ? 'top' : 'bottom'}
      // Prevent clicking or dragging the scrollbar from blurring the input and closing the list.
      onMouseDown={(event) => event.preventDefault()}
      style={{
        position: 'fixed',
        top: placement.top,
        bottom: placement.bottom,
        right: placement.right,
        maxHeight: placement.maxHeight,
        minWidth: placement.minWidth,
        maxWidth: placement.maxWidth,
      }}
      className="z-50 flex flex-col overflow-y-auto rounded-card border border-line bg-surface p-1 shadow-menu"
    >
      {filtered.map((topic, index) => {
        const active = index === safeActiveIndex
        return (
          <li
            key={topic}
            id={optionId(index)}
            role="option"
            aria-selected={active}
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => setActiveIndex(index)}
            onClick={() => selectTopic(topic)}
            className={cn(
              'flex min-h-11 cursor-pointer items-center rounded-input px-3 py-2 text-left text-sm transition-colors duration-150 lg:min-h-9',
              active ? 'bg-surface-2 font-medium text-highlight' : 'text-text hover:bg-surface-2',
            )}
          >
            <span className="truncate">{topic}</span>
          </li>
        )
      })}
    </ul>
  ) : null

  return (
    <Field id={inputId} label={label}>
      <div ref={containerRef} className="relative">
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={isListOpen}
          aria-controls={isListOpen ? listboxId : undefined}
          aria-activedescendant={safeActiveIndex >= 0 ? optionId(safeActiveIndex) : undefined}
          value={value}
          onChange={(event) => {
            onChange(event.target.value)
            setOpen(true)
            setActiveIndex(-1)
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onBlur={closeList}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          maxLength={maxLength}
          autoComplete="off"
          className={cn(controlClasses, 'border-muted/70')}
        />
        {list && (portalTarget ? createPortal(list, portalTarget) : list)}
      </div>
    </Field>
  )
}
