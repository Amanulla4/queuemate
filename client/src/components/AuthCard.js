import React from 'react';
import Logo from './Logo';

export function Field({ label, note, ...input }) {
  return (
    <label className="mt-4 block font-semibold text-slate-900">
      {label}{note && <span className="font-normal text-slate-600"> ({note})</span>}
      <input {...input} className="mt-1.5 w-full rounded-xl border-2 border-slate-200 px-4 py-3 text-base font-normal focus:border-indigo-600 focus:outline-none" />
    </label>
  );
}

// The login and sign-up screens
function AuthCard({ title, text, error, busy, button, onSubmit, onSwitch, switchText, switchLabel, children }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-indigo-700 px-4 py-10">
      <main className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl sm:p-8">
        <div className="flex items-center gap-3">
          <Logo className="h-11 w-11" />
          <span className="text-xl font-bold text-slate-900">QueueMate</span>
        </div>
        <h1 className="mt-7 text-2xl font-bold text-slate-900">{title}</h1>
        <p className="mt-1 text-slate-600">{text}</p>
        <form onSubmit={onSubmit} className="mt-2">
          {children}
          {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 font-medium text-red-800">{error}</p>}
          <button type="submit" disabled={busy} className="mt-6 w-full rounded-xl bg-indigo-600 py-3.5 text-lg font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">
            {busy ? 'Please wait…' : button}
          </button>
        </form>
        <p className="mt-6 text-center text-slate-600">
          {switchText}{' '}
          <button type="button" onClick={onSwitch} className="min-h-[44px] font-semibold text-indigo-700 underline">{switchLabel}</button>
        </p>
        <p className="mt-4 text-center text-sm"><a href="/privacy" className="text-slate-600 underline">How QueueMate handles your data</a></p>
      </main>
    </div>
  );
}

export default AuthCard;
