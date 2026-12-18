import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Mail, ArrowLeft, ShieldCheck, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { DemoMailPreviewBox } from '../components/DemoMailPreviewBox';

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const [directActionUrl, setDirectActionUrl] = useState('');
  const { requestPasswordReset, loading, isCognitoMode } = useAuth();
  const navigate = useNavigate();

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSuccessMessage('');
    setPreviewUrl('');
    setDirectActionUrl('');

    const cleanEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please enter a valid email address.');
      return;
    }

    try {
      const res = await requestPasswordReset(cleanEmail);
      setSuccessMessage(res.message);
      setPreviewUrl(res.previewUrl || '');
      setDirectActionUrl(res.directActionUrl || '');
      if (isCognitoMode && res.requiresCode) {
        navigate(`/reset-password?mode=cognito&email=${encodeURIComponent(cleanEmail)}`);
      }
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="container section" style={{ maxWidth: 520 }}>
      <div className="card" style={{ padding: 30 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <div>
            <h1 style={{ fontSize: '1.5rem', fontWeight: 800 }}>Forgot Password</h1>
            <p style={{ fontSize: '0.88rem', color: 'var(--bb-text-muted)' }}>
              Enter your registered email address to receive a secure password reset link.
            </p>
          </div>
          <ShieldCheck size={28} color="#c81e1e" />
        </div>

        {error && <div className="alert alert-error">{error}</div>}
        {successMessage && (
          <div className="alert alert-success">
            <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>{successMessage}</span>
          </div>
        )}
        <DemoMailPreviewBox
          previewUrl={previewUrl}
          directActionUrl={directActionUrl}
          etherealLabel="Open Reset Email (Ethereal Inbox)"
          localActionLabel="Open Password Reset Page"
        />

        <form noValidate onSubmit={handleSubmit} style={{ display: 'grid', gap: 16 }}>
          <div className="form-group">
            <label className="form-label" htmlFor="forgot-email">
              Registered Email Address
            </label>
            <input
              id="forgot-email"
              type="email"
              className="form-input"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
            />
            <span className="form-hint">
              Works for Donor, Recipient, Blood Bank, and Admin accounts. Links expire in 15
              minutes and can only be used once.
            </span>
          </div>

          <button type="submit" className="btn btn-primary btn-lg" disabled={loading}>
            <Mail size={17} />
            {loading ? 'Sending Reset Link...' : 'Send Reset Link'}
          </button>
        </form>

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
