import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import {
  consumePendingInterruption,
  getGuardPermissions,
  isAndroidNative,
  onFocusInterrupted,
  openDndSettings,
  openOverlaySettings,
  openUsageAccessSettings,
  requestNotificationPermission,
  startNativeFocus,
  stopNativeFocus,
} from './focusGuard'
import { playAlarm, prepareAlarm, stopAlarm } from './alarm'
import {
  clampFocusMinutes,
  loadFocusPreferences,
  saveFocusPreferences,
} from './focusPreferences'

// ===== PENGATURAN =====
// Ubah ke 1 untuk tes cepat (25 "menit" jadi 25 detik). Kembalikan ke 60 setelah tes.
const SECONDS_PER_MINUTE = 60
const BREAK_MINUTES = 5
const AWAY_LIMIT_SECONDS = 10 // pergi dari tab lebih dari ini = sesi gagal
const OPTIONS = [15, 25, 45]
const SESSIONS_KEY = 'focuspal_sessions'
const ITEMS_KEY = 'focuspal_items'

// ===== KARAKTER (bisa dibuka pakai koin) =====
// Gambar tiap karakter ada di public/<id>/<id>_<pose>.png
// pose: idle, focus, happy, disturbed, rest, reward
// Mau nambah karakter baru: taruh foldernya di public, lalu tambah satu baris di sini.
const CHARACTERS = [
  { id: 'mochi', name: 'Mochi', price: 0 },
  { id: 'mochi-biru', name: 'Mochi Biru', price: 200 },
  { id: 'mochi-pink', name: 'Mochi Pink', price: 250 },
  { id: 'mochi-peach', name: 'Mochi Peach', price: 300 },
]
const CHARS_KEY = 'focuspal_chars' // karakter yang sudah dimiliki
const CHAR_KEY = 'focuspal_char' // karakter yang sedang dipakai

function charImg(id, pose) {
  return `/${id}/${id}_${pose}.png`
}

const CharContext = createContext('mochi')

// Dekorasi yang bisa dibeli di toko
const ITEMS = [
  { id: 'lamp', name: 'Lampu belajar', emoji: '💡', price: 20 },
  { id: 'plant', name: 'Tanaman', emoji: '🪴', price: 30 },
  { id: 'books', name: 'Tumpukan buku', emoji: '📚', price: 40 },
  { id: 'clock', name: 'Jam meja', emoji: '⏰', price: 50 },
  { id: 'frame', name: 'Bingkai foto', emoji: '🖼️', price: 60 },
  { id: 'yarn', name: 'Gulungan benang', emoji: '🧶', price: 80 },
  { id: 'cake', name: 'Kue stroberi', emoji: '🍰', price: 100 },
  { id: 'trophy', name: 'Piala fokus', emoji: '🏆', price: 150 },
]

// Kalimat-kalimat Mochi
const SAYS = {
  home: ['Halo! Ayo belajar bareng~', 'Hari ini mau fokus berapa lama?', 'Aku udah siap nih!'],
  focus: [
    'Semangat! Aku nemenin kamu',
    'Dikit lagi, kamu pasti bisa!',
    'HP-nya jangan dilirik dulu ya',
    'Kamu keren banget hari ini',
  ],
  paused: [
    'Yah... kok berhenti?',
    'Ayo lanjut dong, jangan lama-lama...',
    'Aku capek nunggu nih',
    'Resume yuk, tinggal dikit lagi!',
  ],
  rest: ['Zzz... istirahat yang cukup ya', 'Regangin badan dulu', 'Minum air dulu gih'],
  done: ['Yeay! Kamu hebat!', 'Aku bangga sama kamu!', 'Nih bintang buat kamu'],
  failed: [
    'Kamu pergi ninggalin aku...',
    'Aku sedih, jarum rajutku jatuh...',
    'Gapapa, coba lagi ya. Aku tunggu.',
  ],
  room: ['Ini kamarku! Bagus kan?', 'Beli dekorasi biar kamarku makin lucu~'],
}

// ===== PENYIMPANAN =====
function loadSessions() {
  try {
    return JSON.parse(localStorage.getItem(SESSIONS_KEY)) || []
  } catch {
    return []
  }
}

function saveSession(session) {
  const list = loadSessions()
  list.push(session)
  localStorage.setItem(SESSIONS_KEY, JSON.stringify(list))
}

function loadItems() {
  try {
    return JSON.parse(localStorage.getItem(ITEMS_KEY)) || []
  } catch {
    return []
  }
}

function saveItems(ids) {
  localStorage.setItem(ITEMS_KEY, JSON.stringify(ids))
}

