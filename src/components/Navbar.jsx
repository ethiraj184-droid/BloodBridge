import React, { useState } from 'react';
import { NavLink, Link, useNavigate } from 'react-router-dom';
import {
  Menu,
  X,
  Search,
  HeartHandshake,
  Siren,
  LayoutDashboard,
  ShieldCheck,
  Building2,
  LogOut,
  LogIn,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { InstallPwaButton } from './InstallPwaButton';

export function BloodBridgeLogo({ size = 34 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true">
      <rect width="40" height="40" rx="11" fill="#C81E1E" />
      <path
        d="M20 7C20 7 11 17.2 11 23.5C11 28.47 15.03 32.5 20 32.5C24.97 32.5 29 28.47 29 23.5C29 17.2 20 7 20 7Z"
        fill="#FFFFFF"
      />
      <path d="M20 17V27M15 22H25" stroke="#C81E1E" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}

export function Navbar() {
  const { user, isAuthenticated, logout } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const navigate = useNavigate();

  function handleLogout() {
    logout();
    setMenuOpen(false);
    navigate('/');
  }

  return (
    <header className="navbar">
      <div className="container navbar-inner">
        <Link to="/" className="brand-link" onClick={() => setMenuOpen(false)}>
          <BloodBridgeLogo />
          <span>
            Blood<span className="accent">Bridge</span>
          </span>
        </Link>

        <nav className={`nav-links ${menuOpen ? 'open' : ''}`} aria-label="Primary navigation">
          <NavLink
            to="/search"
            className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
            onClick={() => setMenuOpen(false)}
          >
            <Search size={16} />
            Find Donors
          </NavLink>
          <NavLink
            to="/request"
            className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
            onClick={() => setMenuOpen(false)}
          >
            <Siren size={16} />
            Blood Request
          </NavLink>
          {isAuthenticated && user?.role === 'donor' && (
            <NavLink
              to="/donor-dashboard"
              className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
              onClick={() => setMenuOpen(false)}
            >
              <HeartHandshake size={16} />
              Donor Dashboard
            </NavLink>
          )}
          {isAuthenticated && user?.role === 'blood_bank' && (
            <NavLink
              to="/blood-bank-dashboard"
              className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
              onClick={() => setMenuOpen(false)}
            >
              <Building2 size={16} />
              Blood Bank Dashboard
            </NavLink>
          )}
          {isAuthenticated && user?.role === 'admin' && (
            <NavLink
              to="/admin"
              className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
              onClick={() => setMenuOpen(false)}
            >
              <ShieldCheck size={16} />
              Admin Panel
            </NavLink>
          )}
          <div className="mobile-drawer-actions">
            <InstallPwaButton compact />
            {isAuthenticated ? (
              <>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 0' }}>
                  <span style={{ fontSize: '0.88rem', fontWeight: 600 }}>{user?.fullName}</span>
                  <span className="badge badge-slate">{user?.role}</span>
                </div>
                <button className="btn btn-secondary btn-sm" onClick={handleLogout}>
                  <LogOut size={15} />
                  Logout
                </button>
              </>
            ) : (
              <>
                <Link
                  to="/auth"
                  className="btn btn-outline btn-sm"
                  onClick={() => setMenuOpen(false)}
                >
                  <LogIn size={15} />
                  Login
                </Link>
                <Link
                  to="/auth?mode=register&role=donor"
                  className="btn btn-primary btn-sm"
                  onClick={() => setMenuOpen(false)}
                >
                  Register as Donor
                </Link>
              </>
            )}
          </div>
        </nav>

        <div className="nav-actions">
          <InstallPwaButton compact />
          {isAuthenticated ? (
            <>
              <span className="badge badge-slate" title={`Role: ${user?.role}`}>
                <LayoutDashboard size={13} />
                {user?.role}
              </span>
              <span style={{ fontSize: '0.88rem', fontWeight: 600, color: '#334155' }}>
                {user?.fullName}
              </span>
              <button className="btn btn-secondary btn-sm" onClick={handleLogout}>
                <LogOut size={15} />
                Logout
              </button>
            </>
          ) : (
            <>
              <Link to="/auth" className="btn btn-outline btn-sm">
                <LogIn size={15} />
                Login
              </Link>
              <Link to="/auth?mode=register&role=donor" className="btn btn-primary btn-sm">
                Register as Donor
              </Link>
            </>
          )}
        </div>

        <button
          className="mobile-menu-btn"
          aria-label="Toggle navigation menu"
          onClick={() => setMenuOpen((prev) => !prev)}
        >
          {menuOpen ? <X size={22} /> : <Menu size={22} />}
        </button>
      </div>
    </header>
  );
}
