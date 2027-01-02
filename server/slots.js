const { getQuery, allQuery } = require('./db');
const { now } = require('./time');

const OPEN = 9 * 60;
const CLOSE = 18 * 60;
const STEP = 30;
const BLOCKING = "('confirmed', 'completed')"; // cancelled and no-show free the slot

const toMinutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const toTime = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

const isDate = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value);
};

// Loads one day's staff and bookings and returns freeStaff(start, duration, staffId):
//   undefined = not available, null = available with no staff set up, otherwise a staff id
const loadDay = async (businessId, date, ignoreAppointmentId = 0) => {
  const staffIds = (await allQuery('SELECT id FROM staff WHERE business_id = ? ORDER BY id', [businessId])).map((r) => r.id);
  const bookings = (await allQuery(
    `SELECT staff_id, time, duration_minutes FROM appointments
     WHERE business_id = ? AND date = ? AND id != ? AND status IN ${BLOCKING}`,
    [businessId, date, ignoreAppointmentId]
  )).map((b) => ({ staffId: b.staff_id, start: toMinutes(b.time), end: toMinutes(b.time) + b.duration_minutes }));

  return (start, duration, staffId) => {
    const overlapping = bookings.filter((b) => b.start < start + duration && start < b.end);
    if (!staffIds.length) return overlapping.length ? undefined : null;

    const busy = new Set(overlapping.map((b) => b.staffId));
    const free = staffIds.filter((id) => !busy.has(id));
    // Bookings with no current staff member still need someone to do them
    const unassigned = overlapping.filter((b) => !staffIds.includes(b.staffId)).length;
    if (free.length <= unassigned) return undefined;
    if (staffId) return free.includes(staffId) ? staffId : undefined;
    return free[0];
  };
};

// Bookings are open for one year ahead
const lastDate = () => {
  const [year, ...rest] = now().date.split('-');
  return [Number(year) + 1, ...rest].join('-');
};

// Every start time on this date that fits the opening hours, is not in the past and not too far ahead
const possibleStarts = (date, duration) => {
  const current = now();
  if (date < current.date || date > lastDate()) return [];
  const starts = [];
  for (let m = OPEN; m + duration <= CLOSE; m += STEP) {
    if (date > current.date || m > current.minutes) starts.push(m);
  }
  return starts;
};

const availableSlots = async (businessId, date, duration, staffId) => {
  const freeStaff = await loadDay(businessId, date);
  return possibleStarts(date, duration).filter((m) => freeStaff(m, duration, staffId) !== undefined).map(toTime);
};

const getService = (businessId, serviceId) => getQuery(
  'SELECT id, duration_minutes FROM services WHERE id = ? AND business_id = ?',
  [serviceId, businessId]
);

// SQL that is true when nothing overlaps a booking. Used inside the INSERT or UPDATE itself, so
// two people can't pass the check together, even on different servers.
// Named values needed: business, date, id (0 for a new booking), start, end, staff (null = no staff set up)
const minutes = '(CAST(substr(b.time, 1, 2) AS INTEGER) * 60 + CAST(substr(b.time, 4, 2) AS INTEGER))';
const NO_OVERLAP = `NOT EXISTS (
  SELECT 1 FROM appointments b
  WHERE b.business_id = :business AND b.date = :date AND b.id != :id AND b.status IN ${BLOCKING}
    AND ${minutes} < :end AND :start < ${minutes} + b.duration_minutes
    AND (:staff IS NULL OR b.staff_id = :staff))`;

module.exports = { isDate, toMinutes, toTime, loadDay, possibleStarts, availableSlots, getService, NO_OVERLAP };
