// Alarm sederhana: nada beep + getar. Tanpa file audio, jadi nggak perlu aset tambahan.

let ctx = null

// Panggil saat user menekan tombol (browser butuh interaksi user sebelum boleh bunyi)
export function prepareAlarm() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return
    if (!ctx) ctx = new AC()
    if (ctx.state === 'suspended') ctx.resume()
  } catch {
    // abaikan
  }
}

function beep(startAt, freq, dur) {
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = 'sine'
  osc.frequency.value = freq
  gain.gain.setValueAtTime(0.0001, startAt)
  gain.gain.exponentialRampToValueAtTime(0.4, startAt + 0.02)
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + dur)
  osc.connect(gain)
  gain.connect(ctx.destination)
  osc.start(startAt)
  osc.stop(startAt + dur + 0.05)
}

export function playAlarm() {
  try {
    if (navigator.vibrate) navigator.vibrate([400, 200, 400, 200, 400])
  } catch {
    // abaikan
  }

  try {
    prepareAlarm()
    if (!ctx) return
    const t = ctx.currentTime + 0.05
    // Melodi pendek 3 nada naik, diulang 3 kali
    for (let r = 0; r < 3; r++) {
      const base = t + r * 1.2
      beep(base, 659, 0.25)
      beep(base + 0.3, 784, 0.25)
      beep(base + 0.6, 988, 0.4)
    }
  } catch {
    // abaikan
  }
}