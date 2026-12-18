import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Search,
  UserPlus,
  Siren,
  ShieldCheck,
  BellRing,
  MapPin,
  Droplets,
  Clock,
  ArrowRight,
  HeartPulse,
} from 'lucide-react';
import { apiClient } from '../services/api';
import { MedicalDisclaimerBanner } from '../components/MedicalDisclaimerBanner';

export function HomePage() {
  const [recentRequests, setRecentRequests] = useState([]);

  useEffect(() => {
    apiClient
      .get('/requests?limit=3&public=true')
      .then((res) => setRecentRequests(res.requests || []))
      .catch(() => setRecentRequests([]));
  }, []);

  return (
    <div>
      {/* Hero Section */}
      <section className="hero">
        <div className="container hero-grid">
          <div>
            <div className="hero-badge">
              <HeartPulse size={16} />
              AWS Cloud-Powered Blood Donor Network
            </div>
            <h1>
              Every Drop Counts. <span>Bridge the Gap</span> in Minutes.
            </h1>
            <p className="lead">
              BloodBridge connects verified voluntary blood donors with patients and hospitals
              urgently seeking compatible blood by blood group, city, and PIN code—while
              protecting donor privacy through consent-based contact sharing.
            </p>

            <div className="hero-ctas">
              <Link to="/search" className="btn btn-primary btn-lg">
                <Search size={19} />
                Search for Blood Donors
              </Link>
              <Link to="/auth?mode=register&role=donor" className="btn btn-outline btn-lg">
                <UserPlus size={19} />
                Register as Donor
              </Link>
            </div>

            <div className="hero-trust">
              <span className="hero-trust-item">
                <ShieldCheck size={16} color="#15803d" />
                Amazon Cognito Auth &amp; RBAC
              </span>
              <span className="hero-trust-item">
                <BellRing size={16} color="#c81e1e" />
                Instant Amazon SNS Donor Alerts
              </span>
              <span className="hero-trust-item">
                <MapPin size={16} color="#c81e1e" />
                City &amp; PIN Code Matching
              </span>
            </div>
          </div>

          {/* Emergency Blood Request Quick Panel */}
          <div className="emergency-card">
            <div className="emergency-card-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Siren size={22} color="#c81e1e" />
                <h2 style={{ fontSize: '1.2rem', fontWeight: 800 }}>Emergency Blood Request</h2>
              </div>
              <span className="badge badge-red">
                <span className="pulse-dot" style={{ width: 7, height: 7, marginRight: 4 }} />
                24/7 Dispatch
              </span>
            </div>

            <p style={{ fontSize: '0.92rem', color: 'var(--bb-text-muted)', marginBottom: 16 }}>
              Need blood urgently for a patient at a hospital? Submit a verified request to notify
              matching, available donors in the same city and PIN code via Amazon SNS.
            </p>

            {recentRequests.length > 0 && (
              <div style={{ display: 'grid', gap: 10, marginBottom: 18 }}>
                {recentRequests.slice(0, 2).map((req) => (
                  <div
                    key={req.requestId}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '10px 12px',
                      borderRadius: 10,
                      background: 'var(--bb-surface-muted)',
                      border: '1px solid var(--bb-border)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span className="blood-badge" style={{ minWidth: 40, height: 32, fontSize: '0.88rem' }}>
                        {req.bloodGroup}
                      </span>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>{req.hospitalName}</div>
                        <div style={{ fontSize: '0.78rem', color: 'var(--bb-text-muted)' }}>
                          {req.city} &bull; PIN {req.pinCode} &bull; {req.unitsNeeded} unit(s)
                        </div>
                      </div>
                    </div>
                    <span className={`badge ${req.urgency === 'CRITICAL' ? 'badge-red' : 'badge-amber'}`}>
                      {req.urgency}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <Link to="/request" className="btn btn-primary" style={{ width: '100%' }}>
              Submit Emergency Blood Request
              <ArrowRight size={17} />
            </Link>
          </div>
        </div>
      </section>

      {/* How BloodBridge Works */}
      <section className="section">
        <div className="container">
          <MedicalDisclaimerBanner />

          <div className="section-header" style={{ marginTop: 28 }}>
            <div>
              <h2 className="section-title">How BloodBridge Works</h2>
              <p className="section-subtitle">
                Fast, privacy-first coordination backed by serverless AWS architecture.
              </p>
            </div>
          </div>

          <div className="grid-3">
            <div className="card">
              <div className="stat-icon" style={{ marginBottom: 14 }}>
                <UserPlus size={22} />
              </div>
              <h3 style={{ marginBottom: 8 }}>1. Register &amp; Set Availability</h3>
              <p style={{ fontSize: '0.9rem', color: 'var(--bb-text-muted)' }}>
                Donors sign up securely via Amazon Cognito, enter blood group, age eligibility, city,
                PIN code, and control consent-based contact sharing.
              </p>
            </div>

            <div className="card">
              <div className="stat-icon" style={{ marginBottom: 14 }}>
                <Search size={22} />
              </div>
              <h3 style={{ marginBottom: 8 }}>2. Search by Group &amp; PIN Code</h3>
              <p style={{ fontSize: '0.9rem', color: 'var(--bb-text-muted)' }}>
                Recipients filter DynamoDB Global Secondary Indexes by blood group, city, and PIN
                code—seeing only masked privacy-safe profiles until consent is granted.
              </p>
            </div>

            <div className="card">
              <div className="stat-icon" style={{ marginBottom: 14 }}>
                <BellRing size={22} />
              </div>
              <h3 style={{ marginBottom: 8 }}>3. Automated SNS Alerts</h3>
              <p style={{ fontSize: '0.9rem', color: 'var(--bb-text-muted)' }}>
                When an emergency blood request is saved, AWS Lambda triggers Amazon SNS to alert
                matching available donors in the target city and PIN zone.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Quick Eligibility Guide */}
      <section className="section" style={{ background: '#ffffff', borderTop: '1px solid var(--bb-border)' }}>
        <div className="container">
          <div className="section-header">
            <div>
              <h2 className="section-title">Standard Donor Eligibility Guidelines</h2>
              <p className="section-subtitle">
                Final medical clearance is always performed by the hospital blood bank.
              </p>
            </div>
            <Link to="/auth?mode=register&role=donor" className="btn btn-outline">
              Check &amp; Register
            </Link>
          </div>

          <div className="grid-4">
            <div className="stat-card">
              <div className="stat-icon">
                <Droplets size={22} />
              </div>
              <div>
                <div className="stat-value">18–65</div>
                <div className="stat-label">Eligible Age (Years)</div>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon">
                <Clock size={22} />
              </div>
              <div>
                <div className="stat-value">90 Days</div>
                <div className="stat-label">Min Gap Between Donations</div>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon">
                <HeartPulse size={22} />
              </div>
              <div>
                <div className="stat-value">&ge; 50 kg</div>
                <div className="stat-label">Minimum Body Weight</div>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon">
                <ShieldCheck size={22} />
              </div>
              <div>
                <div className="stat-value">100%</div>
                <div className="stat-label">Consent-Protected Contact</div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
