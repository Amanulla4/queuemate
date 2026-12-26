const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
require('dotenv').config();
const { runQuery, getQuery, allQuery, createTables } = require('./db');
const auth = require('./auth');
const slots = require('./slots');
const { now } = require('./time');

const { requireAuth } = auth;

const app = express();
const PORT = process.env.PORT || 5000;

// On Vercel the visitor's address arrives in a header set by its proxy
if (process.env.VERCEL) app.set('trust proxy', 1);

app.use(cors());
app.use(express.json());

// Set up the database once, before the first request is answered. Try again if it failed.
let ready;
const setUp = () => {
  ready = ready || createTables().then(auth.hashOldPasswords).catch((err) => {
    ready = undefined;
    throw err;
  });
  return ready;
};
app.use('/api', async (req, res, next) => {
  await setUp();
  next();
});

// Test database connection
app.get('/api/test-db', async (req, res) => {
  const result = await getQuery('SELECT datetime(\'now\') as now');
  res.json({ message: 'Database connected', time: result.now });
});

// Register a new business
app.post('/api/register', async (req, res) => {
  const { businessName, email, password, phone } = req.body || {};

  if (![businessName, email, password].every((v) => typeof v === 'string' && v.trim())) {
    return res.status(400).json({ error: 'Business name, email, and password are required' });
  }
  if (password.length < 8 || password.length > 200) {
    return res.status(400).json({ error: 'Password must be at least 8 characters' });
  }

  const cleanEmail = email.trim().toLowerCase();
  try {
    const existing = await getQuery('SELECT id FROM businesses WHERE lower(email) = ?', [cleanEmail]);
    if (existing) return res.status(400).json({ error: 'Email already exists' });
    const result = await runQuery(
      'INSERT INTO businesses (business_name, email, password, phone) VALUES (?, ?, ?, ?)',
      [businessName.trim(), cleanEmail, await auth.hashPassword(password), phone || null]
    );
    res.status(201).json({ message: 'Business registered successfully', businessId: result.lastID });
  } catch (err) {
    if (err.message.includes('UNIQUE')) {
      return res.status(400).json({ error: 'Email already exists' });
    }
    throw err;
  }
});

// Login endpoint
app.post('/api/login', async (req, res) => {
  const { email, password } = req.body || {};

  if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }

  const cleanEmail = email.trim().toLowerCase();
  const key = `${req.ip}|${cleanEmail}`;
  if (await auth.loginBlocked(key)) {
    return res.status(429).json({ error: 'Too many attempts. Please try again in 15 minutes.' });
  }

  const business = await getQuery(
    'SELECT id, business_name, password FROM businesses WHERE lower(email) = ?',
    [cleanEmail]
  );
  if (!business || !(await auth.verifyPassword(password, business.password))) {
    await auth.recordFailure(key);
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  await auth.clearFailures(key);
  res.json({
    message: 'Login successful',
    token: await auth.createSession(business.id),
    businessId: business.id,
    businessName: business.business_name
  });
});

app.post('/api/logout', requireAuth, async (req, res) => {
  await auth.endSession(req);
  res.json({ message: 'Logged out' });
});

// ============ SERVICE MANAGEMENT ============

// Get all services for a business
app.get('/api/services/:businessId', requireAuth, async (req, res) => {
  const { businessId } = req.params;

  const services = await allQuery(
    'SELECT * FROM services WHERE business_id = ? ORDER BY created_at DESC',
    [businessId]
  );
  res.json(services);
});

// Add a new service
app.post('/api/services', requireAuth, async (req, res) => {
  const { businessId } = req;
  const { name, duration_minutes, price } = req.body || {};

  if (!name || !(duration_minutes > 0)) {
    return res.status(400).json({ error: 'Name and duration are required' });
  }

  const result = await runQuery(
    'INSERT INTO services (business_id, name, duration_minutes, price) VALUES (?, ?, ?, ?)',
    [businessId, name, duration_minutes, price || null]
  );
  res.status(201).json({ message: 'Service added', serviceId: result.lastID });
});

