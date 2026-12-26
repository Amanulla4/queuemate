import axios from 'axios';

// In production the server also serves the website, so the same origin works.
const fallback = process.env.NODE_ENV === 'production' ? '' : 'http://localhost:5000';

const api = axios.create({ baseURL: process.env.REACT_APP_API_URL || fallback });

export default api;
