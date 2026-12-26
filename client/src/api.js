import axios from 'axios';

// In production the server also serves the website, so the same origin works.
const fallback = process.env.NODE_ENV === 'production' ? '' : 'http://localhost:5000';

const api = axios.create({ baseURL: process.env.REACT_APP_API_URL || fallback });

const SESSION_KEY = 'queuemate.session';

export const loadSession = () => {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY));
  } catch {
    return null;
  }
};
export const saveSession = (session) => localStorage.setItem(SESSION_KEY, JSON.stringify(session));
export const clearSession = () => localStorage.removeItem(SESSION_KEY);

api.interceptors.request.use((config) => {
  const token = loadSession()?.token;
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// Tell the app when the session has expired, so it can show the login screen
api.interceptors.response.use(undefined, (error) => {
  if (error.response?.status === 401 && loadSession()) {
    clearSession();
    window.dispatchEvent(new Event('session-expired'));
  }
  return Promise.reject(error);
});

export default api;
