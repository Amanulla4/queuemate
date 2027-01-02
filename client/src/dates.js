// YYYY-MM-DD in the viewer's own timezone (toISOString would use UTC)
export const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// "2027-01-04" → "Mon, 4 Jan"
export const longDate = (date) =>
  new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

// "14:30" → "2:30 PM"
export const clock = (time) => {
  const hour = Number(time.slice(0, 2));
  return `${hour % 12 || 12}:${time.slice(3, 5)} ${hour < 12 ? 'AM' : 'PM'}`;
};

// Bookings are open for one year ahead
export const lastDay = () => {
  const d = new Date();
  d.setFullYear(d.getFullYear() + 1, d.getMonth(), d.getDate() - 1);
  return localDate(d);
};
