import React, { useState } from 'react';
import api from '../api';
import AuthCard, { Field } from './AuthCard';

function Login({ onLogin, onSwitch }) {
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const change = (e) => setForm({ ...form, [e.target.name]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { token, businessId, businessName } = (await api.post('/api/login', form)).data;
      onLogin({ token, businessId, businessName });
    } catch (err) {
      setError(err.response?.data?.error || 'Login failed. Check your internet and try again.');
      setBusy(false);
    }
  };

  return (
    <AuthCard title="Welcome Back" text="Log in to manage your bookings and queue." button="Login" busy={busy} error={error} onSubmit={submit} onSwitch={onSwitch} switchText="New here?" switchLabel="Create an account">
      <Field label="Email" type="email" name="email" autoComplete="email" required value={form.email} onChange={change} />
      <Field label="Password" type="password" name="password" autoComplete="current-password" required value={form.password} onChange={change} />
    </AuthCard>
  );
}

export default Login;
