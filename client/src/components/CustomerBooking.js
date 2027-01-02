import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarDaysIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline';
import api from '../api';
import { localDate, lastDay, longDate, clock } from '../dates';

const STEPS = ['Service', 'Time', 'Details'];
const EMPTY = { serviceId: null, staffId: null, date: '', time: '', name: '', phone: '' };

const PARTS = [
  { name: 'Morning', has: (slot) => slot < '12:00' },
  { name: 'Afternoon', has: (slot) => slot >= '12:00' && slot < '17:00' },
  { name: 'Evening', has: (slot) => slot >= '17:00' },
];

// Today and the next 13 days
const nextDays = () => Array.from({ length: 14 }, (_, i) => {
  const day = new Date();
  day.setDate(day.getDate() + i);
  return {
    date: localDate(day),
    name: i === 0 ? 'Today' : day.toLocaleDateString('en-IN', { weekday: 'short' }),
    number: day.getDate(),
    month: day.toLocaleDateString('en-IN', { month: 'short' }),
  };
});

const rupees = (amount) => `₹${Number(amount).toLocaleString('en-IN')}`;

const choice = (selected) => `rounded-xl border-2 font-semibold transition-colors ${
  selected ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-200 bg-white text-slate-800 hover:border-indigo-400'
}`;
const field = 'mt-1.5 w-full rounded-xl border-2 border-slate-200 bg-white px-4 py-3 text-base text-slate-900 focus:border-indigo-600 focus:outline-none';
const primary = 'w-full rounded-xl bg-indigo-600 px-6 py-4 text-lg font-semibold text-white transition-colors hover:bg-indigo-700 disabled:opacity-60';