// ===== HITUNGAN =====
function isToday(iso) {
  const d = new Date(iso)
  const n = new Date()
  return (
    d.getFullYear() === n.getFullYear() &&
    d.getMonth() === n.getMonth() &&
    d.getDate() === n.getDate()
  )
}

// Koin sisa = semua poin yang didapat - harga barang yang sudah dibeli
function loadChars() {
  try {
    const list = JSON.parse(localStorage.getItem(CHARS_KEY))
    return Array.isArray(list) && list.length ? list : ['mochi']
  } catch {
    return ['mochi']
  }
}

function saveChars(ids) {
  localStorage.setItem(CHARS_KEY, JSON.stringify(ids))
}

function loadSelectedChar() {
  const id = localStorage.getItem(CHAR_KEY)
  return loadChars().includes(id) ? id : 'mochi'
}

function saveSelectedChar(id) {
  localStorage.setItem(CHAR_KEY, id)
}

// Koin sisa = semua poin - harga dekorasi - harga karakter yang dibeli
function getCoins(owned) {
  const earned = loadSessions().reduce((a, s) => a + s.points, 0)
  const spentItems = owned.reduce((a, id) => a + (ITEMS.find((i) => i.id === id)?.price || 0), 0)
  const spentChars = loadChars().reduce(
    (a, id) => a + (CHARACTERS.find((c) => c.id === id)?.price || 0),
    0,
  )
  return earned - spentItems - spentChars
}

// Streak = berapa hari berturut-turut ada sesi
function calcStreak(list) {
  const days = new Set(list.map((s) => new Date(s.date).toDateString()))
  let streak = 0
  const d = new Date()
  if (!days.has(d.toDateString())) d.setDate(d.getDate() - 1)
  while (days.has(d.toDateString())) {
    streak++
    d.setDate(d.getDate() - 1)
  }
  return streak
}

// ===== KARAKTER =====
// mood     : pose utama
// altMood  : pose selingan (muncul sebentar tiap 5 detik, misal angkat tangan)
// messages : kalimat di balon chat, ganti tiap 4 detik
function Mochi({ mood, size = 190, messages = [], altMood = null }) {
  const charId = useContext(CharContext)
  const char = CHARACTERS.find((c) => c.id === charId) || CHARACTERS[0]
  const [msgIndex, setMsgIndex] = useState(0)
  const [showAlt, setShowAlt] = useState(false)

  useEffect(() => {
    setMsgIndex(0)
    if (messages.length < 2) return
    const id = setInterval(() => setMsgIndex((n) => (n + 1) % messages.length), 4000)
    return () => clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mood])

  useEffect(() => {
    setShowAlt(false)
    if (!altMood) return
    let t
    const id = setInterval(() => {
      setShowAlt(true)
      t = setTimeout(() => setShowAlt(false), 1300)
    }, 5000)
    return () => {
      clearInterval(id)
      clearTimeout(t)
    }
  }, [mood, altMood])

  const shown = showAlt && altMood ? altMood : mood

  return (
    <div className="mochi-wrap">
      {messages.length > 0 && (
        <div className="bubble" key={mood + msgIndex}>
          {messages[msgIndex % messages.length]}
        </div>
      )}
      <img key={shown} className={'mochi ' + shown} src={charImg(char.id, shown)} alt={`${char.name} ${shown}`} width={size} />
    </div>
  )
}

// ===== DIAL WAKTU (putar untuk atur menit) =====
const RING = 2 * Math.PI * 100

function Ring({ fraction }) {
  return (
    <>
      <circle className="ring-track" cx="120" cy="120" r="100" />
      <circle
        className="ring-fill"
        cx="120" cy="120" r="100"
        strokeDasharray={`${fraction * RING} ${RING}`}
        transform="rotate(-90 120 120)"
      />
    </>
  )
}

function TimeDial({ minutes, setMinutes, children }) {
  const lastRef = useRef(minutes)
  const angle = (minutes / 180) * 2 * Math.PI

  function pick(event, dragging) {
    const box = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - (box.left + box.width / 2)
    const y = event.clientY - (box.top + box.height / 2)
    const turn = (Math.atan2(x, -y) / (2 * Math.PI) + 1) % 1
    let value = Math.min(180, Math.max(1, Math.round(turn * 180)))
    // Saat diputar, jangan loncat dari 180 ke 1 (atau sebaliknya)
    if (dragging && Math.abs(value - lastRef.current) > 90) value = lastRef.current > 90 ? 180 : 1
    lastRef.current = value
    setMinutes(value)
  }

  return (
    <div className="dial">
      <svg
        viewBox="0 0 240 240"
        role="slider"
        tabIndex="0"
        aria-label="Atur durasi fokus"
        aria-valuemin="1"
        aria-valuemax="180"
        aria-valuenow={minutes}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          pick(e, false)
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) pick(e, true)
        }}
        onKeyDown={(e) => {
          const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key]
          if (!step) return
          e.preventDefault()
          setMinutes(minutes + step)
        }}
      >
        {Array.from({ length: 36 }, (_, i) => (
          <line key={i} className="tick" x1="120" y1="4" x2="120" y2={i % 9 ? 9 : 13} transform={`rotate(${i * 10} 120 120)`} />
        ))}
        <Ring fraction={minutes / 180} />
        <circle className="knob" cx={120 + 100 * Math.sin(angle)} cy={120 - 100 * Math.cos(angle)} r="13" />
      </svg>
      <div className="dial-center">{children}</div>
    </div>
  )
}

