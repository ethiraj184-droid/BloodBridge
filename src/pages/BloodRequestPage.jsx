import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Siren, BellRing, CheckCircle2, Calendar, Building2 } from 'lucide-react';
import { BLOOD_GROUPS } from '../config/awsConfig';
import { apiClient } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { MedicalDisclaimerBanner } from '../components/MedicalDisclaimerBanner';

export function BloodRequestPage() {
  const { isAuthenticated } = useAuth();
  const [searchParams] = useSearchParams();
  const [verifiedBanks, setVerifiedBanks] = useState([]);
  const [form, setForm] = useState({
    patientName: '',
    bloodGroup: searchParams.get('bloodGroup') || 'O+',
    unitsNeeded: 1,
    urgency: 'URGENT',
    hospitalName: '',
    city: searchParams.get('city') || '',
    area: '',
    pinCode: searchParams.get('pinCode') || '',
    requiredDate: new Date().toISOString().split('T')[0],
    contactName: '',
    contactPhone: '',
    targetBloodBankId: searchParams.get('bloodBankId') || '',
    notes: '',
    medicalAck: false,
  });
  const [myRequests, setMyRequests] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  async function loadRequests() {
    if (!isAuthenticated) return;
    try {
      const res = await apiClient.get('/requests');
      setMyRequests(res.requests || []);
    } catch {
      // ignore on unauthenticated view
    }
  }

  useEffect(() => {
    apiClient
      .get('/blood-banks/search')
      .then((res) => setVerifiedBanks(res.bloodBanks || []))
      .catch(() => setVerifiedBanks([]));
  }, []);

  useEffect(() => {
    loadRequests();
  }, [isAuthenticated]);

  function updateField(key, value) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setResult(null);

    if (!form.medicalAck) {
      setError('Please acknowledge the hospital blood-bank verification notice.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiClient.post('/requests', form);
      setResult(res);
      loadRequests();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleMarkFulfilled(requestId) {
    try {
      await apiClient.patch(`/requests/${requestId}/status`, { status: 'FULFILLED' });
      loadRequests();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="container section">
      <div className="section-header">
        <div>
          <h1 className="section-title">Submit Blood Request</h1>
          <p className="section-subtitle">
            Requests are stored in Amazon DynamoDB and automatically trigger Amazon SNS alerts to
            matching eligible donors.
          </p>
        </div>
      </div>

      <MedicalDisclaimerBanner />

      <div className="grid-2" style={{ alignItems: 'start' }}>
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
            <Siren size={22} color="#c81e1e" />
            <h2 style={{ fontSize: '1.2rem' }}>Patient &amp; Hospital Details</h2>
          </div>

          {!isAuthenticated ? (
            <div className="alert alert-info" style={{ flexDirection: 'column' }}>
              <p>
                To prevent spam and protect donors, please sign in before submitting a blood
                request.
              </p>
              <Link to="/auth" className="btn btn-primary btn-sm">
                Sign In or Register
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="form-grid">
              {error && (
                <div className="alert alert-error form-group full">{error}</div>
              )}
              {result && (
                <div className="alert alert-success form-group full" style={{ flexDirection: 'column' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
                    <CheckCircle2 size={18} />
                    Blood Request Saved (ID: {result.request.requestId})
                  </div>
                  <div style={{ fontSize: '0.88rem' }}>
                    <BellRing size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                    Matched <strong>{result.notifications?.matchedDonors ?? 0}</strong> eligible
                    donor(s) in {result.request.city}. SNS Dispatch Status:{' '}
                    <strong>{result.notifications?.summary}</strong>
                  </div>
                </div>
              )}

              <div className="form-group">
                <label className="form-label">Patient Reference Name</label>
                <input
                  className="form-input"
                  required
                  value={form.patientName}
                  onChange={(e) => updateField('patientName', e.target.value)}
                  placeholder="e.g. Rohan Verma"
                />
              </div>

              <div className="form-group">
                <label className="form-label">Required Blood Group</label>
                <select
                  className="form-select"
                  value={form.bloodGroup}
                  onChange={(e) => updateField('bloodGroup', e.target.value)}
                >
                  {BLOOD_GROUPS.map((bg) => (
                    <option key={bg} value={bg}>
                      {bg}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">Units Needed</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  className="form-input"
                  required
                  value={form.unitsNeeded}
                  onChange={(e) => updateField('unitsNeeded', Number(e.target.value))}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Urgency Level</label>
                <select
                  className="form-select"
                  value={form.urgency}
                  onChange={(e) => updateField('urgency', e.target.value)}
                >
                  <option value="CRITICAL">CRITICAL (Immediate / ICU)</option>
                  <option value="URGENT">URGENT (Within 24 hours)</option>
                  <option value="STANDARD">STANDARD (Scheduled Surgery)</option>
                </select>
              </div>

              <div className="form-group full">
                <label className="form-label">Hospital Name</label>
                <input
                  className="form-input"
                  required
                  value={form.hospitalName}
                  onChange={(e) => updateField('hospitalName', e.target.value)}
                  placeholder="e.g. Apollo Specialty Hospital"
                />
              </div>

              <div className="form-group">
                <label className="form-label">City</label>
                <input
                  className="form-input"
                  required
                  value={form.city}
                  onChange={(e) => updateField('city', e.target.value)}
                  placeholder="e.g. Bengaluru"
                />
              </div>

              <div className="form-group">
                <label className="form-label">Area / Locality</label>
                <input
                  className="form-input"
                  value={form.area}
                  onChange={(e) => updateField('area', e.target.value)}
                  placeholder="e.g. Indiranagar"
                />
              </div>

              <div className="form-group">
                <label className="form-label">PIN Code</label>
                <input
                  className="form-input"
                  required
                  pattern="[0-9]{4,10}"
                  value={form.pinCode}
                  onChange={(e) => updateField('pinCode', e.target.value)}
                  placeholder="e.g. 560038"
                />
              </div>

              <div className="form-group">
                <label className="form-label">Required Date</label>
                <input
                  type="date"
                  className="form-input"
                  required
                  value={form.requiredDate}
                  onChange={(e) => updateField('requiredDate', e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Coordinator Contact Name</label>
                <input
                  className="form-input"
                  required
                  value={form.contactName}
                  onChange={(e) => updateField('contactName', e.target.value)}
                  placeholder="Family member or hospital desk"
                />
              </div>

              <div className="form-group">
                <label className="form-label">Coordinator Phone</label>
                <input
                  className="form-input"
                  required
                  value={form.contactPhone}
                  onChange={(e) => updateField('contactPhone', e.target.value)}
                  placeholder="+91 98XXXXXXXX"
                />
              </div>

              <div className="form-group full">
                <label className="form-label">Target Verified Blood Bank (Optional)</label>
                <select
                  className="form-select"
                  value={form.targetBloodBankId}
                  onChange={(e) => updateField('targetBloodBankId', e.target.value)}
                >
                  <option value="">Broadcast to Matching Donors &amp; Local Blood Banks</option>
                  {verifiedBanks.map((bank) => (
                    <option key={bank.bloodBankId} value={bank.bloodBankId}>
                      {bank.bloodBankName} — {bank.city} ({bank.location})
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group full">
                <label className="form-label">Additional Notes (Optional)</label>
                <textarea
                  className="form-textarea"
                  rows={2}
                  value={form.notes}
                  onChange={(e) => updateField('notes', e.target.value)}
                  placeholder="Ward number, blood bank counter timing..."
                />
              </div>

              <div className="form-group full">
                <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: '0.86rem' }}>
                  <input
                    type="checkbox"
                    checked={form.medicalAck}
                    onChange={(e) => updateField('medicalAck', e.target.checked)}
                    style={{ marginTop: 4 }}
                  />
                  <span>
                    I understand BloodBridge only coordinates voluntary donor notifications and all
                    blood units must be screened and cross-matched by a licensed hospital blood bank.
                  </span>
                </label>
              </div>

              <div className="form-group full">
                <button type="submit" className="btn btn-primary btn-lg" disabled={submitting}>
                  {submitting ? 'Submitting & Triggering SNS Alerts...' : 'Submit Blood Request'}
                </button>
              </div>
            </form>
          )}
        </div>

        {/* My Requests List */}
        <div className="card">
          <h2 style={{ fontSize: '1.2rem', marginBottom: 14 }}>Your Submitted Requests</h2>
          {!isAuthenticated ? (
            <p style={{ color: 'var(--bb-text-muted)', fontSize: '0.9rem' }}>
              Sign in to view and manage your blood requests.
            </p>
          ) : myRequests.length === 0 ? (
            <p style={{ color: 'var(--bb-text-muted)', fontSize: '0.9rem' }}>
              No blood requests submitted yet.
            </p>
          ) : (
            <div style={{ display: 'grid', gap: 12 }}>
              {myRequests.map((req) => (
                <div
                  key={req.requestId}
                  style={{
                    border: '1px solid var(--bb-border)',
                    borderRadius: 12,
                    padding: 14,
                    background: 'var(--bb-surface-muted)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span className="blood-badge">{req.bloodGroup}</span>
                      <div>
                        <strong>{req.patientName}</strong>
                        <div style={{ fontSize: '0.82rem', color: 'var(--bb-text-muted)' }}>
                          {req.unitsNeeded} unit(s) &bull; {req.urgency}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`badge ${
                        req.status === 'FULFILLED' || req.status === 'ACCEPTED'
                          ? 'badge-green'
                          : req.status === 'REJECTED'
                          ? 'badge-red'
                          : 'badge-amber'
                      }`}
                    >
                      {req.status}
                    </span>
                  </div>
                  <div style={{ fontSize: '0.84rem', color: 'var(--bb-text-muted)', display: 'grid', gap: 4 }}>
                    <span>
                      <Building2 size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                      {req.hospitalName}, {req.city} ({req.pinCode})
                    </span>
                    <span>
                      <Calendar size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                      Required by: {req.requiredDate} &bull; Donors alerted: {req.matchedDonorCount ?? 0}
                    </span>
                    {req.targetBloodBankName && (
                      <span>
                        Blood Bank: <strong>{req.targetBloodBankName}</strong>
                        {req.bloodBankDecisionNote ? ` — "${req.bloodBankDecisionNote}"` : ''}
                      </span>
                    )}
                  </div>
                  {req.status === 'OPEN' && (
                    <button
                      className="btn btn-outline btn-sm"
                      style={{ marginTop: 10 }}
                      onClick={() => handleMarkFulfilled(req.requestId)}
                    >
                      Mark as Fulfilled
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
