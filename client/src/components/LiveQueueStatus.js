import React, { useCallback, useEffect, useState } from 'react';
import api from '../api';
import { localDate } from '../dates';
import { Field } from './AuthCard';

const card = 'mt-4 rounded-2xl bg-white p-5 shadow-sm';
const primary = 'mt-5 w-full rounded-xl bg-indigo-600 py-3.5 text-lg font-semibold text-white hover:bg-indigo-700 disabled:opacity-60';

// This customer's token is remembered on their phone for the rest of the day
const storageKey = (businessId) => `queuemate-token-${businessId}`;
const remember = (businessId, token) => {
  try {
    if (token) localStorage.setItem(storageKey(businessId), JSON.stringify({ ...token, day: localDate() }));
    else localStorage.removeItem(storageKey(businessId));
  } catch {
    // Private browsing: the page still works until it is closed
  }
};
const recall = (businessId) => {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(storageKey(businessId)));
  } catch {
    saved = null;
  }
  if (saved?.day !== localDate()) saved = null;
  // The link in a WhatsApp message carries the token number
  const query = new URLSearchParams(window.location.search);
  const number = Number(query.get('token'));
  if (number > 0 && query.get('day') === localDate() && number !== saved?.number) return { number };
  return saved;
};

const minutes = (n) => (n === 1 ? 'about 1 minute' : `about ${n} minutes`);

const describe = ({ status, positionAhead, currentServing, estimatedWaitMinutes }) => {
  switch (status) {
    case 'waiting':
      if (positionAhead > 0) {
        return {
          title: positionAhead === 1 ? '1 person is ahead of you' : `${positionAhead} people are ahead of you`,
          text: `Your wait is ${minutes(estimatedWaitMinutes)}.`,
          color: 'bg-indigo-700',
        };
      }
      return {
        title: 'You are next',
        text: currentServing ? 'Please stay close to the counter.' : 'Please wait to be called.',
        color: 'bg-amber-700',
      };
    case 'serving':
      return { title: 'It is your turn', text: 'Please go to the counter now.', color: 'bg-green-700' };
    case 'completed':
      return { title: 'All done', text: 'Thank you for your visit.', color: 'bg-slate-700' };
    case 'skipped':
      return { title: 'Your token was skipped', text: 'Please speak to the counter.', color: 'bg-red-700' };
    default:
      return { title: 'This token was cancelled', text: 'Take a new token if you still want to wait.', color: 'bg-slate-700' };
  }
};

