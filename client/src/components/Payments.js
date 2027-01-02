import React, { useCallback, useEffect, useState } from 'react';
import api from '../api';
import { longDate } from '../dates';
import { Field } from './AuthCard';

const button = 'inline-flex min-h-[44px] items-center rounded-lg px-5 font-semibold disabled:opacity-60';
const STATES = { trial: 'Free month', active: 'Paid', due: 'Payment due', paused: 'Paused' };

// Only for the founder: where the money goes, and which payments arrived
function Payments() {
  const [data, setData] = useState(null);
  const [upi, setUpi] = useState({ id: '', name: '' });
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const show = (next) => {
    setData(next);
    if (next.upi) setUpi(next.upi);
    setEditing(!next.upi);
  };
  const run = useCallback(async (request) => {
    setBusy(true);
    setError('');
    try {
      show((await request()).data);
    } catch (err) {
      setError(err.response?.data?.error || 'No connection. Please try again.');
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => { run(() => api.get('/api/admin')); }, [run]);

  const decide = (payment, action) => {
    const question = action === 'confirm'
      ? `Did ₹${payment.amount} with reference ${payment.reference} arrive in your bank account?`
      : `Tell ${payment.business_name} that this payment was not found?`;
    if (window.confirm(question)) run(() => api.put(`/api/admin/payments/${payment.id}`, { action }));
  };
  const saveUpi = (e) => {
    e.preventDefault();
    run(() => api.put('/api/admin/upi', upi));
  };

  return (
    <div className="p-4 lg:p-8">
      <h2 className="text-2xl font-bold text-gray-800">Payments</h2>
      <p className="mt-1 text-gray-600">Only you see this page.</p>
      {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 font-medium text-red-800">{error}</p>}
      {!data && !error && <p className="mt-6 text-gray-600">Loading…</p>}

      {data && (
        <>
          <section className="mt-6 max-w-2xl">
            <h3 className="text-lg font-semibold text-gray-800">Waiting for you ({data.pending.length})</h3>
            {data.pending.length === 0 && <p className="mt-1 text-gray-600">No payments to check.</p>}
            <ul className="mt-2 space-y-3">
              {data.pending.map((p) => (
                <li key={p.id} className="rounded-xl border border-gray-200 p-4">
                  <p className="break-words font-semibold text-gray-800">{p.business_name}</p>
                  <p className="text-gray-700">₹{p.amount.toLocaleString('en-IN')}, reference <span className="font-mono">{p.reference}</span>, sent {longDate(p.created_at.slice(0, 10))}</p>
                  <p className="break-all text-sm text-gray-600">{[p.email, p.phone].filter(Boolean).join(', ')}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" disabled={busy} onClick={() => decide(p, 'confirm')} className={`${button} bg-green-700 text-white hover:bg-green-800`}>Money received</button>
                    <button type="button" disabled={busy} onClick={() => decide(p, 'reject')} className={`${button} border border-gray-300 text-red-700 hover:bg-red-50`}>Not received</button>
                  </div>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-sm text-gray-600">Look for the reference number in your bank or UPI app first. A number here does not prove that the money arrived.</p>
          </section>

          <section className="mt-10 max-w-2xl border-t border-gray-200 pt-6">
            <h3 className="text-lg font-semibold text-gray-800">Your UPI ID</h3>
            {data.autopay === 'live' && <p className="mt-1 text-gray-600">Autopay is open, so businesses pay with Razorpay and this UPI ID is not shown.</p>}
            {editing ? (
              <form onSubmit={saveUpi} className="max-w-sm">
                {!data.upi && <p className="mt-1 text-gray-600">Businesses can pay as soon as this is saved. Until then, nobody is paused.</p>}
                <Field label="UPI ID" required value={upi.id} onChange={(e) => setUpi({ ...upi, id: e.target.value })} placeholder="name@bank" autoCapitalize="none" />
                <Field label="Name on the account" required maxLength={50} value={upi.name} onChange={(e) => setUpi({ ...upi, name: e.target.value })} />
                <button type="submit" disabled={busy} className={`${button} mt-4 bg-indigo-600 text-white hover:bg-indigo-700`}>Save UPI ID</button>
              </form>
            ) : (
              <p className="mt-1 text-gray-700"><span className="break-all font-semibold">{data.upi.id}</span>, {data.upi.name}{' '}
                <button type="button" onClick={() => setEditing(true)} className="min-h-[44px] px-2 font-semibold text-indigo-700 underline">Change</button>
              </p>
            )}
          </section>

          <section className="mt-10 max-w-2xl border-t border-gray-200 pt-6">
            <h3 className="text-lg font-semibold text-gray-800">All businesses ({data.businesses.length})</h3>
            <ul className="mt-2 divide-y divide-gray-200">
              {data.businesses.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <span className="min-w-0 break-words text-gray-800">{b.name}<span className="block break-all text-sm text-gray-600">{[b.email, b.phone].filter(Boolean).join(', ')}</span></span>
                  <span className="text-sm text-gray-700">{STATES[b.state]}{b.autopay && ', autopay'}, until {longDate(b.paidUntil)}</span>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

export default Payments;
