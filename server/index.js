const express = require('express');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');
require('dotenv').config();
const { runQuery, getQuery, allQuery, createTables } = require('./db');
const auth = require('./auth');
const slots = require('./slots');
const google = require('./google');
const plan = require('./plan');
const autopay = require('./autopay');
const sheets = require('./sheets');
const { now } = require('./time');
const { cleanPhone } = require('./phone');

const { requireAuth } = auth;
const { requirePlan } = plan;

const app = express();
const PORT = process.env.PORT || 5000;

// On Vercel the visitor's address arrives in a header set by its proxy
if (process.env.VERCEL) app.set('trust proxy', 1);

app.disable('x-powered-by');

// The website and the API share one address. Only local development needs another one.
app.use('/api', cors({ origin: process.env.WEBSITE_URL || (process.env.VERCEL ? false : 'http://localhost:3000') }));
app.use('/api', (req, res, next) => {
  res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  next();
});
app.use(express.json({ limit: '10kb' }));

// Trimmed text, or null if it is missing, too long or not text
const text = (value, max) => {
  const clean = typeof value === 'string' ? value.trim() : '';
  return clean && clean.length <= max ? clean : null;
};
const isPhone = (value) => typeof value === 'string' && /^[+\d\s().-]{6,20}$/.test(value.trim());
const busy = (res) => res.status(429).json({ error: 'Too many attempts. Please try again in 15 minutes.' });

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

