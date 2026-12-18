import React from 'react';
import { ShieldAlert } from 'lucide-react';

export function MedicalDisclaimerBanner({ compact = false }) {
  if (compact) {
    return (
      <div className="disclaimer-strip" role="note">
        <ShieldAlert size={15} color="#fca5a5" style={{ flexShrink: 0 }} />
        <span>
          <strong>Medical Notice:</strong> BloodBridge connects voluntary donors only. It does{' '}
          <strong>not</strong> replace hospital blood-bank cross-matching, medical screening, or
          emergency services (108 / 112 / 911).
        </span>
      </div>
    );
  }

  return (
    <div className="alert alert-warning" role="note">
      <ShieldAlert size={20} style={{ flexShrink: 0, marginTop: 2 }} />
      <div>
        <strong>Important Medical &amp; Verification Notice:</strong> BloodBridge is a community
        coordination platform designed to help locate potential voluntary donors quickly. It is{' '}
        <strong>not</strong> a medical facility or a substitute for certified blood-bank screening,
        cross-matching, or emergency medical services. Always verify donor eligibility and blood
        compatibility through a licensed hospital blood bank prior to donation or transfusion.
      </div>
    </div>
  );
}
