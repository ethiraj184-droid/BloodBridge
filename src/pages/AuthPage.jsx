import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ShieldCheck, UserPlus, LogIn, Info, Building2, MailCheck, Send } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { PasswordInput } from '../components/PasswordInput';
import { DemoMailPreviewBox } from '../components/DemoMailPreviewBox';

export function AuthPage() {
  const [searchParams] = useSearchParams();
  const initialMode = searchParams.get('mode') === 'register' ? 'register' : 'login';
  const paramRole = searchParams.get('role');
  const initialRole = ['donor', 'recipient', 'blood_bank'].includes(paramRole)
    ? paramRole
    : 'recipient';

  const [mode, setMode] = useState(initialMode);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState(initialRole);

  // Separate Blood Bank / Blood Centre registration fields
  const [bloodBankName, setBloodBankName] = useState('');
  const [contactPersonName, setContactPersonName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [stateName, setStateName] = useState('');
  const [location, setLocation] = useState('');
  const [pinCode, setPinCode] = useState('');

  const [verifyCode, setVerifyCode] = useState('');
  const [pendingVerifyEmail, setPendingVerifyEmail] = useState('');
  const [verifyPreviewUrl, setVerifyPreviewUrl] = useState('');
  const [verifyDirectUrl, setVerifyDirectUrl] = useState('');
  const [unverifiedLoginEmail, setUnverifiedLoginEmail] = useState('');
  const [resendingVerification, setResendingVerification] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState(
    searchParams.get('reason') === 'expired'
      ? 'Your session has expired. Please sign in again.'
      : searchParams.get('reason') === 'auth_required'
      ? 'Please sign in to access your dashboard.'
      : searchParams.get('reset') === 'success'
      ? 'Password Reset Successful. Please sign in with your new password.'
      : searchParams.get('verified') === 'success'
      ? 'Your email has been verified successfully. Please sign in to continue.'
      : ''
  );

  useEffect(() => {
    const nextMode = searchParams.get('mode') === 'register' ? 'register' : 'login';
    const nextRoleParam = searchParams.get('role');
    setMode(nextMode);
    if (['donor', 'recipient', 'blood_bank'].includes(nextRoleParam)) {
      setRole(nextRoleParam);
    }
    setPendingVerifyEmail('');
    setUnverifiedLoginEmail('');
    setError('');
    if (searchParams.get('reason') === 'expired') {
      setInfo('Your session has expired. Please sign in again.');
    } else if (searchParams.get('reason') === 'auth_required') {
      setInfo('Please sign in to access your dashboard.');
    } else if (searchParams.get('reset') === 'success') {
      setInfo('Password Reset Successful. Please sign in with your new password.');
    } else if (searchParams.get('verified') === 'success') {
      setInfo('Your email has been verified successfully. Please sign in to continue.');
    }
  }, [searchParams]);

  const {
    login,
    register,
    confirmCognitoCode,
    resendVerificationEmail,
    loading,
    isCognitoMode,
  } = useAuth();
  const navigate = useNavigate();

  function redirectByRole(userRole) {
    if (userRole === 'admin') navigate('/admin');
    else if (userRole === 'donor') navigate('/donor-dashboard');
    else if (userRole === 'blood_bank') navigate('/blood-bank-dashboard');
    else navigate('/search');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setInfo('');

    try {
      setUnverifiedLoginEmail('');
      if (mode === 'login') {
        const loggedUser = await login({ email, password });
        redirectByRole(loggedUser.role);
      } else {
        const payload =
          role === 'blood_bank'
            ? {
                role,
                email,
                password,
                bloodBankName,
                contactPersonName,
                fullName: contactPersonName,
                phone,
                address,
                city,
                state: stateName,
                location,
                pinCode,
              }
            : { fullName, email, password, role };

        const res = await register(payload);
        if (res.needsVerification) {
          setPendingVerifyEmail(email.trim());
          setVerifyPreviewUrl(res.previewUrl || '');
          setVerifyDirectUrl(res.directActionUrl || '');
          setInfo(res.message);
        } else {
          redirectByRole(res.user.role);
        }
      }
    } catch (err) {
      if (err.code === 'EMAIL_NOT_VERIFIED') {
        setUnverifiedLoginEmail(err.email || email.trim());
      }
      setError(err.message);
    }
  }

  async function handleVerify(e) {
    e.preventDefault();
    setError('');
    try {
      await confirmCognitoCode(pendingVerifyEmail, verifyCode);
      setPendingVerifyEmail('');
      setMode('login');
      setInfo('Email verified! You can now sign in with your password.');
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleResendVerification(targetEmail) {
    const cleanEmail = String(targetEmail || '').trim();
    if (!cleanEmail) return;
    setError('');
    setInfo('');
    setVerifyPreviewUrl('');
    setVerifyDirectUrl('');
    setResendingVerification(true);
    try {
      const res = await resendVerificationEmail(cleanEmail);
      setPendingVerifyEmail(cleanEmail);
      setVerifyPreviewUrl(res.previewUrl || '');
      setVerifyDirectUrl(res.directActionUrl || '');
      setInfo(res.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setResendingVerification(false);
    }
  }

  function fillDemoAccount(demoEmail, demoPass) {
    setMode('login');
    setPendingVerifyEmail('');
    setUnverifiedLoginEmail('');
    setEmail(demoEmail);
    setPassword(demoPass);
    setError('');
  }

  return (
    <div
      className="container section"
      style={{ maxWidth: mode === 'register' && role === 'blood_bank' ? 720 : 560 }}
    >
      <div className="card" style={{ padding: 30 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
          <div>
            <h1 style={{ fontSize: '1.55rem', fontWeight: 800 }}>
              {mode === 'login' ? 'Sign In to BloodBridge' : 'Create BloodBridge Account'}
            </h1>
            <p style={{ fontSize: '0.88rem', color: 'var(--bb-text-muted)' }}>
              {isCognitoMode
                ? 'Authenticated via Amazon Cognito User Pool'
                : 'Local Auth Mode (Cognito-compatible JWT & RBAC)'}
            </p>
          </div>
          <ShieldCheck size={28} color="#c81e1e" />
        </div>

        <div className="tabs" style={{ marginBottom: 20 }}>
          <button
            type="button"
            className={`tab-btn ${mode === 'login' ? 'active' : ''}`}
            onClick={() => {
              setMode('login');
              setPendingVerifyEmail('');
              setUnverifiedLoginEmail('');
              setError('');
            }}
          >
            <LogIn size={15} />
            Login
          </button>
          <button
            type="button"
            className={`tab-btn ${mode === 'register' ? 'active' : ''}`}
            onClick={() => {
              setMode('register');
              setPendingVerifyEmail('');
              setUnverifiedLoginEmail('');
              setError('');
            }}
          >
            <UserPlus size={15} />
            Register
          </button>
        </div>

        {error && (
          <div className="alert alert-error" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 10 }}>
            <span>{error}</span>
            {unverifiedLoginEmail && !isCognitoMode && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={resendingVerification}
                onClick={() => handleResendVerification(unverifiedLoginEmail)}
              >
                <Send size={14} />
                {resendingVerification ? 'Sending Verification Link...' : 'Resend Verification Email'}
              </button>
            )}
          </div>
        )}
        {info && <div className="alert alert-success">{info}</div>}

        {pendingVerifyEmail ? (
          isCognitoMode ? (
            <form onSubmit={handleVerify} style={{ display: 'grid', gap: 14 }}>
              <div className="form-group">
                <label className="form-label">Cognito Email Verification Code</label>
                <input
                  className="form-input"
                  required
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value)}
                  placeholder="Enter 6-digit code sent to your email"
                />
              </div>
              <button className="btn btn-primary" disabled={loading}>
                Verify Email
              </button>
            </form>
          ) : (
            <div style={{ display: 'grid', gap: 14 }}>
              <div
                style={{
                  padding: 18,
                  borderRadius: 12,
                  background: 'var(--bb-surface-muted)',
                  border: '1px solid var(--bb-border)',
                  display: 'grid',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, color: 'var(--bb-red)' }}>
                  <MailCheck size={18} />
                  Verify Your Email Address
                </div>
                <p style={{ fontSize: '0.9rem', color: 'var(--bb-text-muted)', margin: 0 }}>
                  We sent a verification link to <strong>{pendingVerifyEmail}</strong>. Please open
                  that email and click the verification link before signing in.
                </p>
              </div>
              <DemoMailPreviewBox
                previewUrl={verifyPreviewUrl}
                directActionUrl={verifyDirectUrl}
                etherealLabel="Open Verification Email (Ethereal Inbox)"
                localActionLabel="Verify Email Now"
              />
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={resendingVerification}
                  onClick={() => handleResendVerification(pendingVerifyEmail)}
                >
                  <Send size={15} />
                  {resendingVerification ? 'Resending...' : 'Resend Verification Email'}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    setPendingVerifyEmail('');
                    setMode('login');
                    setError('');
                  }}
                >
                  Proceed to Sign In
                </button>
              </div>
            </div>
          )
        ) : (
          <form onSubmit={handleSubmit} style={{ display: 'grid', gap: 15 }}>
            {mode === 'register' && (
              <>
                <div className="form-group">
                  <label className="form-label">Account Role</label>
                  <select
                    className="form-select"
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                  >
                    <option value="donor">Voluntary Blood Donor (Can manage availability)</option>
                    <option value="recipient">Recipient / Patient Family / Hospital</option>
                    <option value="blood_bank">Blood Bank / Blood Centre</option>
                  </select>
                  <span className="form-hint">
                    Admin accounts are assigned exclusively via Amazon Cognito Admins group.
                  </span>
                </div>

                {role === 'blood_bank' ? (
                  <div
                    style={{
                      background: 'var(--bb-surface-muted)',
                      border: '1px solid var(--bb-border)',
                      borderRadius: 12,
                      padding: 16,
                      display: 'grid',
                      gap: 12,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, color: 'var(--bb-red)' }}>
                      <Building2 size={18} />
                      Blood Bank / Blood Centre Registration Details
                    </div>
                    <p style={{ fontSize: '0.82rem', color: 'var(--bb-text-muted)' }}>
                      New blood banks start with <strong>Pending Verification</strong> status.
                      Inventory is published as verified only after Admin approval.
                    </p>

                    <div className="form-grid">
                      <div className="form-group full">
                        <label className="form-label">Blood Bank / Blood Centre Name</label>
                        <input
                          className="form-input"
                          required
                          minLength={3}
                          value={bloodBankName}
                          onChange={(e) => setBloodBankName(e.target.value)}
                          placeholder="e.g. City Red Cross Blood Bank"
                        />
                      </div>

                      <div className="form-group">
                        <label className="form-label">Authorized Contact Person&apos;s Name</label>
                        <input
                          className="form-input"
                          required
                          minLength={2}
                          value={contactPersonName}
                          onChange={(e) => setContactPersonName(e.target.value)}
                          placeholder="e.g. Dr. Meenakshi Verma"
                        />
                      </div>

                      <div className="form-group">
                        <label className="form-label">Official Phone Number</label>
                        <input
                          className="form-input"
                          required
                          minLength={7}
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="e.g. +91 80 2224 7788"
                        />
                      </div>

                      <div className="form-group full">
                        <label className="form-label">Street Address</label>
                        <input
                          className="form-input"
                          required
                          minLength={5}
                          value={address}
                          onChange={(e) => setAddress(e.target.value)}
                          placeholder="e.g. 42 Richmond Road, Shanthala Nagar"
                        />
                      </div>

                      <div className="form-group">
                        <label className="form-label">City</label>
                        <input
                          className="form-input"
                          required
                          value={city}
                          onChange={(e) => setCity(e.target.value)}
                          placeholder="e.g. Bengaluru"
                        />
                      </div>

                      <div className="form-group">
                        <label className="form-label">State</label>
                        <input
                          className="form-input"
                          required
                          value={stateName}
                          onChange={(e) => setStateName(e.target.value)}
                          placeholder="e.g. Karnataka"
                        />
                      </div>

                      <div className="form-group">
                        <label className="form-label">Location / Area Landmark</label>
                        <input
                          className="form-input"
                          required
                          value={location}
                          onChange={(e) => setLocation(e.target.value)}
                          placeholder="e.g. Richmond Circle / Central Zone"
                        />
                      </div>

                      <div className="form-group">
                        <label className="form-label">PIN Code</label>
                        <input
                          className="form-input"
                          required
                          pattern="[0-9]{4,10}"
                          value={pinCode}
                          onChange={(e) => setPinCode(e.target.value)}
                          placeholder="e.g. 560025"
                        />
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="form-group">
                    <label className="form-label">Full Name</label>
                    <input
                      className="form-input"
                      required
                      minLength={2}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g. Aarav Sharma"
                    />
                  </div>
                )}
              </>
            )}

            <div className="form-group">
              <label className="form-label">Email Address</label>
              <input
                type="email"
                className="form-input"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
              />
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="auth-password">
                Password
              </label>
              <PasswordInput
                id="auth-password"
                required
                minLength={8}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 8 characters (uppercase, lowercase, number)"
              />
              {mode === 'login' && (
                <div className="auth-forgot-row">
                  <Link to="/forgot-password" className="auth-forgot-link">
                    Forgot Password?
                  </Link>
                </div>
              )}
            </div>

            <button type="submit" className="btn btn-primary btn-lg" disabled={loading}>
              {loading
                ? 'Please wait...'
                : mode === 'login'
                ? 'Sign In'
                : 'Create Account'}
            </button>
          </form>
        )}

        {!isCognitoMode && (
          <div className="alert alert-info" style={{ marginTop: 20, marginBottom: 0, flexDirection: 'column' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
              <Info size={16} />
              Quick Demo Accounts (Local Mode)
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => fillDemoAccount('donor@bloodbridge.org', 'Donor@1234')}
              >
                Demo Donor
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => fillDemoAccount('recipient@bloodbridge.org', 'Recipient@1234')}
              >
                Demo Recipient
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => fillDemoAccount('bloodbank@bloodbridge.org', 'BloodBank@1234')}
              >
                Demo Blood Bank
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => fillDemoAccount('admin@bloodbridge.org', 'Admin@1234')}
              >
                Demo Admin
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
