import React, { useCallback, useEffect, useState } from 'react';
import api from '../api';
import { localDate } from '../dates';
import { Field } from './AuthCard';

const button = 'inline-flex min-h-[44px] items-center rounded-lg px-5 font-semibold disabled:opacity-60';
const primary = `${button} bg-indigo-600 text-white hover:bg-indigo-700`;
const secondary = `${button} border border-gray-300 text-gray-800 hover:bg-gray-50`;

const savedTime = (value) => new Date(`${value.replace(' ', 'T')}Z`)
  .toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

function GoogleSheet() {
  const [sheet, setSheet] = useState(null);
  const [link, setLink] = useState('');
  const [month, setMonth] = useState(() => localDate().slice(0, 7));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      setSheet((await api.get('/api/sheet')).data);
    } catch {
      setError('No connection. Please try again.');
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const run = async (request, message) => {
    setBusy(true);
    setError('');
    setDone('');
    try {
      setSheet((await request()).data);
      setDone(message);
    } catch (err) {
      setError(err.response?.data?.error || 'No connection. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const connectGoogle = async () => {
    setBusy(true);
    setError('');
    try {
      window.location.assign((await api.post('/api/sheet/google')).data.url);
    } catch (err) {
      setError(err.response?.data?.error || 'No connection. Please try again.');
      setBusy(false);
    }
  };
  const connect = (e) => {
    e.preventDefault();
    run(() => api.put('/api/sheet', { link }), 'Your sheet is connected and this month is saved.');
  };
  const save = (e) => {
    e.preventDefault();
    run(() => api.post('/api/sheet/save', { month }), 'Saved to your sheet.');
  };
  const disconnect = () => {
    if (!window.confirm('Stop saving to this sheet? The data already in it stays. Without a sheet, QueueMate deletes customer names and phone numbers 30 days after each month ends.')) return;
    setLink('');
    run(() => api.delete('/api/sheet'), 'The sheet is disconnected.');
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(sheet.email);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Copy this email:', sheet.email);
    }
  };

  return (
    <div className="p-4 lg:p-8">
      <h2 className="text-2xl font-bold text-gray-800">Google Sheet</h2>
      <p className="mt-1 max-w-2xl text-gray-600">Save your walk-ins and bookings to your own Google Sheet, with one tab for every month and one with monthly totals. Only you and the people you share the sheet with can open it.</p>
      {error && <p role="alert" className="mt-4 break-words rounded-lg bg-red-50 p-3 font-medium text-red-800">{error}</p>}
      {done && <p role="status" className="mt-4 rounded-lg bg-green-50 p-3 font-medium text-green-800">{done}</p>}

      {!sheet && (error
        ? <button type="button" onClick={load} className={`${secondary} mt-4`}>Try again</button>
        : <p className="mt-6 text-gray-600">Loading…</p>)}

      {sheet && !sheet.canLogin && !sheet.email && !sheet.url && (
        <p className="mt-6 max-w-2xl rounded-lg bg-amber-50 p-4 text-amber-900">Google Sheets is not switched on in QueueMate yet. It is coming soon.</p>
      )}

      {sheet?.canLogin && !sheet.withGoogle && (
        <section className="mt-6 max-w-2xl">
          {sheet.url && <h3 className="text-lg font-semibold text-gray-800">Move the sheet to your own Google Drive</h3>}
          <p className="mt-1 text-gray-700">Choose your Google account and press Allow. QueueMate then makes the sheet in your Google Drive. It can only open the file it makes, nothing else in your Drive.</p>
          <button type="button" disabled={busy} onClick={connectGoogle} className={`${primary} mt-4`}>{busy ? 'Please wait…' : 'Connect with Google'}</button>
        </section>
      )}

      {sheet && !sheet.canLogin && sheet.email && !sheet.url && (
        <form onSubmit={connect} className="mt-6 max-w-2xl">
          <ol className="list-decimal space-y-4 pl-5 text-gray-800">
            <li><a href="https://sheets.new" target="_blank" rel="noreferrer" className="font-semibold text-indigo-700 underline">Make a new Google Sheet</a> and give it a name.</li>
            <li>
              In the sheet, press <strong>Share</strong>, add this email and choose <strong>Editor</strong>:
              <span className="mt-2 flex flex-wrap items-center gap-2">
                <code className="break-all rounded-lg bg-gray-100 px-3 py-2 text-sm">{sheet.email}</code>
                <button type="button" onClick={copy} className={secondary}>{copied ? 'Copied' : 'Copy email'}</button>
              </span>
            </li>
            <li>Copy the link of the sheet and paste it here.</li>
          </ol>
          <Field label="Link of your sheet" type="url" required value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…" />
          <p className="mt-2 text-sm text-gray-600">The sheet contains customer details. Only share it with people who may see them.</p>
          <button type="submit" disabled={busy} className={`${primary} mt-5`}>{busy ? 'Connecting…' : 'Connect sheet'}</button>
        </form>
      )}

      {sheet?.url && (
        <div className="mt-6 max-w-2xl">
          <p className="text-gray-800">Your visits are saved every night.{sheet.savedAt && ` Last saved: ${savedTime(sheet.savedAt)}.`}</p>
          {sheet.error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 font-medium text-red-800">Last night: {sheet.error}</p>}
          <p className="mt-3 text-gray-700">From the 5th of each month, customer names and phone numbers of the months before are deleted from QueueMate, after checking that they are in your sheet. So do not delete the sheet: we cannot bring old names back.</p>
          <a href={sheet.url} target="_blank" rel="noreferrer" className={`${secondary} mt-4`}>Open my sheet</a>
          <form onSubmit={save} className="mt-8 border-t border-gray-200 pt-2">
            <div className="max-w-xs"><Field label="Month" type="month" required min="2020-01" max={localDate().slice(0, 7)} value={month} onChange={(e) => setMonth(e.target.value)} /></div>
            <button type="submit" disabled={busy} className={`${primary} mt-4`}>{busy ? 'Saving…' : 'Save now'}</button>
            <p className="mt-3 text-sm text-gray-600">Each save writes the month again. Keep your own notes in a separate tab.</p>
          </form>
          <button type="button" disabled={busy} onClick={disconnect} className="mt-6 min-h-[44px] font-semibold text-red-700 underline">Disconnect this sheet</button>
        </div>
      )}
    </div>
  );
}

export default GoogleSheet;
