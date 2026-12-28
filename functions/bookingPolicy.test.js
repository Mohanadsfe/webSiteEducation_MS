const test = require('node:test');
const assert = require('node:assert/strict');
const { isEarlyCancel } = require('./bookingPolicy');
const { buildReminderMail, buildBookingConfirmMail, buildOwnerBookingMail } = require('./mail');

test('cancel deadline is 24 hours before the booking day, not the lesson hour', () => {
  const lesson = new Date('2026-10-28T14:00:00Z');
  assert.equal(isEarlyCancel(lesson, new Date('2026-10-26T20:00:00Z')), true);
  assert.equal(isEarlyCancel(lesson, new Date('2026-10-26T23:00:00Z')), false);
  assert.equal(isEarlyCancel(lesson, new Date('2026-10-27T10:00:00Z')), false);
});

test('36-hour mail asks the student to cancel and 3-hour mail says to be ready', () => {
  const early = buildReminderMail({
    kind: 'hours36',
    studentName: 'Sara',
    studentEmail: 'sara@example.com',
    when: '2026-10-28 16:00',
    startIso: '2026-10-28T14:00:00.000Z',
    duration: 1,
    id: 'b1',
  });
  assert.match(early.student, /طلب إلغاء الحجز/);
  assert.match(early.student, /موعد حجزك هو 2026-10-28 16:00/);
  assert.match(early.student, /جدول هاتفك/);
  assert.match(early.subject, /تذكير/);
  assert.match(early.owner, /sara@example.com/);

  const soon = buildReminderMail({
    kind: 'hours3',
    studentName: 'Sara',
    when: '2026-10-28 16:00',
    startIso: '2026-10-28T14:00:00.000Z',
    duration: 1,
    id: 'b1',
  });
  assert.match(soon.student, /استعد، لديك حجز/);
  assert.match(soon.student, /موعد حجزك في معهد المعرفة: 2026-10-28 16:00/);
});

test('booking mail names the student who booked', () => {
  const booking = {
    id: 'b1',
    studentName: 'Sara Ali',
    studentEmail: 'sara@example.com',
    studentPhone: '0501234567',
    when: '2026-10-28 16:00',
    duration: 1,
    bookedBy: 'student',
  };
  const confirm = buildBookingConfirmMail(booking);
  assert.match(confirm.student, /Sara Ali/);
  assert.match(confirm.student, /sara@example.com/);
  assert.match(confirm.student, /0501234567/);
  assert.match(confirm.student, /2026-10-28 16:00/);

  const owner = buildOwnerBookingMail(booking);
  assert.match(owner.subject, /Sara Ali/);
  assert.match(owner.owner, /حجز ساعة دراسية جديد من طالب/);
  assert.match(owner.owner, /Sara Ali/);
  assert.match(owner.owner, /sara@example.com/);
  assert.match(owner.owner, /0501234567/);
});
