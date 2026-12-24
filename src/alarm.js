// Alarm sederhana: nada beep + getar, tanpa file audio.
// - prepareAlarm(): membuka kunci audio (dipanggil dari klik tombol)
// - playAlarm({ rounds, onEnd }): membunyikan alarm, rounds = berapa kali melodi diulang
// - stopAlarm(): menghentikan alarm sekarang juga

let ctx = null
let timer = null
let endCb = null
let active = [] // oscillator yang sedang terjadwal, supaya bisa dihentikan

function getCtx() {
  const AC = window.AudioContext || window.webkitAudioContext
  if (!AC) return null
  if (!ctx) ctx = new AC()
  return ctx
}

export function prepareAlarm() {
  try {
    const c = getCtx()
    if (c && c.state === 'suspended') c.resume()
  } catch {
    // abaikan
  }
}

// Browser/WebView baru mengizinkan suara setelah ada sentuhan.
// Jadi kunci audio dibuka pada sentuhan pertama di mana saja di app.
if (typeof window !== 'undefined') {
  const unlock = () => {
    prepareAlarm()
    if (ctx && ctx.state === 'running') {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }
  window.addEventListener('pointerdown', unlock)
  window.addEventListener('keydown', unlock)
}

function beep(c, startAt, freq, dur) {
  const osc = c.createOscillator()
  const gain = c.createGain()
  osc.type = 'triangle'
  osc.frequency.value = freq
  gain.gain.setValueAtTime(0.0001, startAt)
  gain.gain.exponentialRampToValueAtTime(0.8, startAt + 0.02)
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + dur)
  osc.connect(gain)
  gain.connect(c.destination)
  osc.start(startAt)
  osc.stop(startAt + dur + 0.05)
  active.push(osc)
}

const ROUND_SECONDS = 1.3

export function stopAlarm(callEnd = true) {
  if (timer) clearTimeout(timer)
  timer = null
  active.forEach((osc) => {
    try {
      osc.stop()
    } catch {
      // sudah berhenti
    }
  })
  active = []
  try {
    if (navigator.vibrate) navigator.vibrate(0)
  } catch {
    // abaikan
  }
  const cb = endCb
  endCb = null
  if (callEnd && cb) cb()
}

export function playAlarm({ rounds = 3, onEnd } = {}) {
  stopAlarm(false)
  endCb = onEnd || null

  try {
    if (navigator.vibrate) {
      const pattern = []
      for (let r = 0; r < rounds; r++) pattern.push(300, 150, 300, 150, 300, 400)
      navigator.vibrate(pattern)
    }
  } catch {
    // abaikan
  }

  try {
    const c = getCtx()
    if (c) {
      const start = () => {
        const t0 = c.currentTime + 0.05
        for (let r = 0; r < rounds; r++) {
          const base = t0 + r * ROUND_SECONDS
          beep(c, base, 659, 0.25)
          beep(c, base + 0.3, 784, 0.25)
          beep(c, base + 0.6, 988, 0.4)
        }
      }
      if (c.state === 'running') start()
      else c.resume().then(start).catch(() => {})
    }
  } catch {
    // abaikan
  }

  timer = setTimeout(() => stopAlarm(), rounds * ROUND_SECONDS * 1000 + 400)
}