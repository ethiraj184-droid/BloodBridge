export const VALID_BLOOD_GROUPS = ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'];
export const VALID_AVAILABILITY = ['AVAILABLE', 'COOLDOWN', 'UNAVAILABLE'];
export const VALID_CONTACT_PREFS = ['platform_relay', 'email', 'phone'];
export const VALID_URGENCY = ['CRITICAL', 'URGENT', 'STANDARD'];
export const VALID_ROLES = ['donor', 'recipient', 'blood_bank'];
export const VALID_VERIFICATION_STATUS = ['PENDING', 'VERIFIED', 'REJECTED'];
export const VALID_BLOOD_BANK_REQUEST_STATUS = [
  'OPEN',
  'ACCEPTED',
  'RESERVED',
  'FULFILLED',
  'REJECTED',
];

export function sanitizeText(value, maxLen = 160) {
  if (typeof value !== 'string') return '';
  return value.replace(/[<>]/g, '').trim().slice(0, maxLen);
}

export function isValidEmail(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export function validatePasswordStrength(password) {
  if (typeof password !== 'string' || password.length < 8) {
    throw Object.assign(new Error('Password must be at least 8 characters long.'), {
      statusCode: 400,
    });
  }
  if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) {
    throw Object.assign(
      new Error('Password must include uppercase, lowercase, and at least one number.'),
      { statusCode: 400 }
    );
  }
}

export function isValidPinCode(pinCode) {
  return typeof pinCode === 'string' && /^[0-9]{4,10}$/.test(pinCode.trim());
}

export function normalizeCity(city) {
  return sanitizeText(city, 80);
}

export function maskPhone(phone) {
  const clean = sanitizeText(phone, 24);
  if (!clean) return '';
  if (clean.length <= 4) return '****';
  return `${clean.slice(0, 3)}****${clean.slice(-3)}`;
}

export function calculateEligibility({ age, weightKg, lastDonationDate }) {
  const ageNum = Number(age);
  const weightNum = Number(weightKg || 55);
  if (!Number.isFinite(ageNum) || ageNum < 18 || ageNum > 65) return false;
  if (!Number.isFinite(weightNum) || weightNum < 50) return false;

  if (lastDonationDate) {
    const parsed = new Date(lastDonationDate);
    if (!Number.isNaN(parsed.getTime())) {
      const days = Math.floor((Date.now() - parsed.getTime()) / (1000 * 60 * 60 * 24));
      if (days < 90) return false;
    }
  }
  return true;
}

export function validateDonorInput(body) {
  const errors = [];
  const fullName = sanitizeText(body.fullName, 100);
  const bloodGroup = sanitizeText(body.bloodGroup, 5).toUpperCase();
  const age = Number(body.age);
  const weightKg = Number(body.weightKg ?? 60);
  const city = normalizeCity(body.city);
  const area = sanitizeText(body.area || '', 100);
  const pinCode = sanitizeText(body.pinCode, 10);
  const availabilityStatus = sanitizeText(body.availabilityStatus || 'AVAILABLE', 20).toUpperCase();
  const contactPreference = sanitizeText(body.contactPreference || 'platform_relay', 24).toLowerCase();
  const lastDonationDate = sanitizeText(body.lastDonationDate || '', 20);
  const phone = sanitizeText(body.phone || '', 20);
  const s3DocKey = sanitizeText(body.s3DocKey || '', 200);

  if (fullName.length < 2) errors.push('Full name must be at least 2 characters.');
  if (!VALID_BLOOD_GROUPS.includes(bloodGroup)) errors.push('Invalid blood group.');
  if (!Number.isFinite(age) || age < 18 || age > 65) errors.push('Donor age must be between 18 and 65.');
  if (!Number.isFinite(weightKg) || weightKg < 40 || weightKg > 250) errors.push('Invalid weight value.');
  if (city.length < 2) errors.push('City is required.');
  if (!isValidPinCode(pinCode)) errors.push('PIN code must be 4 to 10 digits.');
  if (!VALID_AVAILABILITY.includes(availabilityStatus)) errors.push('Invalid availability status.');
  if (!VALID_CONTACT_PREFS.includes(contactPreference)) errors.push('Invalid contact preference.');

  if (errors.length > 0) {
    throw Object.assign(new Error(errors.join(' ')), { statusCode: 400, details: errors });
  }

  return {
    fullName,
    bloodGroup,
    age,
    weightKg,
    city,
    cityLower: city.toLowerCase(),
    area,
    pinCode,
    availabilityStatus,
    contactPreference,
    consentToShareContact: Boolean(body.consentToShareContact),
    notificationOptIn: body.notificationOptIn !== false,
    lastDonationDate,
    phonePrivate: phone,
    phoneMasked: maskPhone(phone),
    s3DocKey,
    isEligible: calculateEligibility({ age, weightKg, lastDonationDate }),
  };
}

