import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import indexHtml from '../../index.html?raw'
import { routes } from '../routes'
import { readThemePreference, THEME_STORAGE_KEY } from './useTheme'

const prePaintScript = indexHtml.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? ''

function runPrePaint(url: string) {
  window.history.replaceState({}, '', url)
  new Function(prePaintScript)()
}

describe('theme preference and routing', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
    document.documentElement.style.colorScheme = ''
    let meta = document.querySelector('meta[name="theme-color"]')
    if (!meta) {
      meta = document.createElement('meta')
      meta.setAttribute('name', 'theme-color')
      document.head.appendChild(meta)
    }
    meta.setAttribute('content', '#0F1324')
  })

  afterEach(() => {
    localStorage.clear()
    window.history.replaceState({}, '', '/')
  })

  it('defaults to dark when nothing or an invalid value is saved', () => {
    expect(readThemePreference()).toBe('dark')
    localStorage.setItem(THEME_STORAGE_KEY, 'sepia')
    expect(readThemePreference()).toBe('dark')
  })

  it('reads a valid saved preference and handles unavailable storage', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light')
    expect(readThemePreference()).toBe('light')

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError')
    })
    expect(readThemePreference()).toBe('dark')
  })

  it('persists theme changes from Settings and applies color-scheme and theme-color', async () => {
    const user = userEvent.setup()
    const router = createMemoryRouter(routes, { initialEntries: ['/settings'] })
    render(<RouterProvider router={router} />)

    const darkButton = screen.getByRole('button', { name: 'Dark' })
    const lightButton = screen.getByRole('button', { name: 'Light' })
    expect(darkButton).toHaveAttribute('aria-pressed', 'true')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.style.colorScheme).toBe('dark')

    await user.click(lightButton)
    expect(lightButton).toHaveAttribute('aria-pressed', 'true')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(document.documentElement.style.colorScheme).toBe('light')
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#f6f7fb')

    await user.click(darkButton)
    expect(darkButton).toHaveAttribute('aria-pressed', 'true')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.style.colorScheme).toBe('dark')
  })

  it('keeps the theme toggle usable for the current session when storage is blocked', async () => {
    const user = userEvent.setup()
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError')
    })
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError')
    })

    const router = createMemoryRouter(routes, { initialEntries: ['/settings'] })
    render(<RouterProvider router={router} />)

    const darkButton = screen.getByRole('button', { name: 'Dark' })
    const lightButton = screen.getByRole('button', { name: 'Light' })
    expect(darkButton).toHaveAttribute('aria-pressed', 'true')
    expect(document.documentElement.dataset.theme).toBe('dark')

    await user.click(lightButton)
    expect(lightButton).toHaveAttribute('aria-pressed', 'true')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(document.documentElement.style.colorScheme).toBe('light')
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#f6f7fb')

    // Restore storage and reset fallback back to dark cleanly so other tests start clean.
    getItemSpy.mockRestore()
    setItemSpy.mockRestore()
    await user.click(darkButton)
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
  })

  it('keeps the landing page dark without overwriting light mode, then restores light on return', async () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light')
    const router = createMemoryRouter(routes, { initialEntries: ['/settings'] })
    render(<RouterProvider router={router} />)

    expect(document.documentElement.dataset.theme).toBe('light')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')

    await act(async () => {
      await router.navigate('/')
    })
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.style.colorScheme).toBe('dark')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')

    await act(async () => {
      await router.navigate('/today')
    })
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(document.documentElement.style.colorScheme).toBe('light')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')
  })

  it('applies saved light theme before paint on app routes and keeps landing dark for clean and hash URLs', () => {
    expect(prePaintScript).toContain(THEME_STORAGE_KEY)
    localStorage.setItem(THEME_STORAGE_KEY, 'light')

    runPrePaint('/today')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(document.documentElement.style.colorScheme).toBe('light')

    runPrePaint('/')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.style.colorScheme).toBe('dark')

    runPrePaint('/#/today')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(document.documentElement.style.colorScheme).toBe('light')

    runPrePaint('/#/today?tab=1')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(document.documentElement.style.colorScheme).toBe('light')

    runPrePaint('/#/')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.style.colorScheme).toBe('dark')

    runPrePaint('/#/?ref=demo')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.style.colorScheme).toBe('dark')

    runPrePaint('/index.html')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.style.colorScheme).toBe('dark')

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError')
    })
    runPrePaint('/today')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.style.colorScheme).toBe('dark')
  })
})
