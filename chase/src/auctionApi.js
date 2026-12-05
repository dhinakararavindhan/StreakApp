import { useEffect, useRef, useState } from 'react'
import { deviceId } from './api.js'

const post = async (path, body) => {
  const r = await fetch('/api/auction/' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device: deviceId(), ...body }) })
  const j = await r.json().catch(() => ({}))
  return { ok: r.ok, status: r.status, ...j }
}
export const createRoom = (opts) => post('create', opts)
export const listRooms = async () => { try { const r = await fetch('/api/auction/rooms'); return (await r.json()).rooms || [] } catch { return [] } }

// Live view of one room: server-sent events with a polling fallback. `now()` is the server's clock (so timers match for everyone).
export function useRoom(code) {
  const [state, setState] = useState(null)
  const [gone, setGone] = useState(false)
  const offset = useRef(0)
  const apply = (s) => { if (!s) return; offset.current = s.now - Date.now(); setState(s) }
  useEffect(() => {
    let es = null, poll = null, dead = false
    const url = `device=${encodeURIComponent(deviceId())}&code=${encodeURIComponent(code)}`
    const fetchState = async () => {
      try { const r = await fetch('/api/auction/state?' + url); if (r.status === 404) { if (!dead) setGone(true); return } const j = await r.json(); if (!dead) apply(j.state) } catch {}
    }
    const fallback = () => { if (!poll) poll = setInterval(fetchState, 2500) }
    fetchState()
    try {
      es = new EventSource('/api/auction/stream?' + url)
      es.onmessage = (e) => { try { apply(JSON.parse(e.data)) } catch {} }
      es.onerror = () => { if (es.readyState === 2) fallback() }
    } catch { fallback() }
    return () => { dead = true; if (es) es.close(); if (poll) clearInterval(poll) }
  }, [code])
  const act = async (path, body = {}) => { const r = await post(path, { code, ...body }); if (r.state) apply(r.state); return r }
  return { state, gone, act, now: () => Date.now() + offset.current }
}

// re-render every `ms` (for countdowns)
export function useTick(ms = 200) {
  const [, set] = useState(0)
  useEffect(() => { const t = setInterval(() => set((x) => x + 1), ms); return () => clearInterval(t) }, [ms])
}
