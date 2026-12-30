import { useCallback, useLayoutEffect, useSyncExternalStore } from 'react'

export type Theme = 'dark' | 'light'

export const THEME_STORAGE_KEY = 'recall:theme'
export const DEFAULT_THEME: Theme = 'dark'

const THEME_COLORS: Record<Theme, string> = {
  dark: '#0f1324',
  light: '#f6f7fb',
}

const listeners = new Set<() => void>()
let fallbackTheme: Theme | null = null

export function isTheme(value: unknown): value is Theme {
  return value === 'dark' || value === 'light'
}

export function readThemePreference(): Theme {
  if (fallbackTheme !== null) return fallbackTheme
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY)
    return isTheme(saved) ? saved : DEFAULT_THEME
  } catch {
    return DEFAULT_THEME
  }
}

export function isLandingPath(pathname: string): boolean {
  return pathname === '/' || pathname === '' || pathname.endsWith('/index.html')
}

export function resolveAppliedTheme(preference: Theme, pathname: string): Theme {
  return isLandingPath(pathname) ? 'dark' : preference
}

export function applyTheme(theme: Theme): void {
  const root = document.documentElement
  root.dataset.theme = theme
  root.style.colorScheme = theme
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', THEME_COLORS[theme])
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === THEME_STORAGE_KEY) {
      fallbackTheme = null
      listener()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

/**
 * Saved app theme preference (`dark` by default), stored in localStorage.
 * The landing page always applies `dark` without changing this saved value.
 */
export function useTheme() {
  const theme = useSyncExternalStore(subscribe, readThemePreference, () => DEFAULT_THEME)
  const setTheme = useCallback((next: Theme) => {
    if (!isTheme(next)) return
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next)
      fallbackTheme = null
    } catch {
      // Private browsing or quota limits can block storage; keep the choice for this session.
      fallbackTheme = next
    }
    for (const listener of listeners) listener()
  }, [])
  return [theme, setTheme] as const
}

/**
 * Keeps `document.documentElement.dataset.theme` in sync with the active route
 * and saved preference. Landing stays dark without overwriting localStorage.
 */
export function useThemeSync(pathname: string): Theme {
  const [preference] = useTheme()
  const applied = resolveAppliedTheme(preference, pathname)
  useLayoutEffect(() => {
    applyTheme(applied)
  }, [applied])
  return applied
}
