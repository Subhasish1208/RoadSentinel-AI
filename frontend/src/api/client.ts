import axios from 'axios';

// Set VITE_API_BASE_URL to the deployed backend origin WITHOUT a trailing "/api"
// (e.g. "https://<your-space>.hf.space"). The client appends "/api" automatically
// because all request paths are relative to "/api" (e.g. "/auth/login/", "/videos/").
const rawConfiguredUrl = ((import.meta as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL || '')
  .trim()
  .replace(/\/+$/, '');

export const API_ORIGIN = rawConfiguredUrl.endsWith('/api')
  ? rawConfiguredUrl.slice(0, -4)
  : rawConfiguredUrl;

const API_BASE_URL = API_ORIGIN ? `${API_ORIGIN}/api` : '/api';

export const resolveMediaUrl = (url?: string | null): string | null => {
  if (!url) return null;
  if (/^https?:\/\//i.test(url) || url.startsWith('blob:') || url.startsWith('data:')) {
    return url;
  }
  if (url.startsWith('/demo-videos/')) {
    return url;
  }
  if (API_ORIGIN && url.startsWith('/')) {
    return `${API_ORIGIN}${url}`;
  }
  return url;
};

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Token ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response && error.response.status === 401) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      if (window.location.pathname !== '/login') {
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  }
);

export default api;