// Update a service
app.put('/api/services/:serviceId', requireAuth, async (req, res) => {
  const { serviceId } = req.params;
  const { name, duration_minutes, price } = req.body || {};

  if (!name || !(duration_minutes > 0)) {
    return res.status(400).json({ error: 'Name and duration are required' });
  }

  const result = await runQuery(
    'UPDATE services SET name = ?, duration_minutes = ?, price = ? WHERE id = ? AND business_id = ?',
    [name, duration_minutes, price || null, serviceId, req.businessId]
  );
  if (!result.changes) return res.status(404).json({ error: 'Not found' });
  res.json({ message: 'Service updated' });
});

// Delete a service
app.delete('/api/services/:serviceId', requireAuth, async (req, res) => {
  const { serviceId } = req.params;

  // Keep past bookings, just without the link to the deleted record
  await runQuery('UPDATE appointments SET service_id = NULL WHERE service_id = ? AND business_id = ?', [serviceId, req.businessId]);
  const result = await runQuery('DELETE FROM services WHERE id = ? AND business_id = ?', [serviceId, req.businessId]);
  if (!result.changes) return res.status(404).json({ error: 'Not found' });
  res.json({ message: 'Service deleted' });
});

// ============ STAFF MANAGEMENT ============

// Get all staff for a business
app.get('/api/staff/:businessId', requireAuth, async (req, res) => {
  const { businessId } = req.params;

  const staff = await allQuery(
    'SELECT * FROM staff WHERE business_id = ? ORDER BY created_at DESC',
    [businessId]
  );
  res.json(staff);
});

// Add a new staff member
app.post('/api/staff', requireAuth, async (req, res) => {
  const { businessId } = req;
  const { name, role } = req.body || {};

  if (!name) {
    return res.status(400).json({ error: 'Name is required' });
  }

  const result = await runQuery(
    'INSERT INTO staff (business_id, name, role) VALUES (?, ?, ?)',
    [businessId, name, role || null]
  );
  res.status(201).json({ message: 'Staff added', staffId: result.lastID });
});

// Update a staff member
app.put('/api/staff/:staffId', requireAuth, async (req, res) => {
  const { staffId } = req.params;
  const { name, role } = req.body || {};

  if (!name) {
    return res.status(400).json({ error: 'Name is required' });
  }

  const result = await runQuery(
    'UPDATE staff SET name = ?, role = ? WHERE id = ? AND business_id = ?',
    [name, role || null, staffId, req.businessId]
  );
  if (!result.changes) return res.status(404).json({ error: 'Not found' });
  res.json({ message: 'Staff updated' });
});

// Delete a staff member
app.delete('/api/staff/:staffId', requireAuth, async (req, res) => {
  const { staffId } = req.params;

  // Keep past bookings, just without the link to the deleted record
  await runQuery('UPDATE appointments SET staff_id = NULL WHERE staff_id = ? AND business_id = ?', [staffId, req.businessId]);
  const result = await runQuery('DELETE FROM staff WHERE id = ? AND business_id = ?', [staffId, req.businessId]);
  if (!result.changes) return res.status(404).json({ error: 'Not found' });
  res.json({ message: 'Staff deleted' });
});

// ============ CUSTOMER BOOKING ============

// Get business details by ID (for public booking page)
app.get('/api/public/business/:businessId', async (req, res) => {
  const { businessId } = req.params;

  const business = await getQuery(
    'SELECT id, business_name FROM businesses WHERE id = ?',
    [businessId]
  );

  if (!business) {
    return res.status(404).json({ error: 'Business not found' });
  }

  // Get services for this business
  const services = await allQuery(
    'SELECT id, name, duration_minutes, price FROM services WHERE business_id = ?',
    [businessId]
  );

  // Get staff for this business
  const staff = await allQuery(
    'SELECT id, name, role FROM staff WHERE business_id = ?',
    [businessId]
  );

  res.json({
    business: business,
    services: services,
    staff: staff
  });
});