// ===== APLIKASI UTAMA =====
function AppMain({ ownedChars, setOwnedChars, charId, setCharId }) {
  // home | focus | done | failed | break | progress | room
  const [screen, setScreen] = useState('home')
  const [focusPreferences, setFocusPreferences] = useState(loadFocusPreferences)
  const { minutes } = focusPreferences
  const [lastSession, setLastSession] = useState(null)
  const [owned, setOwned] = useState(loadItems)

  function updateFocusPreferences(patch) {
    setFocusPreferences((current) => saveFocusPreferences({ ...current, ...patch }))
  }

  const [guardStatus, setGuardStatus] = useState(null)
  const [pinningEnabled, setPinningEnabled] = useState(true)
  const [failInfo, setFailInfo] = useState(null)
  const [showGuardSetup, setShowGuardSetup] = useState(false)

  const android = isAndroidNative()

  // ===== TOMBOL BACK HP =====
  // Selama tidak di Home (atau ada panel terbuka), simpan 1 langkah di history.
  // Tombol/gestur back memakai langkah itu, jadi aplikasinya tidak langsung tertutup.
  const [confirmExit, setConfirmExit] = useState(false)
  const canGoBack = screen !== 'home' || showGuardSetup

  useEffect(() => {
    window.history.replaceState(null, '')
  }, [])

  useEffect(() => {
    if (canGoBack && !window.history.state?.fp) window.history.pushState({ fp: true }, '')
    else if (!canGoBack && window.history.state?.fp) window.history.back()
  }, [canGoBack])

  useEffect(() => {
    function onBack() {
      if (window.history.state?.fp || !canGoBack) return
      if (screen === 'focus') {
        // Jangan langsung membatalkan sesi, tanya dulu
        window.history.pushState({ fp: true }, '')
        setConfirmExit((open) => !open)
        return
      }
      // Panel terbuka: cukup tutup panelnya. Selain itu: kembali ke Home.
      if (showGuardSetup) {
        setShowGuardSetup(false)
        if (screen !== 'home') window.history.pushState({ fp: true }, '')
      } else {
        setScreen('home')
      }
    }
    window.addEventListener('popstate', onBack)
    return () => window.removeEventListener('popstate', onBack)
  }, [canGoBack, screen, showGuardSetup])

  const refreshGuardStatus = useCallback(() => {
    if (!android) return
    getGuardPermissions()
      .then((status) => setGuardStatus(status))
      .catch(() => {})
  }, [android])

  useEffect(() => {
    refreshGuardStatus()
    if (!android) return
    function onVis() {
      if (!document.hidden) refreshGuardStatus()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [android, refreshGuardStatus])

  function startFocusSession() {
    prepareAlarm() // izinkan suara alarm (dipanggil dari klik tombol)
    setFailInfo(null)
    setShowGuardSetup(false)
    setConfirmExit(false)
    if (android) {
      startNativeFocus({
        durationSeconds: minutes * SECONDS_PER_MINUTE,
        enablePinning: pinningEnabled,
      }).catch(() => {})
    }
    setScreen('focus')
  }

  function handleStartClick() {
    if (android && (!guardStatus?.hasDndPermission || !guardStatus?.hasUsagePermission)) {
      setShowGuardSetup(true)
      return
    }
    startFocusSession()
  }

  function handleFocusFinish() {
    if (android) {
      stopNativeFocus().catch(() => {})
    }
    const session = {
      date: new Date().toISOString(),
      minutes,
      points: minutes, // 1 poin per menit
    }
    saveSession(session)
    setLastSession(session)
    setScreen('done')
  }

  function handleFocusCancel() {
    if (android) {
      stopNativeFocus().catch(() => {})
    }
    setScreen('home')
  }

  function handleFocusInterrupt(info) {
    if (android) {
      stopNativeFocus().catch(() => {})
    }
    setFailInfo(info || null)
    setScreen('failed')
  }

  function handleBuy(item) {
    if (owned.includes(item.id) || getCoins(owned) < item.price) return
    const next = [...owned, item.id]
    saveItems(next)
    setOwned(next)
  }

  function handleBuyChar(c) {
    if (ownedChars.includes(c.id) || getCoins(owned) < c.price) return
    const next = [...ownedChars, c.id]
    saveChars(next)
    setOwnedChars(next)
    saveSelectedChar(c.id)
    setCharId(c.id)
  }

  function handleSelectChar(c) {
    if (!ownedChars.includes(c.id)) return
    saveSelectedChar(c.id)
    setCharId(c.id)
  }

  return (
    <div className="phone">
      {screen === 'home' && (
        <Home
          minutes={minutes}
          setMinutes={(value) => updateFocusPreferences({ minutes: clampFocusMinutes(value) })}
          owned={owned}
          android={android}
          guardStatus={guardStatus}
          pinningEnabled={pinningEnabled}
          setPinningEnabled={setPinningEnabled}
          onOpenSetup={() => setShowGuardSetup(true)}
          onStart={handleStartClick}
          onProgress={() => setScreen('progress')}
          onRoom={() => setScreen('room')}
        />
      )}

      {showGuardSetup && (
        <GuardSetupModal
          guardStatus={guardStatus}
          pinningEnabled={pinningEnabled}
          setPinningEnabled={setPinningEnabled}
          onRefresh={refreshGuardStatus}
          onContinue={startFocusSession}
          onClose={() => setShowGuardSetup(false)}
        />
      )}

      {screen === 'focus' && (
        <Timer
          key="focus"
          mode="focus"
          totalSeconds={minutes * SECONDS_PER_MINUTE}
          android={android}
          dndActive={Boolean(guardStatus?.hasDndPermission)}
          onFinish={handleFocusFinish}
          onCancel={handleFocusCancel}
          onInterrupt={handleFocusInterrupt}
        />
      )}

      {screen === 'focus' && confirmExit && (
        <div className="modal-backdrop">
          <div className="modal" role="alertdialog" aria-label="Akhiri sesi">
            <h3>Akhiri sesi fokus?</h3>
            <p className="caption">Waktunya masih jalan. Kalau keluar, sesi ini tidak dapat poin.</p>
            <div className="row">
              <button className="btn primary" onClick={() => setConfirmExit(false)}>Lanjut fokus</button>
              <button className="btn ghost" onClick={handleFocusCancel}>Akhiri sesi</button>
            </div>
          </div>
        </div>
      )}

      {screen === 'done' && (
        <Done
          session={lastSession}
          onHome={() => setScreen('home')}
          onBreak={() => setScreen('break')}
        />
      )}

      {screen === 'failed' && (
        <Failed
          failInfo={failInfo}
          onRetry={startFocusSession}
          onHome={() => setScreen('home')}
        />
      )}

      {screen === 'break' && (
        <Timer
          key="break"
          mode="break"
          totalSeconds={BREAK_MINUTES * SECONDS_PER_MINUTE}
          android={android}
          dndActive={false}
          onFinish={() => {
            playAlarm()
            setScreen('home')
          }}
          onCancel={() => setScreen('home')}
        />
      )}

      {screen === 'progress' && <Progress owned={owned} onBack={() => setScreen('home')} />}

      {screen === 'room' && (
        <Room
          owned={owned}
          onBuy={handleBuy}
          ownedChars={ownedChars}
          charId={charId}
          onBuyChar={handleBuyChar}
          onSelectChar={handleSelectChar}
          onBack={() => setScreen('home')}
        />
      )}
    </div>
  )
}

export default function App() {
  const [ownedChars, setOwnedChars] = useState(loadChars)
  const [charId, setCharId] = useState(loadSelectedChar)

  return (
    <CharContext.Provider value={charId}>
      <AppMain
        ownedChars={ownedChars}
        setOwnedChars={setOwnedChars}
        charId={charId}
        setCharId={setCharId}
      />
    </CharContext.Provider>
  )
}

// ===== HALAMAN 1: HOME =====
function Home({
  minutes,
  setMinutes,
  owned,
  android,
  guardStatus,
  pinningEnabled,
  setPinningEnabled,
  onOpenSetup,
  onStart,
  onProgress,
  onRoom,
}) {
  const [durationInput, setDurationInput] = useState(String(minutes))
  const sessions = loadSessions()
  const todayCount = sessions.filter((s) => isToday(s.date)).length
  const totalMinutes = sessions.reduce((a, s) => a + s.minutes, 0)
  const streak = calcStreak(sessions)
  const coins = getCoins(owned)
  useEffect(() => setDurationInput(String(minutes)), [minutes])
  const ready = Boolean(guardStatus?.hasDndPermission && guardStatus?.hasUsagePermission)

  return (
    <div className="screen">
      <h1 className="logo">FocusPal 🌱</h1>
      <div className="coins">
         {streak} hari &nbsp;·&nbsp; {coins} koin
      </div>
      <Mochi mood="idle" altMood="happy" size={120} messages={SAYS.home} />

      <TimeDial minutes={minutes} setMinutes={setMinutes}>
        <input
          className="dial-input"
          type="number"
          inputMode="numeric"
          min="1"
          max="180"
          value={durationInput}
          aria-label="Durasi fokus dalam menit"
          onChange={(event) => {
            const value = event.target.value
            setDurationInput(value)
            if (value !== '') setMinutes(value)
          }}
          onBlur={() => setDurationInput(String(minutes))}
        />
        <span>menit</span>
      </TimeDial>

      <div className="chips">
        <button className="chip" aria-label="Kurangi satu menit" onClick={() => setMinutes(minutes - 1)}>−</button>
        {OPTIONS.map((m) => (
          <button key={m} className={'chip' + (minutes === m ? ' active' : '')} onClick={() => setMinutes(m)}>
            {m}
          </button>
        ))}
        <button className="chip" aria-label="Tambah satu menit" onClick={() => setMinutes(minutes + 1)}>+</button>
      </div>

      <button className="btn primary start" onClick={onStart}>
        Mulai fokus {minutes} menit
      </button>

      {android && (
        <div className="guard-banner">
          <div className="guard-row">
            <span>Fokus Guard Android</span>
            <span className={'badge ' + (ready ? 'ok' : 'warn')}>
              {ready ? 'Siap' : 'Perlu Izin'}
            </span>
          </div>
          <label className="guard-toggle">
            <input
              type="checkbox"
              checked={pinningEnabled}
              onChange={(e) => setPinningEnabled(e.target.checked)}
            />
            <span>Kunci layar di FocusPal (Screen Pinning)</span>
          </label>
          <button className="btn small ghost" onClick={onOpenSetup}>
            Atur Izin Blokir Notifikasi & App
          </button>
        </div>
      )}

      <div className="summary">
        Hari ini: <b>{todayCount}</b> sesi · Total: <b>{totalMinutes}</b> menit
      </div>

      <div className="row">
        <button className="btn ghost" onClick={onRoom}>
          Ruang Mochi
        </button>
        <button className="btn ghost" onClick={onProgress}>
          Progress
        </button>
      </div>

      <button className="btn small ghost" onClick={() => playAlarm({ rounds: 2 })}>
        Tes alarm
      </button>
      <a
        className="privacy-link"
        href="https://bila909.github.io/focuspal-react/privacy-policy.html"
      >
        Kebijakan Privasi
      </a>
    </div>
  )
}

// ===== MODAL PENGATURAN IZIN ANDROID =====
function GuardSetupModal({
  guardStatus,
  pinningEnabled,
  setPinningEnabled,
  onRefresh,
  onContinue,
  onClose,
}) {
  const hasDnd = Boolean(guardStatus?.hasDndPermission)
  const hasUsage = Boolean(guardStatus?.hasUsagePermission)
  const hasNotif = Boolean(guardStatus?.hasNotificationPermission)
  const hasOverlay = Boolean(guardStatus?.hasOverlayPermission)

  return (
    <div className="modal-backdrop">
      <div className="modal">
        <h3>Izin Fokus Guard Android</h3>
        <p className="caption">
          Aktifkan izin ini agar FocusPal bisa membungkam notifikasi aplikasi lain dan membatalkan
          sesi otomatis jika kamu nekat membuka aplikasi lain.
        </p>

        <div className="perm-list">
          <div className="perm-item">
            <div>
              <b>Jangan Ganggu (DND)</b>
              <small>Membungkam notifikasi aplikasi lain saat fokus</small>
            </div>
            <button
              className={'btn small ' + (hasDnd ? 'ghost' : 'primary')}
              onClick={() => openDndSettings()}
            >
              {hasDnd ? 'Aktif ✓' : 'Aktifkan'}
            </button>
          </div>

          <div className="perm-item">
            <div>
              <b>Akses Penggunaan App</b>
              <small>Mendeteksi jika kamu membuka aplikasi lain</small>
            </div>
            <button
              className={'btn small ' + (hasUsage ? 'ghost' : 'primary')}
              onClick={() => openUsageAccessSettings()}
            >
              {hasUsage ? 'Aktif ✓' : 'Aktifkan'}
            </button>
          </div>

          <div className="perm-item">
            <div>
              <b>Izin Notifikasi</b>
              <small>Menampilkan status fokus & peringatan batal</small>
            </div>
            <button
              className={'btn small ' + (hasNotif ? 'ghost' : 'primary')}
              onClick={() => requestNotificationPermission().then(onRefresh)}
            >
              {hasNotif ? 'Aktif ✓' : 'Izinkan'}
            </button>
          </div>

          <div className="perm-item">
            <div>
              <b>Tampil di Atas App Lain</b>
              <small>Opsional: menarik kembali ke layar gagal jika keluar</small>
            </div>
            <button
              className={'btn small ' + (hasOverlay ? 'ghost' : 'primary')}
              onClick={() => openOverlaySettings()}
            >
              {hasOverlay ? 'Aktif ✓' : 'Atur'}
            </button>
          </div>
        </div>

        <label className="guard-toggle">
          <input
            type="checkbox"
            checked={pinningEnabled}
            onChange={(e) => setPinningEnabled(e.target.checked)}
          />
          <span>Kunci layar di FocusPal saat mulai (Screen Pinning)</span>
        </label>

        <div className="row">
          <button className="btn primary" onClick={onContinue}>
            {hasDnd && hasUsage ? 'Mulai Fokus' : 'Tetap Mulai'}
          </button>
          <button className="btn ghost" onClick={onClose}>
            Tutup
          </button>
        </div>
      </div>
    </div>
  )
}

// ===== HALAMAN 2: FOCUS SESSION (dan juga istirahat) =====
function Timer({
  mode,
  totalSeconds,
  android,
  dndActive,
  onFinish,
  onCancel,
  onInterrupt,
}) {
  const [ms, setMs] = useState(totalSeconds * 1000)
  const [paused, setPaused] = useState(false)
  const msRef = useRef(ms) // sisa waktu terakhir (dipakai saat resume)
  const endRef = useRef(null) // waktu selesai
  const interruptedRef = useRef(false)

  // Countdown
  useEffect(() => {
    if (paused) return
    // Simpan waktu SELESAI, bukan kurangi detik satu-satu -> tetap akurat
    // walau tab di-background atau layar dikunci.
    const endTime = Date.now() + msRef.current
    endRef.current = endTime
    const id = setInterval(() => {
      const left = endTime - Date.now()
      if (left <= 0) {
        clearInterval(id)
        msRef.current = 0
        setMs(0)
        onFinish()
      } else {
        msRef.current = left
        setMs(left)
      }
    }, 250)
    return () => clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused])

  // Deteksi native Android: jika user nekat membuka aplikasi lain / keluar dari pin
  useEffect(() => {
    if (mode !== 'focus' || !android) return
    let active = true
    let removeListener = () => {}

    function triggerOnce(info) {
      if (!active || interruptedRef.current) return
      interruptedRef.current = true
      onInterrupt?.(info)
    }

    onFocusInterrupted((info) => triggerOnce(info)).then((unsub) => {
      if (!active) {
        unsub()
      } else {
        removeListener = unsub
      }
    })

    function onResumeCheck() {
      if (document.hidden) return
      consumePendingInterruption()
        .then((res) => {
          if (res?.interrupted) triggerOnce(res)
        })
        .catch(() => {})
    }

    document.addEventListener('visibilitychange', onResumeCheck)
    return () => {
      active = false
      removeListener()
      document.removeEventListener('visibilitychange', onResumeCheck)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, android])

  // Deteksi pergi dari tab di mode web browser (fallback non-Android)
  useEffect(() => {
    if (mode !== 'focus' || paused || android) return
    let hiddenAt = null

    function onVisibility() {
      if (document.hidden) {
        hiddenAt = Date.now()
        return
      }
      if (hiddenAt === null) return
      const away = (Date.now() - hiddenAt) / 1000
      hiddenAt = null
      const timeIsUp = endRef.current !== null && Date.now() >= endRef.current
      // Kalau waktu sudah habis selama pergi, biarkan countdown menyelesaikan sesi
      if (!timeIsUp && away > AWAY_LIMIT_SECONDS) onInterrupt?.({ reason: 'left_tab' })
    }

    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, paused, android])

  const secs = Math.ceil(ms / 1000)
  const mm = String(Math.floor(secs / 60)).padStart(2, '0')
  const ss = String(secs % 60).padStart(2, '0')

  const isBreak = mode === 'break'
  const mood = isBreak ? 'rest' : paused ? 'disturbed' : 'focus'
  const messages = isBreak ? SAYS.rest : paused ? SAYS.paused : SAYS.focus
  const altMood = isBreak ? null : paused ? null : 'happy'

  return (
    <div className="screen">
      <h2>{isBreak ? 'Istirahat' : 'Focus Session'}</h2>
      {!isBreak && android && (
        <div className="guard-pill">
          {dndActive ? 'Notifikasi dibungkam · Fokus dijaga' : 'Fokus dijaga Android'}
        </div>
      )}
      <Mochi mood={mood} altMood={altMood} size={140} messages={messages} />
      <div className="dial">
        <svg viewBox="0 0 240 240" aria-hidden="true">
          <Ring fraction={ms / (totalSeconds * 1000)} />
        </svg>
        <div className="dial-center">
          <div className="time">{mm}:{ss}</div>
        </div>
      </div>

      <div className="row">
        <button className="btn primary" onClick={() => setPaused(!paused)}>
          {paused ? 'Resume' : 'Pause'}
        </button>
        <button className="btn ghost" onClick={onCancel}>
          {isBreak ? 'Skip' : 'Back'}
        </button>
      </div>
    </div>
  )
}

// ===== HALAMAN 3: SESSION COMPLETED =====
function Done({ session, onHome, onBreak }) {
  const [ringing, setRinging] = useState(false)

  // Bunyikan alarm saat sesi selesai (tunda sebentar biar mode Jangan Ganggu sempat dimatikan)
  useEffect(() => {
    const t = setTimeout(() => {
      setRinging(true)
      playAlarm({ rounds: 8, onEnd: () => setRinging(false) })
    }, 700)
    return () => {
      clearTimeout(t)
      stopAlarm(false)
    }
  }, [])

  return (
    <div className="screen">
      <h2>Sesi berhasil!</h2>
      <Mochi mood="reward" altMood="happy" messages={SAYS.done} />
      <p className="caption">Durasi fokus: {session.minutes} menit</p>
      <div className="reward">+{session.points} poin</div>

      {ringing && (
        <button className="btn small ghost" onClick={() => stopAlarm()}>
          Alarm berbunyi, ketuk untuk mematikan
        </button>
      )}

      <div className="row">
        <button className="btn primary" onClick={onHome}>
          Kembali
        </button>
        <button className="btn ghost" onClick={onBreak}>
          Istirahat {BREAK_MINUTES} menit
        </button>
      </div>
    </div>
  )
}

// ===== HALAMAN: SESI GAGAL (kabur dari aplikasi) =====
function Failed({ failInfo, onRetry, onHome }) {
  let detail = `Kamu meninggalkan aplikasi lebih dari ${AWAY_LIMIT_SECONDS} detik, jadi sesi ini nggak dapat poin.`
  if (failInfo?.appName) {
    detail = `Kamu membuka ${failInfo.appName} saat fokus berlangsung, jadi timer dibatalkan dan kamu tidak mendapat hadiah.`
  } else if (failInfo?.reason === 'unpinned') {
    detail =
      'Kamu melepas kunci layar (unpin) saat fokus berlangsung, jadi timer dibatalkan dan kamu tidak mendapat hadiah.'
  } else if (failInfo?.reason === 'left_app' || failInfo?.reason === 'app_closed') {
    detail =
      'Kamu keluar dari FocusPal saat fokus berlangsung, jadi timer dibatalkan dan kamu tidak mendapat hadiah.'
  }

  return (
    <div className="screen">
      <h2>Sesi terhenti</h2>
      <Mochi mood="disturbed" messages={SAYS.failed} />
      <p className="caption">{detail}</p>
      <div className="row">
        <button className="btn primary" onClick={onRetry}>
          Coba lagi
        </button>
        <button className="btn ghost" onClick={onHome}>
          Kembali
        </button>
      </div>
    </div>
  )
}

// ===== KAMAR MOCHI (dekorasi diletakkan di tempat yang masuk akal) =====
// kind : hang = digantung di langit-langit, wall = menempel di dinding,
//        shelf = di atas rak, table = di atas meja, floor = di lantai
// x, y : posisi dalam persen. y = garis tempat benda berdiri (bagian bawah benda)
const SCENE = {
  lamp: { kind: 'hang', x: 22, y: 27, size: 38 },
  frame: { kind: 'wall', x: 44, y: 25, size: 44 },
  books: { kind: 'shelf', x: 66, y: 40, size: 32 },
  trophy: { kind: 'shelf', x: 87, y: 40, size: 32 },
  clock: { kind: 'table', x: 79, y: 70, size: 30 },
  cake: { kind: 'table', x: 91, y: 70, size: 30 },
  plant: { kind: 'floor', x: 11, y: 90, size: 52 },
  yarn: { kind: 'floor', x: 28, y: 94, size: 34 },
}

function RoomScene({ owned }) {
  return (
    <div className={'scene' + (owned.includes('lamp') ? ' lit' : '')}>
      <div className="scene-wall" />
      <div className="scene-floor" />
      <div className="scene-baseboard" />
      {owned.includes('lamp') && <div className="scene-glow" />}

      {/* Perabot tetap: rak dinding, meja kecil, karpet */}
      <div className="scene-plank" />
      <div className="scene-table">
        <span className="t-top" />
        <span className="t-leg l" />
        <span className="t-leg r" />
      </div>
      <div className="scene-rug" />

      {/* Dekorasi: yang belum dibeli tampil samar sebagai petunjuk tempatnya */}
      {ITEMS.map((item) => {
        const s = SCENE[item.id]
        if (!s) return null
        const has = owned.includes(item.id)
        const style =
          s.kind === 'hang'
            ? { left: s.x + '%', top: 0, height: s.y + '%', fontSize: s.size }
            : { left: s.x + '%', top: s.y + '%', fontSize: s.size }
        return (
          <div
            key={item.id}
            className={'sitem k-' + s.kind + (has ? ' own' : ' ghost')}
            style={style}
            title={item.name}
          >
            {s.kind === 'hang' && <span className="cord" />}
            <span className="emo">{item.emoji}</span>
          </div>
        )
      })}

      <div className="scene-mochi">
        <Mochi mood="idle" altMood="happy" size={110} messages={SAYS.room} />
      </div>
    </div>
  )
}

// ===== HALAMAN: RUANG MOCHI + TOKO =====
function Room({ owned, onBuy, ownedChars, charId, onBuyChar, onSelectChar, onBack }) {
  const coins = getCoins(owned)

  return (
    <div className="screen top">
      <h2>Ruang Mochi</h2>
      <div className="coins">{coins} koin</div>

      <RoomScene owned={owned} />
      {owned.length === 0 && (
        <p className="caption">Kamarnya masih kosong. Beli dekorasi di toko ya ✨</p>
      )}

      <h3>Karakter</h3>
      <div className="chars">
        {CHARACTERS.map((c) => {
          const has = ownedChars.includes(c.id)
          const active = charId === c.id
          const canBuy = coins >= c.price
          return (
            <div className={'char-card' + (active ? ' active' : '') + (has ? '' : ' locked')} key={c.id}>
              <img src={charImg(c.id, 'idle')} alt={c.name} />
              <b>{c.name}</b>
              {active ? (
                <span className="tag">Dipakai ✓</span>
              ) : has ? (
                <button className="btn small primary" onClick={() => onSelectChar(c)}>
                  Pakai
                </button>
              ) : (
                <button className="btn small primary" disabled={!canBuy} onClick={() => onBuyChar(c)}>
                  {canBuy ? 'Beli ⭐ ' + c.price : '⭐ ' + c.price}
                </button>
              )}
            </div>
          )
        })}
      </div>

      <h3>Toko</h3>
      <div className="shop">
        {ITEMS.map((item) => {
          const has = owned.includes(item.id)
          const canBuy = coins >= item.price
          return (
            <div className="item" key={item.id}>
              <span className="emoji">{item.emoji}</span>
              <div className="info">
                <b>{item.name}</b>
                <small>⭐ {item.price}</small>
              </div>
              <button
                className="btn small primary"
                disabled={has || !canBuy}
                onClick={() => onBuy(item)}
              >
                {has ? 'Dimiliki' : canBuy ? 'Beli' : 'Kurang'}
              </button>
            </div>
          )
        })}
      </div>

      <button className="btn ghost" onClick={onBack}>
        Kembali
      </button>
    </div>
  )
}

// ===== HALAMAN 4: PROGRESS =====
function Progress({ owned, onBack }) {
  const list = loadSessions().reverse()
  const totalMinutes = list.reduce((a, s) => a + s.minutes, 0)
  const totalPoints = list.reduce((a, s) => a + s.points, 0)
  const todayCount = list.filter((s) => isToday(s.date)).length
  const streak = calcStreak(list)
  const coins = getCoins(owned)

  return (
    <div className="screen top">
      <h2>Progress</h2>
      <Mochi mood="happy" size={110} />

      <div className="stats">
        <div className="stat"><b>{list.length}</b><span>Total sesi</span></div>
        <div className="stat"><b>{totalMinutes}</b><span>Total menit</span></div>
        <div className="stat"><b>{totalPoints}</b><span>Total poin</span></div>
        <div className="stat"><b>{todayCount}</b><span>Sesi hari ini</span></div>
        <div className="stat"><b>{streak}</b><span>Streak hari</span></div>
        <div className="stat"><b>{coins}</b><span>Koin sisa</span></div>
      </div>

      <h3>Riwayat</h3>
      <div className="history">
        {list.length === 0 && <p className="caption">Belum ada sesi.</p>}
        {list.map((s, i) => {
          const d = new Date(s.date)
          return (
            <div className="hrow" key={i}>
              <span>🌿 {s.minutes} menit · +{s.points} poin</span>
              <small>
                {d.toLocaleDateString('id-ID')}{' '}
                {d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
              </small>
            </div>
          )
        })}
      </div>

      <button className="btn ghost" onClick={onBack}>
        Kembali
      </button>
    </div>
  )
}