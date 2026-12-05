// Live multiplayer auction: friends (and bots) bid for players, then the squads play a league.
// Rooms live in memory (they last minutes to hours); everything is deterministic from the room code once the auction ends.
import crypto from 'node:crypto'
import { PLAYABLE } from '../src/data.js'
import { simulateTeams, autoAttack } from '../src/sim.js'
import { hashStr, rng } from '../src/rng.js'

import { MIN_SQUAD, FRANCHISES, MODES, SPEEDS, fmtL } from '../src/auctionShared.js'
export { MIN_SQUAD, FRANCHISES, MODES, SPEEDS }

const MIN_BASE = 30
const incOf = (p) => (p < 100 ? 5 : p < 200 ? 10 : p < 400 ? 25 : p < 800 ? 50 : 100)

// ---------- the player pool (one entry per real player: his best season) ----------
const ovOf = (p) => { const bs = (p.bat + p.pow) / 2; return Math.max(bs, p.bwl) * 0.85 + Math.min(bs, p.bwl) * 0.15 }
const roleOf = (p) => (p.k ? 'WK' : p.bwl >= 60 && (p.bat + p.pow) / 2 >= 62 ? 'AR' : p.bwl >= 70 ? 'BWL' : 'BAT')
const baseOf = (ov) => (ov >= 85 ? 200 : ov >= 78 ? 150 : ov >= 72 ? 100 : ov >= 66 ? 75 : ov >= 58 ? 50 : MIN_BASE)
const valueOf = (ov) => Math.round((20 + 1900 * Math.pow(Math.max(0, ov - 45) / 45, 3.2)) / 5) * 5 // lakhs a keen buyer would pay
export const POOL = (() => {
  const by = new Map()
  for (const sq of PLAYABLE) for (const p of sq.players) { const ov = ovOf(p); const o = by.get(p.name); if (!o || ov > o.ov) by.set(p.name, { ...p, ov }) }
  return [...by.values()].sort((a, b) => b.ov - a.ov || (a.name < b.name ? -1 : 1)).map((p) => ({
    id: p.id, name: p.name, team: p.team, year: p.year, bat: p.bat, pow: p.pow, bwl: p.bwl, k: !!p.k, lo: p.lo, hi: p.hi,
    ov: Math.round(p.ov), role: roleOf(p), base: baseOf(p.ov), value: Math.max(baseOf(p.ov), valueOf(p.ov)),
  }))
})()
const POOL_BY_ID = new Map(POOL.map((p) => [p.id, p]))
const pubPlayer = (p) => ({ id: p.id, name: p.name, team: p.team, year: p.year, role: p.role, bat: p.bat, pow: p.pow, bwl: p.bwl, ov: p.ov, base: p.base })

function shuffle(arr, r) { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] } return a }
const SETS = [['BAT', 'Batters'], ['AR', 'All-rounders'], ['WK', 'Wicketkeepers'], ['BWL', 'Bowlers']]
function buildLots(mode, teamsN, r, minSquad = MIN_SQUAD) {
  const m = MODES[mode]
  const n = m.per ? Math.min(POOL.length, teamsN * Math.max(m.per, minSquad + 1)) : POOL.length
  let list
  if (mode === 'mini') list = Array.from({ length: n }, (_, i) => POOL[Math.floor((i * POOL.length) / n)]) // every k-th by rating: stars to bargains
  else list = POOL.slice(0, n)
  const marquee = list.slice(0, Math.min(6, list.length)), rest = list.slice(marquee.length)
  const lots = shuffle(marquee, r).map((p) => ({ id: p.id, set: 'Marquee' }))
  for (const [role, label] of SETS) for (const p of rest.filter((q) => q.role === role)) lots.push({ id: p.id, set: label })
  return lots
}

