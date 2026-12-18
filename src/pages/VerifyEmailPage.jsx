import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, AlertCircle, MailCheck, ArrowLeft, Send } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { DemoMailPreviewBox } from '../components/DemoMailPreviewBox';

export function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const { verifyEmail, resendVerificationEmail } = useAuth();

  const [checking, setChecking] = useState(true);
  const [verifiedMessage, setVerifiedMessage] = useState('');
  const [error, setError] = useState('');

  const [resendEmail, setResendEmail] = useState('');
  const [resending, setResending] = useState(false);
  const [resendStatus, setResendStatus] = useState('');
  const [resendPreviewUrl, setResendPreviewUrl] = useState('');
  const [resendDirectUrl, setResendDirectUrl] = useState('');
  const [resendError, setResendError] = useState('');

  useEffect(() => {
    let active = true;
    if (!token) {
      setChecking(false);
      setError('Email verification token is missing from the URL. Request a new verification link below.');
      return () => {
        active = false;
      };
    }

    setChecking(true);
    setError('');
    verifyEmail(token)
      .then((res) => {
        if (!active) return;
        setVerifiedMessage(
          res.message || 'Your email address has been verified successfully! You can now sign in.'
        );
      })
      .catch((err) => {
        if (!active) return;
        setError(err.message || 'Verification failed.');
      })
      .finally(() => {
        if (active) setChecking(false);
      });

    return () => {
      active = false;
    };
  }, [token]);

  async function handleResend(e) {
    e.preventDefault();
    setResendStatus('');
    setResendPreviewUrl('');
    setResendDirectUrl('');
    setResendError('');
    setResending(true);
    try {
      const res = await resendVerificationEmail(resendEmail.trim());
      setResendStatus(res.message);
      setResendPreviewUrl(res.previewUrl || '');
      setResendDirectUrl(res.directActionUrl || '');
    } catch (err) {
      setResendError(err.message);
    } finally {
      setResending(false);
    }
  }

  return (
    <div className="container section" style={{ maxWidth: 540 }}>
      <div className="card" style={{ padding: 30 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <div>
            <h1 style={{ fontSize: '1.5rem', fontWeight: 800 }}>Email Verification</h1>
            <p style={{ fontSize: '0.88rem', color: 'var(--bb-text-muted)' }}>
              Confirming your BloodBridge account email address.
            </p>
          </div>
          <MailCheck size={28} color="#c81e1e" />
        </div>

        {checking ? (
          <div className="alert alert-info">Verifying your email link...</div>
        ) : verifiedMessage ? (
          <div style={{ display: 'grid', gap: 14 }}>
            <div className="alert alert-success" style={{ marginBottom: 0 }}>
              <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{verifiedMessage}</span>
            </div>
            <Link to="/auth?verified=success" className="btn btn-primary btn-lg">
              Proceed to Sign In
            </Link>
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 16 }}>
            <div className="alert alert-error" style={{ marginBottom: 0 }}>
              <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{error}</span>
            </div>

            <form
              onSubmit={handleResend}
              style={{
                display: 'grid',
                gap: 12,
                padding: 16,
                borderRadius: 10,
                background: 'var(--bb-surface-muted)',
                border: '1px solid var(--bb-border)',
              }}
            >
              <div style={{ fontWeight: 700, fontSize: '0.95rem' }}>
                Resend Verification Email
              </div>
              {resendStatus && <div className="alert alert-success">{resendStatus}</div>}
              <DemoMailPreviewBox
                previewUrl={resendPreviewUrl}
                directActionUrl={resendDirectUrl}
                etherealLabel="Open Verification Email (Ethereal Inbox)"
                localActionLabel="Verify Email Now"
              />
              {resendError && <div className="alert alert-error">{resendError}</div>}
              <div className="form-group">
                <label className="form-label" htmlFor="resend-verify-email">
                  Registered Email Address
                </label>
                <input
                  id="resend-verify-email"
                  type="email"
                  className="form-input"
                  required
                  value={resendEmail}
                  onChange={(e) => setResendEmail(e.target.value)}
                  placeholder="you@example.com"
                />
              </div>
              <button type="submit" className="btn btn-primary" disabled={resending}>
                <Send size={15} />
                {resending ? 'Sending Link...' : 'Send New Verification Link'}
              </button>
            </form>
          </div>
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