function CustomerBooking({ businessId }) {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [step, setStep] = useState(1); // 1: service, 2: date and time, 3: details, 4: booked
  const [form, setForm] = useState(EMPTY);
  const [slots, setSlots] = useState(null); // null while loading
  const [slotsFailed, setSlotsFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const latest = useRef(0);
  const heading = useRef(null);

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const response = await api.get(`/api/public/business/${businessId}`);
      setData(response.data);
    } catch (err) {
      setLoadError(err.response?.status === 404 ? 'missing' : 'failed');
    }
  }, [businessId]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (data) document.title = `Book at ${data.business.business_name}`;
  }, [data]);

  // A new step starts at the top, also for screen readers
  const goTo = (next) => {
    setStep(next);
    setTimeout(() => {
      window.scrollTo(0, 0);
      heading.current?.focus({ preventScroll: true });
    });
  };

  const change = (values) => setForm((current) => ({ ...current, ...values }));

  const loadSlots = async (next) => {
    const request = ++latest.current;
    setSlots(null);
    setSlotsFailed(false);
    try {
      const response = await api.get(`/api/public/available-slots/${businessId}`, {
        params: { date: next.date, serviceId: next.serviceId, staffId: next.staffId || undefined },
      });
      // Ignore the answer for a date the customer has already left
      if (request === latest.current) setSlots(response.data.availableSlots);
    } catch {
      if (request !== latest.current) return;
      setSlots([]);
      setSlotsFailed(true);
    }
  };

  const pick = (values) => {
    const next = { ...form, ...values, time: '' };
    setForm(next);
    if (next.date) loadSlots(next);
  };

  const pickService = (serviceId) => {
    setError('');
    pick({ serviceId, staffId: null, date: form.date || localDate() });
    goTo(2);
  };

  const submit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const response = await api.post('/api/public/appointments', {
        businessId: Number(businessId),
        serviceId: form.serviceId,
        staffId: form.staffId,
        customerName: form.name.trim(),
        customerPhone: form.phone.trim(),
        date: form.date,
        time: form.time,
      });
      change({ staffId: response.data.bookingDetails.staffId || null });
      goTo(4);
    } catch (err) {
      setError(err.response?.data?.error || 'The booking did not go through. Check your internet and try again.');
      if (err.response) {
        // Someone was faster: show the times that are still free
        pick({});
        goTo(2);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const again = () => {
    setForm({ ...EMPTY, name: form.name, phone: form.phone });
    setError('');
    goTo(1);
  };

  if (!data) {
    return (
      <Page>
        {loadError ? (
          <div className="py-16 text-center">
            <h1 className="text-2xl font-bold text-slate-900">
              {loadError === 'missing' ? 'This booking page does not exist' : 'The page could not be loaded'}
            </h1>
            <p className="mt-2 text-slate-600">
              {loadError === 'missing' ? 'Check the link, or ask the business for a new one.' : 'Check your internet connection.'}
            </p>
            {loadError === 'failed' && <button type="button" onClick={load} className={`${primary} mt-6`}>Try again</button>}
          </div>
        ) : (
          <div role="status" className="animate-pulse py-10">
            <span className="sr-only">Loading</span>
            <div className="h-8 w-2/3 rounded-lg bg-slate-200" />
            {[1, 2, 3].map((n) => <div key={n} className="mt-5 h-20 rounded-2xl bg-slate-200" />)}
          </div>
        )}
      </Page>
    );
  }

  const { business, services, staff } = data;
  const service = services.find((item) => item.id === form.serviceId);
  const person = staff.find((item) => item.id === form.staffId);
  const summary = service && [
    ['Service', service.name],
    form.date && ['Date', longDate(form.date)],
    form.time && ['Time', clock(form.time)],
    staff.length > 0 && ['With', person ? person.name : 'Anyone available'],
    service.price > 0 && ['Price', rupees(service.price)],
  ].filter(Boolean);

  return (
    <Page name={business.business_name}>
      {step < 4 && (
        <ol className="mb-8 grid grid-cols-3 gap-2" aria-label="Steps">
          {STEPS.map((name, i) => (
            <li key={name} aria-current={step === i + 1 ? 'step' : undefined}>
              <div className={`h-1.5 rounded-full ${step > i ? 'bg-indigo-600' : 'bg-slate-200'}`} />
              <span className={`mt-2 block text-sm ${step === i + 1 ? 'font-semibold text-slate-900' : 'text-slate-500'}`}>{name}</span>
            </li>
          ))}
        </ol>
      )}

      {(step === 2 || step === 3) && (
        <button type="button" onClick={() => { setError(''); goTo(step - 1); }} className="-ml-2 mb-2 inline-flex min-h-[44px] items-center gap-1 px-2 font-medium text-indigo-700">
          <ChevronLeftIcon className="h-5 w-5" /> Back
        </button>
      )}

      {step === 1 && (
        <>
          <Title innerRef={heading}>What do you need?</Title>
          {services.length === 0 && <p className="mt-4 text-slate-600">Online booking is not open right now. Please contact {business.business_name} directly.</p>}
          <ul className="mt-5 space-y-3">
            {services.map((item) => (
              <li key={item.id}>
                <button type="button" onClick={() => pickService(item.id)} className="flex w-full items-center gap-4 rounded-2xl border-2 border-slate-200 bg-white p-5 text-left transition-colors hover:border-indigo-500">
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-lg font-semibold text-slate-900">{item.name}</span>
                    <span className="mt-0.5 block text-slate-600">{item.duration_minutes} min</span>
                  </span>
                  {item.price > 0 && <span className="text-lg font-semibold text-slate-900">{rupees(item.price)}</span>}
                  <ChevronRightIcon className="h-5 w-5 flex-shrink-0 text-slate-400" />
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-8 text-slate-600">
            Already there with a token? <a href={`/queue/${businessId}`} className="font-semibold text-indigo-700 underline">Check your turn</a>
          </p>
        </>
      )}

      {step === 2 && (
        <>
          <Title innerRef={heading}>When do you want to come?</Title>
          {error && <Alert>{error}</Alert>}

          {staff.length > 0 && (
            <label className="mt-5 block font-semibold text-slate-900">
              Who do you want to see?
              <select value={form.staffId || ''} onChange={(e) => pick({ staffId: Number(e.target.value) || null })} className={field}>
                <option value="">Anyone available</option>
                {staff.map((item) => <option key={item.id} value={item.id}>{item.name}{item.role ? `, ${item.role}` : ''}</option>)}
              </select>
            </label>
          )}

          <h2 className="mt-6 font-semibold text-slate-900">Date</h2>
          <div className="-mx-5 mt-2 flex gap-2 overflow-x-auto px-5 pb-2 sm:mx-0 sm:px-0">
            {nextDays().map((day) => (
              <button key={day.date} type="button" aria-pressed={form.date === day.date} aria-label={longDate(day.date)} onClick={() => pick({ date: day.date })} className={`w-[4.5rem] flex-shrink-0 py-2.5 text-center ${choice(form.date === day.date)}`}>
                <span className="block text-sm font-medium">{day.name}</span>
                <span className="block text-xl leading-tight">{day.number}</span>
                <span className="block text-sm font-medium">{day.month}</span>
              </button>
            ))}
          </div>
          <label className="mt-2 flex items-center gap-3 text-slate-600">
            <CalendarDaysIcon className="h-5 w-5 flex-shrink-0" /> Another date
            <input type="date" value={form.date} min={localDate()} max={lastDay()} onChange={(e) => e.target.value && pick({ date: e.target.value })} className="min-h-[44px] min-w-0 rounded-lg border-2 border-slate-200 bg-white px-3 text-slate-900" />
          </label>

          <h2 className="mt-6 font-semibold text-slate-900">Time on {longDate(form.date)}</h2>
          <div aria-live="polite">
            {slots === null && <p className="mt-3 text-slate-600">Looking for free times…</p>}
            {slotsFailed && (
              <p className="mt-3 text-slate-600">
                The times could not be loaded.{' '}
                <button type="button" onClick={() => loadSlots(form)} className="font-semibold text-indigo-700 underline">Try again</button>
              </p>
            )}
            {slots?.length === 0 && !slotsFailed && (
              <p className="mt-3 rounded-xl bg-slate-100 p-4 text-slate-700">
                No free time on this day{person ? ` with ${person.name}` : ''}. Please choose another date.
              </p>
            )}
          </div>
          {slots && PARTS.map((part) => {
            const times = slots.filter(part.has);
            return times.length > 0 && (
              <div key={part.name} className="mt-4">
                <h3 className="text-sm text-slate-600">{part.name}</h3>
                <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4">
                  {times.map((slot) => (
                    <button key={slot} type="button" onClick={() => { change({ time: slot }); setError(''); goTo(3); }} className={`py-3 ${choice(form.time === slot)}`}>
                      {clock(slot)}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </>
      )}

      {step === 3 && (
        <form onSubmit={submit}>
          <Title innerRef={heading}>Your details</Title>
          <Summary rows={summary} />
          <label className="mt-6 block font-semibold text-slate-900">
            Full name
            <input type="text" autoComplete="name" required maxLength={80} value={form.name} onChange={(e) => change({ name: e.target.value })} className={field} />
          </label>
          <label className="mt-5 block font-semibold text-slate-900">
            Phone number <span className="font-normal text-slate-600">(optional)</span>
            <input type="tel" autoComplete="tel" maxLength={20} value={form.phone} onChange={(e) => change({ phone: e.target.value })} className={field} />
            <span className="mt-1.5 block text-sm font-normal text-slate-600">So {business.business_name} can reach you if something changes.</span>
          </label>
          {error && <Alert>{error}</Alert>}
          <button type="submit" disabled={submitting} className={`${primary} mt-7`}>{submitting ? 'Booking…' : 'Confirm booking'}</button>
        </form>
      )}

      {step === 4 && (
        <div className="pt-4">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-600">
            <CheckIcon className="h-9 w-9 text-white" strokeWidth={2.5} />
          </div>
          <div className="mt-5"><Title innerRef={heading}>You are booked, {form.name.trim()}</Title></div>
          <p className="mt-2 text-slate-600">Take a screenshot so you have the details with you.</p>
          <Summary rows={[['Place', business.business_name], ...summary]} />
          <button type="button" onClick={again} className="mt-7 w-full rounded-xl border-2 border-slate-300 bg-white px-6 py-3.5 text-lg font-semibold text-slate-800 hover:border-indigo-500">Book another appointment</button>
        </div>
      )}
    </Page>
  );
}

function Page({ name, children }) {
  return (
    <div className="min-h-screen bg-slate-50">
      {name && (
        <header className="bg-indigo-700 text-white">
          <div className="mx-auto flex max-w-xl items-center gap-4 px-5 py-5">
            <span aria-hidden="true" className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-xl bg-white text-xl font-bold text-indigo-700">
              {name.trim().charAt(0).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="break-words text-xl font-bold leading-tight">{name}</p>
              <p className="text-indigo-100">Book an appointment</p>
            </div>
          </div>
        </header>
      )}
      <main className="mx-auto max-w-xl px-5 pb-12 pt-6">{children}</main>
      <footer className="pb-8 text-center text-sm text-slate-500">Powered by QueueMate</footer>
    </div>
  );
}

function Title({ innerRef, children }) {
  return <h1 ref={innerRef} tabIndex={-1} className="break-words text-2xl font-bold text-slate-900 focus:outline-none">{children}</h1>;
}

function Summary({ rows }) {
  return (
    <dl className="mt-5 divide-y divide-slate-200 rounded-2xl border-2 border-slate-200 bg-white px-5">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-6 py-3">
          <dt className="text-slate-600">{label}</dt>
          <dd className="min-w-0 break-words text-right font-semibold text-slate-900">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Alert({ children }) {
  return <p role="alert" className="mt-5 rounded-xl bg-red-50 p-4 font-medium text-red-800">{children}</p>;
}

export default CustomerBooking;
