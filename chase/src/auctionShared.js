// Auction settings and money formatting, shared by the app and the server. Money is in whole lakhs (100 lakh = 1 crore).
export const MIN_SQUAD = 11
export const FRANCHISES = [
  { id: 'CHE', city: 'Chennai' }, { id: 'MUM', city: 'Mumbai' }, { id: 'KOL', city: 'Kolkata' }, { id: 'BLR', city: 'Bengaluru' }, { id: 'HYD', city: 'Hyderabad' },
  { id: 'JAI', city: 'Jaipur' }, { id: 'AMD', city: 'Ahmedabad' }, { id: 'PUN', city: 'Punjab' }, { id: 'DEL', city: 'Delhi' }, { id: 'LKO', city: 'Lucknow' },
]
export const MODES = {
  mini: { label: 'Mini auction', blurb: 'A balanced pool: stars, solid players and bargains.', purse: 10000, maxSquad: 15, per: 12 },
  mega: { label: 'Mega auction', blurb: 'Every player, a bigger purse, a longer night.', purse: 12000, maxSquad: 18, per: 0 },
  legends: { label: 'Legends', blurb: 'Only the highest-rated players. Every bid hurts.', purse: 12000, maxSquad: 15, per: 12 },
}
export const SPEEDS = { fast: 8000, normal: 12000, relaxed: 20000 }
export const fmtL = (l) => (l >= 100 ? `₹${(l / 100).toFixed(l % 100 === 0 ? 0 : l % 10 === 0 ? 1 : 2)} Cr` : `₹${l} L`)