// Create a new appointment (public booking)
app.post('/api/public/appointments', async (req, res) => {
  const { businessId, serviceId, staffId, customerName, customerPhone, date, time } = req.body || {};

  if (!businessId || !serviceId || typeof customerName !== 'string' || !customerName.trim() || !date || !time) {
    return res.status(400).json({ error: 'Missing required fields' });
  }
  if (!slots.isDate(date) || !/^\d{2}:\d{2}(:00)?$/.test(time)) {
    return res.status(400).json({ error: 'Invalid date or time' });
  }

  const service = await slots.getService(businessId, serviceId);
  if (!service) return res.status(400).json({ error: 'This service is not available' });

  const start = slots.toMinutes(time);
  const duration = service.duration_minutes;
  if (!slots.possibleStarts(date, duration).includes(start)) {
    return res.status(400).json({ error: 'This time is not available. Please choose another time.' });
  }

  // If someone else takes the chosen staff member first, look again for another free one
  let booking = null;
  while (!booking) {
    const freeStaff = await slots.loadDay(businessId, date);
    const assigned = freeStaff(start, duration, Number(staffId) || null);
    if (assigned === undefined) break;
    const result = await runQuery(
      `INSERT INTO appointments
         (business_id, service_id, staff_id, customer_name, customer_phone, date, time, duration_minutes, status)
       SELECT :business, :service, :staff, :name, :phone, :date, :time, :duration, 'confirmed'
       WHERE ${slots.NO_OVERLAP}`,
      {
        business: Number(businessId), service: service.id, staff: assigned, name: customerName.trim(),
        phone: customerPhone ? String(customerPhone) : null, date, time: `${slots.toTime(start)}:00`, duration,
        id: 0, start, end: start + duration,
      }
    );
    if (result.changes) booking = { id: result.lastID, staffId: assigned };
  }
  if (!booking) {
    return res.status(409).json({ error: 'This time slot is already booked. Please choose another time.' });
  }

  res.status(201).json({
    message: 'Appointment booked successfully!',
    appointmentId: booking.id,
    bookingDetails: { customerName, date, time, staffId: booking.staffId }
  });
});

// Get available time slots for a service, optionally with one staff member
app.get('/api/public/available-slots/:businessId', async (req, res) => {
  const { businessId } = req.params;
  const { date, serviceId, staffId } = req.query;

  if (!slots.isDate(date)) return res.status(400).json({ error: 'A valid date is required' });
  const service = await slots.getService(businessId, serviceId);
  if (!service) return res.status(400).json({ error: 'This service is not available' });

  res.json({
    availableSlots: await slots.availableSlots(businessId, date, service.duration_minutes, Number(staffId) || null)
  });
});

// ============ DASHBOARD OVERVIEW ============

app.get('/api/overview/:businessId', requireAuth, async (req, res) => {
  const today = now().date;
  res.json(await getQuery(
    `SELECT
       (SELECT COUNT(*) FROM services WHERE business_id = :id) AS services,
       (SELECT COUNT(*) FROM staff WHERE business_id = :id) AS staff,
       (SELECT COUNT(*) FROM appointments
        WHERE business_id = :id AND date = :today AND status IN ('confirmed', 'completed')) AS appointmentsToday,
       (SELECT COUNT(*) FROM queue_tokens
        WHERE business_id = :id AND token_date = :today AND status = 'waiting') AS waitingNow`,
    { id: req.businessId, today }
  ));
});

// ============ APPOINTMENT MANAGEMENT ============

// Get all appointments for a business
app.get('/api/appointments/:businessId', requireAuth, async (req, res) => {
  const { businessId } = req.params;
  const { startDate, endDate } = req.query;

  let query = `
    SELECT a.*, s.name as service_name, s.price, st.name as staff_name
    FROM appointments a
    LEFT JOIN services s ON a.service_id = s.id
    LEFT JOIN staff st ON a.staff_id = st.id
    WHERE a.business_id = ?
  `;
  let params = [businessId];

  if (startDate && endDate) {
    query += ` AND a.date BETWEEN ? AND ?`;
    params.push(startDate, endDate);
  }

  query += ` ORDER BY a.date ASC, a.time ASC`;

  const appointments = await allQuery(query, params);
  res.json(appointments);
});

// Update appointment status
app.put('/api/appointments/:appointmentId/status', requireAuth, async (req, res) => {
  const { appointmentId } = req.params;
  const { status } = req.body || {};

  const validStatuses = ['confirmed', 'completed', 'cancelled', 'no-show'];
  if (!validStatuses.includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }

  const apt = await getQuery('SELECT * FROM appointments WHERE id = ? AND business_id = ?', [appointmentId, req.businessId]);
  if (!apt) return res.status(404).json({ error: 'Not found' });

  // Bringing back a cancelled booking must not clash with one made since
  if (['confirmed', 'completed'].includes(status) && ['cancelled', 'no-show'].includes(apt.status)) {
    const start = slots.toMinutes(apt.time);
    const result = await runQuery(
      `UPDATE appointments SET status = :status WHERE id = :id AND ${slots.NO_OVERLAP}`,
      {
        status, id: apt.id, business: req.businessId, date: apt.date,
        start, end: start + apt.duration_minutes, staff: apt.staff_id,
      }
    );
    if (!result.changes) return res.status(409).json({ error: 'This time has since been booked by someone else' });
  } else {
    await runQuery('UPDATE appointments SET status = ? WHERE id = ?', [status, apt.id]);
  }
  res.json({ message: 'Appointment status updated' });
});

