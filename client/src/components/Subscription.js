import React, { useCallback, useEffect, useState } from 'react';
import { renderSVG } from 'uqr';
import api from '../api';
import { longDate } from '../dates';
import { Field } from './AuthCard';
import { CONTACT_EMAIL } from '../contact';
import Autopay from './Autopay';

const rupees = (n) => `₹${n.toLocaleString('en-IN')}`;
const button = 'inline-flex min-h-[44px] items-center rounded-lg px-5 font-semibold disabled:opacity-60';
const LABELS = {
  pending: ['Being checked', 'bg-amber-100 text-amber-900'],
  confirmed: ['Confirmed', 'bg-green-100 text-green-900'],
  rejected: ['Not found', 'bg-red-100 text-red-900'],
};

// Opens any UPI app with the amount filled in
const upiLink = (plan, businessId) => `upi://pay?${[
  ['pa', plan.upi.id], ['pn', plan.upi.name], ['am', `${plan.price}.00`], ['cu', 'INR'], ['tn', `QueueMate ${businessId}`],
].map(([key, value]) => `${key}=${encodeURIComponent(value).replace('%40', '@')}`).join('&')}`;

const headline = (plan) => {
  if (plan.admin) return ['Your own account', 'You never need to pay for it.'];
  const until = longDate(plan.paidUntil);
  switch (plan.state) {
    case 'trial': return ['Your free month', `It ends on ${until}. ${plan.autopay?.on ? 'Then your first payment is taken.' : `After that, QueueMate is ${rupees(plan.price)} a month.`}`];
    case 'active': return ['Your plan is active', `It is paid until ${until}.`];
    case 'due': return ['Your plan has ended', plan.canPay ? `It ended on ${until}. Everything still works for now.` : `It ended on ${until}. Everything keeps working until payment opens.`];
    default: return ['Your plan is paused', 'New bookings, tokens, services and staff are paused. Your records are safe, and today\'s queue and your Google Sheet still work.'];
  }
};

