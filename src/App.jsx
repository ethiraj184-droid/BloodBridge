import React from 'react';
import { BrowserRouter, Routes, Route, Link } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { Navbar } from './components/Navbar';
import { Footer } from './components/Footer';
import { MedicalDisclaimerBanner } from './components/MedicalDisclaimerBanner';
import { ProtectedRoute } from './components/ProtectedRoute';
import { HomePage } from './pages/HomePage';
import { AuthPage } from './pages/AuthPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { VerifyEmailPage } from './pages/VerifyEmailPage';
import { SearchDonorsPage } from './pages/SearchDonorsPage';
import { BloodRequestPage } from './pages/BloodRequestPage';
import { DonorDashboardPage } from './pages/DonorDashboardPage';
import { BloodBankDashboardPage } from './pages/BloodBankDashboardPage';
import { AdminDashboardPage } from './pages/AdminDashboardPage';

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <div className="app-shell">
          <MedicalDisclaimerBanner compact />
          <Navbar />
          <main className="main-content">
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/auth" element={<AuthPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route path="/verify-email" element={<VerifyEmailPage />} />
              <Route path="/search" element={<SearchDonorsPage />} />
              <Route path="/request" element={<BloodRequestPage />} />
              <Route
                path="/donor-dashboard"
                element={
                  <ProtectedRoute allowedRoles={['donor', 'admin']}>
                    <DonorDashboardPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/blood-bank-dashboard"
                element={
                  <ProtectedRoute allowedRoles={['blood_bank']}>
                    <BloodBankDashboardPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin"
                element={
                  <ProtectedRoute allowedRoles={['admin']}>
                    <AdminDashboardPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="*"
                element={
                  <div className="container section" style={{ maxWidth: 620 }}>
                    <div className="card" style={{ padding: 30, textAlign: 'center', display: 'grid', gap: 14 }}>
                      <h1 style={{ fontSize: '1.6rem', fontWeight: 800 }}>Page Not Found (404)</h1>
                      <p style={{ color: 'var(--bb-text-muted)' }}>
                        The BloodBridge page you requested does not exist or may have moved.
                      </p>
                      <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
                        <Link to="/" className="btn btn-primary">
                          Return Home
                        </Link>
                        <Link to="/search" className="btn btn-secondary">
                          Search Donors &amp; Blood Banks
                        </Link>
                      </div>
                    </div>
                  </div>
                }
              />
            </Routes>
          </main>
          <Footer />
        </div>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
