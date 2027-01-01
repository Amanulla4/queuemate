import React, { useState } from 'react';
import { renderSVG } from 'uqr';
import { ArrowTopRightOnSquareIcon, ClipboardIcon, PrinterIcon } from '@heroicons/react/24/outline';

const button = 'inline-flex min-h-[44px] items-center gap-2 rounded-lg px-4 font-semibold';

const escape = (text) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// One A4 page to put on the counter
const poster = (businessName, link, qr) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${escape(link.poster)}</title><style>
@page { size: A4; margin: 0 }
body { margin: 0; font-family: Arial, sans-serif; color: #0f172a; text-align: center }
main { box-sizing: border-box; height: 100vh; padding: 20mm 18mm; display: flex; flex-direction: column; align-items: center; justify-content: space-between }
h1 { margin: 0; font-size: 34pt; overflow-wrap: anywhere }
h2 { margin: 0; font-size: 44pt; line-height: 1.1; color: #4338ca }
p { margin: 0; font-size: 18pt }
svg { width: 110mm; height: 110mm }
small { font-size: 12pt; color: #475569; overflow-wrap: anywhere }
</style></head><body><main>
<h1>${escape(businessName)}</h1><h2>${escape(link.poster)}</h2>${qr}
<p>Scan with your phone camera. No app needed.</p><small>${escape(link.url)}<br>Powered by QueueMate</small>
</main></body></html>`;

function CustomerLinks({ businessId, businessName }) {
  const [copied, setCopied] = useState('');
  const [blocked, setBlocked] = useState(false);

  const links = [
    { title: 'Booking page', text: 'Customers pick a service, date and time.', poster: 'Book your appointment', path: `/book/${businessId}` },
    { title: 'Queue page', text: 'Walk-in customers take a token and see their turn.', poster: 'Take a token and see your turn', path: `/queue/${businessId}` },
  ].map((link) => ({ ...link, url: window.location.origin + link.path }));

  const copy = async (url) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(url);
      setTimeout(() => setCopied(''), 2000);
    } catch {
      window.prompt('Copy this link:', url);
    }
  };

  const print = (link) => {
    const page = window.open('', '_blank');
    setBlocked(!page);
    if (!page) return;
    page.document.write(poster(businessName, link, renderSVG(link.url, { border: 1 })));
    page.document.close();
    page.focus();
    page.print();
  };

  return (
    <div className="p-4 lg:p-8">
      <h2 className="text-2xl font-bold text-gray-800">Customer Links</h2>
      <p className="mt-1 text-gray-600">Send the link on WhatsApp, or print the QR code for your counter.</p>
      {blocked && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-red-800">Your browser blocked the print page. Allow pop-ups for this site and try again.</p>}

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        {links.map((link) => (
          <section key={link.path} className="rounded-2xl border border-gray-200 p-5">
            <div className="flex flex-col gap-5 sm:flex-row">
              <div
                role="img"
                aria-label={`QR code for the ${link.title.toLowerCase()}`}
                className="h-40 w-40 flex-shrink-0 [&>svg]:h-full [&>svg]:w-full"
                dangerouslySetInnerHTML={{ __html: renderSVG(link.url, { border: 1 }) }}
              />
              <div className="min-w-0">
                <h3 className="text-lg font-semibold text-gray-800">{link.title}</h3>
                <p className="text-gray-600">{link.text}</p>
                <p className="mt-2 break-all text-sm text-indigo-700">{link.url}</p>
              </div>
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              <button type="button" onClick={() => print(link)} className={`${button} bg-indigo-600 text-white hover:bg-indigo-700`}>
                <PrinterIcon className="h-5 w-5" /> Print QR code
              </button>
              <button type="button" onClick={() => copy(link.url)} className={`${button} border border-gray-300 text-gray-800 hover:bg-gray-50`}>
                <ClipboardIcon className="h-5 w-5" /> {copied === link.url ? 'Copied' : 'Copy link'}
              </button>
              <a href={link.path} target="_blank" rel="noreferrer" className={`${button} border border-gray-300 text-gray-800 hover:bg-gray-50`}>
                <ArrowTopRightOnSquareIcon className="h-5 w-5" /> Open
              </a>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

export default CustomerLinks;
