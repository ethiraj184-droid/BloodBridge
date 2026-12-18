import fs from 'node:fs';
import path from 'node:path';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { config } from './config.mjs';
import { buildSeedDatabase } from './seedData.mjs';

let docClient = null;
function getDocClient() {
  if (!docClient) {
    const client = new DynamoDBClient({ region: config.awsRegion });
    docClient = DynamoDBDocumentClient.from(client, {
      marshallOptions: { removeUndefinedValues: true },
    });
  }
  return docClient;
}

function readLocalDb() {
  const filePath = config.localDataFile;
  if (!fs.existsSync(filePath)) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const seed = buildSeedDatabase();
    fs.writeFileSync(filePath, JSON.stringify(seed, null, 2), 'utf8');
    return seed;
  }
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  // Seamlessly migrate existing local data files created before bloodBanks / coordinates were added
  let dirty = false;
  if (!Array.isArray(parsed.bloodBanks)) {
    const seed = buildSeedDatabase();
    parsed.bloodBanks = seed.bloodBanks;
    for (const seedUser of seed.users) {
      if (!parsed.users.some((u) => u.userId === seedUser.userId)) {
        parsed.users.push(seedUser);
      }
    }
    dirty = true;
  } else {
    const seedCoords = {
      'usr-bank-1': { latitude: 12.9685, longitude: 77.6006 },
      'usr-bank-2': { latitude: 19.1364, longitude: 72.8296 },
    };
    for (const bank of parsed.bloodBanks) {
      const coords = seedCoords[bank.bloodBankId];
      if (coords && (!Number.isFinite(bank.latitude) || !Number.isFinite(bank.longitude))) {
        bank.latitude = coords.latitude;
        bank.longitude = coords.longitude;
        dirty = true;
      }
    }
  }
  if (!Array.isArray(parsed.passwordResets)) {
    parsed.passwordResets = [];
    dirty = true;
  }
  if (!Array.isArray(parsed.emailVerifications)) {
    parsed.emailVerifications = [];
    dirty = true;
  }
  if (dirty) {
    fs.writeFileSync(filePath, JSON.stringify(parsed, null, 2), 'utf8');
  }
  return parsed;
}

