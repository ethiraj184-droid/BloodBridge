import React, { useEffect, useState } from 'react';
import {
  HeartHandshake,
  UploadCloud,
  CheckCircle2,
  ShieldCheck,
  AlertCircle,
} from 'lucide-react';
import { BLOOD_GROUPS } from '../config/awsConfig';
import { apiClient } from '../services/api';
import { useAuth } from '../context/AuthContext';

export function DonorDashboardPage() {
  const { user } = useAuth();
  const [profile, setProfile] = useState({
    fullName: user?.fullName || '',
    bloodGroup: 'O+',
    age: 24,
    weightKg: 62,
    city: '',
    area: '',
    pinCode: '',
    lastDonationDate: '',
    availabilityStatus: 'AVAILABLE',
    contactPreference: 'platform_relay',
    consentToShareContact: false,
    notificationOptIn: true,
    phone: '',
    s3DocKey: '',
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    let active = true;
    setError('');
    apiClient
      .get('/donors/me')
      .then((res) => {
        if (!active) return;
        setError('');
        if (res.donor) {
          setProfile((prev) => ({
            ...prev,
            ...res.donor,
            phone: res.donor.phonePrivate || '',
          }));
        }
      })
      .catch((err) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const ageNum = Number(profile.age);
  const weightNum = Number(profile.weightKg);
  const isAgeEligible = ageNum >= 18 && ageNum <= 65;
  const isWeightEligible = weightNum >= 50;

  let daysSinceLastDonation = null;
  let isCooldownClear = true;
  if (profile.lastDonationDate) {
    const diffMs = Date.now() - new Date(profile.lastDonationDate).getTime();
    daysSinceLastDonation = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    isCooldownClear = daysSinceLastDonation >= 90;
  }

  const overallEligible = isAgeEligible && isWeightEligible && isCooldownClear;

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const res = await apiClient.put('/donors/me', profile);
      setProfile((prev) => ({ ...prev, ...res.donor }));
      setSuccess('Donor profile updated in DynamoDB.');
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDocumentUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError('');
    setSuccess('');
    try {
      const { uploadUrl, key, mode } = await apiClient.post('/donors/me/document-url', {
        fileName: file.name,
        contentType: file.type || 'application/pdf',
        fileSize: file.size,
      });

      if (mode === 's3') {
        await fetch(uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': file.type || 'application/pdf' },
          body: file,
        });
      }

      setProfile((prev) => ({ ...prev, s3DocKey: key }));
      setSuccess(`Verification file registered securely (${key}). Save profile to persist.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  }

  if (loading) {
    return (
      <div className="container section">
        <div className="card">Loading your Donor Dashboard...</div>
      </div>
    );
  }

  return (
    <div className="container section">
      <div className="section-header">
        <div>
          <h1 className="section-title">Donor Dashboard</h1>
          <p className="section-subtitle">
            Keep your blood group, location, availability, and consent preferences up to date.
          </p>
        </div>
        <span className={`badge ${overallEligible ? 'badge-green' : 'badge-amber'}`}>
          {overallEligible ? 'Meets Basic Eligibility' : 'Eligibility Check Warning'}
        </span>
      </div>

      {/* Summary Cards */}
      <div className="grid-3" style={{ marginBottom: 24 }}>
        <div className="stat-card">
          <div className="blood-badge">{profile.bloodGroup}</div>
          <div>
            <div className="stat-value" style={{ fontSize: '1.15rem' }}>
              {profile.fullName || user?.fullName}
            </div>
            <div className="stat-label">Registered Blood Group</div>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-icon">
            <HeartHandshake size={22} />
          </div>
          <div>
            <div className="stat-value" style={{ fontSize: '1.15rem' }}>
              {profile.availabilityStatus}
            </div>
            <div className="stat-label">Current Availability Status</div>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-icon">
            <ShieldCheck size={22} />
          </div>
          <div>
            <div className="stat-value" style={{ fontSize: '1.15rem' }}>
              {profile.consentToShareContact ? 'Consent Enabled' : 'Relay Protected'}
            </div>
            <div className="stat-label">Contact Privacy Mode</div>
          </div>
        </div>
      </div>

      <div className="grid-2" style={{ alignItems: 'start' }}>
        <form onSubmit={handleSave} className="card form-grid">
          <h2 className="form-group full" style={{ fontSize: '1.2rem', marginBottom: 4 }}>
            Update Donor Profile
          </h2>

          {error && <div className="alert alert-error form-group full">{error}</div>}
          {success && (
            <div className="alert alert-success form-group full">
              <CheckCircle2 size={18} />
              <span>{success}</span>
            </div>
          )}

          <div className="form-group">
            <label className="form-label">Donor Full Name</label>
            <input
              className="form-input"
              required
              value={profile.fullName}
              onChange={(e) => setProfile({ ...profile, fullName: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label className="form-label">Blood Group</label>
            <select
              className="form-select"
              value={profile.bloodGroup}
              onChange={(e) => setProfile({ ...profile, bloodGroup: e.target.value })}
            >
              {BLOOD_GROUPS.map((bg) => (
                <option key={bg} value={bg}>
                  {bg}
                </option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label className="form-label">Age (Years)</label>
            <input
              type="number"
              min={18}
              max={65}
              className="form-input"
              required
              value={profile.age}
              onChange={(e) => setProfile({ ...profile, age: Number(e.target.value) })}
            />
          </div>

          <div className="form-group">
            <label className="form-label">Weight (kg)</label>
            <input
              type="number"
              min={40}
              max={200}
              className="form-input"
              required
              value={profile.weightKg}
              onChange={(e) => setProfile({ ...profile, weightKg: Number(e.target.value) })}
            />
          </div>

          <div className="form-group">
            <label className="form-label">City</label>
            <input
              className="form-input"
              required
              value={profile.city}
              onChange={(e) => setProfile({ ...profile, city: e.target.value })}
              placeholder="e.g. Bengaluru"
            />
          </div>

          <div className="form-group">
            <label className="form-label">Area / Locality</label>
            <input
              className="form-input"
              value={profile.area}
              onChange={(e) => setProfile({ ...profile, area: e.target.value })}
              placeholder="e.g. Koramangala"
            />
          </div>

          <div className="form-group">
            <label className="form-label">PIN Code</label>
            <input
              className="form-input"
              required
              pattern="[0-9]{4,10}"
              value={profile.pinCode}
              onChange={(e) => setProfile({ ...profile, pinCode: e.target.value })}
              placeholder="e.g. 560034"
            />
          </div>

          <div className="form-group">
            <label className="form-label">Last Donation Date (Optional)</label>
            <input
              type="date"
              className="form-input"
              value={profile.lastDonationDate || ''}
              onChange={(e) => setProfile({ ...profile, lastDonationDate: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label className="form-label">Availability Status</label>
            <select
              className="form-select"
              value={profile.availabilityStatus}
              onChange={(e) => setProfile({ ...profile, availabilityStatus: e.target.value })}
            >
              <option value="AVAILABLE">AVAILABLE — Ready to receive urgent alerts</option>
              <option value="COOLDOWN">COOLDOWN — Recently donated (90-day recovery)</option>
              <option value="UNAVAILABLE">UNAVAILABLE — Temporarily paused</option>
            </select>
          </div>

          <div className="form-group">
            <label className="form-label">Contact Preference</label>
            <select
              className="form-select"
              value={profile.contactPreference}
              onChange={(e) => setProfile({ ...profile, contactPreference: e.target.value })}
            >
              <option value="platform_relay">Platform Relay Only (Most Private)</option>
              <option value="email">Email (Amazon SNS Alert)</option>
              <option value="phone">Phone / SMS (Requires Consent Toggle)</option>
            </select>
          </div>

          <div className="form-group full">
            <label className="form-label">Private Phone Number (Never Displayed Publicly)</label>
            <input
              className="form-input"
              value={profile.phone}
              onChange={(e) => setProfile({ ...profile, phone: e.target.value })}
              placeholder="+91 98XXXXXXXX"
            />
          </div>

          <div className="form-group full" style={{ display: 'grid', gap: 8 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: '0.88rem' }}>
              <input
                type="checkbox"
                checked={profile.consentToShareContact}
                onChange={(e) =>
                  setProfile({ ...profile, consentToShareContact: e.target.checked })
                }
              />
              <span>
                <strong>Consent-Based Contact Sharing:</strong> Allow authenticated recipients who
                submit a verified contact request to view my preferred contact info.
              </span>
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: '0.88rem' }}>
              <input
                type="checkbox"
                checked={profile.notificationOptIn}
                onChange={(e) => setProfile({ ...profile, notificationOptIn: e.target.checked })}
              />
              <span>Receive Amazon SNS alerts when matching blood requests occur in my city.</span>
            </label>
          </div>

          <div className="form-group full">
            <button type="submit" className="btn btn-primary btn-lg" disabled={saving}>
              {saving ? 'Saving Profile...' : 'Save Donor Profile'}
            </button>
          </div>
        </form>

        {/* Eligibility & S3 Upload Card */}
        <div style={{ display: 'grid', gap: 20 }}>
          <div className="card">
            <h2 style={{ fontSize: '1.15rem', marginBottom: 12 }}>Age &amp; Medical Eligibility</h2>
            <div style={{ display: 'grid', gap: 10, fontSize: '0.9rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Age (18–65 years)</span>
                <span className={`badge ${isAgeEligible ? 'badge-green' : 'badge-red'}`}>
                  {isAgeEligible ? `OK (${ageNum} yrs)` : 'Outside Range'}
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Minimum Weight (&ge; 50 kg)</span>
                <span className={`badge ${isWeightEligible ? 'badge-green' : 'badge-amber'}`}>
                  {isWeightEligible ? `OK (${weightNum} kg)` : 'Below 50 kg'}
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>90-Day Donation Cooldown</span>
                <span className={`badge ${isCooldownClear ? 'badge-green' : 'badge-amber'}`}>
                  {daysSinceLastDonation === null
                    ? 'No Prior Record'
                    : isCooldownClear
                    ? `Cleared (${daysSinceLastDonation}d ago)`
                    : `${90 - daysSinceLastDonation}d remaining`}
                </span>
              </div>
            </div>
            <div className="alert alert-info" style={{ marginTop: 14, marginBottom: 0 }}>
              <AlertCircle size={17} style={{ flexShrink: 0 }} />
              <span>
                Self-reported eligibility only helps filter matches. Licensed blood banks always
                perform hemoglobin, BP, and infectious screening before donation.
              </span>
            </div>
          </div>

          <div className="card">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
              <UploadCloud size={22} color="#c81e1e" />
              <h2 style={{ fontSize: '1.15rem' }}>Donor Verification Document (Amazon S3)</h2>
            </div>
            <p style={{ fontSize: '0.88rem', color: 'var(--bb-text-muted)', marginBottom: 14 }}>
              Optionally upload a blood group card or donor certificate. Files are uploaded via
              private, time-limited S3 Pre-Signed URLs with public access blocked.
            </p>
            <input
              type="file"
              accept=".pdf,.png,.jpg,.jpeg"
              onChange={handleDocumentUpload}
              disabled={uploading}
            />
            {profile.s3DocKey && (
              <p className="form-hint" style={{ marginTop: 8 }}>
                Stored S3 Object Key: <code>{profile.s3DocKey}</code>
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
