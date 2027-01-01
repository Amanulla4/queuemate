import { whatsappLink } from './whatsapp';

const customer = { customer_name: 'Asha & Ravi', customer_phone: '919876543210', token_number: 7 };
const context = { businessName: 'City Clinic', businessId: 3 };
const text = (more) => decodeURIComponent(whatsappLink(customer, { ...context, ...more }).split('?text=')[1]);

test('the message fits the place in the queue', () => {
  expect(whatsappLink(customer, { ...context, ahead: 0 })).toMatch(/^https:\/\/wa\.me\/919876543210\?text=Hello%20Asha%20%26%20Ravi/);
  expect(text({ ahead: 0 })).toContain('your turn is next (token 7)');
  expect(text({ ahead: 1 })).toContain('1 person is ahead of you');
  expect(text({ ahead: 4 })).toContain('/queue/3?token=7&day=');
  expect(text({ serving: true })).toContain('it is your turn now');
});
