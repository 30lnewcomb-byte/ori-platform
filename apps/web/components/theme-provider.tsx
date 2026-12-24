'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { OriPreferences } from '../lib/theme-settings'

type SaveState = 'idle' | 'saving' | 'saved' | 'error'

type OriThemeContextValue = {
  preferences: OriPreferences
  updatePreferences: (patch: Partial<OriPreferences>) => void
  retrySave: () => void
  saveState: SaveState
}

const OriThemeContext = createContext<OriThemeContextValue | null>(null)
const PREFERENCE_SAVE_DEBOUNCE_MS = 1500

export function OriThemeProvider({
  initialPreferences,
  children,
}: {
  initialPreferences: OriPreferences
  children: ReactNode
}) {
  const [preferences, setPreferences] = useState(initialPreferences)
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const preferencesRef = useRef(initialPreferences)
  const saveQueue = useRef<Promise<void>>(Promise.resolve())
  const saveVersion = useRef(0)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    document.documentElement.dataset.oriAppearance = preferences.appearance
    document.documentElement.dataset.oriAccent = preferences.accent
  }, [preferences])

  const persist = useCallback((target: OriPreferences) => {
    setSaveState('saving')
    const version = ++saveVersion.current

    // Coalesce rapid theme/accent changes into one Clerk metadata write.
    if (saveTimer.current !== null) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null
      saveQueue.current = saveQueue.current
        .catch(() => undefined)
        .then(async () => {
          const response = await fetch('/api/preferences', {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(target),
            cache: 'no-store',
          })
          if (!response.ok) throw new Error('Preference save failed.')
          if (version === saveVersion.current) setSaveState('saved')
        })
        .catch(() => {
          if (version === saveVersion.current) setSaveState('error')
        })
    }, PREFERENCE_SAVE_DEBOUNCE_MS)
  }, [])

  const updatePreferences = useCallback((patch: Partial<OriPreferences>) => {
    const next = { ...preferencesRef.current, ...patch }
    if (
      next.appearance === preferencesRef.current.appearance &&
      next.accent === preferencesRef.current.accent
    ) return

    preferencesRef.current = next
    setPreferences(next)
    persist(next)
  }, [persist])

  const retrySave = useCallback(() => {
    persist(preferencesRef.current)
  }, [persist])

  return (
    <OriThemeContext.Provider value={{ preferences, updatePreferences, retrySave, saveState }}>
      {children}
    </OriThemeContext.Provider>
  )
}

export function useOriTheme() {
  const context = useContext(OriThemeContext)
  if (!context) throw new Error('useOriTheme must be used inside OriThemeProvider.')
  return context
}
