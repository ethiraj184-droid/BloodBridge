import React, { useState } from 'react';
import { MapPin, ShieldCheck, PhoneCall, Flag, CheckCircle2, Lock } from 'lucide-react';
import { apiClient } from '../services/api';
import { useAuth } from '../context/AuthContext';

export function DonorCard({ donor, onReported }) {
  const { isAuthenticated } = useAuth();
  const [contactOpen, setContactOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [hospitalName, setHospitalName] = useState('');
  const [message, setMessage] = useState('');
  const [contactResult, setContactResult] = useState(null);
  const [reportReason, setReportReason] = useState('INCORRECT_INFO');
  const [reportDetails, setReportDetails] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const availabilityBadge =
    donor.availabilityStatus === 'AVAILABLE' ? (
      <span className="badge badge-green">Available</span>
    ) : donor.availabilityStatus === 'COOLDOWN' ? (
      <span className="badge badge-amber">Cooldown</span>
    ) : (
      <span className="badge badge-slate">Unavailable</span>
    );

  async function handleContactSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg('');
    try {
      const res = await apiClient.post(`/donors/${donor.donorId}/contact-request`, {
        hospitalName,
        message,
      });
      setContactResult(res);
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReportSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg('');
    try {
      await apiClient.post('/reports', {
        targetType: 'DONOR',
        targetId: donor.donorId,
        reason: reportReason,
        details: reportDetails,
      });
      setStatusMsg('Report submitted for admin review.');
      setReportOpen(false);
      onReported?.();
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <article className="card card-hover" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span className="blood-badge">{donor.bloodGroup}</span>
          <div>
            <h3 style={{ fontSize: '1.06rem', fontWeight: 700 }}>{donor.displayName}</h3>
            <p style={{ fontSize: '0.82rem', color: 'var(--bb-text-muted)' }}>
              Age {donor.ageGroup || '18–65'} &bull;{' '}
              {donor.isEligible ? 'Medically Eligible Range' : 'Eligibility Pending'}
            </p>
          </div>
        </div>
        {availabilityBadge}
      </div>

      <div style={{ display: 'grid', gap: 8, fontSize: '0.88rem', color: 'var(--bb-text-muted)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <MapPin size={16} color="#c81e1e" />
          <span>
            {donor.area ? `${donor.area}, ` : ''}
            <strong>{donor.city}</strong> &mdash; PIN {donor.pinCode}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {donor.consentToShareContact ? (
            <ShieldCheck size={16} color="#15803d" />
          ) : (
            <Lock size={16} color="#64748b" />
          )}
          <span>
            Preferred contact: <strong>{donor.contactPreferenceLabel}</strong>{' '}
            ({donor.consentToShareContact ? 'Consent enabled' : 'Platform relay only'})
          </span>
        </div>
      </div>

      {statusMsg && (
        <div className="alert alert-success" style={{ marginBottom: 0, padding: '8px 12px' }}>
          <CheckCircle2 size={16} />
          <span>{statusMsg}</span>
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, marginTop: 'auto', paddingTop: 6 }}>
        <button
          className="btn btn-primary btn-sm"
          style={{ flex: 1 }}
          disabled={donor.availabilityStatus !== 'AVAILABLE'}
          onClick={() => {
            setErrorMsg('');
            setContactResult(null);
            setContactOpen(true);
          }}
        >
          <PhoneCall size={15} />
          {donor.availabilityStatus === 'AVAILABLE' ? 'Request Contact' : 'Currently Unavailable'}
        </button>

        <button
          className="btn btn-secondary btn-sm"
          title="Report suspicious profile"
          onClick={() => {
            setErrorMsg('');
            setReportOpen(true);
          }}
        >
          <Flag size={14} />
        </button>
      </div>

      {/* Consent-Based Contact Modal */}
      {contactOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-card">
            <h3 style={{ marginBottom: 6 }}>Request Contact — {donor.displayName}</h3>
            <p style={{ fontSize: '0.86rem', color: 'var(--bb-text-muted)', marginBottom: 14 }}>
              For donor privacy, personal numbers are never shown publicly. Submitting this request
              logs a consent-checked relay notification via Amazon SNS.
            </p>

            {!isAuthenticated ? (
              <div className="alert alert-info">
                Please login as a recipient or donor to send a verified contact request.
              </div>
            ) : contactResult ? (
              <div className="alert alert-success">
                <CheckCircle2 size={18} />
                <div>
                  <strong>{contactResult.message}</strong>
                  {contactResult.sharedContact && (
                    <div style={{ marginTop: 6, fontSize: '0.86rem' }}>
                      Consent-approved contact: <strong>{contactResult.sharedContact}</strong>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <form onSubmit={handleContactSubmit} style={{ display: 'grid', gap: 12 }}>
                {errorMsg && <div className="alert alert-error">{errorMsg}</div>}
                <div className="form-group">
                  <label className="form-label">Hospital / Medical Center Name</label>
                  <input
                    className="form-input"
                    required
                    value={hospitalName}
                    onChange={(e) => setHospitalName(e.target.value)}
                    placeholder="e.g. City General Hospital"
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Urgency Note</label>
                  <textarea
                    className="form-textarea"
                    rows={3}
                    required
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Briefly explain patient requirement and timing..."
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setContactOpen(false)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={submitting}>
                    {submitting ? 'Sending...' : 'Send Consent Request'}
                  </button>
                </div>
              </form>
            )}

            {(contactResult || !isAuthenticated) && (
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
                <button className="btn btn-secondary" onClick={() => setContactOpen(false)}>
                  Close
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Report Modal */}
      {reportOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-card">
            <h3 style={{ marginBottom: 8 }}>Report Suspicious Profile</h3>
            {!isAuthenticated ? (
              <div className="alert alert-info">Please login to submit a moderation report.</div>
            ) : (
              <form onSubmit={handleReportSubmit} style={{ display: 'grid', gap: 12 }}>
                {errorMsg && <div className="alert alert-error">{errorMsg}</div>}
                <div className="form-group">
                  <label className="form-label">Reason</label>
                  <select
                    className="form-select"
                    value={reportReason}
                    onChange={(e) => setReportReason(e.target.value)}
                  >
                    <option value="INCORRECT_INFO">Incorrect / Fake Blood Group or Location</option>
                    <option value="MONETARY_DEMAND">Asking for Money (Illegal / Prohibited)</option>
                    <option value="HARASSMENT">Suspicious or Abusive Behaviour</option>
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Details</label>
                  <textarea
                    className="form-textarea"
                    rows={3}
                    required
                    value={reportDetails}
                    onChange={(e) => setReportDetails(e.target.value)}
                    placeholder="Describe the issue for admin review..."
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setReportOpen(false)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={submitting}>
                    {submitting ? 'Submitting...' : 'Submit Report'}
                  </button>
                </div>
              </form>
            )}
            {!isAuthenticated && (
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
                <button className="btn btn-secondary" onClick={() => setReportOpen(false)}>
                  Close
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </article>
  );
}
