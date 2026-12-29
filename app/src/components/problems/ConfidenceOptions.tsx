import { useId } from 'react'
import type { Confidence } from '../../data'
import { cn } from '../../lib/cn'
import { CONFIDENCE_LABELS, CONFIDENCES } from '../../lib/scheduler'

/** The Struggled / Okay / Smooth choice. Put it in a fieldset with a legend. */
export function ConfidenceOptions({ value, onChange }: { value: Confidence | null; onChange: (value: Confidence) => void }) {
  const name = useId()
  return (
    <div className="grid grid-cols-3 overflow-hidden rounded-input border border-line bg-surface-2">
      {CONFIDENCES.map((option, index) => {
        const checked = value === option
        return (
          <label
            key={option}
            className={cn(
              'flex min-h-10 cursor-pointer items-center justify-center px-3 py-1.5 text-center text-sm font-medium transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-[-2px] has-[:focus-visible]:outline-highlight',
              index > 0 && 'border-l border-line',
              checked ? 'bg-highlight-soft text-highlight' : 'text-muted hover:text-text',
            )}
          >
            <input type="radio" name={name} value={option} checked={checked} onChange={() => onChange(option)} className="sr-only" />
            <span>{CONFIDENCE_LABELS[option]}</span>
          </label>
        )
      })}
    </div>
  )
}
