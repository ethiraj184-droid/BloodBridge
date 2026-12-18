const rawApiUrl = (
  import.meta.env.VITE_API_BASE_URL || (import.meta.env.DEV ? 'http://localhost:4000' : '')
)
  .trim()
  .replace(/\/+$/, '');

function isLocalBrowserHost() {
  if (typeof window === 'undefined') return false;
  return (
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1' ||
    window.location.hostname === '[::1]'
  );
}

function resolveApiBaseUrl() {
  if (import.meta.env.DEV && typeof window !== 'undefined' && rawApiUrl === 'http://localhost:4000') {
    // Route dev API requests through Vite's same-origin /api proxy for desktop, mobile, and LAN
    return '/api';
  }
  if (import.meta.env.PROD && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(rawApiUrl)) {
    return isLocalBrowserHost() ? rawApiUrl : '';
  }
  return rawApiUrl;
}

const resolvedApiBaseUrl = resolveApiBaseUrl();

export const awsConfig = {
  apiBaseUrl: resolvedApiBaseUrl,
  isApiConfigured: Boolean(resolvedApiBaseUrl),
  authMode: import.meta.env.VITE_AUTH_MODE || 'local', // 'local' | 'cognito'
  region: import.meta.env.VITE_AWS_REGION || 'ap-south-1',
  cognitoUserPoolId: import.meta.env.VITE_COGNITO_USER_POOL_ID || '',
  cognitoClientId: import.meta.env.VITE_COGNITO_CLIENT_ID || '',
};

export const BLOOD_GROUPS = ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'];
