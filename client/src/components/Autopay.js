import React from 'react';
import { longDate } from '../dates';

const button = 'inline-flex min-h-[44px] items-center rounded-lg px-5 font-semibold disabled:opacity-60';
const primary = `${button} bg-indigo-600 text-white hover:bg-indigo-700`;

// Starting, watching and ending the monthly payment that runs by itself
function Autopay({ plan, busy, onStart, onCancel, onCheck }) {
  const { status, on, link, nextCharge, test } = plan.autopay;
  const price = `₹${plan.price.toLocaleString('en-IN')}`;

  const cancel = () => {
    if (window.confirm('Cancel autopay? No more money will be taken. You keep the days that are already paid.')) onCancel();
  };

  return (
    <section className="mt-8 max-w-2xl">
      <h3 className="text-lg font-semibold text-gray-800">Autopay, {price} a month</h3>
      {test && <p className="mt-2 rounded-lg bg-amber-50 p-3 text-amber-950">Test mode. Only you see this, and no real money moves. Other businesses get autopay when the live Razorpay keys are added.</p>}

      {on && status !== 'pending' && (
        <p className="mt-3 text-gray-800">Autopay is on. You do not need to do anything.{nextCharge && ` Next payment: ${price} on ${longDate(nextCharge)}.`}</p>
      )}
      {status === 'pending' && (
        <p role="alert" className="mt-3 rounded-lg bg-amber-50 p-4 text-amber-950">The last payment did not go through. It will be tried again by itself, so please check that there is enough money in your account.</p>
      )}
      {status === 'halted' && (
        <p role="alert" className="mt-3 rounded-lg bg-red-50 p-4 text-red-900">The payment failed several times, so autopay has stopped. Please start it again.</p>
      )}

      {link && (
        <div className="mt-3 rounded-2xl border border-gray-200 p-5">
          <p className="text-gray-800">Approve the payment once on the Razorpay page, with your UPI app or card. Then come back here. This page updates by itself.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <a href={link} target="_blank" rel="noreferrer" className={primary}>Open Razorpay</a>
            <button type="button" disabled={busy} onClick={onCheck} className={`${button} border border-gray-300 text-gray-800 hover:bg-gray-50`}>I have approved it</button>
          </div>
        </div>
      )}

      {!on && !link && (
        <>
          <p className="mt-2 text-gray-700">
            Approve once, and {price} is paid by itself every month.
            {plan.daysLeft > 0 ? ` The first payment is after ${longDate(plan.paidUntil)}, so you keep all the days you have.` : ' The first payment is today.'}
            {' '}You can cancel any time.
          </p>
          <button type="button" disabled={busy} onClick={onStart} className={`${primary} mt-4`}>{busy ? 'Please wait…' : 'Start autopay'}</button>
        </>
      )}
      {on && <button type="button" disabled={busy} onClick={cancel} className="mt-4 min-h-[44px] font-semibold text-red-700 underline">Cancel autopay</button>}
    </section>
  );
}

export default Autopay;
