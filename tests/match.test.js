const test = require('node:test');
const assert = require('node:assert/strict');
const { matchContact, normalizePhone, normalizeEmail } = require('../src/patterns/match-contact');

const db = [
  { id: 'c1', email: 'rm@example.com', phone: '5550107788', name: 'river mallory' },
  { id: 'c2', email: 'qh@example.com', phone: '5550104321', name: 'quinn harlow' },
  { id: 'c3', email: 'ap1@example.com', phone: '5550109999', name: 'ash petrov' },
  { id: 'c4', email: 'ap2@example.com', phone: '5550109999', name: 'ash petrov' },
];

const search = async (query) => db.filter((row) =>
  Object.entries(query).every(([k, v]) => row[k] === v));

test('normalizers absorb formatting differences', () => {
  assert.equal(normalizeEmail('  River@Example.COM '), 'river@example.com');
  assert.equal(normalizePhone('+1 (555) 010-7788'), '5550107788');
  assert.equal(normalizePhone('123'), null);
});

test('matches on email even when the casing differs', async () => {
  const r = await matchContact({ email: 'RM@example.com' }, search);
  assert.equal(r.decision, 'matched');
  assert.equal(r.match.id, 'c1');
  assert.equal(r.strategy, 'email');
});

test('falls back to phone plus name when the email is new', async () => {
  const r = await matchContact(
    { email: 'rm.personal@example.com', phone: '+1 555-010-7788', firstName: 'River', lastName: 'Mallory' },
    search,
  );
  assert.equal(r.decision, 'matched');
  assert.equal(r.match.id, 'c1', 'the same person must not become a second record');
  assert.equal(r.strategy, 'phone+name');
});

test('creates only when no strategy finds anything', async () => {
  const r = await matchContact({ email: 'brand.new@example.com' }, search);
  assert.equal(r.decision, 'create');
});

test('does not guess when two records already match', async () => {
  const r = await matchContact(
    { phone: '5550109999', firstName: 'Ash', lastName: 'Petrov' },
    search,
  );
  assert.equal(r.decision, 'ambiguous');
  assert.equal(r.candidates, 2);
});

test('a phone number with no name is not enough to match on', async () => {
  const r = await matchContact({ phone: '5550107788' }, search);
  assert.equal(r.decision, 'create', 'a shared line must not match a person');
});