// Register a new business
app.post('/api/register', async (req, res) => {
  const { businessName, email, password, phone } = req.body || {};

  const name = text(businessName, 80);
  const cleanEmail = text(email, 254)?.toLowerCase();
  if (!name || !cleanEmail || !password) {
    return res.status(400).json({ error: 'Business name, email, and password are required' });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ error: 'This email address is not correct' });
  }
  if (phone && !isPhone(phone)) return res.status(400).json({ error: 'This phone number is not correct' });
  const problem = auth.passwordProblem(password, cleanEmail);
  if (problem) return res.status(400).json({ error: problem });
  if (await auth.tooMany(`register|${req.ip}`, 10)) return busy(res);

  try {
    const existing = await getQuery('SELECT id FROM businesses WHERE lower(email) = ?', [cleanEmail]);
    if (existing) return res.status(400).json({ error: 'Email already exists' });
    const result = await runQuery(
      'INSERT INTO businesses (business_name, email, password, phone, paid_until) VALUES (?, ?, ?, ?, ?)',
      [name, cleanEmail, await auth.hashPassword(password), phone || null, plan.freeUntil()]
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

  const cleanEmail = text(email, 254)?.toLowerCase();
  if (!cleanEmail || typeof password !== 'string' || !password || password.length > 200) {
    return res.status(400).json({ error: 'Email and password are required' });
  }

  // One visitor trying one account, one visitor trying many accounts, many visitors trying one account
  const key = `${req.ip}|${cleanEmail}`;
  const accountKey = `account|${cleanEmail}`;
  if (await auth.tooMany(key, 10) || await auth.tooMany(`login|${req.ip}`, 60) || await auth.tooMany(accountKey, 100)) {
    return busy(res);
  }

  const business = await getQuery(
    'SELECT id, business_name, password FROM businesses WHERE lower(email) = ?',
    [cleanEmail]
  );
  if (!(await auth.checkPassword(password, business?.password))) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  await auth.clearAttempts(key);
  await auth.clearAttempts(accountKey);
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

// Change the password. Every other device is logged out.
app.put('/api/password', requireAuth, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (typeof currentPassword !== 'string' || !currentPassword || currentPassword.length > 200) {
    return res.status(400).json({ error: 'Please enter your current password' });
  }
  const key = `password|${req.businessId}`;
  if (await auth.tooMany(key, 10)) return busy(res);

  const business = await getQuery('SELECT email, password FROM businesses WHERE id = ?', [req.businessId]);
  if (!(await auth.checkPassword(currentPassword, business.password))) {
    return res.status(400).json({ error: 'Your current password is not correct' });
  }
  const problem = auth.passwordProblem(newPassword, business.email.toLowerCase());
  if (problem) return res.status(400).json({ error: problem });

  await runQuery('UPDATE businesses SET password = ? WHERE id = ?', [await auth.hashPassword(newPassword), req.businessId]);
  await auth.clearAttempts(key);
  res.json({ message: 'Password changed', token: await auth.replaceSessions(req.businessId) });
});

app.post('/api/logout-others', requireAuth, async (req, res) => {
  res.json({ message: 'Other devices are logged out', token: await auth.replaceSessions(req.businessId) });
});

// ============ SERVICE MANAGEMENT ============

// The checked values, or null if something is wrong
const readService = ({ name, duration_minutes, price } = {}) => {
  const service = {
    name: text(name, 100),
    minutes: Number(duration_minutes),
    price: price === null || price === undefined || price === '' ? null : Number(price),
  };
  const correct = service.name && Number.isInteger(service.minutes) && service.minutes >= 1 && service.minutes <= 540
    && (service.price === null || (service.price >= 0 && service.price <= 10000000));
  return correct ? service : null;
};
const SERVICE_ERROR = 'Please enter a name, a duration of 1 to 540 minutes and a correct price';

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
app.post('/api/services', requireAuth, requirePlan, async (req, res) => {
  const { businessId } = req;
  const service = readService(req.body);
  if (!service) return res.status(400).json({ error: SERVICE_ERROR });

  const result = await runQuery(
    'INSERT INTO services (business_id, name, duration_minutes, price) VALUES (?, ?, ?, ?)',
    [businessId, service.name, service.minutes, service.price || null]
  );
  res.status(201).json({ message: 'Service added', serviceId: result.lastID });
});

// Update a service
app.put('/api/services/:serviceId', requireAuth, async (req, res) => {
  const { serviceId } = req.params;
  const service = readService(req.body);
  if (!service) return res.status(400).json({ error: SERVICE_ERROR });

  const result = await runQuery(
    'UPDATE services SET name = ?, duration_minutes = ?, price = ? WHERE id = ? AND business_id = ?',
    [service.name, service.minutes, service.price || null, serviceId, req.businessId]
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
app.post('/api/staff', requireAuth, requirePlan, async (req, res) => {
  const { businessId } = req;
  const name = text(req.body?.name, 80);
  const role = req.body?.role ? text(req.body.role, 80) : null;
  if (!name || (req.body.role && !role)) {
    return res.status(400).json({ error: 'Please enter a name and role of up to 80 characters' });
  }

  const result = await runQuery(
    'INSERT INTO staff (business_id, name, role) VALUES (?, ?, ?)',
    [businessId, name, role]
  );
  res.status(201).json({ message: 'Staff added', staffId: result.lastID });
});

// Update a staff member
app.put('/api/staff/:staffId', requireAuth, async (req, res) => {
  const { staffId } = req.params;
  const name = text(req.body?.name, 80);
  const role = req.body?.role ? text(req.body.role, 80) : null;
  if (!name || (req.body.role && !role)) {
    return res.status(400).json({ error: 'Please enter a name and role of up to 80 characters' });
  }

  const result = await runQuery(
    'UPDATE staff SET name = ?, role = ? WHERE id = ? AND business_id = ?',
    [name, role, staffId, req.businessId]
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

const MAX_BOOKINGS_PER_ADDRESS = 20; // every 15 minutes

// Get business details by ID (for public booking page)
app.get('/api/public/business/:businessId', async (req, res) => {
  const { businessId } = req.params;

  const business = await getQuery(
    'SELECT id, business_name, self_tokens FROM businesses WHERE id = ?',
    [businessId]
  );

  if (!business) {
    return res.status(404).json({ error: 'Business not found' });
  }

  // While the plan is paused, customers can look at the queue but not book or take a token
  const paused = await plan.isPaused(business.id);
  if (paused) business.self_tokens = 0;

  // Get services for this business
  const services = paused ? [] : await allQuery(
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

  const name = text(customerName, 80);
  if (!Number.isInteger(Number(businessId)) || !Number.isInteger(Number(serviceId)) || !name || !date || !time) {
    return res.status(400).json({ error: 'Missing required fields' });
  }
  if (customerPhone && !isPhone(customerPhone)) {
    return res.status(400).json({ error: 'Please enter a correct phone number.' });
  }
  if (!slots.isDate(date) || typeof time !== 'string' || !/^\d{2}:\d{2}(:00)?$/.test(time)) {
    return res.status(400).json({ error: 'Invalid date or time' });
  }

  const service = await slots.getService(businessId, serviceId);
  if (!service || await plan.isPaused(Number(businessId))) {
    return res.status(400).json({ error: 'This service is not available' });
  }

  const start = slots.toMinutes(time);
  const duration = service.duration_minutes;
  if (!slots.possibleStarts(date, duration).includes(start)) {
    return res.status(400).json({ error: 'This time is not available. Please choose another time.' });
  }

  // Nobody should be able to fill a whole calendar
  if (await auth.tooMany(`book|${service.id}|${req.ip}`, MAX_BOOKINGS_PER_ADDRESS)) {
    return res.status(429).json({ error: 'Too many bookings were made from here. Please try again in 15 minutes.' });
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
        business: Number(businessId), service: service.id, staff: assigned, name,
        phone: customerPhone ? customerPhone.trim() : null, date, time: `${slots.toTime(start)}:00`, duration,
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
    bookingDetails: { customerName: name, date, time, staffId: booking.staffId }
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

const DEFAULT_MINUTES = 10; // until enough customers have been served
const MAX_WAITING = 200;
const MAX_TOKENS_PER_ADDRESS = 20; // every 15 minutes; a clinic's Wi-Fi shares one address

const getServing = (businessId, columns = '*') => getQuery(
  `SELECT ${columns} FROM queue_tokens
   WHERE business_id = ? AND token_date = ? AND status = 'serving'
   ORDER BY called_at DESC, id DESC LIMIT 1`,
  [businessId, now().date]
);

// How long one customer usually takes here: the middle value of the last 20, so that one
// forgotten "Complete" does not spoil it.
const minutesPerCustomer = async (businessId) => {
  const rows = await allQuery(
    `SELECT (julianday(completed_at) - julianday(called_at)) * 1440 AS minutes FROM queue_tokens
     WHERE business_id = ? AND status = 'completed' AND called_at IS NOT NULL
       AND (julianday(completed_at) - julianday(called_at)) * 1440 BETWEEN 0.5 AND 120
     ORDER BY id DESC LIMIT 20`,
    [businessId]
  );
  if (rows.length < 3) return DEFAULT_MINUTES;
  return rows.map((row) => row.minutes).sort((a, b) => a - b)[Math.floor(rows.length / 2)];
};

// Minutes until someone with this many people ahead is called
const estimateWait = async (businessId, ahead) => {
  const each = await minutesPerCustomer(businessId);
  const serving = await getServing(
    businessId, "token_number, (julianday('now') - julianday(called_at)) * 1440 AS minutes"
  );
  // Whoever is at the counter still has to finish too
  const rest = serving ? Math.max(each - serving.minutes, 1) : 0;
  return Math.ceil(ahead * each + rest);
};

// Adds a token. The number is picked inside the insert itself, so two people can never get the same one.
const addToken = async (businessId, name, phone, keyHash = null) => {
  const today = now().date;
  // Phone numbers are only needed on the day itself
  await runQuery(
    'UPDATE queue_tokens SET customer_phone = NULL WHERE business_id = ? AND token_date < ? AND customer_phone IS NOT NULL',
    [businessId, today]
  );
  return getQuery(
    `INSERT INTO queue_tokens (business_id, customer_name, customer_phone, key_hash, token_date, status, token_number)
     SELECT :business, :name, :phone, :key, :today, 'waiting', COALESCE(MAX(token_number), 0) + 1
     FROM queue_tokens WHERE business_id = :business AND token_date = :today
     RETURNING id, token_number`,
    { business: businessId, name, phone, key: keyHash, today }
  );
};

// Get current queue for a business
app.get('/api/queue/:businessId', requireAuth, async (req, res) => {
  const { businessId } = req;
  const today = now().date;

  const columns = 'id, token_number, customer_name, customer_phone, status, called_at, completed_at, created_at';
  const waiting = await allQuery(
    `SELECT ${columns} FROM queue_tokens
     WHERE business_id = ? AND token_date = ? AND status = 'waiting'
     ORDER BY token_number ASC`,
    [businessId, today]
  );
  const completed = await allQuery(
    `SELECT ${columns} FROM queue_tokens
     WHERE business_id = ? AND token_date = ? AND status IN ('completed', 'skipped', 'cancelled')
     ORDER BY completed_at DESC, id DESC LIMIT 5`,
    [businessId, today]
  );
  const served = await getQuery(
    `SELECT COUNT(*) as count FROM queue_tokens
     WHERE business_id = ? AND token_date = ? AND status = 'completed'`,
    [businessId, today]
  );

  const business = await getQuery('SELECT self_tokens FROM businesses WHERE id = ?', [businessId]);

  res.json({
    waiting,
    serving: (await getServing(businessId, columns)) || null,
    completed,
    waitingCount: waiting.length,
    servedToday: served.count,
    minutesPerCustomer: Math.round(await minutesPerCustomer(businessId)),
    selfTokens: !!business.self_tokens
  });
});

// Add a new walk-in customer
app.post('/api/queue', requireAuth, requirePlan, async (req, res) => {
  const { customerName, customerPhone } = req.body || {};
  const name = text(customerName, 80);
  if (!name) return res.status(400).json({ error: 'Please enter a name of up to 80 characters' });
  const phone = customerPhone ? cleanPhone(customerPhone) : null;
  if (customerPhone && !phone) return res.status(400).json({ error: 'This phone number is not correct' });

  const token = await addToken(req.businessId, name, phone);
  res.status(201).json({ message: 'Customer added to queue', tokenId: token.id, tokenNumber: token.token_number });
});

// Let customers take their own token, or stop it
app.put('/api/queue/settings', requireAuth, async (req, res) => {
  const { selfTokens } = req.body || {};
  if (typeof selfTokens !== 'boolean') return res.status(400).json({ error: 'Invalid request' });
  await runQuery('UPDATE businesses SET self_tokens = ? WHERE id = ?', [selfTokens ? 1 : 0, req.businessId]);
  res.json({ selfTokens });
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

  res.json({ message: 'Next customer called', customer: await getServing(businessId, 'id, token_number, customer_name') });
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

// A customer takes a token. The key lets only this customer leave the queue again.
app.post('/api/public/queue/:businessId', async (req, res) => {
  const { phone } = req.body || {};
  const name = text(req.body?.name, 80);
  const business = await getQuery('SELECT id, self_tokens FROM businesses WHERE id = ?', [req.params.businessId]);
  if (!business) return res.status(404).json({ error: 'Business not found' });
  if (!business.self_tokens || await plan.isPaused(business.id)) return res.status(403).json({ error: 'Please take your token at the counter.' });
  if (!name) return res.status(400).json({ error: 'Please enter your name.' });
  const clean = cleanPhone(phone);
  if (!clean) return res.status(400).json({ error: 'Please enter a correct phone number.' });

  if (await auth.tooMany(`token|${business.id}|${req.ip}`, MAX_TOKENS_PER_ADDRESS)) {
    return res.status(429).json({ error: 'Too many tokens were taken from here. Please ask at the counter.' });
  }
  const open = await getQuery(
    `SELECT COUNT(*) AS waiting, COALESCE(SUM(customer_phone = ?), 0) AS mine FROM queue_tokens
     WHERE business_id = ? AND token_date = ? AND status IN ('waiting', 'serving')`,
    [clean, business.id, now().date]
  );
  if (open.mine) {
    return res.status(409).json({ error: 'This phone number already has a token for today. Please ask at the counter.' });
  }
  if (open.waiting >= MAX_WAITING) {
    return res.status(409).json({ error: 'The queue is full right now. Please ask at the counter.' });
  }

  const key = crypto.randomBytes(16).toString('hex');
  const token = await addToken(business.id, name, clean, auth.hashToken(key));
  res.status(201).json({ tokenNumber: token.token_number, key });
});

// The customer leaves the queue
app.post('/api/public/queue/:businessId/leave', async (req, res) => {
  const { key } = req.body || {};
  if (typeof key !== 'string' || !key) return res.status(400).json({ error: 'Invalid request' });
  const result = await runQuery(
    `UPDATE queue_tokens SET status = 'cancelled', completed_at = CURRENT_TIMESTAMP
     WHERE business_id = ? AND token_date = ? AND key_hash = ? AND status = 'waiting'`,
    [req.params.businessId, now().date, auth.hashToken(key)]
  );
  if (!result.changes) return res.status(404).json({ error: 'This token is no longer waiting.' });
  res.json({ message: 'You left the queue' });
});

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
    estimatedWaitMinutes: await estimateWait(businessId, position.ahead),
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
    estimatedWaitMinutes: await estimateWait(businessId, waiting.count),
    currentlyServing: (await getServing(businessId, 'token_number')) || null,
    recentActivity
  });
});

// ============ SUBSCRIPTION ============

app.get('/api/plan', requireAuth, async (req, res) => {
  if (req.query.fresh) await autopay.refresh(req.businessId);
  res.json(await plan.status(req.businessId));
});

const changeAutopay = (change) => async (req, res) => {
  if (await auth.tooMany(`autopay|${req.businessId}`, 10)) return busy(res);
  try {
    await change(req.businessId);
  } catch (err) {
    if (!(err instanceof autopay.AutopayError)) console.error('Autopay:', err.message);
    return res.status(400).json({
      error: err instanceof autopay.AutopayError ? err.message : 'This did not work at Razorpay. Please try again later.',
    });
  }
  res.json(await plan.status(req.businessId));
};
app.post('/api/plan/autopay', requireAuth, changeAutopay(plan.startAutopay));
app.delete('/api/plan/autopay', requireAuth, changeAutopay(autopay.cancel));

// The owner sends the UPI reference number after paying
app.post('/api/plan/payments', requireAuth, async (req, res) => {
  const reference = typeof req.body?.reference === 'string' ? req.body.reference.replace(/\s/g, '') : '';
  if (!/^\d{12}$/.test(reference)) {
    return res.status(400).json({ error: 'Please enter the 12-digit UPI reference number (UTR) from your payment app.' });
  }
  if (await auth.tooMany(`payment|${req.businessId}`, 10)) return busy(res);
  const problem = await plan.report(req.businessId, reference);
  if (problem) return res.status(409).json({ error: problem });
  res.status(201).json(await plan.status(req.businessId));
});

const requireAdmin = (req, res, next) => (
  plan.isAdmin(req.businessId) ? next() : res.status(403).json({ error: 'Not allowed' })
);

app.get('/api/admin', requireAuth, requireAdmin, async (req, res) => res.json(await plan.overview()));

app.put('/api/admin/upi', requireAuth, requireAdmin, async (req, res) => {
  const id = text(req.body?.id, 100);
  const name = text(req.body?.name, 50);
  if (!id || !/^[\w.-]{2,}@[a-z][a-z0-9]+$/i.test(id) || !name) {
    return res.status(400).json({ error: 'Please enter a correct UPI ID, like name@bank, and the name on the account.' });
  }
  await plan.setUpi(id, name);
  res.json(await plan.overview());
});

app.put('/api/admin/payments/:paymentId', requireAuth, requireAdmin, async (req, res) => {
  const { action } = req.body || {};
  if (!['confirm', 'reject'].includes(action)) return res.status(400).json({ error: 'Invalid request' });
  const done = action === 'confirm'
    ? await plan.confirm(req.params.paymentId)
    : await plan.reject(req.params.paymentId, text(req.body.note, 200) || 'We could not find this payment.');
  if (!done) return res.status(404).json({ error: 'This payment was already handled.' });
  res.json(await plan.overview());
});

// ============ GOOGLE SHEETS ============

const sheetProblem = (err, res) => {
  if (!(err instanceof sheets.SheetError)) throw err;
  res.status(400).json({ error: err.message });
};

app.get('/api/sheet', requireAuth, async (req, res) => res.json(await sheets.status(req.businessId)));

const websiteUrl = (req) => process.env.WEBSITE_URL || `${req.protocol}://${req.get('host')}`;

// "Connect with Google": first the address of Google's page, then the code that Google sends back
app.post('/api/sheet/google', requireAuth, async (req, res) => {
  if (!google.canLogin) return res.status(400).json({ error: 'Google Sheets is not set up yet.' });
  if (await auth.tooMany(`sheet|${req.businessId}`, 30)) return busy(res);
  res.json({ url: await google.consentUrl(req.businessId, `${websiteUrl(req)}/google`) });
});

app.put('/api/sheet/google', requireAuth, async (req, res) => {
  const code = text(req.body?.code, 1000);
  const state = text(req.body?.state, 100);
  if (!google.canLogin || !code || !state) return res.status(400).json({ error: 'Invalid request' });
  if (await auth.tooMany(`sheet|${req.businessId}`, 30)) return busy(res);
  try {
    const permission = await google.finishConsent(req.businessId, code, state, `${websiteUrl(req)}/google`);
    await sheets.connectGoogle(req.businessId, permission);
  } catch (err) {
    return sheetProblem(err, res);
  }
  res.json(await sheets.status(req.businessId));
});

// Connect an existing sheet by its link. It is only kept if it could be saved to.
app.put('/api/sheet', requireAuth, async (req, res) => {
  const sheetId = sheets.sheetIdFrom(req.body?.link);
  if (!sheetId) return res.status(400).json({ error: 'Please paste the full link of your Google Sheet.' });
  if (await auth.tooMany(`sheet|${req.businessId}`, 30)) return busy(res);
  try {
    await sheets.useSheet(req.businessId, sheetId, null);
  } catch (err) {
    return sheetProblem(err, res);
  }
  res.json(await sheets.status(req.businessId));
});

app.post('/api/sheet/save', requireAuth, async (req, res) => {
  const month = req.body?.month;
  if (!sheets.isMonth(month) || month > now().date.slice(0, 7)) return res.status(400).json({ error: 'Please choose a month.' });
  const { url, closedMonth } = await sheets.status(req.businessId);
  if (!url) return res.status(400).json({ error: 'Please connect a Google Sheet first.' });
  if (closedMonth && month <= closedMonth) {
    return res.status(400).json({ error: `${sheets.monthName(month)} is finished. Its customer details are only in your sheet now.` });
  }
  if (await auth.tooMany(`sheet|${req.businessId}`, 30)) return busy(res);
  try {
    await sheets.saveMonths(req.businessId, [month]);
  } catch (err) {
    return sheetProblem(err, res);
  }
  res.json(await sheets.status(req.businessId));
});

app.delete('/api/sheet', requireAuth, async (req, res) => {
  await sheets.disconnect(req.businessId);
  res.json(await sheets.status(req.businessId));
});

// Called every night by the schedule in vercel.json: payments first, then the sheets. Open to anyone,
// because a second call on the same day does nothing and the answer says nothing.
app.get('/api/cron/sheets', async (req, res) => {
  await autopay.nightly();
  await sheets.nightly();
  res.json({ message: 'Done' });
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// Serve the built website, if there is one, from the same address as the API
const buildDir = path.join(__dirname, '..', 'client', 'build');
if (fs.existsSync(buildDir)) {
  // Vercel adds these headers itself. They are kept in one place, for both.
  const { headers } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vercel.json'), 'utf8')).headers[0];
  app.use((req, res, next) => {
    headers.forEach(({ key, value }) => res.set(key, value));
    next();
  });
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
