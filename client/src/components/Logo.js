import React from 'react';

// A token slip with a tick: the same drawing as public/icon.svg
function Logo({ className }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <rect width="64" height="64" rx="15" fill="#4338ca" />
      <path d="M20 12h24a5 5 0 0 1 5 5v9a6 6 0 0 0 0 12v9a5 5 0 0 1-5 5H20a5 5 0 0 1-5-5v-9a6 6 0 0 0 0-12v-9a5 5 0 0 1 5-5Z" fill="#fff" />
      <path d="M24.500 32.500l5.500 5.500 10-11.500" fill="none" stroke="#4338ca" strokeWidth="5.500" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default Logo;
