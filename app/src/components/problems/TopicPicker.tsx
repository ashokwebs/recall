import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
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

/**
 * Accessible combobox input for choosing an existing user topic or entering a new one.
 * Pressing Escape closes only the suggestions list when it is open, so a parent
 * native <dialog> stays open.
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

  useEffect(() => {
    if (!isListOpen) return
    const onOutside = (event: Event) => {
      const target = event.target as Node | null
      if (target && !containerRef.current?.contains(target)) {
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
        {isListOpen && (
          <ul
            ref={listRef}
            id={listboxId}
            role="listbox"
            aria-label="Topic suggestions"
            className="absolute right-0 z-30 mt-1 flex max-h-44 w-full flex-col overflow-y-auto rounded-card border border-line bg-surface p-1 shadow-menu sm:w-max sm:min-w-full sm:max-w-72"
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
        )}
      </div>
    </Field>
  )
}