function LiveQueueStatus({ businessId }) {
  const [business, setBusiness] = useState(null);
  const [missing, setMissing] = useState(false);
  const [overview, setOverview] = useState(null);
  const [mine, setMine] = useState(() => recall(businessId)); // { number, key }
  const [position, setPosition] = useState(null);
  const [offline, setOffline] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [lookup, setLookup] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const number = mine?.number;

  useEffect(() => {
    document.title = 'Your turn | QueueMate';
    api.get(`/api/public/business/${businessId}`)
      .then(({ data }) => {
        setBusiness(data.business);
        document.title = `Your turn at ${data.business.business_name}`;
      })
      .catch((err) => (err.response?.status === 404 ? setMissing(true) : setOffline(true)));
  }, [businessId]);

  const forget = useCallback(() => {
    remember(businessId, null);
    window.history.replaceState(null, '', window.location.pathname);
    setMine(null);
    setPosition(null);
  }, [businessId]);

  useEffect(() => {
    let current = true;
    const refresh = async () => {
      try {
        const [queue, token] = await Promise.all([
          api.get(`/api/public/queue-overview/${businessId}`),
          number ? api.get(`/api/public/queue-position/${businessId}/${number}`) : null,
        ]);
        if (!current) return;
        setOverview(queue.data);
        setPosition(token ? token.data : null);
        setOffline(false);
      } catch (err) {
        if (!current) return;
        if (number && err.response?.status === 404) {
          forget();
          setError(`Token ${number} was not found for today.`);
        } else {
          setOffline(true);
        }
      }
    };
    refresh();
    const timer = setInterval(refresh, 10000);
    // Phones pause timers while the screen is off
    const onVisible = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      current = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [businessId, number, forget]);

  const show = (token) => {
    remember(businessId, token);
    setError('');
    setPosition(null);
    setMine(token);
    window.scrollTo(0, 0);
  };

  const takeToken = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { data } = await api.post(`/api/public/queue/${businessId}`, { name, phone });
      show({ number: data.tokenNumber, key: data.key });
    } catch (err) {
      setError(err.response?.data?.error || 'No connection. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const leave = async () => {
    if (!window.confirm('Leave the queue? You will lose your place.')) return;
    setError('');
    try {
      await api.post(`/api/public/queue/${businessId}/leave`, { key: mine.key });
      forget();
    } catch (err) {
      setError(err.response?.data?.error || 'No connection. Please try again.');
    }
  };

  if (missing) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 text-center">
        <p className="text-lg text-slate-700">This queue page does not exist. Please check the link.</p>
      </div>
    );
  }

  const state = position && describe(position);
  const active = position && ['waiting', 'serving'].includes(position.status);

  return (
    <div className="min-h-screen bg-slate-50 pb-10">
      <header className="bg-indigo-700 px-4 pb-14 pt-8 text-white">
        <div className="mx-auto max-w-lg">
          <h1 className="break-words text-3xl font-bold">{business?.business_name || 'Queue'}</h1>
          <p className="mt-1 text-indigo-100">{number ? 'Your place in the queue' : "Today's queue"}</p>
        </div>
      </header>

      <main className="mx-auto -mt-10 max-w-lg px-4">
        {number && (
          <section aria-live="polite" className={`rounded-2xl p-6 text-white shadow-md ${state?.color || 'bg-slate-700'}`}>
            <p>Your token</p>
            <p className="text-7xl font-bold leading-none tabular-nums">{number}</p>
            <h2 className="mt-5 text-2xl font-bold">{state?.title || 'Checking your place…'}</h2>
            {state && <p className="mt-1 text-lg">{state.text}</p>}
          </section>
        )}

        <section className={`grid grid-cols-2 gap-4 rounded-2xl bg-white p-5 shadow-sm ${number ? 'mt-4' : ''}`}>
          <div>
            <p className="text-slate-600">Now serving</p>
            <p className="text-3xl font-bold tabular-nums text-slate-900">{overview?.currentlyServing?.token_number ?? '–'}</p>
          </div>
          <div>
            <p className="text-slate-600">People waiting</p>
            <p className="text-3xl font-bold tabular-nums text-slate-900">{overview?.waitingCount ?? '–'}</p>
          </div>
          {!number && overview && (
            <p className="col-span-2 border-t border-slate-200 pt-4 text-slate-700">
              {overview.estimatedWaitMinutes ? `If you join now, your wait is ${minutes(overview.estimatedWaitMinutes)}.` : 'There is no wait right now.'}
            </p>
          )}
        </section>

        {offline && <p role="status" className="mt-4 rounded-xl bg-amber-50 p-3 font-medium text-amber-900">No connection. We will keep trying.</p>}
        {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 font-medium text-red-800">{error}</p>}

        {number ? (
          <div className="mt-4 text-center">
            {active && <p className="text-slate-600">This page updates by itself. Your phone remembers your token today.</p>}
            {mine.key && position?.status === 'waiting' ? (
              <button type="button" onClick={leave} className="mt-2 min-h-[44px] px-3 font-semibold text-red-700 underline">Leave the queue</button>
            ) : !(mine.key && active) && (
              <button type="button" onClick={forget} className="mt-2 min-h-[44px] px-3 font-semibold text-indigo-700 underline">
                {active ? 'This is not my token' : 'Back to the queue'}
              </button>
            )}
          </div>
        ) : (
          <>
            {business && (business.self_tokens ? (
              <form onSubmit={takeToken} className={card}>
                <h2 className="text-xl font-bold text-slate-900">Take a token</h2>
                <Field label="Your name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} required />
                <Field label="WhatsApp number" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" placeholder="98765 43210" required />
                <p className="mt-2 text-sm text-slate-600">Only {business.business_name} sees your number, to message you about your turn. <a href="/privacy" className="underline">Privacy</a></p>
                <button type="submit" disabled={busy} className={primary}>{busy ? 'Please wait…' : 'Take my token'}</button>
              </form>
            ) : (
              <p className={`${card} text-slate-700`}>Please take your token at the counter. Then enter its number here to follow your place.</p>
            ))}
            <form onSubmit={(e) => { e.preventDefault(); show({ number: Number(lookup) }); }} className={card}>
              <h2 className="text-lg font-bold text-slate-900">Already have a token?</h2>
              <Field label="Token number" type="number" inputMode="numeric" min="1" value={lookup} onChange={(e) => setLookup(e.target.value)} required />
              <button type="submit" className="mt-4 min-h-[48px] w-full rounded-xl border-2 border-indigo-600 font-semibold text-indigo-700 hover:bg-indigo-50">Show my place</button>
            </form>
          </>
        )}
      </main>
    </div>
  );
}

export default LiveQueueStatus;
