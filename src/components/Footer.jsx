import React from 'react';
import { Link } from 'react-router-dom';
import { BloodBridgeLogo } from './Navbar';

export function Footer() {
  return (
    <footer className="footer">
      <div className="container">
        <div className="footer-grid">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
              <BloodBridgeLogo size={30} />
              <strong style={{ color: '#fff', fontSize: '1.15rem' }}>BloodBridge</strong>
            </div>
            <p style={{ fontSize: '0.88rem', maxWidth: 420, color: '#94a3b8' }}>
              A cloud-native blood donor &amp; emergency coordination platform built on AWS
              (Amplify, Cognito, API Gateway, Lambda, DynamoDB, SNS, S3, and CloudWatch).
            </p>
          </div>

          <div>
            <h4>Platform</h4>
            <ul style={{ listStyle: 'none', display: 'grid', gap: 8, fontSize: '0.88rem' }}>
              <li>
                <Link to="/search">Search Donors &amp; Blood Banks</Link>
              </li>
              <li>
                <Link to="/request">Submit Blood Request</Link>
              </li>
              <li>
                <Link to="/auth?mode=register&role=donor">Become a Voluntary Donor</Link>
              </li>
              <li>
                <Link to="/auth?mode=register&role=blood_bank">Register a Blood Bank</Link>
              </li>
            </ul>
          </div>

          <div>
            <h4>Safety &amp; Privacy</h4>
            <p style={{ fontSize: '0.84rem', color: '#94a3b8' }}>
              Donor phone numbers and emails are never publicly exposed. Contact sharing is strictly
              consent-based and monitored for misuse.
            </p>
          </div>
        </div>

        <div className="footer-bottom">
          <span>&copy; {new Date().getFullYear()} BloodBridge Project. Educational &amp; Community Use.</span>
          <span>Not a replacement for hospital blood banks or emergency medical services.</span>
        </div>
      </div>
    </footer>
  );
}
