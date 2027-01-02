import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import api from '../api';
import { 
  Bars3Icon,
  HomeIcon, 
  CalendarIcon, 
  UsersIcon, 
  LinkIcon, 
  LockClosedIcon,
  TableCellsIcon,
  CreditCardIcon,
  BanknotesIcon,
  ArrowRightOnRectangleIcon,
  ClockIcon,
  UserGroupIcon
} from '@heroicons/react/24/outline';
import ServiceManagement from './ServiceManagement';
import StaffManagement from './StaffManagement';
import CustomerLinks from './CustomerLinks';
import Logo from './Logo';
import Account from './Account';
import GoogleSheet from './GoogleSheet';
import Subscription from './Subscription';
import Payments from './Payments';
import { longDate } from '../dates';
import AppointmentCalendar from './AppointmentCalendar';
import QueueManagement from './QueueManagement';

const ProfessionalDashboard = ({ businessId, businessName, onLogout }) => {
  const [activeTab, setActiveTab] = useState(() => (window.location.hash === '#sheet' ? 'sheet' : 'overview'));
  const [greeting, setGreeting] = useState('');
  const [overview, setOverview] = useState(null);
  const [hasSheet, setHasSheet] = useState(true);
  const [plan, setPlan] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const hour = new Date().getHours();
    if (hour < 12) setGreeting('Good Morning');
    else if (hour < 17) setGreeting('Good Afternoon');
    else setGreeting('Good Evening');
  }, []);

  useEffect(() => {
    document.title = `${businessName} | QueueMate`;
  }, [businessName]);

  useEffect(() => {
    if (activeTab !== 'overview') return;
    api.get(`/api/overview/${businessId}`)
      .then((response) => setOverview(response.data))
      .catch((error) => console.error('Error fetching overview:', error));
    api.get('/api/sheet')
      .then((response) => setHasSheet(!!response.data.url))
      .catch((error) => console.error('Error fetching sheet:', error));
  }, [activeTab, businessId]);

  useEffect(() => {
    api.get('/api/plan')
      .then((response) => setPlan(response.data))
      .catch((error) => console.error('Error fetching plan:', error));
  }, [activeTab]);

  const planNotice = () => {
    if (!plan || !plan.canPay || plan.admin || activeTab === 'subscription') return null;
    if (plan.autopay?.status === 'pending') return 'Your last payment did not go through. Please check that there is enough money in your account.';
    if (plan.autopay?.on && plan.state !== 'paused') return null;
    if (plan.payments[0]?.status === 'pending') return null;
    if (plan.state === 'paused') return 'Your plan has ended. New bookings and tokens are paused.';
    if (plan.state === 'due') return `Your plan has ended. Please pay before ${longDate(plan.pausesOn)}, or new bookings and tokens will pause.`;
    if (plan.daysLeft <= 7) return `Your ${plan.state === 'trial' ? 'free month' : 'plan'} ends on ${longDate(plan.paidUntil)}.`;
    return null;
  };
  const notice = planNotice();

  const navigation = [
    { name: 'Overview', id: 'overview', icon: HomeIcon, description: 'Business insights & metrics' },
    { name: 'Services', id: 'services', icon: CalendarIcon, description: 'Manage your offerings' },
    { name: 'Staff', id: 'staff', icon: UsersIcon, description: 'Team management' },
    { name: 'Appointments', id: 'appointments', icon: ClockIcon, description: 'View & manage bookings' },
    { name: 'Queue', id: 'queue', icon: UserGroupIcon, description: 'Walk-in queue management' },
    { name: 'Customer Links', id: 'booking', icon: LinkIcon, description: 'Links and QR codes' },
    { name: 'Google Sheet', id: 'sheet', icon: TableCellsIcon, description: 'Monthly records' },
    { name: 'Subscription', id: 'subscription', icon: CreditCardIcon, description: 'Plan and payment' },
    ...(plan?.admin ? [{ name: 'Payments', id: 'payments', icon: BanknotesIcon, description: 'Confirm payments' }] : []),
    { name: 'Account', id: 'account', icon: LockClosedIcon, description: 'Password and devices' },
  ];

  const stats = [
    { label: 'Active Services', value: overview?.services, icon: CalendarIcon },
    { label: 'Staff Members', value: overview?.staff, icon: UsersIcon },
    { label: 'Today\'s Appointments', value: overview?.appointmentsToday, icon: ClockIcon },
    { label: 'Waiting in Queue', value: overview?.waitingNow, icon: UserGroupIcon },
  ];

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-50">
      {/* Mobile top bar */}
      <div className="lg:hidden sticky top-0 z-30 flex items-center gap-3 bg-white border-b border-gray-100 px-4 py-3">
        <button onClick={() => setMenuOpen(true)} aria-label="Open menu" className="p-2 rounded-lg hover:bg-gray-100">
          <Bars3Icon className="w-6 h-6 text-gray-700" />
        </button>
        <span className="font-semibold text-gray-800 truncate">{businessName}</span>
      </div>
      {menuOpen && <div className="lg:hidden fixed inset-0 bg-black/40 z-40" onClick={() => setMenuOpen(false)} />}

      {/* Sidebar */}
      <aside
        className={`fixed left-0 top-0 h-full w-72 lg:w-80 overflow-y-auto bg-white shadow-2xl z-50 border-r border-gray-100 lg:block ${
          menuOpen ? 'block' : 'hidden'
        }`}
      >
        <div className="flex flex-col h-full">
          {/* Logo Area */}
          <div className="p-6 border-b border-gray-100">
            <motion.div 
              whileHover={{ scale: 1.02 }}
              className="flex items-center gap-3"
            >
              <Logo className="w-10 h-10" />
              <div>
                <h1 className="text-xl font-bold bg-gradient-to-r from-indigo-600 to-blue-600 bg-clip-text text-transparent">
                  QueueMate
                </h1>
                <p className="text-xs text-gray-500">Bookings and walk-in tokens</p>
              </div>
            </motion.div>
          </div>

          {/* User Profile */}
          <div className="p-6 border-b border-gray-100">
            <motion.div 
              whileHover={{ y: -2 }}
              className="bg-gradient-to-r from-indigo-50 to-blue-50 rounded-xl p-4"
            >
              <p className="text-xs text-gray-500 mb-1">{greeting}</p>
              <p className="font-semibold text-gray-800 truncate">{businessName}</p>
              <div className="flex gap-2 mt-2">
                <span className="text-xs bg-white/80 rounded-full px-2 py-0.5 text-gray-600">Business ID: {businessId}</span>
              </div>
            </motion.div>
          </div>

          {/* Navigation */}
          <nav className="flex-1 p-4 space-y-2">
            {navigation.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <motion.button
                  key={item.id}
                  whileHover={{ x: 4 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => { setActiveTab(item.id); setMenuOpen(false); }}
                  className={`w-full flex items-center gap-4 px-4 py-3 rounded-xl transition-all duration-200 group ${
                    isActive
                      ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-lg'
                      : 'text-gray-700 hover:bg-gray-100'
                  }`}
                >
                  <Icon className={`w-5 h-5 ${isActive ? 'text-white' : 'text-gray-400 group-hover:text-gray-600'}`} />
                  <div className="text-left">
                    <p className="font-medium text-sm">{item.name}</p>
                    <p className={`text-xs ${isActive ? 'text-indigo-100' : 'text-gray-400'}`}>
                      {item.description}
                    </p>
                  </div>
                </motion.button>
              );
            })}
          </nav>

          {/* Logout Button */}
          <div className="p-4 border-t border-gray-100">
            <motion.button
              whileHover={{ x: 4 }}
              whileTap={{ scale: 0.98 }}
              onClick={onLogout}
              className="w-full flex items-center gap-3 px-4 py-3 rounded-xl text-red-600 hover:bg-red-50 transition-all"
            >
              <ArrowRightOnRectangleIcon className="w-5 h-5" />
              <div className="text-left">
                <p className="font-medium text-sm">Logout</p>
                <p className="text-xs text-gray-400">End your session</p>
              </div>
            </motion.button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="lg:ml-80 p-4 lg:p-8">
        {notice && (
          <div role="status" className={`mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-5 ${plan.state === 'paused' ? 'border-red-300 bg-red-50 text-red-950' : 'border-amber-300 bg-amber-50 text-amber-950'}`}>
            <p className="max-w-2xl font-medium">{notice}</p>
            <button type="button" onClick={() => setActiveTab('subscription')} className="min-h-[44px] rounded-lg bg-indigo-600 px-5 font-semibold text-white hover:bg-indigo-700">Open Subscription</button>
          </div>
        )}
        <AnimatePresence mode="wait">
          {activeTab === 'overview' && (
            <motion.div
              key="overview"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              transition={{ duration: 0.3 }}
            >
              {/* Header */}
              <div className="mb-8">
                <h2 className="text-3xl font-bold text-gray-800">Dashboard Overview</h2>
                <p className="text-gray-500 mt-1">Monitor your business performance and manage operations</p>
              </div>

              {!hasSheet && (
                <div className="mb-8 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-amber-300 bg-amber-50 p-5">
                  <p className="max-w-2xl text-amber-950">
                    <strong>Connect a Google Sheet to keep your customer records.</strong> Without one, QueueMate deletes customer names and phone numbers 30 days after each month ends.
                  </p>
                  <button type="button" onClick={() => setActiveTab('sheet')} className="min-h-[44px] rounded-lg bg-indigo-600 px-5 font-semibold text-white hover:bg-indigo-700">Connect a sheet</button>
                </div>
              )}

              {/* Stats Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 mb-8">
                {stats.map((stat, index) => {
                  const Icon = stat.icon;
                  return (
                    <motion.div
                      key={index}
                      initial={{ opacity: 0, y: 20 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: index * 0.1 }}
                      whileHover={{ y: -4 }}
                      className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6 hover:shadow-lg transition-all"
                    >
                      <div className="flex items-center justify-between mb-4">
                        <div className="w-12 h-12 bg-gradient-to-br from-indigo-100 to-blue-100 rounded-xl flex items-center justify-center">
                          <Icon className="w-6 h-6 text-indigo-600" />
                        </div>
                      </div>
                      <p className="text-2xl font-bold text-gray-800">{stat.value ?? '–'}</p>
                      <p className="text-sm text-gray-500 mt-1">{stat.label}</p>
                    </motion.div>
                  );
                })}
              </div>

              {/* Quick Actions Card */}
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.4 }}
                className="bg-gradient-to-r from-indigo-600 to-blue-600 rounded-2xl p-8 text-white mb-8"
              >
                <div className="flex items-center justify-between flex-wrap gap-4">
                  <div>
                    <h3 className="text-xl font-bold mb-2">Quick Setup Guide</h3>
                    <p className="text-indigo-100">Follow these steps to get your business running</p>
                  </div>
                  <div className="flex flex-wrap gap-3">
                    <div className="bg-white/20 backdrop-blur rounded-xl px-4 py-2 text-sm font-medium">
                      1️⃣ Add Services
                    </div>
                    <div className="bg-white/20 backdrop-blur rounded-xl px-4 py-2 text-sm font-medium">
                      2️⃣ Add Staff
                    </div>
                    <div className="bg-white/20 backdrop-blur rounded-xl px-4 py-2 text-sm font-medium">
                      3️⃣ Share Customer Links
                    </div>
                  </div>
                </div>
              </motion.div>
            </motion.div>
          )}

          {activeTab === 'services' && (
            <motion.div
              key="services"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="bg-white rounded-2xl shadow-sm border border-gray-100"
            >
              <ServiceManagement businessId={businessId} />
            </motion.div>
          )}

          {activeTab === 'staff' && (
            <motion.div
              key="staff"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="bg-white rounded-2xl shadow-sm border border-gray-100"
            >
              <StaffManagement businessId={businessId} />
            </motion.div>
          )}

          {activeTab === 'appointments' && (
            <motion.div
              key="appointments"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="bg-white rounded-2xl shadow-sm border border-gray-100"
            >
              <AppointmentCalendar businessId={businessId} />
            </motion.div>
          )}

          {activeTab === 'queue' && (
            <motion.div
              key="queue"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="bg-white rounded-2xl shadow-sm border border-gray-100"
            >
              <QueueManagement businessId={businessId} businessName={businessName} />
            </motion.div>
          )}

          {activeTab === 'booking' && (
            <motion.div
              key="booking"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="bg-white rounded-2xl shadow-sm border border-gray-100"
            >
              <CustomerLinks businessId={businessId} businessName={businessName} />
            </motion.div>
          )}

          {activeTab === 'sheet' && (
            <motion.div
              key="sheet"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="bg-white rounded-2xl shadow-sm border border-gray-100"
            >
              <GoogleSheet />
            </motion.div>
          )}

          {activeTab === 'subscription' && (
            <motion.div
              key="subscription"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="bg-white rounded-2xl shadow-sm border border-gray-100"
            >
              <Subscription />
            </motion.div>
          )}

          {activeTab === 'payments' && plan?.admin && (
            <motion.div
              key="payments"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="bg-white rounded-2xl shadow-sm border border-gray-100"
            >
              <Payments />
            </motion.div>
          )}

          {activeTab === 'account' && (
            <motion.div
              key="account"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="bg-white rounded-2xl shadow-sm border border-gray-100"
            >
              <Account />
            </motion.div>
          )}
        </AnimatePresence>
      </main>
    </div>
  );
};

export default ProfessionalDashboard;
