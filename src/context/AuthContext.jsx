import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  AuthenticationDetails,
  CognitoUser,
  CognitoUserAttribute,
  CognitoUserPool,
} from 'amazon-cognito-identity-js';
import { awsConfig } from '../config/awsConfig';
import { apiClient, setApiAuthToken } from '../services/api';

const AuthContext = createContext(null);
const STORAGE_KEY = 'bloodbridge_session_v1';

function getCognitoPool() {
  if (!awsConfig.cognitoUserPoolId || !awsConfig.cognitoClientId) {
    return null;
  }
  return new CognitoUserPool({
    UserPoolId: awsConfig.cognitoUserPoolId,
    ClientId: awsConfig.cognitoClientId,
  });
}

function parseJwtPayload(token) {
  try {
    const base64Url = token.split('.')[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(base64));
  } catch {
    return {};
  }
}

function isTokenExpired(token) {
  if (!token) return true;
  const payload = parseJwtPayload(token);
  if (!payload || typeof payload.exp !== 'number') return false;
  return payload.exp * 1000 <= Date.now();
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      const parsed = saved ? JSON.parse(saved) : null;
      if (!parsed?.token || isTokenExpired(parsed.token)) {
        localStorage.removeItem(STORAGE_KEY);
        setApiAuthToken(null);
        return null;
      }
      setApiAuthToken(parsed.token);
      return parsed;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(false);

  function updateSession(nextSession) {
    setApiAuthToken(nextSession?.token || null);
    if (nextSession) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(nextSession));
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
    setSession(nextSession);
  }

  useEffect(() => {
    function handleUnauthorized() {
      updateSession(null);
    }
    window.addEventListener('bloodbridge:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('bloodbridge:unauthorized', handleUnauthorized);
  }, []);

  const isCognitoMode =
    awsConfig.authMode === 'cognito' &&
    Boolean(awsConfig.cognitoUserPoolId && awsConfig.cognitoClientId);

  async function register(payload) {
    const { fullName, email, password, role } = payload;
    setLoading(true);
    try {
      if (isCognitoMode) {
        const pool = getCognitoPool();
        return await new Promise((resolve, reject) => {
          const attributes = [
            new CognitoUserAttribute({ Name: 'email', Value: email }),
            new CognitoUserAttribute({
              Name: 'name',
              Value: payload.contactPersonName || fullName,
            }),
            new CognitoUserAttribute({ Name: 'custom:role', Value: role }),
          ];
          pool.signUp(email, password, attributes, null, (err, result) => {
            if (err) return reject(new Error(err.message || 'Cognito sign-up failed'));
            resolve({
              needsVerification: !result.userConfirmed,
              message: 'Account created in Amazon Cognito. Check your email for verification code.',
            });
          });
        });
      }

      const data = await apiClient.post('/auth/register', payload);
      if (data.needsVerification || !data.token) {
        updateSession(null);
        return {
          needsVerification: true,
          message:
            data.message ||
            'Please check your email inbox and click the verification link before signing in.',
          previewUrl: data.previewUrl || '',
          directActionUrl: data.directActionUrl || '',
          deliveryChannel: data.deliveryChannel || '',
          user: data.user,
        };
      }
      updateSession({ token: data.token, user: data.user });
      return { needsVerification: false, user: data.user };
    } finally {
      setLoading(false);
    }
  }

  async function confirmCognitoCode(email, code) {
    const pool = getCognitoPool();
    if (!pool) throw new Error('Cognito User Pool is not configured.');
    return new Promise((resolve, reject) => {
      const user = new CognitoUser({ Username: email, Pool: pool });
      user.confirmRegistration(code, true, (err) => {
        if (err) return reject(new Error(err.message || 'Verification failed'));
        resolve(true);
      });
    });
  }

  async function login({ email, password }) {
    setLoading(true);
    try {
      if (isCognitoMode) {
        const pool = getCognitoPool();
        return await new Promise((resolve, reject) => {
          const cognitoUser = new CognitoUser({ Username: email, Pool: pool });
          const authDetails = new AuthenticationDetails({ Username: email, Password: password });
          cognitoUser.authenticateUser(authDetails, {
            onSuccess: (result) => {
              const idToken = result.getIdToken().getJwtToken();
              const payload = parseJwtPayload(idToken);
              const groups = payload['cognito:groups'] || [];
              const role = groups.includes('Admins')
                ? 'admin'
                : payload['custom:role'] ||
                  (groups.includes('BloodBanks')
                    ? 'blood_bank'
                    : groups.includes('Donors')
                    ? 'donor'
                    : 'recipient');
              const user = {
                userId: payload.sub,
                email: payload.email,
                fullName: payload.name || payload.email,
                role,
              };
              updateSession({ token: idToken, user });
              resolve(user);
            },
            onFailure: (err) => reject(new Error(err.message || 'Invalid credentials')),
          });
        });
      }

      const data = await apiClient.post('/auth/login', { email, password });
      updateSession({ token: data.token, user: data.user });
      return data.user;
    } finally {
      setLoading(false);
    }
  }

  function logout() {
    if (isCognitoMode && session?.user?.email) {
      const pool = getCognitoPool();
      const cognitoUser = pool?.getCurrentUser();
      cognitoUser?.signOut();
    }
    updateSession(null);
  }

  async function verifyEmail(token) {
    return apiClient.get(`/auth/verify-email?token=${encodeURIComponent(token)}`);
  }

  async function resendVerificationEmail(email) {
    return apiClient.post('/auth/resend-verification', { email });
  }

  async function requestPasswordReset(email) {
    setLoading(true);
    try {
      if (isCognitoMode) {
        const pool = getCognitoPool();
        return await new Promise((resolve) => {
          const cognitoUser = new CognitoUser({ Username: email, Pool: pool });
          cognitoUser.forgotPassword({
            onSuccess: () =>
              resolve({
                requiresCode: true,
                message:
                  'If an account is registered with that email address, a verification code has been sent.',
              }),
            onFailure: () =>
              // Never reveal whether an email address is registered
              resolve({
                requiresCode: true,
                message:
                  'If an account is registered with that email address, a verification code has been sent.',
              }),
          });
        });
      }

      const data = await apiClient.post('/auth/forgot-password', { email });
      return {
        requiresCode: false,
        message: data.message,
        previewUrl: data.previewUrl || '',
        directActionUrl: data.directActionUrl || '',
      };
    } finally {
      setLoading(false);
    }
  }

  async function validatePasswordResetToken(token) {
    return apiClient.get(`/auth/reset-password/validate?token=${encodeURIComponent(token)}`);
  }

  async function resetPassword({ token, email, code, newPassword, confirmPassword }) {
    setLoading(true);
    try {
      if (isCognitoMode) {
        const pool = getCognitoPool();
        return await new Promise((resolve, reject) => {
          const cognitoUser = new CognitoUser({ Username: email, Pool: pool });
          cognitoUser.confirmPassword(code, newPassword, {
            onSuccess: () =>
              resolve({
                message: 'Your password has been reset successfully. You can now sign in.',
              }),
            onFailure: (err) => reject(new Error(err.message || 'Password reset failed.')),
          });
        });
      }

      const data = await apiClient.post('/auth/reset-password', {
        token,
        newPassword,
        confirmPassword,
      });
      updateSession(null);
      return data;
    } finally {
      setLoading(false);
    }
  }

  const value = {
    user: session?.user || null,
    token: session?.token || null,
    isAuthenticated: Boolean(session?.token && session?.user),
    isCognitoMode,
    loading,
    register,
    confirmCognitoCode,
    verifyEmail,
    resendVerificationEmail,
    login,
    logout,
    requestPasswordReset,
    validatePasswordResetToken,
    resetPassword,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
