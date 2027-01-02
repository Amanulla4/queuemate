import React, { useEffect } from 'react';
import Logo from './Logo';
import { CONTACT_EMAIL } from '../contact';

const SECTIONS = [
  ['What we keep for customers', [
    'When you book or take a token, the business you visit gets your name, your phone number if you give it, and the time, service and status of your visit.',
    'Only that business sees these details in QueueMate. The public queue page shows token numbers, never names or phone numbers.',
    'A phone number given for a token is used for messages about your turn. It is deleted when the business adds its first token on a later day, and at the latest with the monthly deletion.',
  ]],
  ['When we delete it', [
    'Every night, the visits are saved to the Google Sheet of the business, if it has connected one. Phone numbers given for a token are not saved there. Phone numbers given for a booking are.',
    'From the 5th of each month, QueueMate deletes the names and phone numbers of the months before, after checking that they are in the sheet. If the sheet cannot be reached, they stay until it can.',
    'If a business has no sheet, names and phone numbers are deleted 30 days after the month ends.',
    'We keep the visits without names and numbers, so the business can see its totals. Copies in backups of our database provider may last a little longer.',
  ]],
  ['The Google Sheet', [
    'The sheet is in the Google Drive of the business owner. The owner decides who else can open it, and is responsible for the details in it.',
    'With “Connect with Google”, QueueMate may only open the files that it made itself. It cannot see any other file in the Drive.',
    'We use this permission only to write the visits into the sheet and to check that they arrived. We do not sell this data, use it for advertising or train AI with it, and nobody reads it unless the owner asks for help or the law requires it.',
    'The owner can end the permission at any time with “Disconnect” in QueueMate, or in the Google account under third-party connections.',
  ]],
  ['Business accounts', [
    'We keep the business name, email, phone number if given, services and staff. Passwords are stored in a form that we cannot read, and the Google permission is stored encrypted.',
    'When a business pays for QueueMate, we keep the amount, the date and the UPI reference number that the owner sends us. With autopay, Razorpay handles the payment and tells us whether it arrived. We do not see bank details or UPI PINs.',
    'QueueMate runs on Vercel, and its database is hosted by Turso.',
  ]],
  ['Questions', [
    'Customers can ask the business they visited to show, correct or delete their details.',
  ]],
];

function Privacy() {
  useEffect(() => { document.title = 'Privacy | QueueMate'; }, []);

  return (
    <div className="min-h-screen bg-slate-50 pb-16">
      <header className="bg-indigo-700 px-4 py-8 text-white">
        <div className="mx-auto max-w-2xl">
          <a href="/" className="inline-flex items-center gap-3 font-bold"><Logo className="h-9 w-9" /> QueueMate</a>
          <h1 className="mt-6 text-3xl font-bold">How QueueMate handles data</h1>
          <p className="mt-1 text-indigo-100">Privacy policy, 2 January 2027</p>
        </div>
      </header>
      <main className="mx-auto max-w-2xl px-4">
        <p className="mt-8 text-lg text-slate-800">QueueMate helps clinics, salons and other small businesses with bookings and walk-in tokens.</p>
        {SECTIONS.map(([title, lines]) => (
          <section key={title} className="mt-8">
            <h2 className="text-xl font-bold text-slate-900">{title}</h2>
            {lines.map((line) => <p key={line} className="mt-3 leading-relaxed text-slate-700">{line}</p>)}
          </section>
        ))}
        <p className="mt-3 leading-relaxed text-slate-700">For questions about QueueMate itself, write to <a href={`mailto:${CONTACT_EMAIL}`} className="break-all font-semibold text-indigo-700 underline">{CONTACT_EMAIL}</a>.</p>
      </main>
    </div>
  );
}

export default Privacy;