// ---------- rooms ----------
export const rooms = new Map()
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const newCode = () => { for (;;) { const c = Array.from({ length: 5 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join(''); if (!rooms.has(c)) return c } }
const err = (message, code = 400) => ({ error: message, code })

function newTeam(room, fr, name, device, bot) {
  const t = { i: room.teams.length, fr, name, device: device || null, bot: !!bot, purse: room.purse, squad: [], bias: 0.85 + Math.random() * 0.3, nextAct: 0 }
  room.teams.push(t); return t
}
// The rules a room is played by, set by whoever creates it (and editable by the host until the auction starts).
// input: { mode, maxTeams, purseCr, minSquad, maxSquad, timerSec | speed, vis, fillBots }
export function applyRules(room, input) {
  const num = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d }
  const mode = input.mode === undefined ? room.mode : input.mode
  if (!MODES[mode]) return err('Pick an auction type.')
  const minSquad = num(input.minSquad, 5, 15, room.minSquad ?? MIN_SQUAD)
  const maxSquad = num(input.maxSquad, minSquad, 25, Math.max(minSquad, room.maxSquad ?? MODES[mode].maxSquad))
  const maxTeams = num(input.maxTeams, Math.max(2, room.teams.length), 10, room.maxTeams ?? 6)
  if (maxTeams * minSquad > POOL.length) return err(`There are only ${POOL.length} players: ${maxTeams} teams of ${minSquad} don't fit. Lower the teams or the squad size.`)
  room.mode = mode; room.minSquad = minSquad; room.maxSquad = maxSquad; room.maxTeams = maxTeams
  room.purse = num(input.purseCr, 20, 400, (room.purse ?? MODES[mode].purse) / 100) * 100
  room.timer = (input.timerSec !== undefined ? num(input.timerSec, 5, 60, 12) * 1000 : SPEEDS[input.speed]) || room.timer || SPEEDS.normal
  if (input.vis !== undefined) room.vis = input.vis === 'private' ? 'private' : 'public'
  if (input.fillBots !== undefined) room.fillBots = input.fillBots !== false
  for (const t of room.teams) t.purse = room.purse
  return { ok: true }
}
export function setRules(room, device, input) {
  const host = room.teams[room.host]; if (!host || host.device !== device) return err('Only the host can change the rules.', 403)
  if (room.phase !== 'lobby') return err('The rules are locked once the auction starts.', 409)
  const r = applyRules(room, input); room.touched = Date.now(); return r
}
export function createRoom({ device, name, franchise, mode, vis, maxTeams, fillBots, speed, purseCr, minSquad, maxSquad, timerSec }) {
  if (!MODES[mode]) return err('Pick an auction type.')
  if (!FRANCHISES.some((f) => f.id === franchise)) return err('Pick your team.')
  const room = {
    code: newCode(), mode, vis: 'public', timer: SPEEDS.normal, maxTeams: 6, purse: MODES[mode].purse, minSquad: MIN_SQUAD, maxSquad: MODES[mode].maxSquad,
    fillBots: true, phase: 'lobby', created: Date.now(), touched: Date.now(), teams: [], host: 0, lots: [], lotIdx: -1, cur: null, sold: [], unsold: [], results: null, streams: new Set(), spectators: new Set(),
  }
  const r = applyRules(room, { mode, vis, maxTeams, fillBots, speed, purseCr: purseCr ?? MODES[mode].purse / 100, minSquad, maxSquad: maxSquad ?? MODES[mode].maxSquad, timerSec })
  if (r.error) return r
  newTeam(room, franchise, name, device, false)
  rooms.set(room.code, room)
  return { room }
}
export function joinRoom(room, { device, name, franchise }) {
  if (room.teams.some((t) => t.device === device)) return { me: room.teams.find((t) => t.device === device) }
  if (room.phase !== 'lobby') return err('This auction has already started. You can watch it.', 409)
  if (room.teams.length >= room.maxTeams) return err('This room is full.', 409)
  if (!FRANCHISES.some((f) => f.id === franchise)) return err('Pick your team.')
  if (room.teams.some((t) => t.fr === franchise)) return err('That team is taken. Pick another.', 409)
  room.touched = Date.now()
  return { me: newTeam(room, franchise, name, device, false) }
}
export function leaveRoom(room, device) {
  const t = room.teams.find((x) => x.device === device); room.spectators.delete(device)
  if (!t) return
  if (room.phase === 'lobby') {
    room.teams.splice(room.teams.indexOf(t), 1); room.teams.forEach((x, i) => (x.i = i))
    const humans = room.teams.filter((x) => !x.bot)
    if (!humans.length) { rooms.delete(room.code); for (const s of room.streams) { try { s.res.end() } catch {} } return }
    if (room.host >= room.teams.length || room.teams[room.host].bot) room.host = room.teams.findIndex((x) => !x.bot)
  } else if (room.phase === 'auction') {
    t.bot = true; t.device = null; t.name = t.name + ' (auto)' // an auto-pilot takes over the paddle
    if (!room.teams.some((x) => !x.bot) && room.streams.size === 0) rooms.delete(room.code) // nobody left to watch: close it
  }
}
export function startRoom(room, device) {
  if (room.phase !== 'lobby') return err('Already started.', 409)
  const host = room.teams[room.host]; if (!host || host.device !== device) return err('Only the host can start.', 403)
  const free = FRANCHISES.filter((f) => !room.teams.some((t) => t.fr === f.id))
  if (room.fillBots) { while (room.teams.length < room.maxTeams && free.length) { const f = free.splice(Math.floor(Math.random() * free.length), 1)[0]; newTeam(room, f.id, f.city + ' bot', null, true) } }
  if (room.teams.length < 2) return err('Need at least 2 teams. Turn on bots or wait for a friend.')
  if (room.teams.length * room.minSquad > POOL.length) return err(`Not enough players for ${room.teams.length} teams of ${room.minSquad}.`)
  const r = rng(hashStr(room.code + 'lots'))
  room.lots = buildLots(room.mode, room.teams.length, r, room.minSquad); room.phase = 'auction'; room.lotIdx = -1; room.touched = Date.now()
  nextLot(room, Date.now() + 2500)
  return { ok: true }
}

// ---------- the auction ----------
const needAfter = (room, team) => Math.max(0, room.minSquad - (team.squad.length + 1)) // players still needed after one more
export function canBid(room, team, amount) {
  const cur = room.cur
  if (!cur || cur.status !== 'bidding') return 'The lot is closed.'
  if (cur.leader === team.i) return 'You already have the highest bid.'
  if (team.squad.length >= room.maxSquad) return 'Your squad is full.'
  if (amount > team.purse) return 'Not enough purse.'
  if (team.purse - amount < needAfter(room, team) * MIN_BASE) return `Keep ${fmtL(needAfter(room, team) * MIN_BASE)} for the ${needAfter(room, team)} players you still need.`
  return ''
}
export const nextBidOf = (cur) => (cur.bid > 0 ? cur.bid + incOf(cur.bid) : cur.base)
function nextLot(room, startAt) {
  room.lotIdx++
  if (room.lotIdx >= room.lots.length) return finish(room)
  const lot = room.lots[room.lotIdx], p = POOL_BY_ID.get(lot.id)
  room.cur = { i: room.lotIdx, id: p.id, set: lot.set, base: p.base, bid: 0, leader: -1, status: 'bidding', startsAt: startAt, endsAt: startAt + room.timer, history: [], passed: new Set() }
  for (const t of room.teams) if (t.bot) t.nextAct = startAt + 900 + Math.random() * 2600
}
function placeBid(room, team, amount, now) {
  const cur = room.cur
  cur.bid = amount; cur.leader = team.i; cur.history.unshift({ t: team.i, a: amount }); if (cur.history.length > 6) cur.history.pop()
  cur.endsAt = Math.max(cur.endsAt, now + Math.min(room.timer, 6000)) // a late bid buys a few more seconds
  cur.passed.delete(team.i)
  room.touched = now
  for (const t of room.teams) if (t.bot) t.nextAct = now + 600 + Math.random() * 2400
}
export function humanBid(room, device, amount, now = Date.now()) {
  const team = room.teams.find((t) => t.device === device)
  if (!team) return err('Only teams in the room can bid.', 403)
  if (room.phase !== 'auction' || !room.cur || room.cur.status !== 'bidding' || now < room.cur.startsAt) return err('Wait for the next player.', 409)
  const want = nextBidOf(room.cur)
  if (amount !== want) return err(`Someone bid first. The price is now ${fmtL(want)}.`, 409)
  const why = canBid(room, team, want); if (why) return err(why, 409)
  placeBid(room, team, want, now); return { ok: true }
}
// a human sits this one out; when every human has passed (or leads), the lot wraps up quickly
export function humanPass(room, device, now = Date.now()) {
  const team = room.teams.find((t) => t.device === device)
  if (!team) return err('Only teams in the room can pass.', 403)
  if (room.phase !== 'auction' || !room.cur || room.cur.status !== 'bidding') return err('Nothing to pass on.', 409)
  if (room.cur.leader !== team.i) room.cur.passed.add(team.i)
  return { ok: true }
}
// what a bot is willing to pay: the player's value, nudged by what the squad needs
function botLimit(room, team, p) {
  const sq = team.squad.map((x) => POOL_BY_ID.get(x.id))
  let m = team.bias
  if (p.role === 'WK') m *= sq.some((x) => x.role === 'WK') ? 0.6 : 1.3
  const bowlers = sq.filter((x) => x.bwl >= 60).length
  if (p.bwl >= 60) m *= bowlers < 5 ? 1.1 : 0.8
  const same = sq.filter((x) => x.role === p.role).length
  m *= same >= 5 ? 0.7 : 1
  const left = room.lots.length - room.lotIdx - 1, need = Math.max(0, room.minSquad - team.squad.length)
  if (need > 0 && left <= need * 2 + 2) m *= 1.5 // running out of lots: must buy
  return Math.round((p.value * m * (0.9 + Math.random() * 0.2)) / 5) * 5
}
function botsAct(room, now) {
  const cur = room.cur, p = POOL_BY_ID.get(cur.id)
  for (const t of room.teams) {
    if (!t.bot || t.i === cur.leader || now < t.nextAct) continue
    const want = nextBidOf(cur)
    if (canBid(room, t, want)) { t.nextAct = now + 1500; continue }
    if (want <= Math.min(botLimit(room, t, p), t.purse)) { placeBid(room, t, want, now); return true }
    t.nextAct = now + 4000 // priced out of this one
  }
  return false
}
// advance one room; returns true when its public state changed
export function tick(room, now = Date.now()) {
  if (room.phase !== 'auction' || !room.cur) return false
  const cur = room.cur
  if (cur.status === 'break') { if (now >= cur.breakUntil) { nextLot(room, now + 600); return true } return false }
  if (now < cur.startsAt) return false
  let changed = false
  if (botsAct(room, now)) changed = true
  if (room.teams.every((t) => t.bot || t.i === cur.leader || cur.passed.has(t.i)) && cur.endsAt - now > 2200) { cur.endsAt = now + 2200; changed = true }
  if (now >= cur.endsAt) {
    const p = POOL_BY_ID.get(cur.id)
    if (cur.leader >= 0) { const t = room.teams[cur.leader]; t.purse -= cur.bid; t.squad.push({ id: p.id, price: cur.bid }); room.sold.unshift({ id: p.id, t: t.i, price: cur.bid }); cur.result = { sold: true, t: t.i, price: cur.bid } }
    else { room.unsold.push(p.id); cur.result = { sold: false } }
    cur.status = 'break'; cur.breakUntil = now + 1800; changed = true
  }
  return changed
}
export function hostEnd(room, device) {
  const host = room.teams[room.host]; if (!host || host.device !== device) return err('Only the host can end the auction.', 403)
  if (room.phase !== 'auction') return err('Not running.', 409)
  if (room.cur && room.cur.status === 'bidding') { room.cur.result = { sold: false }; room.unsold.push(room.cur.id) }
  finish(room); return { ok: true }
}

// ---------- squads, XIs and the league ----------
function pickXI(squadIds) {
  const ps = squadIds.map((id) => POOL_BY_ID.get(id))
  const bowlers = [...ps].sort((a, b) => b.bwl - a.bwl).slice(0, 5)
  const rest = ps.filter((p) => !bowlers.includes(p)).sort((a, b) => b.bat + b.pow - (a.bat + a.pow))
  const xi = [...bowlers, ...rest].slice(0, 11)
  // batting order: openers first, tail last (by the middle of each player's natural slot range)
  xi.sort((a, b) => (a.lo + a.hi) / 2 - (b.lo + b.hi) / 2 || b.bat + b.pow - (a.bat + a.pow))
  return xi
}
function finish(room) {
  room.phase = 'done'; room.cur = null
  // anyone short of a full XI is topped up with the weakest free agents, at no cost
  const taken = new Set(room.teams.flatMap((t) => t.squad.map((x) => x.id)))
  const spare = [...POOL].sort((x, y) => x.ov - y.ov).map((p) => p.id) // free agents: the weakest first, so spending your purse well matters
  for (const t of room.teams) { // a league side always needs a full XI
    t.filled = 0
    while (t.squad.length < Math.max(room.minSquad, 11)) { const id = spare.find((x) => !taken.has(x)); if (!id) break; taken.add(id); t.squad.push({ id, price: 0, reserve: true }); t.filled++ }
  }
  const sides = room.teams.map((t) => { const xi = pickXI(t.squad.map((x) => x.id)); return { t: t.i, xi, attack: autoAttack(xi) } })
  const table = room.teams.map((t) => ({ t: t.i, p: 0, w: 0, l: 0, tie: 0, pts: 0, rf: 0, ra: 0 }))
  const matches = []
  for (let a = 0; a < sides.length; a++) for (let b = a + 1; b < sides.length; b++) {
    const flip = hashStr(room.code + 'flip' + a + b) % 2 === 1
    const [x, y] = flip ? [sides[b], sides[a]] : [sides[a], sides[b]]
    const m = simulateTeams(x, y, room.code + ':' + x.t + 'v' + y.t)
    const rx = table[x.t], ry = table[y.t]
    rx.p++; ry.p++; rx.rf += m.aScore; rx.ra += m.bScore; ry.rf += m.bScore; ry.ra += m.aScore
    if (m.winner === 'a') { rx.w++; rx.pts += 2; ry.l++ } else if (m.winner === 'b') { ry.w++; ry.pts += 2; rx.l++ } else { rx.tie++; ry.tie++; rx.pts++; ry.pts++ }
    matches.push({ a: x.t, b: y.t, as: m.aScore, aw: m.aWkts, bs: m.bScore, bw: m.bWkts, win: m.winner === 'a' ? x.t : m.winner === 'b' ? y.t : -1 })
  }
  table.sort((p, q) => q.pts - p.pts || q.w - p.w || q.rf - q.ra - (p.rf - p.ra) || p.t - q.t)
  room.results = { table, matches, xis: Object.fromEntries(sides.map((s) => [s.t, s.xi.map((p) => p.id)])), champion: table[0] ? table[0].t : -1 }
}

// ---------- what clients see (never contains a device id) ----------
export function viewOf(room, device, now = Date.now()) {
  const me = room.teams.find((t) => t.device === device)
  const cur = room.cur
  const teams = room.teams.map((t) => ({ i: t.i, fr: t.fr, name: t.name, bot: t.bot, purse: t.purse, n: t.squad.length, host: t.i === room.host }))
  const v = {
    now, code: room.code, mode: room.mode, modeLabel: MODES[room.mode].label, vis: room.vis, phase: room.phase, timer: room.timer, maxTeams: room.maxTeams, fillBots: room.fillBots,
    minSquad: room.minSquad, maxSquad: room.maxSquad, rules: { mode: room.mode, purse: room.purse, minSquad: room.minSquad, maxSquad: room.maxSquad, timer: room.timer / 1000, maxTeams: room.maxTeams, vis: room.vis, fillBots: room.fillBots }, me: me ? me.i : -1, isHost: !!me && me.i === room.host, teams, lots: room.lots.length, spectators: room.spectators.size,
    sold: room.sold.slice(0, 10).map((s) => ({ p: pubPlayer(POOL_BY_ID.get(s.id)), t: s.t, price: s.price })), unsold: room.unsold.length,
    mySquad: me ? me.squad.map((x) => ({ p: pubPlayer(POOL_BY_ID.get(x.id)), price: x.price, reserve: !!x.reserve })) : [],
  }
  if (cur) {
    const next = nextBidOf(cur)
    v.cur = { passed: [...cur.passed], i: cur.i, set: cur.set, p: pubPlayer(POOL_BY_ID.get(cur.id)), base: cur.base, bid: cur.bid, leader: cur.leader, status: cur.status, startsAt: cur.startsAt, endsAt: cur.endsAt, next, history: cur.history, result: cur.result || null, breakUntil: cur.breakUntil || 0 }
    v.why = me ? canBid(room, me, next) : 'You are watching.'
  }
  if (room.results) {
    const r = room.results
    v.results = {
      table: r.table, matches: r.matches, champion: r.champion,
      squads: room.teams.map((t) => ({ t: t.i, players: t.squad.map((x) => ({ p: pubPlayer(POOL_BY_ID.get(x.id)), price: x.price, reserve: !!x.reserve })), spent: t.squad.reduce((s, x) => s + x.price, 0), xi: r.xis[t.i] })),
    }
  }
  return v
}
export function publicList() {
  const out = []
  for (const r of rooms.values()) {
    if (r.vis !== 'public') continue
    if (r.phase === 'lobby' && r.teams.length < r.maxTeams) out.push({ code: r.code, phase: 'lobby', mode: r.mode, modeLabel: MODES[r.mode].label, teams: r.teams.length, maxTeams: r.maxTeams, host: r.teams[r.host] ? r.teams[r.host].name : '' })
    else if (r.phase === 'auction') out.push({ code: r.code, phase: 'auction', mode: r.mode, modeLabel: MODES[r.mode].label, teams: r.teams.length, maxTeams: r.maxTeams, host: r.teams[r.host] ? r.teams[r.host].name : '', lot: r.lotIdx + 1, lots: r.lots.length })
  }
  return out.sort((a, b) => (a.phase === b.phase ? 0 : a.phase === 'lobby' ? -1 : 1)).slice(0, 20)
}
export function purgeRooms(now = Date.now()) {
  for (const [c, r] of rooms) {
    const idle = now - r.touched
    if ((r.phase === 'lobby' && idle > 30 * 60000) || (r.phase === 'auction' && idle > 3 * 3600000) || (r.phase === 'done' && idle > 24 * 3600000)) { for (const s of r.streams) { try { s.res.end() } catch {} } rooms.delete(c) }
  }
}
export { fmtL, POOL_BY_ID }
