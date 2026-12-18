import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  Users,
  Siren,
  Flag,
  BellRing,
  Building2,
  UserCog,
} from 'lucide-react';
import { apiClient } from '../services/api';
import { useAuth } from '../context/AuthContext';

export function AdminDashboardPage() {
  const { user: currentUser } = useAuth();
  const [tab, setTab] = useState('donors');
  const [overview, setOverview] = useState(null);
  const [users, setUsers] = useState([]);
  const [donors, setDonors] = useState([]);
  const [bloodBanks, setBloodBanks] = useState([]);
  const [requests, setRequests] = useState([]);
  const [reports, setReports] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function loadAll(isCancelled = () => false) {
    setLoading(true);
    setError('');
    try {
      const [ov, uRes, dRes, bbRes, reqRes, repRes] = await Promise.all([
        apiClient.get('/admin/overview'),
        apiClient.get('/admin/users'),
        apiClient.get('/admin/donors'),
        apiClient.get('/admin/blood-banks'),
        apiClient.get('/admin/requests'),
        apiClient.get('/admin/reports'),
      ]);
      if (isCancelled()) return;
      setError('');
      setOverview(ov.stats);
      setNotifications(ov.recentNotifications || []);
      setUsers(uRes.users || []);
      setDonors(dRes.donors || []);
      setBloodBanks(bbRes.bloodBanks || []);
      setRequests(reqRes.requests || []);
      setReports(repRes.reports || []);
    } catch (err) {
      if (!isCancelled()) setError(err.message);
    } finally {
      if (!isCancelled()) setLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    loadAll(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleToggleAvailability(donorId, nextStatus) {
    try {
      await apiClient.patch(`/admin/donors/${donorId}/availability`, {
        availabilityStatus: nextStatus,
      });
      loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleReviewReport(reportId, decision) {
    try {
      await apiClient.patch(`/admin/reports/${reportId}`, { decision });
      loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleVerifyBloodBank(bloodBankId, verificationStatus) {
    try {
      await apiClient.patch(`/admin/blood-banks/${bloodBankId}/verification`, {
        verificationStatus,
      });
      loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleUpdateUserStatus(userId, accountStatus) {
    try {
      await apiClient.patch(`/admin/users/${userId}/status`, { accountStatus });
      loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  if (loading) {
    return (
      <div className="container section">
        <div className="card">Loading Admin Dashboard...</div>
      </div>
    );
  }

  return (
    <div className="container section">
      <div className="section-header">
        <div>
          <h1 className="section-title">Admin Operations &amp; Moderation Dashboard</h1>
          <p className="section-subtitle">
            Protected by Amazon Cognito Admins group authorization. Manage donor availability,
            monitor emergency requests, and review reported accounts.
          </p>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={() => loadAll()}>
          Refresh Metrics
        </button>
      </div>

      {error && (
        <div className="alert alert-error" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{error}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => loadAll()}>
            Retry
          </button>
        </div>
      )}

      {/* KPI Cards */}
      {overview && (
        <div className="grid-4" style={{ marginBottom: 24 }}>
          <div className="stat-card">
            <div className="stat-icon">
              <Users size={22} />
            </div>
            <div>
              <div className="stat-value">{overview.totalDonors}</div>
              <div className="stat-label">{overview.availableDonors} Available Donors</div>
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-icon">
              <Building2 size={22} />
            </div>
            <div>
              <div className="stat-value">{overview.verifiedBloodBanks ?? 0}</div>
              <div className="stat-label">
                Verified Banks ({overview.pendingBloodBanks ?? 0} pending)
              </div>
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-icon">
              <Siren size={22} />
            </div>
            <div>
              <div className="stat-value">{overview.openRequests}</div>
              <div className="stat-label">Open Requests ({overview.totalRequests} total)</div>
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-icon">
              <Flag size={22} />
            </div>
            <div>
              <div className="stat-value">{overview.pendingReports}</div>
              <div className="stat-label">Pending Suspicious Reports</div>
            </div>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="tabs">
        <button className={`tab-btn ${tab === 'donors' ? 'active' : ''}`} onClick={() => setTab('donors')}>
          <Users size={15} /> Registered Donors ({donors.length})
        </button>
        <button className={`tab-btn ${tab === 'bloodBanks' ? 'active' : ''}`} onClick={() => setTab('bloodBanks')}>
          <Building2 size={15} /> Blood Banks ({bloodBanks.length})
        </button>
        <button className={`tab-btn ${tab === 'requests' ? 'active' : ''}`} onClick={() => setTab('requests')}>
          <Siren size={15} /> Blood Requests ({requests.length})
        </button>
        <button className={`tab-btn ${tab === 'reports' ? 'active' : ''}`} onClick={() => setTab('reports')}>
          <Flag size={15} /> Reported Accounts ({reports.length})
        </button>
        <button className={`tab-btn ${tab === 'users' ? 'active' : ''}`} onClick={() => setTab('users')}>
          <UserCog size={15} /> User Accounts ({users.length})
        </button>
        <button className={`tab-btn ${tab === 'sns' ? 'active' : ''}`} onClick={() => setTab('sns')}>
          <ShieldCheck size={15} /> SNS Delivery Logs ({notifications.length})
        </button>
      </div>

      {/* User Accounts Management Table */}
      {tab === 'users' && (
        <div className="table-wrap">
          <table className="bb-table">
            <thead>
              <tr>
                <th>Account</th>
                <th>Role</th>
                <th>Account Status</th>
                <th>User ID</th>
                <th>Admin Control</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const isSelf = u.userId === currentUser?.userId;
                const isSuspended = (u.accountStatus || 'ACTIVE').toUpperCase() !== 'ACTIVE';
                return (
                  <tr key={u.userId}>
                    <td>
                      <strong>{u.fullName}</strong>
                      <div style={{ fontSize: '0.78rem', color: 'var(--bb-text-muted)' }}>
                        {u.email}
                      </div>
                    </td>
                    <td>
                      <span className="badge badge-slate">{u.role}</span>
                    </td>
                    <td>
                      <span className={`badge ${isSuspended ? 'badge-red' : 'badge-green'}`}>
                        {u.accountStatus || 'ACTIVE'}
                      </span>
                    </td>
                    <td><code>{u.userId}</code></td>
                    <td>
                      {isSelf ? (
                        <span style={{ fontSize: '0.82rem', color: 'var(--bb-text-muted)' }}>
                          Current Admin
                        </span>
                      ) : isSuspended ? (
                        <button
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleUpdateUserStatus(u.userId, 'ACTIVE')}
                        >
                          Reactivate
                        </button>
                      ) : (
                        <button
                          className="btn btn-outline btn-sm"
                          onClick={() => handleUpdateUserStatus(u.userId, 'SUSPENDED')}
                        >
                          Suspend
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Donors Table */}
      {tab === 'donors' && (
        <div className="table-wrap">
          <table className="bb-table">
            <thead>
              <tr>
                <th>Donor</th>
                <th>Blood</th>
                <th>City &amp; PIN</th>
                <th>Eligibility</th>
                <th>Availability</th>
                <th>Admin Action</th>
              </tr>
            </thead>
            <tbody>
              {donors.map((d) => (
                <tr key={d.donorId}>
                  <td>
                    <strong>{d.fullName}</strong>
                    <div style={{ fontSize: '0.78rem', color: 'var(--bb-text-muted)' }}>
                      Consent: {d.consentToShareContact ? 'Yes' : 'Relay Only'}
                    </div>
                  </td>
                  <td>
                    <span className="blood-badge" style={{ minWidth: 38, height: 30, fontSize: '0.84rem' }}>
                      {d.bloodGroup}
                    </span>
                  </td>
                  <td>
                    {d.city} ({d.pinCode})
                  </td>
                  <td>
                    <span className={`badge ${d.isEligible ? 'badge-green' : 'badge-amber'}`}>
                      {d.isEligible ? 'Eligible' : 'Review'}
                    </span>
                  </td>
                  <td>
                    <span
                      className={`badge ${
                        d.availabilityStatus === 'AVAILABLE'
                          ? 'badge-green'
                          : d.availabilityStatus === 'COOLDOWN'
                          ? 'badge-amber'
                          : 'badge-slate'
                      }`}
                    >
                      {d.availabilityStatus}
                    </span>
                  </td>
                  <td>
                    <select
                      className="form-select"
                      style={{ width: 155, padding: '6px 10px', fontSize: '0.84rem' }}
                      value={d.availabilityStatus}
                      onChange={(e) => handleToggleAvailability(d.donorId, e.target.value)}
                    >
                      <option value="AVAILABLE">Set AVAILABLE</option>
                      <option value="COOLDOWN">Set COOLDOWN</option>
                      <option value="UNAVAILABLE">Set UNAVAILABLE</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Blood Banks Table */}
      {tab === 'bloodBanks' && (
        <div className="table-wrap">
          <table className="bb-table">
            <thead>
              <tr>
                <th>Blood Bank / Centre</th>
                <th>Contact Person</th>
                <th>Location</th>
                <th>Verification Status</th>
                <th>Admin Verification</th>
              </tr>
            </thead>
            <tbody>
              {bloodBanks.map((b) => (
                <tr key={b.bloodBankId}>
                  <td>
                    <strong>{b.bloodBankName}</strong>
                    <div style={{ fontSize: '0.78rem', color: 'var(--bb-text-muted)' }}>
                      {b.email}
                    </div>
                  </td>
                  <td>
                    {b.contactPersonName}
                    <div style={{ fontSize: '0.78rem', color: 'var(--bb-text-muted)' }}>
                      {b.phone}
                    </div>
                  </td>
                  <td>
                    {b.location}, {b.city}, {b.state} {b.pinCode ? `(${b.pinCode})` : ''}
                  </td>
                  <td>
                    <span
                      className={`badge ${
                        b.verificationStatus === 'VERIFIED'
                          ? 'badge-green'
                          : b.verificationStatus === 'REJECTED'
                          ? 'badge-red'
                          : 'badge-amber'
                      }`}
                    >
                      {b.verificationStatus}
                    </span>
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {b.verificationStatus !== 'VERIFIED' && (
                        <button
                          className="btn btn-primary btn-sm"
                          onClick={() => handleVerifyBloodBank(b.bloodBankId, 'VERIFIED')}
                        >
                          Verify
                        </button>
                      )}
                      {b.verificationStatus !== 'REJECTED' && (
                        <button
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleVerifyBloodBank(b.bloodBankId, 'REJECTED')}
                        >
                          Reject
                        </button>
                      )}
                      {b.verificationStatus !== 'PENDING' && (
                        <button
                          className="btn btn-outline btn-sm"
                          onClick={() => handleVerifyBloodBank(b.bloodBankId, 'PENDING')}
                        >
                          Set Pending
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Requests Monitor */}
      {tab === 'requests' && (
        <div className="table-wrap">
          <table className="bb-table">
            <thead>
              <tr>
                <th>Patient / Hospital</th>
                <th>Group &amp; Units</th>
                <th>Location</th>
                <th>Urgency</th>
                <th>Donors Alerted</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {requests.map((r) => (
                <tr key={r.requestId}>
                  <td>
                    <strong>{r.patientName}</strong>
                    <div style={{ fontSize: '0.78rem', color: 'var(--bb-text-muted)' }}>
                      {r.hospitalName}
                    </div>
                  </td>
                  <td>
                    <strong>{r.bloodGroup}</strong> ({r.unitsNeeded} unit)
                  </td>
                  <td>
                    {r.city} ({r.pinCode})
                  </td>
                  <td>
                    <span className={`badge ${r.urgency === 'CRITICAL' ? 'badge-red' : 'badge-amber'}`}>
                      {r.urgency}
                    </span>
                  </td>
                  <td>{r.matchedDonorCount ?? 0}</td>
                  <td>
                    <span
                      className={`badge ${
                        r.status === 'FULFILLED' || r.status === 'ACCEPTED'
                          ? 'badge-green'
                          : r.status === 'REJECTED'
                          ? 'badge-red'
                          : 'badge-amber'
                      }`}
                    >
                      {r.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Reported Accounts */}
      {tab === 'reports' && (
        <div className="table-wrap">
          <table className="bb-table">
            <thead>
              <tr>
                <th>Target</th>
                <th>Reason</th>
                <th>Details</th>
                <th>Status</th>
                <th>Moderation Action</th>
              </tr>
            </thead>
            <tbody>
              {reports.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ textAlign: 'center', padding: 24 }}>
                    No reported accounts or requests.
                  </td>
                </tr>
              ) : (
                reports.map((rep) => (
                  <tr key={rep.reportId}>
                    <td>
                      <strong>{rep.targetType}</strong>
                      <div style={{ fontSize: '0.78rem', color: 'var(--bb-text-muted)' }}>
                        {rep.targetId}
                      </div>
                    </td>
                    <td>{rep.reason}</td>
                    <td>{rep.details}</td>
                    <td>
                      <span
                        className={`badge ${
                          rep.status === 'PENDING'
                            ? 'badge-red'
                            : rep.status === 'RESOLVED_SUSPENDED'
                            ? 'badge-amber'
                            : 'badge-green'
                        }`}
                      >
                        {rep.status}
                      </span>
                    </td>
                    <td>
                      {rep.status === 'PENDING' ? (
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            className="btn btn-primary btn-sm"
                            onClick={() => handleReviewReport(rep.reportId, 'SUSPEND_TARGET')}
                          >
                            Suspend Donor
                          </button>
                          <button
                            className="btn btn-secondary btn-sm"
                            onClick={() => handleReviewReport(rep.reportId, 'DISMISS')}
                          >
                            Dismiss
                          </button>
                        </div>
                      ) : (
                        <span style={{ fontSize: '0.82rem', color: 'var(--bb-text-muted)' }}>
                          Reviewed
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* SNS Logs */}
      {tab === 'sns' && (
        <div className="table-wrap">
          <table className="bb-table">
            <thead>
              <tr>
                <th>Notification ID</th>
                <th>Request ID</th>
                <th>Channel</th>
                <th>Status</th>
                <th>Summary</th>
              </tr>
            </thead>
            <tbody>
              {notifications.map((n) => (
                <tr key={n.notificationId}>
                  <td><code>{n.notificationId}</code></td>
                  <td><code>{n.requestId}</code></td>
                  <td>{n.channel}</td>
                  <td>
                    <span
                      className={`badge ${
                        n.status === 'SENT'
                          ? 'badge-green'
                          : n.status === 'SANDBOX_SKIPPED'
                          ? 'badge-amber'
                          : 'badge-red'
                      }`}
                    >
                      {n.status}
                    </span>
                  </td>
                  <td>{n.messageSummary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
