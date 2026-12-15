// Single source for season facts shown on the site. Fees must match docs/03-schema.sql defaults.
export const SEASON = {
  name: 'Season 2',
  start: '2027-01-31T00:00:00+05:30', // first match day (IST)
  startLabel: '31 Jan 2027',
  startDay: 'Sunday',
  format: 'One-day tournament', // all matches on 31 Jan
  teams: '4 teams',
  // Defaults shown on the public pages. The live values are in the admin dashboard → Settings.
  regBy: '5 Jan',
  payBy: '9 Jan', // the day before the draw: only paid players go into it
  selection: 'Sun 10 Jan, 7 PM', // early, so T-shirts can be printed with team logos
  squad: '7–8 players each',
  captainFee: 999, // per team, paid by the captain, non-refundable
  playerFee: 299, // per player, includes T-shirt, non-refundable
};

export const daysToStart = (now = Date.now()) =>
  Math.max(0, Math.ceil((Date.parse(SEASON.start) - now) / 864e5));