// Get appointment by ID
app.get('/api/appointments/details/:appointmentId', requireAuth, async (req, res) => {
  const { appointmentId } = req.params;

  const appointment = await getQuery(`
    SELECT a.*, s.name as service_name, s.price,
           st.name as staff_name, b.business_name
    FROM appointments a
    LEFT JOIN services s ON a.service_id = s.id
    LEFT JOIN staff st ON a.staff_id = st.id
    LEFT JOIN businesses b ON a.business_id = b.id
    WHERE a.id = ? AND a.business_id = ?
  `, [appointmentId, req.businessId]);

  if (!appointment) {
    return res.status(404).json({ error: 'Appointment not found' });
  }
  res.json(appointment);
});

// ============ QUEUE/TOKEN SYSTEM ============
// Token numbers restart every day, so every lookup is limited to today's tokens.

const MINUTES_PER_CUSTOMER = 10;

const getServing = (businessId, columns = '*') => getQuery(
  `SELECT ${columns} FROM queue_tokens
   WHERE business_id = ? AND token_date = ? AND status = 'serving'
   ORDER BY called_at DESC, id DESC LIMIT 1`,
  [businessId, now().date]
);

// Get current queue for a business
app.get('/api/queue/:businessId', requireAuth, async (req, res) => {
  const { businessId } = req;
  const today = now().date;

  const waiting = await allQuery(
    `SELECT * FROM queue_tokens
     WHERE business_id = ? AND token_date = ? AND status = 'waiting'
     ORDER BY token_number ASC`,
    [businessId, today]
  );
  const completed = await allQuery(
    `SELECT * FROM queue_tokens
     WHERE business_id = ? AND token_date = ? AND status IN ('completed', 'skipped', 'cancelled')
     ORDER BY completed_at DESC, id DESC LIMIT 5`,
    [businessId, today]
  );
  const served = await getQuery(
    `SELECT COUNT(*) as count FROM queue_tokens
     WHERE business_id = ? AND token_date = ? AND status = 'completed'`,
    [businessId, today]
  );

  res.json({
    waiting,
    serving: (await getServing(businessId)) || null,
    completed,
    waitingCount: waiting.length,
    servedToday: served.count
  });
});

// Add a new walk-in customer. The number is picked inside the insert itself,
// so two reception screens can never get the same one.
app.post('/api/queue', requireAuth, async (req, res) => {
  const { customerName } = req.body || {};
  if (typeof customerName !== 'string' || !customerName.trim()) {
    return res.status(400).json({ error: 'Customer name is required' });
  }

  const today = now().date;
  const token = await getQuery(
    `INSERT INTO queue_tokens (business_id, customer_name, token_date, status, token_number)
     SELECT ?, ?, ?, 'waiting', COALESCE(MAX(token_number), 0) + 1
     FROM queue_tokens WHERE business_id = ? AND token_date = ?
     RETURNING id, token_number`,
    [req.businessId, customerName.trim(), today, req.businessId, today]
  );
  res.status(201).json({ message: 'Customer added to queue', tokenId: token.id, tokenNumber: token.token_number });
});

