import React, { useState } from 'react';
import api, { loadSession, saveSession } from '../api';
import { Field } from './AuthCard';

const button = 'mt-5 min-h-[44px] rounded-lg px-5 font-semibold disabled:opacity-60';
const empty = { currentPassword: '', newPassword: '', repeat: '' };

function Account() {
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const change = (e) => setForm({ ...form, [e.target.name]: e.target.value });

  // Both actions end every session and give this device a new one
  const run = async (request, message) => {
    setBusy(true);
    setError('');
    setDone('');
    try {
      const { data } = await request();
      saveSession({ ...loadSession(), token: data.token });
      setForm(empty);
      setDone(message);
    } catch (err) {
      setError(err.response?.data?.error || 'No connection. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const changePassword = (e) => {
    e.preventDefault();
    if (form.newPassword !== form.repeat) {
      setDone('');
      setError('The two new passwords are not the same.');
      return;
    }
    run(
      () => api.put('/api/password', { currentPassword: form.currentPassword, newPassword: form.newPassword }),
      'Your password is changed. All other devices are logged out.'
    );
  };

  return (
    <div className="p-4 lg:p-8">
      <h2 className="text-2xl font-bold text-gray-800">Account security</h2>
      {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 font-medium text-red-800">{error}</p>}
      {done && <p role="status" className="mt-4 rounded-lg bg-green-50 p-3 font-medium text-green-800">{done}</p>}

      <form onSubmit={changePassword} className="mt-6 max-w-md">
        <h3 className="text-lg font-semibold text-gray-800">Change password</h3>
        <Field label="Current password" type="password" name="currentPassword" autoComplete="current-password" required value={form.currentPassword} onChange={change} />
        <Field label="New password" note="at least 8 characters" type="password" name="newPassword" autoComplete="new-password" minLength={8} maxLength={200} required value={form.newPassword} onChange={change} />
        <Field label="New password again" type="password" name="repeat" autoComplete="new-password" required value={form.repeat} onChange={change} />
        <button type="submit" disabled={busy} className={`${button} bg-indigo-600 text-white hover:bg-indigo-700`}>Change password</button>
      </form>

      <section className="mt-10 max-w-md border-t border-gray-200 pt-6">
        <h3 className="text-lg font-semibold text-gray-800">Other devices</h3>
        <p className="mt-1 text-gray-600">Use this if you logged in on a shared computer or lost your phone. This device stays logged in.</p>
        <button
          type="button"
          disabled={busy}
          onClick={() => run(() => api.post('/api/logout-others'), 'All other devices are logged out.')}
          className={`${button} border border-gray-300 text-gray-800 hover:bg-gray-50`}
        >
          Log out other devices
        </button>
      </section>
    </div>
  );
}

export default Account;
