// Digits with the country code, as WhatsApp links need them, or null if it can't be a phone number.
// Numbers without a country code are Indian.
const cleanPhone = (value) => {
  if (typeof value !== 'string' || !/^[+\d\s().-]+$/.test(value.trim())) return null;
  const digits = value.replace(/\D/g, '');
  if (value.trim().startsWith('+') && !digits.startsWith('91')) return /^\d{8,15}$/.test(digits) ? digits : null;
  const local = digits.replace(/^(0|91)(?=\d{10}$)/, '');
  return /^[6-9]\d{9}$/.test(local) ? `91${local}` : null;
};

module.exports = { cleanPhone };