function writeLocalDb(data) {
  const filePath = config.localDataFile;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function matchesDonorFilters(donor, { bloodGroup, city, area, pinCode, availability }) {
  if (['SUSPENDED', 'DEACTIVATED'].includes(donor.reportStatus)) return false;
  if (donor.emailVerified === false) return false;
  if (bloodGroup && donor.bloodGroup !== bloodGroup.toUpperCase()) return false;
  if (city && !donor.cityLower?.includes(city.trim().toLowerCase())) return false;
  if (area && !String(donor.area || '').toLowerCase().includes(area.trim().toLowerCase())) {
    return false;
  }
  if (pinCode && !String(donor.pinCode || '').startsWith(pinCode.trim())) return false;
  if (availability && donor.availabilityStatus !== availability.toUpperCase()) return false;
  return true;
}

function matchesBloodBankFilters(
  bank,
  { bloodGroup, city, state, pinCode, location, area, onlyVerified = true }
) {
  if (onlyVerified && bank.verificationStatus !== 'VERIFIED') return false;
  if (city && !bank.cityLower?.includes(city.trim().toLowerCase())) return false;
  if (state && !bank.stateLower?.includes(state.trim().toLowerCase())) return false;
  if (pinCode && !String(bank.pinCode || '').startsWith(pinCode.trim())) return false;
  const areaQuery = (area || location || '').trim().toLowerCase();
  if (areaQuery) {
    const inLocation = bank.locationLower?.includes(areaQuery);
    const inAddress = String(bank.address || '').toLowerCase().includes(areaQuery);
    const inArea = String(bank.area || '').toLowerCase().includes(areaQuery);
    const inCity = bank.cityLower?.includes(areaQuery);
    if (!inLocation && !inAddress && !inArea && !inCity) return false;
  }
  if (bloodGroup) {
    const bg = bloodGroup.toUpperCase();
    const stock = bank.inventory?.[bg];
    if (!stock || Number(stock.available) <= 0) return false;
  }
  return true;
}

async function scanAll(params, maxItems = 2000) {
  const items = [];
  let exclusiveStartKey = undefined;

  do {
    const page = await getDocClient().send(
      new ScanCommand({
        ...params,
        ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
      })
    );
    if (Array.isArray(page.Items)) {
      items.push(...page.Items);
    }
    exclusiveStartKey = page.LastEvaluatedKey;
  } while (exclusiveStartKey && items.length < maxItems);

  return items.slice(0, maxItems);
}

async function queryAll(params, maxItems = 1000) {
  const items = [];
  let exclusiveStartKey = undefined;

  do {
    const page = await getDocClient().send(
      new QueryCommand({
        ...params,
        ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
      })
    );
    if (Array.isArray(page.Items)) {
      items.push(...page.Items);
    }
    exclusiveStartKey = page.LastEvaluatedKey;
  } while (exclusiveStartKey && items.length < maxItems);

  return items.slice(0, maxItems);
}

async function putTokenRecord(tableName, localField, record) {
  if (config.localMode) {
    const store = readLocalDb();
    store[localField].unshift(record);
    store[localField] = store[localField].slice(0, 300);
    writeLocalDb(store);
    return record;
  }
  await getDocClient().send(new PutCommand({ TableName: tableName, Item: record }));
  return record;
}

async function getTokenRecordByHash(tableName, localField, tokenHash) {
  if (config.localMode) {
    const store = readLocalDb();
    return store[localField].find((r) => r.tokenHash === tokenHash) || null;
  }
  const res = await getDocClient().send(
    new GetCommand({ TableName: tableName, Key: { tokenHash } })
  );
  return res.Item || null;
}

async function invalidateUserTokens(tableName, localField, userId) {
  const usedAt = new Date().toISOString();
  if (config.localMode) {
    const store = readLocalDb();
    let changed = false;
    for (const rec of store[localField]) {
      if (rec.userId === userId && !rec.used) {
        rec.used = true;
        rec.usedAt = usedAt;
        changed = true;
      }
    }
    if (changed) writeLocalDb(store);
    return;
  }

  const res = await getDocClient().send(
    new QueryCommand({
      TableName: tableName,
      IndexName: 'UserIdIndex',
      KeyConditionExpression: 'userId = :uid',
      ExpressionAttributeValues: { ':uid': userId },
    })
  );
  for (const item of res.Items || []) {
    if (!item.used) {
      await getDocClient().send(
        new UpdateCommand({
          TableName: tableName,
          Key: { tokenHash: item.tokenHash },
          UpdateExpression: 'SET #u = :true, usedAt = :usedAt',
          ExpressionAttributeNames: { '#u': 'used' },
          ExpressionAttributeValues: { ':true': true, ':usedAt': usedAt },
        })
      );
    }
  }
}

async function consumeTokenRecord(tableName, localField, tokenHash) {
  const nowMs = Date.now();
  const usedAt = new Date(nowMs).toISOString();
  const nowEpoch = Math.floor(nowMs / 1000);

  if (config.localMode) {
    const store = readLocalDb();
    const rec = store[localField].find((r) => r.tokenHash === tokenHash);
    if (!rec || rec.used) return null;
    const expMs = Date.parse(rec.expiresAt);
    if (!Number.isFinite(expMs) || expMs <= nowMs) return null;
    rec.used = true;
    rec.usedAt = usedAt;
    writeLocalDb(store);
    return rec;
  }

  try {
    const res = await getDocClient().send(
      new UpdateCommand({
        TableName: tableName,
        Key: { tokenHash },
        UpdateExpression: 'SET #u = :true, usedAt = :usedAt',
        ConditionExpression:
          'attribute_exists(tokenHash) AND #u = :false AND expiresAtEpoch >= :nowEpoch',
        ExpressionAttributeNames: { '#u': 'used' },
        ExpressionAttributeValues: {
          ':true': true,
          ':false': false,
          ':usedAt': usedAt,
          ':nowEpoch': nowEpoch,
        },
        ReturnValues: 'ALL_NEW',
      })
    );
    return res.Attributes || null;
  } catch (err) {
    if (err.name === 'ConditionalCheckFailedException') {
      return null;
    }
    throw err;
  }
}

export const db = {
  async checkHealth() {
    if (config.localMode) {
      const store = readLocalDb();
      if (
        !store ||
        !Array.isArray(store.users) ||
        !Array.isArray(store.donors) ||
        !Array.isArray(store.bloodBanks) ||
        !Array.isArray(store.requests)
      ) {
        throw new Error('Local database store structure is invalid.');
      }
      return { ok: true, backend: 'local-json' };
    }

    await getDocClient().send(
      new ScanCommand({
        TableName: config.tables.users,
        Select: 'COUNT',
        Limit: 1,
      })
    );
    return { ok: true, backend: 'dynamodb', table: config.tables.users };
  },
  async getUserByEmail(email) {
    const cleanEmail = email.trim().toLowerCase();
    if (config.localMode) {
      const store = readLocalDb();
      return store.users.find((u) => u.email.toLowerCase() === cleanEmail) || null;
    }
    const res = await getDocClient().send(
      new QueryCommand({
        TableName: config.tables.users,
        IndexName: 'EmailIndex',
        KeyConditionExpression: 'email = :email',
        ExpressionAttributeValues: { ':email': cleanEmail },
        Limit: 1,
      })
    );
    return res.Items?.[0] || null;
  },

  async getUserById(userId) {
    if (config.localMode) {
      const store = readLocalDb();
      return store.users.find((u) => u.userId === userId) || null;
    }
    const res = await getDocClient().send(
      new GetCommand({ TableName: config.tables.users, Key: { userId } })
    );
    return res.Item || null;
  },

  async putUser(user) {
    if (config.localMode) {
      const store = readLocalDb();
      const idx = store.users.findIndex((u) => u.userId === user.userId);
      if (idx >= 0) store.users[idx] = user;
      else store.users.push(user);
      writeLocalDb(store);
      return user;
    }
    await getDocClient().send(new PutCommand({ TableName: config.tables.users, Item: user }));
    return user;
  },

  async updateUserPassword(userId, passwordHash) {
    const updatedAt = new Date().toISOString();
    if (config.localMode) {
      const store = readLocalDb();
      const user = store.users.find((u) => u.userId === userId);
      if (!user) return null;
      user.passwordHash = passwordHash;
      user.updatedAt = updatedAt;
      writeLocalDb(store);
      return user;
    }
    const res = await getDocClient().send(
      new UpdateCommand({
        TableName: config.tables.users,
        Key: { userId },
        UpdateExpression: 'SET passwordHash = :hash, updatedAt = :updatedAt',
        ExpressionAttributeValues: {
          ':hash': passwordHash,
          ':updatedAt': updatedAt,
        },
        ReturnValues: 'ALL_NEW',
      })
    );
    return res.Attributes || null;
  },

  async listAllUsers() {
    if (config.localMode) {
      return readLocalDb().users;
    }
    return scanAll({ TableName: config.tables.users });
  },

  async updateUserAccountStatus(userId, accountStatus) {
    const updatedAt = new Date().toISOString();
    if (config.localMode) {
      const store = readLocalDb();
      const user = store.users.find((u) => u.userId === userId);
      if (!user) return null;
      user.accountStatus = accountStatus;
      user.updatedAt = updatedAt;
      writeLocalDb(store);
      return user;
    }
    const res = await getDocClient().send(
      new UpdateCommand({
        TableName: config.tables.users,
        Key: { userId },
        UpdateExpression: 'SET accountStatus = :status, updatedAt = :updatedAt',
        ExpressionAttributeValues: {
          ':status': accountStatus,
          ':updatedAt': updatedAt,
        },
        ReturnValues: 'ALL_NEW',
      })
    );
    return res.Attributes || null;
  },

  async markUserEmailVerified(userId) {
    const now = new Date().toISOString();
    if (config.localMode) {
      const store = readLocalDb();
      const user = store.users.find((u) => u.userId === userId);
      if (!user) return null;
      user.emailVerified = true;
      user.emailVerifiedAt = now;
      user.updatedAt = now;
      const donor = store.donors.find((d) => d.donorId === userId);
      if (donor && donor.emailVerified === false) {
        donor.emailVerified = true;
        donor.updatedAt = now;
      }
      writeLocalDb(store);
      return user;
    }
    const res = await getDocClient().send(
      new UpdateCommand({
        TableName: config.tables.users,
        Key: { userId },
        UpdateExpression: 'SET emailVerified = :true, emailVerifiedAt = :now, updatedAt = :now',
        ExpressionAttributeValues: { ':true': true, ':now': now },
        ReturnValues: 'ALL_NEW',
      })
    );
    return res.Attributes || null;
  },

  async deleteRegistrationArtifacts(userId) {
    if (config.localMode) {
      const store = readLocalDb();
      store.users = store.users.filter((u) => u.userId !== userId);
      store.donors = store.donors.filter((d) => d.donorId !== userId);
      store.bloodBanks = store.bloodBanks.filter((b) => b.bloodBankId !== userId);
      store.emailVerifications = store.emailVerifications.filter((v) => v.userId !== userId);
      writeLocalDb(store);
      return;
    }
    await Promise.allSettled([
      getDocClient().send(new DeleteCommand({ TableName: config.tables.users, Key: { userId } })),
      getDocClient().send(
        new DeleteCommand({ TableName: config.tables.donors, Key: { donorId: userId } })
      ),
      getDocClient().send(
        new DeleteCommand({ TableName: config.tables.bloodBanks, Key: { bloodBankId: userId } })
      ),
    ]);
  },

  async putPasswordReset(record) {
    return putTokenRecord(config.tables.passwordResets, 'passwordResets', record);
  },

  async getPasswordResetByHash(tokenHash) {
    return getTokenRecordByHash(config.tables.passwordResets, 'passwordResets', tokenHash);
  },

  async invalidateUserResetTokens(userId) {
    return invalidateUserTokens(config.tables.passwordResets, 'passwordResets', userId);
  },

  async consumePasswordResetToken(tokenHash) {
    return consumeTokenRecord(config.tables.passwordResets, 'passwordResets', tokenHash);
  },

  async putEmailVerification(record) {
    return putTokenRecord(config.tables.emailVerifications, 'emailVerifications', record);
  },

  async getEmailVerificationByHash(tokenHash) {
    return getTokenRecordByHash(config.tables.emailVerifications, 'emailVerifications', tokenHash);
  },

  async invalidateUserVerificationTokens(userId) {
    return invalidateUserTokens(config.tables.emailVerifications, 'emailVerifications', userId);
  },

  async consumeEmailVerificationToken(tokenHash) {
    return consumeTokenRecord(config.tables.emailVerifications, 'emailVerifications', tokenHash);
  },

  async getDonorById(donorId) {
    if (config.localMode) {
      const store = readLocalDb();
      return store.donors.find((d) => d.donorId === donorId) || null;
    }
    const res = await getDocClient().send(
      new GetCommand({ TableName: config.tables.donors, Key: { donorId } })
    );
    return res.Item || null;
  },

  async putDonor(donor) {
    if (config.localMode) {
      const store = readLocalDb();
      const idx = store.donors.findIndex((d) => d.donorId === donor.donorId);
      if (idx >= 0) store.donors[idx] = donor;
      else store.donors.push(donor);
      writeLocalDb(store);
      return donor;
    }
    await getDocClient().send(new PutCommand({ TableName: config.tables.donors, Item: donor }));
    return donor;
  },

  async searchDonors(filters = {}) {
    if (config.localMode) {
      const store = readLocalDb();
      return store.donors.filter((d) => matchesDonorFilters(d, filters));
    }

    let items = [];
    if (filters.bloodGroup && filters.city) {
      items = await queryAll({
        TableName: config.tables.donors,
        IndexName: 'BloodGroupCityIndex',
        KeyConditionExpression: 'bloodGroup = :bg AND begins_with(city, :city)',
        ExpressionAttributeValues: {
          ':bg': filters.bloodGroup.toUpperCase(),
          ':city': filters.city.trim(),
        },
      });
    } else if (filters.pinCode) {
      items = await queryAll({
        TableName: config.tables.donors,
        IndexName: 'PinCodeIndex',
        KeyConditionExpression: 'pinCode = :pin',
        ExpressionAttributeValues: { ':pin': filters.pinCode.trim() },
      });
    } else {
      items = await scanAll({ TableName: config.tables.donors }, 500);
    }

    return items.filter((d) => matchesDonorFilters(d, filters));
  },

  async listAllDonors() {
    if (config.localMode) {
      return readLocalDb().donors;
    }
    return scanAll({ TableName: config.tables.donors });
  },

  async updateDonorFields(donorId, fields) {
    if (config.localMode) {
      const store = readLocalDb();
      const donor = store.donors.find((d) => d.donorId === donorId);
      if (!donor) return null;
      Object.assign(donor, fields, { updatedAt: new Date().toISOString() });
      writeLocalDb(store);
      return donor;
    }

    const entries = Object.entries({ ...fields, updatedAt: new Date().toISOString() });
    const names = {};
    const values = {};
    const parts = entries.map(([k, v], i) => {
      names[`#k${i}`] = k;
      values[`:v${i}`] = v;
      return `#k${i} = :v${i}`;
    });

    const res = await getDocClient().send(
      new UpdateCommand({
        TableName: config.tables.donors,
        Key: { donorId },
        UpdateExpression: `SET ${parts.join(', ')}`,
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
        ReturnValues: 'ALL_NEW',
      })
    );
    return res.Attributes || null;
  },

  async putBloodRequest(reqItem) {
    if (config.localMode) {
      const store = readLocalDb();
      store.requests.unshift(reqItem);
      writeLocalDb(store);
      return reqItem;
    }
    await getDocClient().send(
      new PutCommand({ TableName: config.tables.requests, Item: reqItem })
    );
    return reqItem;
  },

  async getBloodRequestById(requestId) {
    if (config.localMode) {
      return readLocalDb().requests.find((r) => r.requestId === requestId) || null;
    }
    const res = await getDocClient().send(
      new GetCommand({ TableName: config.tables.requests, Key: { requestId } })
    );
    return res.Item || null;
  },

  async listBloodRequests({ recipientId = null, status = null, limit = 100 } = {}) {
    if (config.localMode) {
      let items = readLocalDb().requests;
      if (recipientId) items = items.filter((r) => r.recipientId === recipientId);
      if (status) items = items.filter((r) => r.status === status);
      return items.slice(0, limit);
    }

    if (status) {
      const items = await queryAll(
        {
          TableName: config.tables.requests,
          IndexName: 'StatusCreatedIndex',
          KeyConditionExpression: '#s = :status',
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: { ':status': status },
          ScanIndexForward: false,
        },
        limit
      );
      return recipientId ? items.filter((r) => r.recipientId === recipientId) : items;
    }

    let items = await scanAll({ TableName: config.tables.requests }, Math.max(limit, 500));
    if (recipientId) items = items.filter((r) => r.recipientId === recipientId);
    return items
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, limit);
  },

  async updateBloodRequestStatus(requestId, status, extraFields = {}) {
    if (config.localMode) {
      const store = readLocalDb();
      const item = store.requests.find((r) => r.requestId === requestId);
      if (!item) return null;
      Object.assign(item, extraFields, { status });
      writeLocalDb(store);
      return item;
    }

    const entries = Object.entries({ ...extraFields, status });
    const names = {};
    const values = {};
    const parts = entries.map(([k, v], i) => {
      names[`#k${i}`] = k;
      values[`:v${i}`] = v;
      return `#k${i} = :v${i}`;
    });

    const res = await getDocClient().send(
      new UpdateCommand({
        TableName: config.tables.requests,
        Key: { requestId },
        UpdateExpression: `SET ${parts.join(', ')}`,
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
        ReturnValues: 'ALL_NEW',
      })
    );
    return res.Attributes || null;
  },

  async getBloodBankById(bloodBankId) {
    if (config.localMode) {
      const store = readLocalDb();
      return store.bloodBanks.find((b) => b.bloodBankId === bloodBankId) || null;
    }
    const res = await getDocClient().send(
      new GetCommand({ TableName: config.tables.bloodBanks, Key: { bloodBankId } })
    );
    return res.Item || null;
  },

  async putBloodBank(bank) {
    if (config.localMode) {
      const store = readLocalDb();
      const idx = store.bloodBanks.findIndex((b) => b.bloodBankId === bank.bloodBankId);
      if (idx >= 0) store.bloodBanks[idx] = bank;
      else store.bloodBanks.push(bank);
      writeLocalDb(store);
      return bank;
    }
    await getDocClient().send(
      new PutCommand({ TableName: config.tables.bloodBanks, Item: bank })
    );
    return bank;
  },

  async updateBloodBankFields(bloodBankId, fields) {
    if (config.localMode) {
      const store = readLocalDb();
      const bank = store.bloodBanks.find((b) => b.bloodBankId === bloodBankId);
      if (!bank) return null;
      Object.assign(bank, fields, { updatedAt: new Date().toISOString() });
      writeLocalDb(store);
      return bank;
    }

    const entries = Object.entries({ ...fields, updatedAt: new Date().toISOString() });
    const names = {};
    const values = {};
    const parts = entries.map(([k, v], i) => {
      names[`#k${i}`] = k;
      values[`:v${i}`] = v;
      return `#k${i} = :v${i}`;
    });

    const res = await getDocClient().send(
      new UpdateCommand({
        TableName: config.tables.bloodBanks,
        Key: { bloodBankId },
        UpdateExpression: `SET ${parts.join(', ')}`,
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
        ReturnValues: 'ALL_NEW',
      })
    );
    return res.Attributes || null;
  },

  async searchBloodBanks(filters = {}) {
    if (config.localMode) {
      const store = readLocalDb();
      return store.bloodBanks.filter((b) => matchesBloodBankFilters(b, filters));
    }

    const items = await scanAll({ TableName: config.tables.bloodBanks }, 500);
    return items.filter((b) => matchesBloodBankFilters(b, filters));
  },

  async listAllBloodBanks() {
    if (config.localMode) {
      return readLocalDb().bloodBanks;
    }
    return scanAll({ TableName: config.tables.bloodBanks });
  },

  async putNotification(notification) {
    if (config.localMode) {
      const store = readLocalDb();
      store.notifications.unshift(notification);
      writeLocalDb(store);
      return notification;
    }
    await getDocClient().send(
      new PutCommand({ TableName: config.tables.notifications, Item: notification })
    );
    return notification;
  },

  async listNotifications(limit = 50) {
    if (config.localMode) {
      return readLocalDb().notifications.slice(0, limit);
    }
    const items = await scanAll({ TableName: config.tables.notifications }, Math.max(limit, 500));
    return items
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, limit);
  },

  async putReport(report) {
    if (config.localMode) {
      const store = readLocalDb();
      store.reports.unshift(report);
      writeLocalDb(store);
      return report;
    }
    await getDocClient().send(new PutCommand({ TableName: config.tables.reports, Item: report }));
    return report;
  },

  async listReports() {
    if (config.localMode) {
      return readLocalDb().reports;
    }
    const items = await scanAll({ TableName: config.tables.reports });
    return items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  },

  async updateReport(reportId, fields) {
    if (config.localMode) {
      const store = readLocalDb();
      const rep = store.reports.find((r) => r.reportId === reportId);
      if (!rep) return null;
      Object.assign(rep, fields, { updatedAt: new Date().toISOString() });
      writeLocalDb(store);
      return rep;
    }

    const res = await getDocClient().send(
      new UpdateCommand({
        TableName: config.tables.reports,
        Key: { reportId },
        UpdateExpression: 'SET #s = :status, reviewedBy = :reviewedBy, updatedAt = :updatedAt',
        ExpressionAttributeNames: { '#s': 'status' },
        ExpressionAttributeValues: {
          ':status': fields.status,
          ':reviewedBy': fields.reviewedBy,
          ':updatedAt': new Date().toISOString(),
        },
        ReturnValues: 'ALL_NEW',
      })
    );
    return res.Attributes || null;
  },
};
