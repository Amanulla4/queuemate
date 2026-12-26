const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
require('dotenv').config();
const { runQuery, getQuery, allQuery, createTables } = require('./db');
const auth = require('./auth');

const { requireAuth } = auth;

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

// Test database connection
app.get('/api/test-db', async (req, res) => {
  const result = await getQuery('SELECT datetime("now") as now');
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
  if (auth.loginBlocked(key)) {
    return res.status(429).json({ error: 'Too many attempts. Please try again in 15 minutes.' });
  }

  const business = await getQuery(
    'SELECT id, business_name, password FROM businesses WHERE lower(email) = ?',
    [cleanEmail]
  );
  if (!business || !(await auth.verifyPassword(password, business.password))) {
    auth.recordFailure(key);
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  auth.clearFailures(key);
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
  const { businessId, serviceId, staffId, customerName, customerPhone, date, time } = req.body;

  if (!businessId || !serviceId || !customerName || !date || !time) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  // Check if slot is already booked
  const existingAppointment = await getQuery(
    'SELECT id FROM appointments WHERE business_id = ? AND staff_id = ? AND date = ? AND time = ? AND status != "cancelled"',
    [businessId, staffId || null, date, time]
  );

  if (existingAppointment) {
    return res.status(409).json({ error: 'This time slot is already booked. Please choose another time.' });
  }

  const result = await runQuery(
    `INSERT INTO appointments (business_id, service_id, staff_id, customer_name, customer_phone, date, time, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'confirmed')`,
    [businessId, serviceId, staffId || null, customerName, customerPhone || null, date, time]
  );

  res.status(201).json({
    message: 'Appointment booked successfully!',
    appointmentId: result.lastID,
    bookingDetails: { customerName, date, time }
  });
});

// Get available time slots for a business (simplified for MVP)
app.get('/api/public/available-slots/:businessId', async (req, res) => {
  const { businessId } = req.params;
  const { date } = req.query;

  if (!date) {
    return res.status(400).json({ error: 'Date is required' });
  }

  // Get all booked times for this date
  const bookedAppointments = await allQuery(
    'SELECT time FROM appointments WHERE business_id = ? AND date = ? AND status != "cancelled"',
    [businessId, date]
  );

  const bookedTimes = bookedAppointments.map(a => a.time);

  // Generate available time slots (9 AM to 6 PM, hourly)
  const allTimeSlots = [];
  for (let hour = 9; hour <= 17; hour++) {
    const timeSlot = `${hour.toString().padStart(2, '0')}:00:00`;
    if (!bookedTimes.includes(timeSlot)) {
      allTimeSlots.push(timeSlot.substring(0, 5)); // Format as "HH:MM"
    }
  }

  res.json({ availableSlots: allTimeSlots });
});

// ============ APPOINTMENT MANAGEMENT ============

// Get all appointments for a business
app.get('/api/appointments/:businessId', requireAuth, async (req, res) => {
  const { businessId } = req.params;
  const { startDate, endDate } = req.query;

  let query = `
    SELECT a.*, s.name as service_name, st.name as staff_name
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

  const result = await runQuery(
    'UPDATE appointments SET status = ? WHERE id = ? AND business_id = ?',
    [status, appointmentId, req.businessId]
  );
  if (!result.changes) return res.status(404).json({ error: 'Not found' });
  res.json({ message: 'Appointment status updated' });
});

// Get appointment by ID
app.get('/api/appointments/details/:appointmentId', requireAuth, async (req, res) => {
  const { appointmentId } = req.params;

  const appointment = await getQuery(`
    SELECT a.*, s.name as service_name, s.duration_minutes, s.price,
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

// Get current queue for a business
app.get('/api/queue/:businessId', requireAuth, async (req, res) => {
  const { businessId } = req.params;

  // Get all waiting tokens
  const waitingTokens = await allQuery(
    `SELECT * FROM queue_tokens
     WHERE business_id = ? AND status = 'waiting'
     ORDER BY token_number ASC`,
    [businessId]
  );

  // Get currently serving token
  const servingToken = await getQuery(
    `SELECT * FROM queue_tokens
     WHERE business_id = ? AND status = 'serving'
     ORDER BY created_at DESC LIMIT 1`,
    [businessId]
  );

  // Get last 5 completed tokens
  const completedTokens = await allQuery(
    `SELECT * FROM queue_tokens
     WHERE business_id = ? AND status IN ('completed', 'skipped', 'cancelled')
     ORDER BY completed_at DESC LIMIT 5`,
    [businessId]
  );

  res.json({
    waiting: waitingTokens,
    serving: servingToken,
    completed: completedTokens,
    waitingCount: waitingTokens.length
  });
});

// Generate next token number
app.get('/api/queue/next-token/:businessId', requireAuth, async (req, res) => {
  const { businessId } = req.params;

  // Get the highest token number for today
  const today = new Date().toISOString().split('T')[0];
  const lastToken = await getQuery(
    `SELECT MAX(token_number) as max_token FROM queue_tokens
     WHERE business_id = ? AND date(created_at) = ?`,
    [businessId, today]
  );

  const nextNumber = (lastToken?.max_token || 0) + 1;
  res.json({ nextToken: nextNumber });
});

// Add a new walk-in customer to queue
app.post('/api/queue', requireAuth, async (req, res) => {
  const { businessId } = req;
  const { customerName, tokenNumber } = req.body || {};

  if (!customerName || !tokenNumber) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  const result = await runQuery(
    `INSERT INTO queue_tokens (business_id, customer_name, token_number, status)
     VALUES (?, ?, ?, 'waiting')`,
    [businessId, customerName, tokenNumber]
  );

  res.status(201).json({
    message: 'Customer added to queue',
    tokenId: result.lastID,
    tokenNumber: tokenNumber
  });
});

// Call next customer (update status to serving)
app.put('/api/queue/call-next/:businessId', requireAuth, async (req, res) => {
  const { businessId } = req.params;

  // Get the next waiting customer
  const nextCustomer = await getQuery(
    `SELECT * FROM queue_tokens
     WHERE business_id = ? AND status = 'waiting'
     ORDER BY token_number ASC LIMIT 1`,
    [businessId]
  );

  if (!nextCustomer) {
    return res.status(404).json({ error: 'No customers in queue' });
  }

  // Update to serving status
  const result = await runQuery(
    `UPDATE queue_tokens SET status = 'serving', called_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [nextCustomer.id]
  );
  if (!result.changes) return res.status(404).json({ error: 'Not found' });
  res.json({
    message: 'Next customer called',
    customer: nextCustomer
  });
});

// Complete serving a customer
app.put('/api/queue/complete/:tokenId', requireAuth, async (req, res) => {
  const { tokenId } = req.params;

  const result = await runQuery(
    `UPDATE queue_tokens SET status = 'completed', completed_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [tokenId, req.businessId]
  );
  if (!result.changes) return res.status(404).json({ error: 'Not found' });
  res.json({ message: 'Customer marked as completed' });
});

// Skip a customer
app.put('/api/queue/skip/:tokenId', requireAuth, async (req, res) => {
  const { tokenId } = req.params;

  const result = await runQuery(
    `UPDATE queue_tokens SET status = 'skipped', completed_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [tokenId, req.businessId]
  );
  if (!result.changes) return res.status(404).json({ error: 'Not found' });
  res.json({ message: 'Customer skipped' });
});

// Remove customer from queue (cancel)
app.delete('/api/queue/:tokenId', requireAuth, async (req, res) => {
  const { tokenId } = req.params;

  const result = await runQuery(
    `UPDATE queue_tokens SET status = 'cancelled', completed_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [tokenId, req.businessId]
  );
  if (!result.changes) return res.status(404).json({ error: 'Not found' });
  res.json({ message: 'Customer removed from queue' });
});

// ============ CUSTOMER QUEUE VIEW ============

// Get queue position for a specific token
app.get('/api/public/queue-position/:businessId/:tokenNumber', async (req, res) => {
  const { businessId, tokenNumber } = req.params;

  // Find the token
  const token = await getQuery(
    `SELECT * FROM queue_tokens
     WHERE business_id = ? AND token_number = ?`,
    [businessId, tokenNumber]
  );

  if (!token) {
    return res.status(404).json({ error: 'Token not found' });
  }

  // Count how many waiting customers are ahead
  const position = await getQuery(
    `SELECT COUNT(*) as ahead FROM queue_tokens
     WHERE business_id = ? AND status = 'waiting' AND token_number < ?`,
    [businessId, tokenNumber]
  );

  // Get currently serving token
  const serving = await getQuery(
    `SELECT token_number, customer_name FROM queue_tokens
     WHERE business_id = ? AND status = 'serving'
     ORDER BY called_at DESC LIMIT 1`,
    [businessId]
  );

  // Estimate wait time (assuming 10 minutes per customer)
  const estimatedWaitMinutes = (position?.ahead || 0) * 10;

  res.json({
    token: token,
    positionAhead: position?.ahead || 0,
    currentServing: serving,
    estimatedWaitMinutes: estimatedWaitMinutes,
    status: token.status
  });
});

// Get public queue overview for a business
app.get('/api/public/queue-overview/:businessId', async (req, res) => {
  const { businessId } = req.params;

  // Get last 5 called tokens
  const recent = await allQuery(
    `SELECT token_number, customer_name, status, called_at, completed_at
     FROM queue_tokens
     WHERE business_id = ? AND status IN ('serving', 'completed')
     ORDER BY called_at DESC LIMIT 5`,
    [businessId]
  );

  // Get current waiting count
  const waitingCount = await getQuery(
    `SELECT COUNT(*) as count FROM queue_tokens
     WHERE business_id = ? AND status = 'waiting'`,
    [businessId]
  );

  // Get currently serving
  const serving = await getQuery(
    `SELECT token_number, customer_name FROM queue_tokens
     WHERE business_id = ? AND status = 'serving'
     ORDER BY called_at DESC LIMIT 1`,
    [businessId]
  );

  res.json({
    waitingCount: waitingCount?.count || 0,
    currentlyServing: serving,
    recentActivity: recent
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

createTables()
  .then(auth.hashOldPasswords)
  .then(() => app.listen(PORT, () => console.log(`Server running on port ${PORT}`)))
  .catch((err) => {
    console.error('Could not start:', err.message);
    process.exit(1);
  });
