import React, { useEffect, useRef, useState } from 'react';
import api, { loadSession } from '../api';

// Google sends the owner back to this page after "Connect with Google"
function GoogleReturn() {
  const [error, setError] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return; // the code works only once
    started.current = true;
    const answer = new URLSearchParams(window.location.search);
    window.history.replaceState(null, '', '/google');
    const open = () => window.location.replace('/#sheet');

    if (answer.get('error') === 'access_denied') setError('You did not allow access, so no sheet was connected.');
    else if (!loadSession()) setError('Please log in to QueueMate first, then connect Google again.');
    else if (!answer.get('code')) open();
    else {
      api.put('/api/sheet/google', { code: answer.get('code'), state: answer.get('state') })
        .then(open)
        .catch((err) => setError(err.response?.data?.error || 'No connection. Please try again.'));
    }
  }, []);

  return (
    <div className="flex min-h-screen items-center justify-center bg-indigo-700 px-4">
      <main className="w-full max-w-md rounded-2xl bg-white p-8 text-center">
        <h1 className="text-2xl font-bold text-slate-900">{error ? 'Google is not connected' : 'Making your sheet…'}</h1>
        {error
          ? <p role="alert" className="mt-3 text-red-800">{error}</p>
          : <p role="status" className="mt-3 text-slate-600">This takes a few seconds. Please keep this page open.</p>}
        {error && <a href="/#sheet" className="mt-6 inline-flex min-h-[44px] items-center rounded-xl bg-indigo-600 px-6 font-semibold text-white hover:bg-indigo-700">Back to QueueMate</a>}
      </main>
    </div>
  );
}

export default GoogleReturn;