export function validateBloodRequestInput(body) {
  const errors = [];
  const patientName = sanitizeText(body.patientName, 100);
  const bloodGroup = sanitizeText(body.bloodGroup, 5).toUpperCase();
  const unitsNeeded = Number(body.unitsNeeded || 1);
  const urgency = sanitizeText(body.urgency || 'URGENT', 20).toUpperCase();
  const hospitalName = sanitizeText(body.hospitalName, 140);
  const city = normalizeCity(body.city);
  const area = sanitizeText(body.area || '', 100);
  const pinCode = sanitizeText(body.pinCode, 10);
  const requiredDate = sanitizeText(body.requiredDate, 20);
  const contactName = sanitizeText(body.contactName, 100);
  const contactPhone = sanitizeText(body.contactPhone, 24);
  const notes = sanitizeText(body.notes || '', 400);

  if (patientName.length < 2) errors.push('Patient name is required.');
  if (!VALID_BLOOD_GROUPS.includes(bloodGroup)) errors.push('Invalid required blood group.');
  if (!Number.isInteger(unitsNeeded) || unitsNeeded < 1 || unitsNeeded > 10) {
    errors.push('Units needed must be between 1 and 10.');
  }
  if (!VALID_URGENCY.includes(urgency)) errors.push('Invalid urgency level.');
  if (hospitalName.length < 2) errors.push('Hospital name is required.');
  if (city.length < 2) errors.push('City is required.');
  if (!isValidPinCode(pinCode)) errors.push('PIN code must be 4 to 10 digits.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(requiredDate)) errors.push('Valid requiredDate (YYYY-MM-DD) is required.');
  if (contactName.length < 2) errors.push('Coordinator contact name is required.');
  if (contactPhone.length < 7) errors.push('Valid contact phone number is required.');

  if (errors.length > 0) {
    throw Object.assign(new Error(errors.join(' ')), { statusCode: 400, details: errors });
  }

  return {
    patientName,
    bloodGroup,
    unitsNeeded,
    urgency,
    hospitalName,
    city,
    cityLower: city.toLowerCase(),
    area,
    pinCode,
    requiredDate,
    contactName,
    contactPhone,
    notes,
  };
}

export function createEmptyInventory(timestamp = new Date().toISOString()) {
  const inventory = {};
  for (const bg of VALID_BLOOD_GROUPS) {
    inventory[bg] = {
      available: 0,
      reserved: 0,
      unavailable: 0,
      updatedAt: timestamp,
    };
  }
  return inventory;
}

export function validateBloodBankInput(body) {
  const errors = [];
  const bloodBankName = sanitizeText(body.bloodBankName, 140);
  const contactPersonName = sanitizeText(body.contactPersonName || body.fullName, 100);
  const phone = sanitizeText(body.phone, 24);
  const address = sanitizeText(body.address, 220);
  const city = normalizeCity(body.city);
  const state = sanitizeText(body.state, 80);
  const location = sanitizeText(body.location, 120);
  const pinCode = sanitizeText(body.pinCode || '000000', 10);

  if (bloodBankName.length < 3) errors.push('Blood bank name must be at least 3 characters.');
  if (contactPersonName.length < 2) {
    errors.push('Authorized contact person name is required.');
  }
  if (phone.length < 7) errors.push('Valid phone number is required.');
  if (address.length < 5) errors.push('Street address is required.');
  if (city.length < 2) errors.push('City is required.');
  if (state.length < 2) errors.push('State is required.');
  if (location.length < 2) errors.push('Location / area landmark is required.');
  if (body.pinCode && !isValidPinCode(pinCode)) {
    errors.push('PIN code must be 4 to 10 digits.');
  }

  if (errors.length > 0) {
    throw Object.assign(new Error(errors.join(' ')), { statusCode: 400, details: errors });
  }

  return {
    bloodBankName,
    contactPersonName,
    phone,
    address,
    city,
    cityLower: city.toLowerCase(),
    state,
    stateLower: state.toLowerCase(),
    location,
    locationLower: location.toLowerCase(),
    pinCode: isValidPinCode(pinCode) ? pinCode : '',
  };
}

export function validateBloodBankInventory(inventoryInput) {
  if (!inventoryInput || typeof inventoryInput !== 'object') {
    throw Object.assign(new Error('Inventory payload must be an object keyed by blood group.'), {
      statusCode: 400,
    });
  }

  const now = new Date().toISOString();
  const normalized = {};

  for (const bg of VALID_BLOOD_GROUPS) {
    const entry = inventoryInput[bg] || {};
    const available = Number(entry.available ?? 0);
    const reserved = Number(entry.reserved ?? 0);
    const unavailable = Number(entry.unavailable ?? 0);

    for (const [label, val] of [
      ['available', available],
      ['reserved', reserved],
      ['unavailable', unavailable],
    ]) {
      if (!Number.isInteger(val) || val < 0 || val > 5000) {
        throw Object.assign(
          new Error(`Invalid ${label} unit count for ${bg}: must be an integer between 0 and 5000.`),
          { statusCode: 400 }
        );
      }
    }

    normalized[bg] = {
      available,
      reserved,
      unavailable,
      updatedAt: now,
    };
  }

  return normalized;
}
