import React, { useEffect, useState } from 'react';
import { Search, RotateCcw, Users, Building2 } from 'lucide-react';
import { BLOOD_GROUPS } from '../config/awsConfig';
import { apiClient } from '../services/api';
import { DonorCard } from '../components/DonorCard';
import { BloodBankCard } from '../components/BloodBankCard';
import { MedicalDisclaimerBanner } from '../components/MedicalDisclaimerBanner';

export function SearchDonorsPage() {
  const [bloodGroup, setBloodGroup] = useState('');
  const [city, setCity] = useState('');
  const [area, setArea] = useState('');
  const [pinCode, setPinCode] = useState('');
  const [onlyAvailable, setOnlyAvailable] = useState(true);
  const [sourceTab, setSourceTab] = useState('all'); // 'all' | 'banks' | 'donors'
  const [donors, setDonors] = useState([]);
  const [bloodBanks, setBloodBanks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function fetchResults(overrideFilters) {
    setLoading(true);
    setError('');
    try {
      const f = overrideFilters || { bloodGroup, city, area, pinCode, onlyAvailable };

      const donorParams = new URLSearchParams();
      if (f.bloodGroup) donorParams.set('bloodGroup', f.bloodGroup);
      if (f.city.trim()) donorParams.set('city', f.city.trim());
      if (f.area.trim()) donorParams.set('area', f.area.trim());
      if (f.pinCode.trim()) donorParams.set('pinCode', f.pinCode.trim());
      if (f.onlyAvailable) donorParams.set('availability', 'AVAILABLE');

      const bankParams = new URLSearchParams();
      if (f.bloodGroup) bankParams.set('bloodGroup', f.bloodGroup);
      if (f.city.trim()) bankParams.set('city', f.city.trim());
      if (f.area.trim()) bankParams.set('area', f.area.trim());
      if (f.pinCode.trim()) bankParams.set('pinCode', f.pinCode.trim());

      const [donorRes, bankRes] = await Promise.all([
        apiClient.get(`/donors/search?${donorParams.toString()}`),
        apiClient.get(`/blood-banks/search?${bankParams.toString()}`),
      ]);
      setDonors(donorRes.donors || []);
      setBloodBanks(bankRes.bloodBanks || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchResults();
  }, []);

  function handleSearch(e) {
    e.preventDefault();
    fetchResults();
  }

  function handleReset() {
    const clean = {
      bloodGroup: '',
      city: '',
      area: '',
      pinCode: '',
      onlyAvailable: true,
    };
    setBloodGroup('');
    setCity('');
    setArea('');
    setPinCode('');
    setOnlyAvailable(true);
    fetchResults(clean);
  }

  return (
    <div className="container section">
      <div className="section-header">
        <div>
          <h1 className="section-title">Search Blood Donors &amp; Verified Blood Banks</h1>
          <p className="section-subtitle">
            Find eligible voluntary donors and registered BloodBridge blood banks by blood group,
            city, area, and PIN code.
          </p>
        </div>
      </div>

      <MedicalDisclaimerBanner />

      <form onSubmit={handleSearch} className="card" style={{ marginBottom: 24 }}>
        <div className="grid-4" style={{ alignItems: 'end' }}>
          <div className="form-group">
            <label className="form-label">Blood Group</label>
            <select
              className="form-select"
              value={bloodGroup}
              onChange={(e) => setBloodGroup(e.target.value)}
            >
              <option value="">All Blood Groups</option>
              {BLOOD_GROUPS.map((bg) => (
                <option key={bg} value={bg}>
                  {bg}
                </option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label className="form-label">City</label>
            <input
              className="form-input"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="e.g. Bengaluru, Mumbai, Delhi"
            />
          </div>

          <div className="form-group">
            <label className="form-label">Area / Location</label>
            <input
              className="form-input"
              value={area}
              onChange={(e) => setArea(e.target.value)}
              placeholder="e.g. Richmond Circle, Indiranagar"
            />
          </div>

          <div className="form-group">
            <label className="form-label">PIN Code</label>
            <input
              className="form-input"
              value={pinCode}
              onChange={(e) => setPinCode(e.target.value)}
              placeholder="e.g. 560025"
              maxLength={10}
            />
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
            marginTop: 14,
          }}
        >
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontSize: '0.88rem',
              fontWeight: 600,
            }}
          >
            <input
              type="checkbox"
              checked={onlyAvailable}
              onChange={(e) => setOnlyAvailable(e.target.checked)}
            />
            Only Available Donors
          </label>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="submit" className="btn btn-primary">
              <Search size={16} />
              Search Donors &amp; Blood Banks
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleReset}
              title="Reset filters"
            >
              <RotateCcw size={16} />
              Reset
            </button>
          </div>
        </div>
      </form>

      {error && <div className="alert alert-error">{error}</div>}

      <div className="tabs">
        <button
          className={`tab-btn ${sourceTab === 'all' ? 'active' : ''}`}
          onClick={() => setSourceTab('all')}
        >
          All Matches ({donors.length + bloodBanks.length})
        </button>
        <button
          className={`tab-btn ${sourceTab === 'banks' ? 'active' : ''}`}
          onClick={() => setSourceTab('banks')}
        >
          <Building2 size={15} /> Verified Blood Banks ({bloodBanks.length})
        </button>
        <button
          className={`tab-btn ${sourceTab === 'donors' ? 'active' : ''}`}
          onClick={() => setSourceTab('donors')}
        >
          <Users size={15} /> Voluntary Donors ({donors.length})
        </button>
      </div>

      {loading ? (
        <div className="card">Searching donor and verified blood bank database...</div>
      ) : (
        <div style={{ display: 'grid', gap: 32 }}>
          {(sourceTab === 'all' || sourceTab === 'banks') && (
            <section>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
                <Building2 size={19} color="#c81e1e" />
                <h2 style={{ fontSize: '1.2rem' }}>
                  Verified Blood Banks &amp; Centres ({bloodBanks.length})
                </h2>
              </div>
              {bloodBanks.length === 0 ? (
                <div className="card" style={{ color: 'var(--bb-text-muted)' }}>
                  No verified blood banks match these blood group, city, area, or PIN code filters.
                </div>
              ) : (
                <div className="grid-2">
                  {bloodBanks.map((bank) => (
                    <BloodBankCard
                      key={bank.bloodBankId}
                      bank={bank}
                      selectedBloodGroup={bloodGroup}
                    />
                  ))}
                </div>
              )}
            </section>
          )}

          {(sourceTab === 'all' || sourceTab === 'donors') && (
            <section>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
                <Users size={19} color="#c81e1e" />
                <h2 style={{ fontSize: '1.2rem' }}>
                  Voluntary Blood Donors ({donors.length})
                </h2>
              </div>
              {donors.length === 0 ? (
                <div className="card" style={{ textAlign: 'center', padding: 32 }}>
                  <h3 style={{ marginBottom: 8 }}>No Matching Donors Found</h3>
                  <p style={{ color: 'var(--bb-text-muted)' }}>
                    Try broadening your area or PIN code, or submit an Emergency Blood Request so
                    matching donors get notified.
                  </p>
                </div>
              ) : (
                <div className="grid-3">
                  {donors.map((donor) => (
                    <DonorCard
                      key={donor.donorId}
                      donor={donor}
                      onReported={() => fetchResults()}
                    />
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
