import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { KeyRound, ShieldCheck, CheckCircle2, AlertCircle, ArrowLeft } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { PasswordInput } from '../components/PasswordInput';

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const initialEmail = searchParams.get('email') || '';
  const modeParam = searchParams.get('mode') || '';

  const {
    validatePasswordResetToken,
    resetPassword,
    isCognitoMode,
    loading,
  } = useAuth();
  const navigate = useNavigate();

  const useCognitoFlow = isCognitoMode || modeParam === 'cognito';

  const [checkingToken, setCheckingToken] = useState(!useCognitoFlow);
  const [tokenValid, setTokenValid] = useState(useCognitoFlow);
  const [tokenError, setTokenError] = useState('');

  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  useEffect(() => {
    if (useCognitoFlow) return;
    let active = true;
    if (!token) {
      setCheckingToken(false);
      setTokenValid(false);
      setTokenError('Password reset token is missing from the URL. Please request a new link.');
      return () => {
        active = false;
      };
    }

    setCheckingToken(true);
    setTokenError('');
    validatePasswordResetToken(token)
      .then(() => {
        if (!active) return;
        setTokenValid(true);
      })
      .catch((err) => {
        if (!active) return;
        setTokenValid(false);
        setTokenError(err.message);
      })
      .finally(() => {
        if (active) setCheckingToken(false);
      });

    return () => {
      active = false;
    };
  }, [token, useCognitoFlow]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSuccessMessage('');

    if (newPassword.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (!/[A-Z]/.test(newPassword) || !/[a-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      setError('Password must include uppercase, lowercase, and at least one number.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation password do not match.');
      return;
    }

    try {
      const res = await resetPassword({
        token,
        email: email.trim(),
        code: code.trim(),
        newPassword,
        confirmPassword,
      });
      setSuccessMessage(res.message || 'Password Reset Successful');
      setNewPassword('');
      setConfirmPassword('');
      setTimeout(() => {
        navigate('/auth?reset=success');
      }, 1500);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="container section" style={{ maxWidth: 520 }}>
      <div className="card" style={{ padding: 30 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <div>
            <h1 style={{ fontSize: '1.5rem', fontWeight: 800 }}>Reset Your Password</h1>
            <p style={{ fontSize: '0.88rem', color: 'var(--bb-text-muted)' }}>
              Choose a strong new password for your BloodBridge account.
            </p>
          </div>
          <ShieldCheck size={28} color="#c81e1e" />
        </div>

        {checkingToken ? (
          <div className="alert alert-info">Validating password reset link...</div>
        ) : !tokenValid ? (
          <div style={{ display: 'grid', gap: 14 }}>
            <div className="alert alert-error" style={{ marginBottom: 0 }}>
              <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{tokenError}</span>
            </div>
            <Link to="/forgot-password" className="btn btn-primary">
              Request a New Reset Link
            </Link>
          </div>
        ) : successMessage ? (
          <div style={{ display: 'grid', gap: 14 }}>
            <div className="alert alert-success" style={{ marginBottom: 0 }}>
              <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{successMessage}</span>
            </div>
            <Link to="/auth?reset=success" className="btn btn-primary">
              Proceed to Sign In
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} style={{ display: 'grid', gap: 15 }}>
            {error && <div className="alert alert-error">{error}</div>}

            {useCognitoFlow && (
              <>
                <div className="form-group">
                  <label className="form-label" htmlFor="reset-email">
                    Email Address
                  </label>
                  <input
                    id="reset-email"
                    type="email"
                    className="form-input"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                  />
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="reset-code">
                    Verification Code
                  </label>
                  <input
                    id="reset-code"
                    className="form-input"
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="Enter 6-digit code sent to your email"
                  />
                </div>
              </>
            )}

            <div className="form-group">
              <label className="form-label" htmlFor="reset-new-password">
                New Password
              </label>
              <PasswordInput
                id="reset-new-password"
                required
                minLength={8}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimum 8 characters (uppercase, lowercase, number)"
              />
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="reset-confirm-password">
                Confirm New Password
              </label>
              <PasswordInput
                id="reset-confirm-password"
                required
                minLength={8}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter your new password"
              />
            </div>

            <button type="submit" className="btn btn-primary btn-lg" disabled={loading}>
              <KeyRound size={17} />
              {loading ? 'Resetting Password...' : 'Reset Password'}
            </button>
          </form>
        )}

        <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid var(--bb-border)' }}>
          <Link to="/auth" className="auth-forgot-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <ArrowLeft size={15} />
            Back to Sign In
          </Link>
        </div>
      </div>
    </div>
  );
}
