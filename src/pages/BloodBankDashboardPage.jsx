import React, { useEffect, useState } from 'react';
import {
  Building2,
  Droplets,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Siren,
  Save,
  MapPin,
} from 'lucide-react';
import { BLOOD_GROUPS } from '../config/awsConfig';
import { apiClient } from '../services/api';

function buildEmptyInventory() {
  const inv = {};
  for (const bg of BLOOD_GROUPS) {
    inv[bg] = { available: 0, reserved: 0, unavailable: 0 };
  }
  return inv;
}

export function BloodBankDashboardPage() {
  const [tab, setTab] = useState('inventory');
  const [bank, setBank] = useState(null);
  const [inventory, setInventory] = useState(buildEmptyInventory);
  const [requests, setRequests] = useState([]);
  const [decisionNotes, setDecisionNotes] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function loadDashboard(isCancelled = () => false) {
    setLoading(true);
    setError('');
    try {
      const [meRes, reqRes] = await Promise.all([
        apiClient.get('/blood-banks/me'),
        apiClient.get('/blood-banks/me/requests'),
      ]);
      if (isCancelled()) return;
      setBank(meRes.bloodBank);
      setInventory({ ...buildEmptyInventory(), ...(meRes.bloodBank?.inventory || {}) });
      setRequests(reqRes.requests || []);
    } catch (err) {
      if (!isCancelled()) setError(err.message);
    } finally {
      if (!isCancelled()) setLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    loadDashboard(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, []);

  function updateUnit(bg, field, rawVal) {
    const val = Math.max(0, Math.min(5000, Number.parseInt(rawVal || '0', 10) || 0));
    setInventory((prev) => ({
      ...prev,
      [bg]: {
        ...(prev[bg] || { available: 0, reserved: 0, unavailable: 0 }),
        [field]: val,
      },
    }));
  }

  async function handleSaveInventory(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const res = await apiClient.put('/blood-banks/me/inventory', { inventory });
      setBank(res.bloodBank);
      setInventory({ ...buildEmptyInventory(), ...(res.bloodBank?.inventory || {}) });
      setSuccess(
        res.bloodBank?.inventoryPublished
          ? 'Blood inventory updated and published to verified location search.'
          : 'Blood inventory saved internally. It will be published once an Admin verifies your blood bank.'
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveProfile(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const res = await apiClient.put('/blood-banks/me', bank);
      setBank(res.bloodBank);
      setSuccess('Blood Bank profile and location updated.');
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleRequestDecision(requestId, status) {
    setError('');
    setSuccess('');
    try {
      await apiClient.patch(`/blood-banks/me/requests/${requestId}/status`, {
        status,
        note: decisionNotes[requestId] || '',
      });
      setSuccess(`Request ${requestId} updated to ${status}.`);
      loadDashboard();
    } catch (err) {
      setError(err.message);
    }
  }

  if (loading) {
    return (
      <div className="container section">
        <div className="card">Loading Blood Bank Dashboard...</div>
      </div>
    );
  }

  const totals = BLOOD_GROUPS.reduce(
    (acc, bg) => {
      const row = inventory[bg] || {};
      acc.available += Number(row.available || 0);
      acc.reserved += Number(row.reserved || 0);
      acc.unavailable += Number(row.unavailable || 0);
      return acc;
    },
    { available: 0, reserved: 0, unavailable: 0 }
  );

  const isVerified = bank?.verificationStatus === 'VERIFIED';

  return (
    <div className="container section">
      <div className="section-header">
        <div>
          <h1 className="section-title">{bank?.bloodBankName || 'Blood Bank Dashboard'}</h1>
          <p className="section-subtitle">
            <MapPin size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} />
            {bank?.location}, {bank?.city}, {bank?.state} {bank?.pinCode ? `(${bank.pinCode})` : ''}{' '}
            &bull; Contact: {bank?.contactPersonName}
          </p>
        </div>
        <span
          className={`badge ${
            isVerified
              ? 'badge-green'
              : bank?.verificationStatus === 'REJECTED'
              ? 'badge-red'
              : 'badge-amber'
          }`}
        >
          {isVerified ? 'Verified Blood Centre' : `Verification: ${bank?.verificationStatus}`}
        </span>
      </div>

      {/* Verification Status Banner */}
      {isVerified ? (
        <div className="alert alert-success">
          <ShieldCheck size={19} style={{ flexShrink: 0 }} />
          <div>
            <strong>Verified Blood Bank:</strong> Your centre is verified. Available, reserved, and
            unavailable blood units are published as verified in location-based blood searches.
          </div>
        </div>
      ) : (
        <div className="alert alert-warning">
          <AlertTriangle size={19} style={{ flexShrink: 0 }} />
          <div>
            <strong>Verification Status: {bank?.verificationStatus || 'PENDING'}.</strong>{' '}
            Unverified blood banks can manage their internal stock here, but{' '}
            <strong>cannot publish inventory as verified</strong> in public searches until an Admin
            approves your registration.
          </div>
        </div>
      )}

      {error && <div className="alert alert-error">{error}</div>}
      {success && (
        <div className="alert alert-success">
          <CheckCircle2 size={18} />
          <span>{success}</span>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid-4" style={{ marginBottom: 24 }}>
        <div className="stat-card">
          <div className="stat-icon" style={{ background: '#dcfce7', color: '#15803d' }}>
            <Droplets size={22} />
          </div>
          <div>
            <div className="stat-value">{totals.available}</div>
            <div className="stat-label">Available Units</div>
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-icon" style={{ background: '#fef3c7', color: '#b45309' }}>
            <Droplets size={22} />
          </div>
          <div>
            <div className="stat-value">{totals.reserved}</div>
            <div className="stat-label">Reserved Units</div>
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-icon" style={{ background: '#e2e8f0', color: '#334155' }}>
            <Droplets size={22} />
          </div>
          <div>
            <div className="stat-value">{totals.unavailable}</div>
            <div className="stat-label">Unavailable / Testing Units</div>
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-icon">
            <Siren size={22} />
          </div>
          <div>
            <div className="stat-value">{requests.length}</div>
            <div className="stat-label">Incoming Blood Requests</div>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="tabs">
        <button
          className={`tab-btn ${tab === 'inventory' ? 'active' : ''}`}
          onClick={() => setTab('inventory')}
        >
          <Droplets size={15} /> Blood Inventory
        </button>
        <button
          className={`tab-btn ${tab === 'requests' ? 'active' : ''}`}
          onClick={() => setTab('requests')}
        >
          <Siren size={15} /> Incoming Requests ({requests.length})
        </button>
        <button
          className={`tab-btn ${tab === 'profile' ? 'active' : ''}`}
          onClick={() => setTab('profile')}
        >
          <Building2 size={15} /> Centre Profile &amp; Location
        </button>
      </div>

      {/* Tab 1: Inventory Management */}
      {tab === 'inventory' && (
        <form onSubmit={handleSaveInventory} className="card">
          <div className="section-header" style={{ marginBottom: 16 }}>
            <div>
              <h2 style={{ fontSize: '1.2rem' }}>Manage Blood Stock by Group</h2>
              <p style={{ fontSize: '0.86rem', color: 'var(--bb-text-muted)' }}>
                Track available, reserved (cross-matched), and unavailable (quarantine/testing)
                blood units across all 8 ABO/Rh groups.
              </p>
            </div>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              <Save size={16} />
              {saving ? 'Saving Inventory...' : 'Save Inventory'}
            </button>
          </div>

          <div className="table-wrap">
            <table className="bb-table">
              <thead>
                <tr>
                  <th>Blood Group</th>
                  <th>Available Units</th>
                  <th>Reserved Units</th>
                  <th>Unavailable Units</th>
                  <th>Total Stock</th>
                </tr>
              </thead>
              <tbody>
                {BLOOD_GROUPS.map((bg) => {
                  const row = inventory[bg] || { available: 0, reserved: 0, unavailable: 0 };
                  const rowTotal =
                    Number(row.available || 0) +
                    Number(row.reserved || 0) +
                    Number(row.unavailable || 0);
                  return (
                    <tr key={bg}>
                      <td>
                        <span className="blood-badge">{bg}</span>
                      </td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          max={5000}
                          aria-label={`${bg} available units`}
                          className="form-input"
                          style={{ width: 110 }}
                          value={row.available}
                          onChange={(e) => updateUnit(bg, 'available', e.target.value)}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          max={5000}
                          aria-label={`${bg} reserved units`}
                          className="form-input"
                          style={{ width: 110 }}
                          value={row.reserved}
                          onChange={(e) => updateUnit(bg, 'reserved', e.target.value)}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          max={5000}
                          aria-label={`${bg} unavailable units`}
                          className="form-input"
                          style={{ width: 110 }}
                          value={row.unavailable}
                          onChange={(e) => updateUnit(bg, 'unavailable', e.target.value)}
                        />
                      </td>
                      <td>
                        <strong>{rowTotal}</strong> unit(s)
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </form>
      )}

      {/* Tab 2: Incoming Blood Requests */}
      {tab === 'requests' && (
        <div className="card">
          <h2 style={{ fontSize: '1.2rem', marginBottom: 14 }}>
            Incoming Blood Requests (Direct &amp; {bank?.city} Area)
          </h2>

          {requests.length === 0 ? (
            <p style={{ color: 'var(--bb-text-muted)' }}>
              No blood requests currently match your centre or city.
            </p>
          ) : (
            <div style={{ display: 'grid', gap: 14 }}>
              {requests.map((req) => {
                const currentStatus = req.bankStatus || req.status;
                return (
                  <div
                    key={req.requestId}
                    style={{
                      border: '1px solid var(--bb-border)',
                      borderRadius: 12,
                      padding: 16,
                      background: 'var(--bb-surface-muted)',
                      display: 'grid',
                      gap: 10,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <span className="blood-badge">{req.bloodGroup}</span>
                        <div>
                          <strong>{req.patientName}</strong> &bull; {req.unitsNeeded} unit(s) &bull;{' '}
                          <span className={`badge ${req.urgency === 'CRITICAL' ? 'badge-red' : 'badge-amber'}`}>
                            {req.urgency}
                          </span>
                          <div style={{ fontSize: '0.84rem', color: 'var(--bb-text-muted)' }}>
                            {req.hospitalName} &mdash; {req.city} ({req.pinCode}) &bull; Needed by{' '}
                            {req.requiredDate}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`badge ${
                          currentStatus === 'FULFILLED' || currentStatus === 'ACCEPTED'
                            ? 'badge-green'
                            : currentStatus === 'REJECTED'
                            ? 'badge-red'
                            : 'badge-amber'
                        }`}
                      >
                        {currentStatus}
                      </span>
                    </div>

                    <div style={{ fontSize: '0.84rem', color: 'var(--bb-text-muted)' }}>
                      Coordinator: <strong>{req.contactName}</strong> ({req.contactPhone})
                      {req.notes ? ` — "${req.notes}"` : ''}
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                      <input
                        className="form-input"
                        style={{ flex: 1, minWidth: 200 }}
                        placeholder="Optional status note (e.g. Units reserved at Counter 2)"
                        value={decisionNotes[req.requestId] ?? req.bankDecisionNote ?? ''}
                        onChange={(e) =>
                          setDecisionNotes((prev) => ({
                            ...prev,
                            [req.requestId]: e.target.value,
                          }))
                        }
                      />
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => handleRequestDecision(req.requestId, 'ACCEPTED')}
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => handleRequestDecision(req.requestId, 'RESERVED')}
                      >
                        Reserve
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => handleRequestDecision(req.requestId, 'FULFILLED')}
                      >
                        Fulfilled
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => handleRequestDecision(req.requestId, 'REJECTED')}
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Profile & Location */}
      {tab === 'profile' && bank && (
        <form onSubmit={handleSaveProfile} className="card form-grid">
          <h2 className="form-group full" style={{ fontSize: '1.2rem' }}>
            Blood Bank Profile &amp; Location Details
          </h2>

          <div className="form-group full">
            <label className="form-label">Blood Bank Name</label>
            <input
              className="form-input"
              required
              value={bank.bloodBankName || ''}
              onChange={(e) => setBank({ ...bank, bloodBankName: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label className="form-label">Authorized Contact Person</label>
            <input
              className="form-input"
              required
              value={bank.contactPersonName || ''}
              onChange={(e) => setBank({ ...bank, contactPersonName: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label className="form-label">Phone Number</label>
            <input
              className="form-input"
              required
              value={bank.phone || ''}
              onChange={(e) => setBank({ ...bank, phone: e.target.value })}
            />
          </div>

          <div className="form-group full">
            <label className="form-label">Street Address</label>
            <input
              className="form-input"
              required
              value={bank.address || ''}
              onChange={(e) => setBank({ ...bank, address: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label className="form-label">City</label>
            <input
              className="form-input"
              required
              value={bank.city || ''}
              onChange={(e) => setBank({ ...bank, city: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label className="form-label">State</label>
            <input
              className="form-input"
              required
              value={bank.state || ''}
              onChange={(e) => setBank({ ...bank, state: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label className="form-label">Location / Area Landmark</label>
            <input
              className="form-input"
              required
              value={bank.location || ''}
              onChange={(e) => setBank({ ...bank, location: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label className="form-label">PIN Code</label>
            <input
              className="form-input"
              value={bank.pinCode || ''}
              onChange={(e) => setBank({ ...bank, pinCode: e.target.value })}
            />
          </div>

          <div className="form-group full">
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Updating...' : 'Save Blood Bank Profile'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
