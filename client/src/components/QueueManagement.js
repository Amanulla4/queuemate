import React, { useState, useEffect } from 'react';
import api from '../api';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  UserPlusIcon, 
  UserGroupIcon, 
  ArrowPathIcon,
  SpeakerWaveIcon,
  ClockIcon,
  ChatBubbleLeftEllipsisIcon
} from '@heroicons/react/24/outline';
import { whatsappLink } from '../whatsapp';

function WhatsAppButton({ customer, context, className }) {
  if (!customer.customer_phone) return null;
  return (
    <a
      href={whatsappLink(customer, context)}
      target="_blank"
      rel="noreferrer"
      aria-label={`WhatsApp ${customer.customer_name}`}
      className={`inline-flex min-h-[44px] items-center gap-2 rounded-lg px-4 font-semibold ${className}`}
    >
      <ChatBubbleLeftEllipsisIcon className="h-5 w-5" /> WhatsApp
    </a>
  );
}

// The database stores times in UTC without saying so
const utcDate = (value) => new Date(value.replace(' ', 'T') + 'Z');

function QueueManagement({ businessId, businessName }) {
  const [queue, setQueue] = useState({ waiting: [], serving: null, completed: [], waitingCount: 0, servedToday: 0 });
  const [loading, setLoading] = useState(true);
  const [showAddForm, setShowAddForm] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);

  useEffect(() => {
    fetchQueue();
    
    let interval;
    if (autoRefresh) {
      interval = setInterval(fetchQueue, 5000); // Refresh every 5 seconds
    }
    
    return () => {
      if (interval) clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId, autoRefresh]);

  const fetchQueue = async () => {
    try {
      const response = await api.get(`/api/queue/${businessId}`);
      setQueue(response.data);
      setLoading(false);
    } catch (error) {
      console.error('Error fetching queue:', error);
      setLoading(false);
    }
  };

  const addToQueue = async (e) => {
    e.preventDefault();
    if (!customerName.trim()) return;
    setFormError('');

    try {
      const response = await api.post('/api/queue', { customerName, customerPhone });

      setMessage(`✓ Token #${response.data.tokenNumber} added for ${customerName}`);
      setCustomerName('');
      setCustomerPhone('');
      setShowAddForm(false);
      fetchQueue();
        
      setTimeout(() => setMessage(''), 3000);
    } catch (error) {
      setFormError(error.response?.data?.error || 'No connection. Please try again.');
    }
  };

  const toggleSelfTokens = async () => {
    setSaving(true);
    try {
      const { data } = await api.put('/api/queue/settings', { selfTokens: !queue.selfTokens });
      setQueue((old) => ({ ...old, selfTokens: data.selfTokens }));
    } catch (error) {
      setMessage('This could not be saved. Please try again.');
      setTimeout(() => setMessage(''), 3000);
    } finally {
      setSaving(false);
    }
  };

  const callNext = async () => {
    try {
      const response = await api.put(`/api/queue/call-next/${businessId}`);
      setMessage(`✓ Called token #${response.data.customer.token_number} - ${response.data.customer.customer_name}`);
      fetchQueue();
      
      setTimeout(() => setMessage(''), 3000);
    } catch (error) {
      setMessage(error.response?.data?.error || 'No customers in queue');
      setTimeout(() => setMessage(''), 3000);
    }
  };

  const completeCustomer = async (tokenId, tokenNumber) => {
    try {
      await api.put(`/api/queue/complete/${tokenId}`);
      setMessage(`✓ Token #${tokenNumber} completed`);
      fetchQueue();
      
      setTimeout(() => setMessage(''), 3000);
    } catch (error) {
      setMessage('Error completing customer');
    }
  };

  const skipCustomer = async (tokenId, tokenNumber) => {
    try {
      await api.put(`/api/queue/skip/${tokenId}`);
      setMessage(`Token #${tokenNumber} skipped`);
      fetchQueue();
      
      setTimeout(() => setMessage(''), 3000);
    } catch (error) {
      setMessage('Error skipping customer');
    }
  };

  const removeCustomer = async (tokenId, tokenNumber) => {
    if (window.confirm(`Remove token #${tokenNumber} from queue?`)) {
      try {
        await api.delete(`/api/queue/${tokenId}`);
        setMessage(`Token #${tokenNumber} removed`);
        fetchQueue();
        
        setTimeout(() => setMessage(''), 3000);
      } catch (error) {
        setMessage('Error removing customer');
      }
    }
  };

  const getStatusBadge = (status) => {
    const badges = {
      waiting: 'bg-yellow-100 text-yellow-700',
      serving: 'bg-green-100 text-green-700 animate-pulse',
      completed: 'bg-blue-100 text-blue-700',
      skipped: 'bg-gray-100 text-gray-700',
      cancelled: 'bg-red-100 text-red-700'
    };
    return badges[status] || badges.waiting;
  };

  if (loading) {
    return (
      <div className="flex justify-center items-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-indigo-600"></div>
      </div>
    );
  }

  return (
    <div className="p-4 lg:p-6">
      {/* Header */}
      <div className="flex flex-wrap gap-4 justify-between items-center mb-6">
        <div>
          <h2 className="text-2xl font-bold text-gray-800">Queue Management</h2>
          <p className="text-gray-500 mt-1">Manage walk-in customers and digital tokens</p>
        </div>
        <div className="flex gap-3">
          <button
            onClick={() => setAutoRefresh(!autoRefresh)}
            className={`px-4 py-2 rounded-lg font-medium transition-all flex items-center gap-2 ${
              autoRefresh ? 'bg-indigo-100 text-indigo-700' : 'bg-gray-100 text-gray-600'
            }`}
          >
            <ArrowPathIcon className={`w-4 h-4 ${autoRefresh ? 'animate-spin' : ''}`} />
            Auto-refresh {autoRefresh ? 'ON' : 'OFF'}
          </button>
          <button
            onClick={() => setShowAddForm(true)}
            className="px-4 py-2 bg-gradient-to-r from-indigo-600 to-blue-600 text-white rounded-lg font-medium flex items-center gap-2"
          >
            <UserPlusIcon className="w-4 h-4" />
            Add Walk-in
          </button>
        </div>
      </div>

      {/* Customers take their own token */}
      <div className="mb-6 flex items-center justify-between gap-4 rounded-2xl border border-gray-200 p-4">
        <div>
          <p id="self-tokens" className="font-semibold text-gray-800">Customers take their own token</p>
          <p className="text-sm text-gray-600">
            {queue.selfTokens
              ? 'On. Anyone who scans your queue QR code can join the queue.'
              : 'Off. Only you can add customers.'}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={!!queue.selfTokens}
          aria-labelledby="self-tokens"
          disabled={saving}
          onClick={toggleSelfTokens}
          className="flex min-h-[44px] flex-shrink-0 items-center disabled:opacity-60"
        >
          <span className={`flex h-8 w-14 items-center rounded-full p-1 transition-colors ${queue.selfTokens ? 'bg-indigo-600' : 'bg-gray-400'}`}>
            <span className={`h-6 w-6 rounded-full bg-white transition-transform ${queue.selfTokens ? 'translate-x-6' : ''}`} />
          </span>
        </button>
      </div>

      {/* Message */}
      <AnimatePresence>
        {message && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="mb-6 p-3 bg-green-100 text-green-700 rounded-lg text-center"
          >
            {message}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Add Customer Form Modal */}
      <AnimatePresence>
        {showAddForm && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/50 flex items-center justify-center z-50"
            onClick={() => setShowAddForm(false)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-white rounded-2xl p-6 w-full max-w-md mx-4"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="text-xl font-bold mb-4">Add Walk-in Customer</h3>
              <form onSubmit={addToQueue}>
                <div className="mb-4">
                  <label htmlFor="walkin-name" className="block text-sm font-medium text-gray-700 mb-2">
                    Customer Name
                  </label>
                  <input
                    id="walkin-name"
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500"
                    placeholder="Enter customer name"
                    required
                    autoFocus
                  />
                </div>
                <div className="mb-4">
                  <label htmlFor="walkin-phone" className="block text-sm font-medium text-gray-700 mb-2">
                    WhatsApp number (optional)
                  </label>
                  <input
                    id="walkin-phone"
                    type="tel"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500"
                    placeholder="98765 43210"
                  />
                </div>
                {formError && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-red-800">{formError}</p>}
                <p className="text-xs text-gray-500 mb-4">The token number is assigned when you add the customer.</p>
                <div className="flex gap-3">
                  <button
                    type="submit"
                    className="flex-1 bg-indigo-600 text-white py-2 rounded-lg font-medium"
                  >
                    Add to Queue
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddForm(false)}
                    className="flex-1 bg-gray-200 text-gray-700 py-2 rounded-lg font-medium"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Currently Serving */}
      {queue.serving && (
        <motion.div
          initial={{ scale: 0.95, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          className="mb-8 bg-gradient-to-r from-green-700 to-emerald-700 rounded-2xl p-6 text-white"
        >
          <div className="flex justify-between items-center flex-wrap gap-4">
            <div>
              <p className="text-sm opacity-90">Currently Serving</p>
              <div className="flex items-center gap-3 mt-1">
                <SpeakerWaveIcon className="w-8 h-8" />
                <div>
                  <span className="text-4xl font-bold">#{queue.serving.token_number}</span>
                  <p className="text-lg">{queue.serving.customer_name}</p>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <WhatsAppButton
                customer={queue.serving}
                context={{ businessName, businessId, serving: true }}
                className="bg-green-900 text-white"
              />
              <button
                onClick={() => completeCustomer(queue.serving.id, queue.serving.token_number)}
                className="min-h-[44px] rounded-lg bg-white px-4 font-semibold text-green-800"
              >
                Complete Service
              </button>
            </div>
          </div>
        </motion.div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Waiting Queue */}
        <div className="lg:col-span-2 bg-white rounded-2xl shadow-sm border border-gray-100">
          <div className="p-4 border-b border-gray-100 flex flex-wrap justify-between items-center gap-3">
            <div className="flex items-center gap-2">
              <UserGroupIcon className="w-5 h-5 text-indigo-600" />
              <h3 className="font-semibold text-gray-800">Waiting Queue</h3>
              <span className="bg-indigo-100 text-indigo-700 px-2 py-0.5 rounded-full text-xs whitespace-nowrap">
                {queue.waitingCount} waiting
              </span>
            </div>
            <button
              onClick={callNext}
              disabled={queue.waitingCount === 0}
              className="min-h-[44px] whitespace-nowrap px-4 bg-indigo-600 text-white rounded-lg text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Call Next
            </button>
          </div>
          <div className="divide-y divide-gray-100 max-h-96 overflow-y-auto">
            {queue.waiting.length === 0 ? (
              <div className="p-8 text-center text-gray-400">
                <UserGroupIcon className="w-12 h-12 mx-auto mb-2 opacity-50" />
                <p>No customers in queue</p>
              </div>
            ) : (
              queue.waiting.map((customer, index) => (
                <motion.div
                  key={customer.id}
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: index * 0.05 }}
                  className="p-4 flex flex-wrap justify-between items-center gap-3 hover:bg-gray-50"
                >
                  <div className="flex items-center gap-4">
                    <div className="w-12 h-12 bg-gradient-to-br from-indigo-100 to-blue-100 rounded-xl flex items-center justify-center">
                      <span className="text-xl font-bold text-indigo-600">{customer.token_number}</span>
                    </div>
                    <div>
                      <p className="font-semibold text-gray-800">{customer.customer_name}</p>
                      <p className="text-xs text-gray-500">
                        Added {utcDate(customer.created_at).toLocaleTimeString()}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <WhatsAppButton
                      customer={customer}
                      context={{ businessName, businessId, ahead: index }}
                      className="bg-green-700 text-white"
                    />
                    <button
                      onClick={() => skipCustomer(customer.id, customer.token_number)}
                      aria-label={`Skip token ${customer.token_number}`}
                      className="min-h-[44px] rounded-lg px-3 font-semibold text-orange-800 hover:bg-orange-50"
                    >
                      Skip
                    </button>
                    <button
                      onClick={() => removeCustomer(customer.id, customer.token_number)}
                      aria-label={`Remove token ${customer.token_number}`}
                      className="min-h-[44px] rounded-lg px-3 font-semibold text-red-700 hover:bg-red-50"
                    >
                      Remove
                    </button>
                  </div>
                </motion.div>
              ))
            )}
          </div>
        </div>

        {/* Recent Activity */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100">
          <div className="p-4 border-b border-gray-100">
            <h3 className="font-semibold text-gray-800 flex items-center gap-2">
              <ClockIcon className="w-5 h-5 text-gray-500" />
              Recent Activity
            </h3>
          </div>
          <div className="divide-y divide-gray-100 max-h-96 overflow-y-auto">
            {queue.completed.length === 0 ? (
              <div className="p-8 text-center text-gray-400">
                <p>No recent activity</p>
              </div>
            ) : (
              queue.completed.map((customer, index) => (
                <div key={index} className="p-3">
                  <div className="flex justify-between items-start">
                    <div>
                      <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${getStatusBadge(customer.status)}`}>
                        {customer.status}
                      </span>
                      <p className="font-medium text-gray-800 mt-1">
                        Token #{customer.token_number} - {customer.customer_name}
                      </p>
                    </div>
                    <span className="text-xs text-gray-400">
                      {customer.completed_at ? utcDate(customer.completed_at).toLocaleTimeString() : ''}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Stats Summary */}
      <div className="mt-6 grid grid-cols-3 gap-3">
        <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100 text-center">
          <p className="text-2xl font-bold text-indigo-600">{queue.waitingCount}</p>
          <p className="text-sm text-gray-500">Waiting</p>
        </div>
        <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100 text-center">
          <p className="text-2xl font-bold text-green-600">{queue.servedToday}</p>
          <p className="text-sm text-gray-500">Served Today</p>
        </div>
        <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100 text-center">
          <p className="text-2xl font-bold text-gray-800">{queue.minutesPerCustomer} min</p>
          <p className="text-sm text-gray-500">Per Customer</p>
        </div>
      </div>
    </div>
  );
}

export default QueueManagement;