const PREFERENCES_KEY = 'focuspal_preferences'
export const MIN_FOCUS_MINUTES = 1
export const MAX_FOCUS_MINUTES = 180

const DEFAULT_PREFERENCES = {
  minutes: 25,
  category: 'Belajar',
  deepFocus: true,
  socksReward: false,
}
const FOCUS_CATEGORIES = ['Belajar', 'Membaca', 'Pekerjaan', 'Lainnya']

export function clampFocusMinutes(value) {
  const minutes = Number.parseInt(value, 10)
  if (!Number.isFinite(minutes)) return DEFAULT_PREFERENCES.minutes
  return Math.min(MAX_FOCUS_MINUTES, Math.max(MIN_FOCUS_MINUTES, minutes))
}

export function loadFocusPreferences() {
  try {
    const stored = JSON.parse(localStorage.getItem(PREFERENCES_KEY))
    if (!stored || typeof stored !== 'object') return DEFAULT_PREFERENCES
    return {
      minutes: clampFocusMinutes(stored.minutes),
      category: FOCUS_CATEGORIES.includes(stored.category)
        ? stored.category
        : DEFAULT_PREFERENCES.category,
      deepFocus: Boolean(stored.deepFocus),
      socksReward: Boolean(stored.socksReward),
    }
  } catch {
    return DEFAULT_PREFERENCES
  }
}

export function saveFocusPreferences(preferences) {
  const validated = {
    minutes: clampFocusMinutes(preferences.minutes),
    category: FOCUS_CATEGORIES.includes(preferences.category)
      ? preferences.category
      : DEFAULT_PREFERENCES.category,
    deepFocus: Boolean(preferences.deepFocus),
    socksReward: Boolean(preferences.socksReward),
  }
  try {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify(validated))
  } catch {
    // Keep the current in-memory preference if browser storage is unavailable.
  }
  return validated
}