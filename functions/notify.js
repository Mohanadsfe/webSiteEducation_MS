const { sendSms } = require('./sms');
const { toE164, parseStart } = require('./reminders');
const { buildBookingConfirmMail, sendStudentMail, sendOwnerNoticeMail, sendOwnerBookingMail } = require('./mail');

function twilioCreds() {
  return {
    accountSid: process.env.TWILIO_ACCOUNT_SID || '',
    authToken: process.env.TWILIO_AUTH_TOKEN || '',
    fromNumber: process.env.TWILIO_FROM_NUMBER || '',
  };
}

function bookingWhen(appt = {}) {
  const start = parseStart(appt.date)
    || (appt.dateKey && appt.startTime
      ? parseStart(`${appt.dateKey}T${appt.startTime}:00`)
      : null);
  if (start) return start.format('YYYY-MM-DD HH:mm');
  return String(appt.date || '').trim();
}

function bookingSmsText(appt = {}) {
  const when = bookingWhen(appt);
  const hours = appt.duration || appt.hours || 1;
  const name = appt.studentName || 'طالبنا';
  return (
    `معهد المعرفة: مرحباً ${name}، تم تأكيد حجزك ${when} (${hours} ساعة). `
    + 'إذا لم ترد المحاضرة، اطلب إلغاء الحجز من صفحة مواعيدي. الإلغاء بعد موافقة الإدارة.'
  );
}

async function sendBookingConfirmation(appt = {}) {
  const when = bookingWhen(appt);
  const mail = buildBookingConfirmMail({ ...appt, when });
  const result = { email: false, sms: false, smsSkipped: false, ownerEmail: 0 };

  const email = String(appt.studentEmail || '').trim();
  if (email.includes('@')) {
    try {
      result.email = await sendStudentMail(email, mail.subject, mail.student);
    } catch (e) {
      console.error('Booking confirm email failed', appt.id || '', e.message || 'mail-failed');
    }
  }

  if (appt.bookedBy !== 'owner' && !appt.bookingOwnerEmailSent) {
    try {
      const ownerMail = await sendOwnerBookingMail({ ...appt, when });
      result.ownerEmail = ownerMail.sent || 0;
    } catch (e) {
      console.error('Owner booking email failed', appt.id || '', e.message || 'mail-failed');
    }
  } else if (appt.bookingOwnerEmailSent) {
    result.ownerEmail = 1;
  }

  const phone = toE164(appt.studentPhone || '');
  if (!phone) {
    result.smsSkipped = true;
  } else {
    try {
      const sms = await sendSms(phone, bookingSmsText(appt), twilioCreds());
      result.sms = Boolean(sms && sms.ok);
      if (!result.sms) {
        console.error('Booking confirm SMS failed', appt.id || '', sms && sms.error ? 'send-failed' : 'send-failed');
      }
    } catch (e) {
      console.error('Booking confirm SMS failed', appt.id || '', e.message || 'sms-failed');
    }
  }

  return result;
}

async function sendMailToStudents(students, subject, message) {
  const emails = (students || []).map((row) => row.email);
  return sendOwnerNoticeMail(emails, subject, message);
}

module.exports = {
  bookingWhen,
  bookingSmsText,
  sendBookingConfirmation,
  sendMailToStudents,
  sendOwnerNoticeMail,
};
