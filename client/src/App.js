import React, { useState, useEffect } from 'react';
import { BrowserRouter, Routes, Route, useParams } from 'react-router-dom';
import Register from './components/Register';
import Login from './components/Login';
import CustomerBooking from './components/CustomerBooking';
import LiveQueueStatus from './components/LiveQueueStatus';
import GoogleReturn from './components/GoogleReturn';
import Privacy from './components/Privacy';
import ProfessionalDashboard from './components/ProfessionalDashboard';
import api, { loadSession, saveSession, clearSession } from './api';
import './index.css';

function App() {
  const [session, setSession] = useState(loadSession);
  const [showRegister, setShowRegister] = useState(false);

  useEffect(() => {
    const onExpired = () => setSession(null);
    window.addEventListener('session-expired', onExpired);
    return () => window.removeEventListener('session-expired', onExpired);
  }, []);

  useEffect(() => {
    if (!session) document.title = 'QueueMate: bookings and walk-in tokens';
  }, [session]);

  const handleLogin = (newSession) => {
    saveSession(newSession);
    setSession(newSession);
  };

  const handleLogout = async () => {
    try {
      await api.post('/api/logout');
    } catch (error) {
      console.error('Error logging out:', error);
    }
    clearSession();
    setSession(null);
  };

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/book/:businessId" element={<CustomerBookingWrapper />} />
        <Route path="/queue/:businessId" element={<LiveQueueStatusWrapper />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/google" element={<GoogleReturn />} />
        <Route path="/" element={
          session ? (
            <ProfessionalDashboard 
              businessId={session.businessId}
              businessName={session.businessName}
              onLogout={handleLogout} 
            />
          ) : showRegister ? (
            <Register onLogin={handleLogin} onSwitch={() => setShowRegister(false)} />
          ) : (
            <Login onLogin={handleLogin} onSwitch={() => setShowRegister(true)} />
          )
        } />
      </Routes>
    </BrowserRouter>
  );
}

function CustomerBookingWrapper() {
  const { businessId } = useParams();
  return <CustomerBooking businessId={businessId} />;
}

function LiveQueueStatusWrapper() {
  const { businessId } = useParams();
  return <LiveQueueStatus businessId={businessId} />;
}

export default App;
