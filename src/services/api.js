import { awsConfig } from '../config/awsConfig';

let memoryToken = null;

export function setApiAuthToken(token) {
  memoryToken = token || null;
}

function getStoredToken() {
  if (memoryToken) return memoryToken;
  try {
    const raw = localStorage.getItem('bloodbridge_session_v1');
    return raw ? JSON.parse(raw).token : null;
  } catch {
    return null;
  }
}

async function request(path, options = {}) {
  if (!awsConfig.isApiConfigured) {
    throw new Error(
      'Backend API URL (VITE_API_BASE_URL) is not configured for production deployment.'
    );
  }
  const token = options.token ?? getStoredToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(`${awsConfig.apiBaseUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const text = await response.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { message: text };
  }

  if (!response.ok) {
    if (response.status === 401 && typeof window !== 'undefined') {
      memoryToken = null;
      window.dispatchEvent(new CustomEvent('bloodbridge:unauthorized'));
    }
    const err = new Error(data.error || data.message || `Request failed (${response.status})`);
    if (data.code) err.code = data.code;
    if (data.email) err.email = data.email;
    throw err;
  }

  return data;
}

export const apiClient = {
  get: (path) => request(path, { method: 'GET' }),
  post: (path, body) => request(path, { method: 'POST', body }),
  put: (path, body) => request(path, { method: 'PUT', body }),
  patch: (path, body) => request(path, { method: 'PATCH', body }),
};
