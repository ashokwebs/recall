import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { LIMITS } from '../../data/validation'
import { ProblemDialog } from './ProblemDialog'

describe('ProblemDialog topic picker', () => {
  it('normalizes, deduplicates, sorts, and filters suggestions case-insensitively without repeating exact matches', async () => {
    const user = userEvent.setup()
    render(<ProblemDialog mode="add" topics={['Graphs', 'arrays', 'graphs', '  Dynamic Programming  ', 'DP', 'dp']} onSubmit={vi.fn()} onClose={vi.fn()} />)
    const dialog = screen.getByRole('dialog', { name: 'Add problem' })
    const topicInput = within(dialog).getByRole('combobox', { name: 'Topic' })

    expect(topicInput).toHaveAttribute('maxLength', String(LIMITS.topic))
    expect(within(dialog).queryByRole('listbox', { name: 'Topic suggestions' })).not.toBeInTheDocument()

    await user.click(topicInput)
    const listbox = within(dialog).getByRole('listbox', { name: 'Topic suggestions' })
    expect(within(listbox).getAllByRole('option').map((option) => option.textContent)).toEqual(['arrays', 'dp', 'dynamic programming', 'graphs'])

    await user.type(topicInput, 'GR')
    expect(within(listbox).getAllByRole('option').map((option) => option.textContent)).toEqual(['dynamic programming', 'graphs'])

    // Typing the exact match hides it from suggestions.
    await user.type(topicInput, 'APHS')
    expect(within(dialog).queryByRole('listbox', { name: 'Topic suggestions' })).not.toBeInTheDocument()
  })

  it('selects a suggested topic with mouse click, closes the list, and keeps focus in Topic', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    render(<ProblemDialog mode="add" topics={['arrays', 'dynamic programming', 'graphs']} onSubmit={onSubmit} onClose={vi.fn()} />)
    const dialog = screen.getByRole('dialog', { name: 'Add problem' })
    const topicInput = within(dialog).getByRole('combobox', { name: 'Topic' })

    await user.type(within(dialog).getByLabelText('Title'), 'House Robber')
    await user.click(topicInput)
    await user.type(topicInput, 'dyn')
    const option = within(dialog).getByRole('option', { name: 'dynamic programming' })
    await user.click(option)

    expect(topicInput).toHaveValue('dynamic programming')
    expect(topicInput).toHaveFocus()
    expect(within(dialog).queryByRole('listbox', { name: 'Topic suggestions' })).not.toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Add problem' }))
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ title: 'House Robber', topic: 'dynamic programming' }), 'okay')
  })

  it('selects a suggested topic with ArrowDown, ArrowUp, and Enter without submitting the form', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    render(<ProblemDialog mode="add" topics={['arrays', 'dp', 'graphs']} onSubmit={onSubmit} onClose={vi.fn()} />)
    const dialog = screen.getByRole('dialog', { name: 'Add problem' })
    const topicInput = within(dialog).getByRole('combobox', { name: 'Topic' })

    await user.type(within(dialog).getByLabelText('Title'), 'Word Ladder')
    await user.click(topicInput)
    const listbox = within(dialog).getByRole('listbox', { name: 'Topic suggestions' })
    const options = within(listbox).getAllByRole('option')
    expect(options.map((option) => option.textContent)).toEqual(['arrays', 'dp', 'graphs'])

    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}{ArrowDown}{ArrowDown}')
    expect(options[2]).toHaveAttribute('aria-selected', 'true')
    expect(topicInput).toHaveAttribute('aria-activedescendant', options[2]?.id)

    await user.keyboard('{Enter}')
    expect(topicInput).toHaveValue('graphs')
    expect(topicInput).toHaveFocus()
    expect(within(dialog).queryByRole('listbox', { name: 'Topic suggestions' })).not.toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('accepts and submits a custom topic that is not in suggestions', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    const onClose = vi.fn()
    render(<ProblemDialog mode="add" topics={['arrays', 'graphs']} onSubmit={onSubmit} onClose={onClose} />)
    const dialog = screen.getByRole('dialog', { name: 'Add problem' })
    const topicInput = within(dialog).getByRole('combobox', { name: 'Topic' })

    await user.type(within(dialog).getByLabelText('Title'), 'Implement Trie')
    await user.type(topicInput, 'Prefix Tree')
    expect(within(dialog).queryByRole('listbox', { name: 'Topic suggestions' })).not.toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Add problem' }))
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ title: 'Implement Trie', topic: 'Prefix Tree' }), 'okay')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes only the suggestions on Escape when open, then lets Escape close the dialog once closed', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<ProblemDialog mode="add" topics={['arrays', 'graphs']} onSubmit={vi.fn()} onClose={onClose} />)
    const dialog = screen.getByRole('dialog', { name: 'Add problem' })
    const topicInput = within(dialog).getByRole('combobox', { name: 'Topic' })

    await user.click(topicInput)
    expect(within(dialog).getByRole('listbox', { name: 'Topic suggestions' })).toBeInTheDocument()

    // Escape while open cancels the event so the native <dialog> stays open.
    const notPreventedWhileOpen = fireEvent.keyDown(topicInput, { key: 'Escape', cancelable: true })
    expect(notPreventedWhileOpen).toBe(false)
    expect(within(dialog).queryByRole('listbox', { name: 'Topic suggestions' })).not.toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    expect(dialog).toBeInTheDocument()
    expect(topicInput).toHaveFocus()

    // Once suggestions are closed, Escape is not intercepted and the dialog can close normally.
    const notPreventedWhileClosed = fireEvent.keyDown(topicInput, { key: 'Escape', cancelable: true })
    expect(notPreventedWhileClosed).toBe(true)
    fireEvent(dialog, new Event('cancel', { cancelable: true }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('shows no suggestions when the user has no logged topics', async () => {
    const user = userEvent.setup()
    render(<ProblemDialog mode="add" topics={[]} onSubmit={vi.fn()} onClose={vi.fn()} />)
    const dialog = screen.getByRole('dialog', { name: 'Add problem' })
    await user.click(within(dialog).getByRole('combobox', { name: 'Topic' }))
    expect(within(dialog).queryByRole('listbox', { name: 'Topic suggestions' })).not.toBeInTheDocument()
  })

  it('keeps suggestions open and focused when pressing mousedown on the listbox scrollbar', async () => {
    const user = userEvent.setup()
    render(<ProblemDialog mode="add" topics={['arrays', 'dp', 'graphs']} onSubmit={vi.fn()} onClose={vi.fn()} />)
    const dialog = screen.getByRole('dialog', { name: 'Add problem' })
    const topicInput = within(dialog).getByRole('combobox', { name: 'Topic' })

    await user.click(topicInput)
    const listbox = within(dialog).getByRole('listbox', { name: 'Topic suggestions' })
    const notPrevented = fireEvent.mouseDown(listbox)

    expect(notPrevented).toBe(false)
    expect(listbox).toBeInTheDocument()
    expect(topicInput).toHaveFocus()
  })

  it('portals suggestions inside the dialog and flips upward when space below is tight', async () => {
    const user = userEvent.setup()
    const originalInnerHeight = window.innerHeight
    const originalInnerWidth = window.innerWidth
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 500 })
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })

    try {
      render(<ProblemDialog mode="add" topics={['arrays', 'dp', 'dynamic programming', 'graphs', 'trees']} onSubmit={vi.fn()} onClose={vi.fn()} />)
      const dialog = screen.getByRole('dialog', { name: 'Add problem' })
      const topicInput = within(dialog).getByRole('combobox', { name: 'Topic' })

      let currentTop = 410
      vi.spyOn(topicInput, 'getBoundingClientRect').mockImplementation(
        () =>
          ({
            top: currentTop,
            bottom: currentTop + 44,
            left: 24,
            right: 366,
            width: 342,
            height: 44,
            x: 24,
            y: currentTop,
            toJSON: () => ({}),
          }) as DOMRect,
      )

      await user.click(topicInput)
      const listbox = within(dialog).getByRole('listbox', { name: 'Topic suggestions' })
      expect(listbox.parentElement).toBe(dialog)
      expect(listbox).toHaveAttribute('data-placement', 'top')
      expect(listbox.style.bottom).toBe('94px')
      expect(listbox.style.position).toBe('fixed')

      // Scrolling the dialog repositions the list below when space opens up.
      currentTop = 120
      fireEvent.scroll(dialog.querySelector('form')?.parentElement ?? window)
      expect(listbox).toHaveAttribute('data-placement', 'bottom')
      expect(listbox.style.top).toBe('168px')
    } finally {
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: originalInnerHeight })
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalInnerWidth })
    }
  })
})
