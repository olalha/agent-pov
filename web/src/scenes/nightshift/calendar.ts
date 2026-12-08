// The rented room's wall calendar (pure, tested): the page for the room's date, as the laptop's clock shows it (the
// room's clock, passed to the scene each frame): the month written in its red band, the month's days laid out in weeks
// (Monday first) and today marked in red. The page turns when the date does.
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

export interface CalendarPage {
  /** The month, as printed on the page. */
  month: string;
  /** Empty days before the 1st in its first week (Monday first), the month's days, and today. */
  lead: number; days: number; today: number;
}
export function calendarPage(d: Date): CalendarPage {
  const y = d.getFullYear(), m = d.getMonth();
  return { month: MONTHS[m]!, lead: (new Date(y, m, 1).getDay() + 6) % 7, days: new Date(y, m + 1, 0).getDate(), today: d.getDate() };
}
/** One number per day: a new page is drawn when it changes. */
export const pageKey = (d: Date): number => d.getFullYear() * 400 + d.getMonth() * 32 + d.getDate();

/** The page on its 32 × 44 canvas: a red band with the month, a grid of days, today in red. */
export function drawCalendar(g: CanvasRenderingContext2D, p: CalendarPage): void {
  g.fillStyle = '#e8e2d2'; g.fillRect(0, 0, 32, 44); g.fillStyle = '#a8302a'; g.fillRect(0, 0, 32, 9);
  g.fillStyle = '#fff'; g.font = 'bold 7px monospace'; g.fillText(p.month, 9, 7);
  for (let day = 1; day <= p.days; day++) {
    const i = p.lead + day - 1, x = 3 + (i % 7) * 4, y = 13 + Math.floor(i / 7) * 5;
    if (day === p.today) { g.fillStyle = '#a8302a'; g.fillRect(x - 1, y - 1, 4, 4); }
    else { g.fillStyle = '#6a6458'; g.fillRect(x, y, 2, 2); }
  }
}
