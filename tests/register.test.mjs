// Unit tests for src/lib/register.ts. Run: node --experimental-strip-types tests/register.test.mjs (Node 22.6+)
import assert from 'node:assert/strict';
import { normalizePhone, normalizeUtr, phoneDigits, payRef, upiLink, profileComplete } from '../src/lib/register.ts';
import { playerStatus, toCsv, toIstInput, fromIstInput } from '../src/lib/admin.ts';
import { istWhen } from '../src/lib/register.ts';

assert.equal(normalizePhone('98765 43210'), '+919876543210');
assert.equal(normalizePhone('+91-98765-43210'), '+919876543210');
assert.equal(normalizePhone('09876543210'), '+919876543210');
assert.equal(normalizePhone('919876543210'), '+919876543210');
assert.equal(normalizePhone('5876543210'), null, 'Indian mobiles start 6-9');
assert.equal(normalizePhone('98765'), null);
assert.equal(phoneDigits('+91 98765 43210'), '9876543210');
assert.equal(phoneDigits('09876543210'), '9876543210');
assert.equal(phoneDigits('98765-432101234'), '9876543210');
assert.equal(phoneDigits('98a76'), '9876');

assert.equal(normalizeUtr(' 4183 1234 5692 '), '418312345692');
assert.equal(normalizeUtr('abc'), null);
assert.equal(normalizeUtr('T2412-3'), null);

assert.equal(payRef(42, 'player_registration'), 'KYS-REG-42');
assert.equal(payRef(7, 'team_entry'), 'KYS-TEAM-7');

const link = upiLink('kysclub@okaxis', 'KYS Club', 299, 'KYS-REG-42');
assert.equal(link, 'upi://pay?pa=kysclub%40okaxis&pn=KYS%20Club&am=299.00&cu=INR&tn=KYS-REG-42');

const full = { full_name: 'A', phone: '+919876543210', photo_url: 'x', flat_no: 'B-1', tshirt_size: 'L', terms_accepted_at: 'now' };
assert.equal(profileComplete(full), true);
assert.equal(profileComplete({ ...full, photo_url: null }), false);

// admin helpers
assert.equal(playerStatus({ ...full, reg_paid: true }, []).label, 'Registered');
assert.equal(playerStatus(full, [{ status: 'pending', utr: '123456' }]).label, 'To verify');
assert.equal(playerStatus(full, [{ status: 'pending', utr: null }]).label, 'Paying');
assert.equal(playerStatus(full, [{ status: 'pending', utr: null, pay_by: '2027-01-10' }]).label, 'Pays by 10 Jan');
assert.equal(playerStatus(full, [{ status: 'rejected' }]).label, 'Rejected');
assert.equal(playerStatus(full, []).label, 'Not paid');
assert.equal(playerStatus({ ...full, tshirt_size: null }, []).label, 'Details incomplete');
assert.equal(playerStatus({ ...full, flat_no: null }, []).label, 'Not paid'); // flat no. is optional
assert.equal(toCsv([['a,b', 'say "hi"', '=HYPERLINK(1)', '+919876543210', null]]), '\uFEFF"a,b","say ""hi""",\'=HYPERLINK(1),+919876543210,');

assert.equal(toIstInput('2027-01-05T18:29:00Z'), '2027-01-05T23:59');
assert.equal(fromIstInput('2027-01-24T19:00'), '2027-01-24T13:30:00.000Z');
assert.equal(toIstInput(null), '');
assert.equal(fromIstInput(''), null);
assert.match(istWhen('2027-01-24T13:30:00Z'), /Sun.*24 Jan.*7:00/i);

console.log('register + admin helpers OK');
