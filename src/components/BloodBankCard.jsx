import React from 'react';
import { Link } from 'react-router-dom';
import { Building2, MapPin, Phone, ShieldCheck } from 'lucide-react';
import { BLOOD_GROUPS } from '../config/awsConfig';

export function BloodBankCard({ bank, selectedBloodGroup }) {
  const inventory = bank.inventory || {};
  const availableGroups =
    bank.availableBloodGroups ||
    BLOOD_GROUPS.filter((bg) => Number(inventory?.[bg]?.available || 0) > 0);
  const groupsToShow = selectedBloodGroup
    ? [selectedBloodGroup, ...BLOOD_GROUPS.filter((g) => g !== selectedBloodGroup)]
    : BLOOD_GROUPS;

  const cleanPhoneHref = bank.phone ? `tel:${String(bank.phone).replace(/[^+\d]/g, '')}` : '';

  const targetQuery = new URLSearchParams({
    bloodBankId: bank.bloodBankId,
    bloodBankName: bank.bloodBankName,
    city: bank.city,
    pinCode: bank.pinCode || '',
    ...(selectedBloodGroup ? { bloodGroup: selectedBloodGroup } : {}),
  }).toString();

  return (
    <article className="card card-hover" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div className="stat-icon" style={{ width: 42, height: 42 }}>
            <Building2 size={20} />
          </div>
          <div>
            <h3 style={{ fontSize: '1.05rem', fontWeight: 700 }}>{bank.bloodBankName}</h3>
            <p style={{ fontSize: '0.82rem', color: 'var(--bb-text-muted)' }}>
              Contact: {bank.contactPersonName}
            </p>
          </div>
        </div>
        <span className="badge badge-green">
          <ShieldCheck size={12} /> Verified
        </span>
      </div>

      <div style={{ display: 'grid', gap: 6, fontSize: '0.86rem', color: 'var(--bb-text-muted)' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
          <MapPin size={15} color="#c81e1e" style={{ marginTop: 3, flexShrink: 0 }} />
          <span>
            {bank.address}, {bank.location} &bull; <strong>{bank.city}</strong>, {bank.state}{' '}
            {bank.pinCode ? `— PIN ${bank.pinCode}` : ''}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Phone size={15} color="#c81e1e" />
          <span>{bank.phone || 'Contact number not listed'}</span>
        </div>
      </div>

      {/* Summary of Available Blood Groups */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
        <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--bb-text-muted)' }}>
          Available Groups:
        </span>
        {availableGroups.length > 0 ? (
          availableGroups.map((bg) => (
            <span
              key={bg}
              className={`badge ${selectedBloodGroup === bg ? 'badge-red' : 'badge-green'}`}
            >
              {bg} ({inventory?.[bg]?.available ?? 0})
            </span>
          ))
        ) : (
          <span className="badge badge-slate">No units currently available</span>
        )}
      </div>

      {/* Verified Blood Inventory Grid */}
      <div className="bank-stock-grid">
        {groupsToShow.map((bg) => {
          const stock = inventory[bg] || { available: 0, reserved: 0, unavailable: 0 };
          const highlight = selectedBloodGroup === bg;
          return (
            <div
              key={bg}
              style={{
                padding: '6px 4px',
                borderRadius: 8,
                textAlign: 'center',
                background: highlight ? 'var(--bb-red-soft)' : '#ffffff',
                border: `1px solid ${highlight ? 'var(--bb-red-border)' : 'var(--bb-border)'}`,
              }}
            >
              <div style={{ fontWeight: 800, fontSize: '0.82rem', color: 'var(--bb-red)' }}>
                {bg}
              </div>
              <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#15803d' }}>
                {stock.available} Avail
              </div>
              <div style={{ fontSize: '0.68rem', color: 'var(--bb-text-subtle)' }}>
                {stock.reserved} Res &bull; {stock.unavailable} Unav
              </div>
            </div>
          );
        })}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 'auto' }}>
        <Link to={`/request?${targetQuery}`} className="btn btn-primary btn-sm" style={{ flex: 1 }}>
          Request Blood
        </Link>
        {cleanPhoneHref && (
          <a href={cleanPhoneHref} className="btn btn-outline btn-sm">
            <Phone size={14} />
            Call Blood Bank
          </a>
        )}
      </div>
    </article>
  );
}