// Call next customer. Whoever is being served is completed in the same step.
app.put('/api/queue/call-next/:businessId', requireAuth, async (req, res) => {
  const { businessId } = req;
  const today = now().date;

  const result = await runQuery(
    `UPDATE queue_tokens SET
       called_at = CASE status WHEN 'waiting' THEN CURRENT_TIMESTAMP ELSE called_at END,
       completed_at = CASE status WHEN 'serving' THEN CURRENT_TIMESTAMP ELSE completed_at END,
       status = CASE status WHEN 'serving' THEN 'completed' ELSE 'serving' END
     WHERE business_id = :business AND token_date = :today
       AND EXISTS (SELECT 1 FROM queue_tokens
                   WHERE business_id = :business AND token_date = :today AND status = 'waiting')
       AND (status = 'serving' OR id = (
         SELECT id FROM queue_tokens
         WHERE business_id = :business AND token_date = :today AND status = 'waiting'
         ORDER BY token_number ASC LIMIT 1))`,
    { business: businessId, today }
  );
  if (!result.changes) return res.status(404).json({ error: 'No customers in queue' });

  res.json({ message: 'Next customer called', customer: await getServing(businessId) });
});

// Move one token to a finished status, if it is still in one of the given statuses
const finishToken = (status, from, message) => async (req, res) => {
  const result = await runQuery(
    `UPDATE queue_tokens SET status = ?, completed_at = CURRENT_TIMESTAMP
     WHERE id = ? AND business_id = ? AND status IN (${from.map(() => '?').join(', ')})`,
    [status, req.params.tokenId, req.businessId, ...from]
  );
  if (!result.changes) return res.status(404).json({ error: 'This token is no longer active' });
  res.json({ message });
};

app.put('/api/queue/complete/:tokenId', requireAuth,
  finishToken('completed', ['serving'], 'Customer marked as completed'));
app.put('/api/queue/skip/:tokenId', requireAuth,
  finishToken('skipped', ['waiting', 'serving'], 'Customer skipped'));
app.delete('/api/queue/:tokenId', requireAuth,
  finishToken('cancelled', ['waiting', 'serving'], 'Customer removed from queue'));

// ============ CUSTOMER QUEUE VIEW ============
// Public pages show token numbers only. Customer names stay private.

app.get('/api/public/queue-position/:businessId/:tokenNumber', async (req, res) => {
  const { businessId, tokenNumber } = req.params;
  const today = now().date;

  const token = await getQuery(
    `SELECT token_number, status FROM queue_tokens
     WHERE business_id = ? AND token_date = ? AND token_number = ?`,
    [businessId, today, tokenNumber]
  );
  if (!token) return res.status(404).json({ error: 'Token not found for today' });

  const position = await getQuery(
    `SELECT COUNT(*) as ahead FROM queue_tokens
     WHERE business_id = ? AND token_date = ? AND status = 'waiting' AND token_number < ?`,
    [businessId, today, token.token_number]
  );
  const serving = await getServing(businessId, 'token_number');

  res.json({
    token,
    positionAhead: position.ahead,
    currentServing: serving || null,
    // Whoever is at the counter still has to finish too
    estimatedWaitMinutes: (position.ahead + (serving ? 1 : 0)) * MINUTES_PER_CUSTOMER,
    status: token.status
  });
});

app.get('/api/public/queue-overview/:businessId', async (req, res) => {
  const { businessId } = req.params;
  const today = now().date;

  const recentActivity = await allQuery(
    `SELECT token_number, status, called_at, completed_at FROM queue_tokens
     WHERE business_id = ? AND token_date = ? AND status IN ('serving', 'completed')
     ORDER BY called_at DESC, id DESC LIMIT 5`,
    [businessId, today]
  );
  const waiting = await getQuery(
    `SELECT COUNT(*) as count FROM queue_tokens
     WHERE business_id = ? AND token_date = ? AND status = 'waiting'`,
    [businessId, today]
  );

  res.json({
    waitingCount: waiting.count,
    currentlyServing: (await getServing(businessId, 'token_number')) || null,
    recentActivity
  });
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// Serve the built website, if there is one, from the same address as the API
const buildDir = path.join(__dirname, '..', 'client', 'build');
if (fs.existsSync(buildDir)) {
  app.use(express.static(buildDir));
  app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(buildDir, 'index.html')));
}

// Express needs all four arguments to treat this as an error handler
app.use((err, req, res, next) => {
  if (err.status && err.status < 500) return res.status(err.status).json({ error: 'Invalid request' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong' });
});

// Vercel imports the app and handles requests itself. Anywhere else, start a normal server.
if (require.main === module) {
  setUp()
    .then(() => app.listen(PORT, () => console.log(`Server running on port ${PORT}`)))
    .catch((err) => {
      console.error('Could not start:', err.message);
      process.exit(1);
    });
}

module.exports = app;
