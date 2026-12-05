import React, { useEffect, useMemo, useState } from 'react'
import { FRANCHISES, MODES, SPEEDS, MIN_SQUAD, fmtL } from './auctionShared.js'
import { createRoom, listRooms, useRoom, useTick } from './auctionApi.js'
import { getName, setName } from './api.js'
import { randomName } from './util.js'
import { badName } from './names.js'
import { Av } from './extras.jsx'
import { track } from './analytics.js'

const frOf = (id) => FRANCHISES.find((f) => f.id === id) || { id, city: id }
const roleName = { BAT: 'Batter', AR: 'All-rounder', WK: 'Keeper', BWL: 'Bowler' }
const linkOf = (code) => `${window.location.origin}/?room=${code}`
async function shareRoom(code, text) {
  const url = linkOf(code)
  try { if (navigator.share) { await navigator.share({ text, url }); return 'shared' } await navigator.clipboard.writeText(`${text} ${url}`); return 'copied' } catch { return '' }
}
const Chip = ({ id, active, small, onClick, disabled, title }) => (
  <button type="button" disabled={disabled} className={'frc' + (active ? ' on' : '') + (small ? ' sm' : '')} onClick={onClick} title={title}>{id}</button>
)

const PURSES = [50, 75, 100, 120, 150, 200, 300]
const TIMERS = [5, 8, 12, 20, 30, 45, 60]
export const defaultRules = (mode) => ({ mode, maxTeams: 6, purse: MODES[mode].purse / 100, minSquad: MIN_SQUAD, maxSquad: MODES[mode].maxSquad, timer: 12, vis: 'public', fillBots: true })
const rulesToApi = (r) => ({ mode: r.mode, maxTeams: r.maxTeams, purseCr: r.purse, minSquad: r.minSquad, maxSquad: r.maxSquad, timerSec: r.timer, vis: r.vis, fillBots: r.fillBots })
// the rules of an auction: the number of teams, the purse, the squad size, the clock. Set by whoever hosts the room.
function RulesFields({ rules, set, minTeams = 2 }) {
  const up = (k, v) => set({ ...rules, [k]: v })
  const num = (k) => (e) => up(k, Number(e.target.value))
  return (
    <>
      <div className="auc-l">Auction type
        <div className="auc-modes">{Object.entries(MODES).map(([k, m]) => (
          <button key={k} type="button" className={'auc-mode' + (rules.mode === k ? ' on' : '')} onClick={() => set({ ...rules, mode: k, purse: m.purse / 100, maxSquad: Math.max(rules.minSquad, m.maxSquad) })}><b>{m.label}</b><small>{m.blurb}</small></button>
        ))}</div>
      </div>
      <div className="auc-row2">
        <label className="auc-l">Number of teams<select value={rules.maxTeams} onChange={num('maxTeams')}>{[2, 3, 4, 5, 6, 7, 8, 9, 10].filter((n) => n >= minTeams).map((n) => <option key={n} value={n}>{n} teams</option>)}</select></label>
        <label className="auc-l">Purse per team<select value={rules.purse} onChange={num('purse')}>{[...new Set([...PURSES, rules.purse])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>₹{n} Cr</option>)}</select></label>
      </div>
      <div className="auc-row2">
        <label className="auc-l">Squad: at least<select value={rules.minSquad} onChange={(e) => { const v = Number(e.target.value); set({ ...rules, minSquad: v, maxSquad: Math.max(v, rules.maxSquad) }) }}>{[5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map((n) => <option key={n} value={n}>{n} players</option>)}</select></label>
        <label className="auc-l">Squad: at most<select value={rules.maxSquad} onChange={num('maxSquad')}>{Array.from({ length: 26 - rules.minSquad }, (_, i) => rules.minSquad + i).map((n) => <option key={n} value={n}>{n} players</option>)}</select></label>
      </div>
      <div className="auc-row2">
        <label className="auc-l">Time per player<select value={rules.timer} onChange={num('timer')}>{TIMERS.map((n) => <option key={n} value={n}>{n} seconds</option>)}</select></label>
        <label className="auc-l">Who can join<select value={rules.vis} onChange={(e) => up('vis', e.target.value)}><option value="public">Public: anyone</option><option value="private">Private: link only</option></select></label>
      </div>
      <label className="auc-l auc-chk2"><input type="checkbox" checked={rules.fillBots} onChange={(e) => up('fillBots', e.target.checked)} /> Fill empty teams with bots when the auction starts</label>
    </>
  )
}
const rulesLine = (r) => `${MODES[r.mode].label} · ₹${r.purse / 100 | 0} Cr purse · squad ${r.minSquad}–${r.maxSquad} · ${r.timer}s per player · ${r.maxTeams} teams`

// ---------- entry: create or join ----------
export default function AuctionScreen({ initialCode, onBack }) {
  const [code, setCode] = useState(initialCode || '')
  if (code) return <Room code={code} onLeave={() => { setCode(''); try { window.history.replaceState(null, '', '/') } catch {} }} />
  return <Hub onBack={onBack} onEnter={setCode} />
}

function Hub({ onBack, onEnter }) {
  const [name, setNameState] = useState(getName() || randomName())
  const [team, setTeam] = useState('CHE')
  const [rules, setRules] = useState(defaultRules('mini'))
  const [join, setJoin] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [rooms, setRooms] = useState([])
  useEffect(() => { let on = true; const go = async () => { const r = await listRooms(); if (on) setRooms(r) }; go(); const t = setInterval(go, 5000); return () => { on = false; clearInterval(t) } }, [])
  const goodName = () => { if (badName(name)) { setNameState(randomName()); setMsg("That name isn't allowed here, so we picked another. Tap again to go on."); return false } setName(name.trim()); return true }
  const create = async () => {
    if (!goodName()) return
    setBusy(true); setMsg('')
    const r = await createRoom({ name: name.trim() || randomName(), franchise: team, ...rulesToApi(rules) })
    setBusy(false)
    if (!r.ok) return setMsg(r.error || 'Could not create the room.')
    track('auction_create', { mode: rules.mode }); onEnter(r.code)
  }
  return (
    <main className="auc">
      <header className="auc-head"><button className="link" onClick={onBack}>← Back</button><b>🔨 Auction</b><span /></header>
      <p className="hint">Bid for IPL players against your friends, build a squad within your purse, then your squads play a league.</p>

      <section className="card auc-form">
        <b>Start a room</b><small className="mut">You are the host: you set the number of teams and the rules.</small>
        <label className="auc-l">Your name<input value={name} maxLength={16} onChange={(e) => setNameState(e.target.value)} /></label>
        <div className="auc-l">Your team<div className="frs">{FRANCHISES.map((f) => <Chip key={f.id} id={f.id} active={team === f.id} onClick={() => setTeam(f.id)} title={f.city} />)}</div></div>
        <RulesFields rules={rules} set={setRules} />
        {msg && <small className="warn">{msg}</small>}
        <button className="primary" disabled={busy} onClick={create}>{busy ? 'Creating…' : 'Create room'}</button>
      </section>

      <section className="card auc-form">
        <b>Join with a code</b>
        <div className="namerow"><input value={join} maxLength={5} placeholder="5-letter code" onChange={(e) => setJoin(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} /><button className="ghost small" disabled={join.length !== 5} onClick={() => onEnter(join)}>Open</button></div>
      </section>

      <section className="card auc-form">
        <b>Open rooms</b>
        {rooms.length === 0 && <small className="mut">No public rooms right now. Start one and share the link.</small>}
        {rooms.map((r) => (
          <div className="auc-room" key={r.code}>
            <div><b>{r.modeLabel}</b><small>{r.phase === 'lobby' ? `Waiting · ${r.teams}/${r.maxTeams} teams` : `Live · lot ${r.lot}/${r.lots}`} · host {r.host}</small></div>
            <button className="ghost small" onClick={() => onEnter(r.code)}>{r.phase === 'lobby' ? 'Join' : 'Watch'}</button>
          </div>
        ))}
      </section>
    </main>
  )
}

// ---------- a room ----------
function Room({ code, onLeave }) {
  const room = useRoom(code)
  const { state: s, gone } = room
  if (gone) return <main className="auc"><header className="auc-head"><button className="link" onClick={onLeave}>← Back</button><b>🔨 Auction</b><span /></header><div className="card" style={{ textAlign: 'center' }}><b>This room has ended</b><p className="mut">Rooms close after a day, or when everyone leaves.</p></div></main>
  if (!s) return <main className="auc"><p className="line">Opening room {code}…</p></main>
  if (s.phase === 'lobby') return <Lobby room={room} onLeave={onLeave} />
  if (s.phase === 'auction') return <Live room={room} onLeave={onLeave} />
  return <Results room={room} onLeave={onLeave} />
}

function Lobby({ room, onLeave }) {
  const { state: s, act } = room
  const [name, setNameState] = useState(getName() || randomName())
  const [team, setTeam] = useState('')
  const [msg, setMsg] = useState('')
  const [copied, setCopied] = useState('')
  const taken = new Set(s.teams.map((t) => t.fr))
  const free = FRANCHISES.filter((f) => !taken.has(f.id))
  useEffect(() => { if (!team || taken.has(team)) setTeam(free[0] ? free[0].id : '') }, [s.teams.length])
  const join = async () => {
    if (badName(name)) { setNameState(randomName()); return setMsg("That name isn't allowed here, so we picked another. Tap Join again.") }
    setName(name.trim()); const r = await act('join', { name: name.trim() || randomName(), franchise: team }); if (!r.ok) setMsg(r.error); else track('auction_join', {})
  }
  const leave = async () => { await act('leave'); onLeave() }
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(null)
  const slots = Array.from({ length: s.maxTeams }, (_, i) => s.teams[i] || null)
  const saveRules = async () => { const r = await act('rules', rulesToApi(draft)); if (!r.ok) setMsg(r.error); else { setMsg(''); setEditing(false) } }
  return (
    <main className="auc">
      <header className="auc-head"><button className="link" onClick={leave}>← Leave</button><b>{s.modeLabel}</b><span className="mut">{s.vis === 'private' ? '🔒' : '🌐'}</span></header>
      <section className="card auc-code">
        <small>Room code</small><div className="big code">{s.code}</div>
        <button className="ghost small" onClick={async () => setCopied(await shareRoom(s.code, `Join my IPL auction on Chase 300! Code ${s.code}`))}>{copied === 'copied' ? 'Link copied!' : '📣 Invite friends'}</button>
      </section>
      <section className="card">
        <b>Teams {s.teams.length}/{s.maxTeams}</b>
        <ol className="auc-slots">{slots.map((t, i) => (
          <li key={i} className={t ? (t.i === s.me ? 'me' : '') : 'open'}>
            <span className="frc sm on">{t ? t.fr : '·'}</span><span className="nm">{t ? t.name : s.fillBots ? 'Bot will join' : 'Open slot'}</span>{t && t.host && <span className="tag">Host</span>}{t && t.i === s.me && <span className="tag">You</span>}
          </li>
        ))}</ol>
      </section>
      <section className="card auc-form">
        <b>Rules</b>
        {!editing && <small className="mut">{rulesLine(s.rules)}.</small>}
        {!editing && s.isHost && <button className="ghost small" onClick={() => { setDraft({ ...s.rules }); setEditing(true) }}>Change the rules</button>}
        {editing && <><RulesFields rules={draft} set={setDraft} minTeams={s.teams.length} />{msg && <small className="warn">{msg}</small>}<div className="auc-btns"><button className="primary" onClick={saveRules}>Save rules</button><button className="ghost" onClick={() => { setEditing(false); setMsg('') }}>Cancel</button></div></>}
        {!s.isHost && !editing && <small className="mut">The host sets the rules before the auction starts.</small>}
      </section>
      {s.me < 0 && s.teams.length < s.maxTeams && (
        <section className="card auc-form">
          <b>Join this auction</b>
          <label className="auc-l">Your name<input value={name} maxLength={16} onChange={(e) => setNameState(e.target.value)} /></label>
          <div className="auc-l">Pick a team<div className="frs">{free.map((f) => <Chip key={f.id} id={f.id} active={team === f.id} onClick={() => setTeam(f.id)} title={f.city} />)}</div></div>
          {msg && <small className="warn">{msg}</small>}
          <button className="primary" onClick={join} disabled={!team}>Join as {team || '…'}</button>
        </section>
      )}
      {s.me < 0 && s.teams.length >= s.maxTeams && <p className="line">This room is full.</p>}
      {s.isHost && <button className="primary" onClick={async () => { const r = await act('start'); if (!r.ok) setMsg(r.error) }}>Start the auction{s.fillBots && s.teams.length < s.maxTeams ? ` (+${s.maxTeams - s.teams.length} bots)` : ''}</button>}
      {s.isHost && msg && <small className="warn">{msg}</small>}
      {s.me >= 0 && !s.isHost && <p className="line">Waiting for the host to start…</p>}
    </main>
  )
}

function Live({ room, onLeave }) {
  const { state: s, act, now } = room
  useTick(150)
  const [sheet, setSheet] = useState(false)
  const [note, setNote] = useState('')
  const c = s.cur
  const meT = s.me >= 0 ? s.teams[s.me] : null
  if (!c) return <main className="auc"><p className="line">Getting the next player…</p></main>
  const t = now()
  const waiting = t < c.startsAt
  const left = Math.max(0, (c.endsAt - t) / 1000)
  const total = Math.max(1, s.timer / 1000)
  const lead = c.leader >= 0 ? s.teams[c.leader] : null
  const iLead = c.leader === s.me
  const passed = c.passed.includes(s.me)
  const bid = async () => { setNote(''); const r = await act('bid', { amount: c.next }); if (!r.ok) setNote(r.error || '') }
  const pass = () => act('pass')
  const canAct = s.me >= 0 && c.status === 'bidding' && !waiting
  const p = c.p
  return (
    <main className="auc live">
      <header className="auc-head">
        <button className="link" onClick={async () => { if (s.me < 0 || window.confirm('Leave? A bot will take over your team.')) { await act('leave'); onLeave() } }}>✕</button>
        <b>Lot {c.i + 1}/{s.lots} <small className="mut">· {c.set}</small></b>
        {s.isHost ? <button className="link" onClick={async () => { if (window.confirm('End the auction now? Squads are completed and the league is played.')) act('end') }}>End</button> : <span className="mut">👁 {s.spectators}</span>}
      </header>

      <section className="card auc-lot">
        <Av p={p} />
        <div className="auc-pl"><b>{p.name}</b><small>{p.team} {String(p.year).slice(2)} · {roleName[p.role]} · rating {p.ov}</small>
          <small className="auc-rt"><i>B</i>{p.bat} <i>P</i>{p.pow} {p.bwl >= 30 ? <><i>W</i>{p.bwl}</> : null}</small></div>
        <div className="auc-base"><small>Base</small><b>{fmtL(c.base)}</b></div>
      </section>

      <section className={'card auc-bid' + (iLead ? ' lead' : '')}>
        {c.status === 'break' ? (
          <div className="auc-res">{c.result && c.result.sold ? <><b>SOLD</b><span>{s.teams[c.result.t].fr} · {s.teams[c.result.t].name} for {fmtL(c.result.price)}</span></> : <><b>UNSOLD</b><span>No bids</span></>}</div>
        ) : (
          <>
            <div className="auc-timer"><i style={{ width: `${waiting ? 100 : Math.min(100, (left / total) * 100)}%`, background: left < 3 && !waiting ? 'var(--red, #d6455d)' : undefined }} /></div>
            <div className="auc-now"><div><small>{c.bid ? 'Current bid' : 'No bids yet'}</small><b className="auc-amt">{c.bid ? fmtL(c.bid) : fmtL(c.base)}</b></div>
              <div className="auc-ld">{lead ? <><span className={'frc sm on'}>{lead.fr}</span><small>{iLead ? 'You lead' : lead.name}</small></> : <small className="mut">{waiting ? 'Starting…' : `${left.toFixed(0)}s`}</small>}</div>
              <div className="auc-sec">{waiting ? '–' : left.toFixed(1)}<small>s</small></div></div>
            {s.me >= 0 ? (
              <div className="auc-btns">
                <button className="primary" disabled={!canAct || !!s.why} onClick={bid}>{iLead ? 'You lead' : `Bid ${fmtL(c.next)}`}</button>
                <button className="ghost" disabled={!canAct || iLead || passed} onClick={pass}>{passed ? 'Passed ✓' : 'Pass'}</button>
              </div>
            ) : <p className="line">You are watching this auction.</p>}
            {(note || (s.why && !iLead && s.me >= 0)) && <small className="warn">{note || s.why}</small>}
          </>
        )}
      </section>

      {meT && (
        <button className="card auc-me" onClick={() => setSheet(true)}>
          <span className="frc sm on">{meT.fr}</span><span><b>{fmtL(meT.purse)}</b> left</span><span>{meT.n}/{s.maxSquad} players{meT.n < s.minSquad ? ` (need ${s.minSquad})` : ''}</span><span className="mut">My squad ▸</span>
        </button>
      )}

      <section className="auc-teams">{s.teams.map((x) => (
        <div key={x.i} className={'auc-t' + (x.i === c.leader ? ' lead' : '') + (x.i === s.me ? ' me' : '')}>
          <span className="frc sm on">{x.fr}</span><small>{fmtL(x.purse)}</small><small className="mut">{x.n}p</small>
        </div>
      ))}</section>

      {s.sold.length > 0 && (
        <section className="auc-log"><small className="mut">Recent</small>{s.sold.slice(0, 4).map((x, i) => (
          <div key={i}><span className="frc sm">{s.teams[x.t].fr}</span><span className="nm">{x.p.name}</span><b>{fmtL(x.price)}</b></div>
        ))}</section>
      )}

      {sheet && meT && (
        <div className="auc-sheet" onClick={() => setSheet(false)}>
          <div className="auc-sheet-in" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head"><b>My squad ({s.mySquad.length})</b><button className="link" onClick={() => setSheet(false)}>Close</button></div>
            {s.mySquad.length === 0 && <small className="mut">Nobody yet. Win a bid!</small>}
            {s.mySquad.map((x, i) => <div className="auc-sq" key={i}><Av p={x.p} /><span className="nm">{x.p.name}<small>{roleName[x.p.role]} · {x.p.ov}</small></span><b>{fmtL(x.price)}</b></div>)}
          </div>
        </div>
      )}
    </main>
  )
}

function Results({ room, onLeave }) {
  const { state: s } = room
  const r = s.results
  const [tab, setTab] = useState('table')
  const [open, setOpen] = useState(s.me >= 0 ? s.me : -1)
  const [copied, setCopied] = useState('')
  useEffect(() => { track('auction_finish', {}) }, [])
  const champ = s.teams[r.champion]
  const nr = (x) => x.rf - x.ra
  const me = s.me
  return (
    <main className="auc">
      <header className="auc-head"><button className="link" onClick={onLeave}>← Home</button><b>Auction over</b><span /></header>
      <section className="card auc-champ"><div style={{ fontSize: '2.2rem' }}>🏆</div><small>League champions</small><b>{champ.fr} · {champ.name}</b></section>
      <div className="tabs">{[['table', 'Table'], ['squads', 'Squads'], ['matches', 'Matches']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === 'table' && (
        <table className="sc-table auc-tab"><thead><tr><th className="l">Team</th><th>P</th><th>W</th><th>L</th><th>Pts</th><th>Run diff</th></tr></thead>
          <tbody>{r.table.map((x, i) => <tr key={x.t} className={x.t === me ? 'best' : ''}><td className="l"><b>{i + 1}. {s.teams[x.t].fr}</b><small>{s.teams[x.t].name}</small></td><td>{x.p}</td><td>{x.w}</td><td>{x.l}</td><td className="r">{x.pts}</td><td>{nr(x) > 0 ? '+' : ''}{nr(x)}</td></tr>)}</tbody></table>
      )}
      {tab === 'squads' && r.squads.map((q) => (
        <section key={q.t} className={'card auc-sqd' + (q.t === me ? ' me' : '')}>
          <button className="auc-sqh" onClick={() => setOpen(open === q.t ? -1 : q.t)}><span className="frc sm on">{s.teams[q.t].fr}</span><b>{s.teams[q.t].name}</b><small>{fmtL(q.spent)} spent</small><span>{open === q.t ? '▴' : '▾'}</span></button>
          {open === q.t && <div>{q.players.map((x, i) => <div className={'auc-sq' + (q.xi.includes(x.p.id) ? '' : ' bench')} key={i}><Av p={x.p} /><span className="nm">{x.p.name}<small>{roleName[x.p.role]} · rating {x.p.ov}{q.xi.includes(x.p.id) ? ' · plays' : ' · bench'}{x.reserve ? ' · free pick' : ''}</small></span><b>{x.reserve ? '–' : fmtL(x.price)}</b></div>)}</div>}
        </section>
      ))}
      {tab === 'matches' && (
        <div className="auc-ms">{r.matches.map((m, i) => (
          <div key={i} className="card auc-m"><span className={m.win === m.a ? 'w' : ''}>{s.teams[m.a].fr} <b>{m.as}/{m.aw}</b></span><small className="mut">v</small><span className={m.win === m.b ? 'w' : ''}><b>{m.bs}/{m.bw}</b> {s.teams[m.b].fr}</span></div>
        ))}</div>
      )}
      <button className="primary" onClick={async () => setCopied(await shareRoom(s.code, `${champ.fr} (${champ.name}) won our IPL auction league on Chase 300! See the squads:`))}>{copied === 'copied' ? 'Link copied!' : 'Share results'}</button>
      <button className="link" onClick={onLeave}>Back to Chase 300</button>
    </main>
  )
}
