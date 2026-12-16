import { Capacitor, registerPlugin } from '@capacitor/core'

const FocusGuard = registerPlugin('FocusGuard')

export function isAndroidNative() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
}

export async function getGuardPermissions() {
  if (!isAndroidNative()) {
    return {
      hasDndPermission: false,
      hasUsagePermission: false,
      hasNotificationPermission: false,
      hasOverlayPermission: false,
      isFocusActive: false,
    }
  }
  return FocusGuard.getPermissionsStatus()
}

export async function requestNotificationPermission() {
  if (!isAndroidNative()) return { granted: false }
  return FocusGuard.requestNotificationPermission()
}

export async function openDndSettings() {
  if (!isAndroidNative()) return
  return FocusGuard.openDndSettings()
}

export async function openUsageAccessSettings() {
  if (!isAndroidNative()) return
  return FocusGuard.openUsageAccessSettings()
}

export async function openOverlaySettings() {
  if (!isAndroidNative()) return
  return FocusGuard.openOverlaySettings()
}

export async function startNativeFocus({ durationSeconds, enablePinning = true }) {
  if (!isAndroidNative()) return { started: false }
  return FocusGuard.startFocusMode({ durationSeconds, enablePinning })
}

export async function stopNativeFocus() {
  if (!isAndroidNative()) return
  return FocusGuard.stopFocusMode()
}

export async function consumePendingInterruption() {
  if (!isAndroidNative()) return { interrupted: false }
  return FocusGuard.consumePendingInterruption()
}

export async function onFocusInterrupted(callback) {
  if (!isAndroidNative()) return () => {}
  const handle = await FocusGuard.addListener('focusInterrupted', callback)
  return () => {
    handle.remove()
  }
}
