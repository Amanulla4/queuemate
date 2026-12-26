import React, { useState, useEffect } from 'react';
import { BrowserRouter, Routes, Route, useParams } from 'react-router-dom';
import Register from './components/Register';
import Login from './components/Login';
import CustomerBooking from './components/CustomerBooking';
import LiveQueueStatus from './components/LiveQueueStatus';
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
        <Route path="/" element={
          session ? (
            <ProfessionalDashboard 
              businessId={session.businessId}
              businessName={session.businessName}
              onLogout={handleLogout} 
            />
          ) : (
            <div>
              {showRegister ? (
                <>
                  <Register />
                  <div className="text-center mt-4">
                    <button 
                      onClick={() => setShowRegister(false)} 
                      className="text-indigo-600 hover:text-indigo-700 font-medium"
                    >
                      ← Back to Login
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <Login onLogin={handleLogin} />
                  <div className="text-center mt-4">
                    <button 
                      onClick={() => setShowRegister(true)} 
                      className="text-indigo-600 hover:text-indigo-700 font-medium"
                    >
                      Don't have an account? Register
                    </button>
                  </div>
                </>
              )}
            </div>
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
