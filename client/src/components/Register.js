import React, { useState } from 'react';
import api from '../api';
import AuthCard, { Field } from './AuthCard';

function Register({ onLogin, onSwitch }) {
  const [form, setForm] = useState({ businessName: '', email: '', password: '', phone: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const change = (e) => setForm({ ...form, [e.target.name]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post('/api/register', form);
    } catch (err) {
      setError(err.response?.data?.error || 'The account was not created. Check your internet and try again.');
      setBusy(false);
      return;
    }
    try {
      const { token, businessId, businessName } = (await api.post('/api/login', { email: form.email, password: form.password })).data;
      onLogin({ token, businessId, businessName });
    } catch {
      onSwitch(); // The account exists, so let them log in by hand
    }
  };

  return (
    <AuthCard title="Create your account" text="The first month is free, then ₹1,499 a month. You do not need a card." button="Create account" busy={busy} error={error} onSubmit={submit} onSwitch={onSwitch} switchText="Already have an account?" switchLabel="Log in">
      <Field label="Business name" type="text" name="businessName" autoComplete="organization" required maxLength={80} value={form.businessName} onChange={change} />
      <Field label="Email" type="email" name="email" autoComplete="email" required value={form.email} onChange={change} />
      <Field label="Password" note="at least 8 characters" type="password" name="password" autoComplete="new-password" minLength={8} required value={form.password} onChange={change} />
      <Field label="Phone" note="optional" type="tel" name="phone" autoComplete="tel" value={form.phone} onChange={change} />
    </AuthCard>
  );
}

export default Register;
