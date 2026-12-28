const test = require('node:test');
const assert = require('node:assert/strict');
const {
  canRequestCancellation,
  parseDecisionMessage,
  managementWhatsAppBody,
  twilioSignature,
  managementWhatsAppMatches,
} = require('./cancellation');
const { whatsappAddress } = require('./sms');

test('cancellation request needs 36 hours before the booking datetime, not the lecture day', () => {
  const booking = new Date('2026-10-28T14:00:00Z');
  assert.equal(canRequestCancellation(booking, new Date('2026-10-27T02:00:00Z')), true);
  assert.equal(canRequestCancellation(booking, new Date('2026-10-27T02:00:01Z')), false);
  assert.equal(canRequestCancellation(booking, new Date('2026-10-27T14:00:00Z')), false);
  assert.equal(canRequestCancellation(booking, new Date('2026-10-26T14:00:00Z')), true);
});

test('WhatsApp replies accept APPROVE and REJECT with the request code', () => {
  assert.deepEqual(parseDecisionMessage({ Body: 'APPROVE AB12CD34' }), {
    decision: 'approved',
    code: 'AB12CD34',
  });
  assert.deepEqual(parseDecisionMessage({ Body: 'reject ab12cd34' }), {
    decision: 'rejected',
    code: 'AB12CD34',
  });
  assert.deepEqual(parseDecisionMessage({ ButtonPayload: 'APPROVE', OriginalRepliedMessageSid: 'SM1' }), {
    decision: 'approved',
    code: '',
  });
  assert.equal(parseDecisionMessage({ Body: 'hello' }), null);
});

test('management WhatsApp text names the student and both actions', () => {
  const body = managementWhatsAppBody({
    studentName: 'Sara Ali',
    studentPhone: '0501234567',
    when: '2026-10-28 16:00',
    course: 'محاضرة — 1 ساعة',
    requestedAtLabel: '2026-10-26 10:00',
    code: 'AB12CD34',
  });
  assert.match(body, /Sara Ali/);
  assert.match(body, /0501234567/);
  assert.match(body, /2026-10-28 16:00/);
  assert.match(body, /محاضرة/);
  assert.match(body, /2026-10-26 10:00/);
  assert.match(body, /APPROVE/);
  assert.match(body, /REJECT/);
  assert.match(body, /AB12CD34/);
});

test('WhatsApp addresses stay on the WhatsApp channel', () => {
  assert.equal(whatsappAddress('0548010225'), 'whatsapp:+972548010225');
  assert.equal(whatsappAddress('whatsapp:+972548010225'), 'whatsapp:+972548010225');
  assert.equal(managementWhatsAppMatches('whatsapp:+972548010225', '+972548010225'), true);
  assert.equal(managementWhatsAppMatches('whatsapp:+972500000000', '+972548010225'), false);
});

test('Twilio webhook signatures use the request URL and sorted form fields', () => {
  const token = 'test-token';
  const url = 'https://example.com/whatsappCancellationWebhook';
  const params = { Body: 'APPROVE AB12CD34', From: 'whatsapp:+972548010225' };
  const signature = twilioSignature(token, url, params);
  assert.equal(signature, twilioSignature(token, url, params));
  assert.notEqual(signature, twilioSignature(token, url, { ...params, Body: 'REJECT AB12CD34' }));
});