function Subscription() {
  const [plan, setPlan] = useState(null);
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const businessId = JSON.parse(localStorage.getItem('queuemate.session') || '{}').businessId;

  const load = useCallback(async () => {
    setError('');
    try {
      setPlan((await api.get('/api/plan?fresh=1')).data);
    } catch {
      setError('No connection. Please try again.');
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  // While the owner approves on Razorpay's page, look every few seconds
  const waiting = !!plan?.autopay?.link;
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setInterval(() => document.visibilityState === 'visible' && load(), 6000);
    return () => clearInterval(timer);
  }, [waiting, load]);

  const change = async (request) => {
    setBusy(true);
    setError('');
    try {
      setPlan((await request()).data);
    } catch (err) {
      setError(err.response?.data?.error || 'No connection. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const send = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      setPlan((await api.post('/api/plan/payments', { reference })).data);
      setReference('');
    } catch (err) {
      setError(err.response?.data?.error || 'No connection. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  if (!plan) {
    return (
      <div className="p-4 lg:p-8">
        {error ? <button type="button" onClick={load} className={`${button} border border-gray-300`}>{error}</button> : <p className="text-gray-600">Loading…</p>}
      </div>
    );
  }

  const [title, text] = headline(plan);
  const latest = plan.payments[0];
  const pending = latest?.status === 'pending';
  const link = plan.upi && upiLink(plan, businessId);

  return (
    <div className="p-4 lg:p-8">
      <h2 className="text-2xl font-bold text-gray-800">Subscription</h2>
      <section className={`mt-5 max-w-2xl rounded-2xl p-5 ${plan.state === 'paused' ? 'bg-red-50 text-red-950' : plan.state === 'due' ? 'bg-amber-50 text-amber-950' : 'bg-indigo-50 text-indigo-950'}`}>
        <h3 className="text-xl font-bold">{title}</h3>
        <p className="mt-1">{text}</p>
      </section>

      {pending && (
        <p role="status" className="mt-5 max-w-2xl rounded-lg bg-amber-50 p-4 text-amber-950">
          We are checking your payment with reference {latest.reference}. This can take up to 3 days, and everything keeps working meanwhile.
        </p>
      )}
      {latest?.status === 'rejected' && !plan.admin && (
        <p role="alert" className="mt-5 max-w-2xl rounded-lg bg-red-50 p-4 text-red-900">Payment {latest.reference}: {latest.note} Please check the number and send it again.</p>
      )}

      {plan.autopay && (
        <>
          {error && <p role="alert" className="mt-5 max-w-2xl rounded-lg bg-red-50 p-3 font-medium text-red-800">{error}</p>}
          <Autopay
            plan={plan}
            busy={busy}
            onStart={() => change(() => api.post('/api/plan/autopay'))}
            onCancel={() => change(() => api.delete('/api/plan/autopay'))}
            onCheck={load}
          />
        </>
      )}

      {!plan.admin && !plan.canPay && <p className="mt-6 text-gray-700">Payment is not open yet. You do not need to do anything now.</p>}

      {!plan.admin && plan.upi && !pending && (
        <section className="mt-8 max-w-2xl">
          <h3 className="text-lg font-semibold text-gray-800">Pay {rupees(plan.price)} for one month</h3>
          <p className="mt-1 text-gray-600">{plan.daysLeft > 0 ? 'The days that you have left are kept. The new month starts after them.' : 'Your new month starts when we confirm the payment.'}</p>
          <ol className="mt-4 list-decimal space-y-5 pl-5 text-gray-800">
            <li>
              Scan this code with any UPI app, or press the button on your phone.
              <div className="mt-3 flex flex-wrap items-center gap-5">
                <div role="img" aria-label={`UPI QR code for ${rupees(plan.price)}`} className="h-44 w-44 flex-shrink-0 rounded-xl border border-gray-200 bg-white p-2 [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: renderSVG(link, { border: 1 }) }} />
                <div className="min-w-0">
                  <p className="text-sm text-gray-600">Pay to</p>
                  <p className="font-semibold">{plan.upi.name}</p>
                  <p className="break-all">{plan.upi.id}</p>
                  <a href={link} className={`${button} mt-3 bg-indigo-600 text-white hover:bg-indigo-700`}>Open UPI app</a>
                </div>
              </div>
            </li>
            <li>
              After paying, copy the 12-digit UPI reference number (UTR) from your payment app and send it here.
              <form onSubmit={send} className="max-w-sm">
                <Field label="UPI reference number" inputMode="numeric" required value={reference} onChange={(e) => setReference(e.target.value)} placeholder="1234 5678 9012" />
                {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 font-medium text-red-800">{error}</p>}
                <button type="submit" disabled={busy} className={`${button} mt-4 bg-indigo-600 text-white hover:bg-indigo-700`}>{busy ? 'Sending…' : 'I have paid'}</button>
              </form>
            </li>
          </ol>
        </section>
      )}

      {plan.payments.length > 0 && (
        <section className="mt-10 max-w-2xl">
          <h3 className="text-lg font-semibold text-gray-800">Your payments</h3>
          <ul className="mt-2 divide-y divide-gray-200">
            {plan.payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span className="text-gray-800">{rupees(p.amount)}, {longDate(p.created_at.slice(0, 10))}<span className="block text-sm text-gray-600">Reference {p.reference}{p.paid_until && `, paid until ${longDate(p.paid_until)}`}{p.status === 'confirmed' && p.note && `. ${p.note}`}</span></span>
                <span className={`rounded-full px-3 py-1 text-sm font-medium ${LABELS[p.status][1]}`}>{LABELS[p.status][0]}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!plan.admin && (
        <p className="mt-10 text-gray-700">Need help with a payment? Write to <a href={`mailto:${CONTACT_EMAIL}`} className="inline-block max-w-full break-words font-semibold text-indigo-700 underline">{CONTACT_EMAIL}</a>.</p>
      )}
    </div>
  );
}

export default Subscription;
