import axios from 'axios';

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL ||
  (import.meta.env.PROD
    ? 'https://ambient-scribe.onrender.com'
    : 'http://127.0.0.1:8000');

// Centralized axios instance for the FastAPI backend.
// Override the base URL at build/dev time with VITE_API_BASE_URL.
const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 10000,
});

export const setAuthToken = (token) => {
  if (token) {
    api.defaults.headers.common.Authorization = `Bearer ${token}`;
  } else {
    delete api.defaults.headers.common.Authorization;
  }
};

const httpError = (status, message, technical) => {
  const err = new Error(message);
  err.status = status;
  err.technical = technical;
  return err;
};

const formatDetail = (detail) => {
  if (typeof detail === 'string') {
    return detail;
  }
  if (Array.isArray(detail)) {
    return detail
      .map((item) => {
        if (typeof item === 'string') {
          return item;
        }
        if (!item || typeof item !== 'object') {
          return '';
        }
        const location = Array.isArray(item.loc)
          ? item.loc.filter((part) => part !== 'body').join('.')
          : '';
        const message = typeof item.msg === 'string' ? item.msg : '';
        return [location, message].filter(Boolean).join(': ');
      })
      .filter(Boolean)
      .join('; ');
  }
  if (detail && typeof detail === 'object' && typeof detail.message === 'string') {
    return detail.message;
  }
  return '';
};

export const getErrorMessage = (err) => {
  if (err && err.isAxiosError) {
    if (!err.response) {
      if (err.code === 'ECONNABORTED') {
        return 'Request timed out. Please try again.';
      }
      return 'Backend is offline. Make sure the FastAPI server is running on port 8000.';
    }
    const { status, data } = err.response;
    const detail = formatDetail(data && data.detail);
    switch (status) {
      case 404:
        return `Not found: ${detail || 'the requested resource does not exist.'}`;
      case 409:
        return detail ? `Still processing: ${detail}` : 'Requested result is not ready yet.';
      case 422:
        return `Invalid request: ${detail || 'the submitted data is not valid.'}`;
      case 400:
        return `Bad request: ${detail || 'input was rejected.'}`;
      case 429:
        return detail || 'The AI service is rate-limiting requests. Please wait a moment and try again.';
      case 500:
        return 'Server error. Check the backend logs for details.';
      case 502:
        return detail || 'The AI pipeline failed while processing.';
      default:
        return detail || `Request failed with status ${status}.`;
    }
  }
  return err && err.message ? err.message : 'An unexpected error occurred.';
};

export default api;