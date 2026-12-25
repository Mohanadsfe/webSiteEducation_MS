const dns = require('dns');
const dayjs = require('dayjs');
const { calendarLink } = require('./bookingPolicy');

dns.setDefaultResultOrder('ipv4first');

const OWNERS = ['safi89099@gmail.com', 'mohanadsfe@gmail.com'];
const OWNER_MAILBOX = 'mohanadsfe@gmail.com';
const SITE_URL = 'https://msacademic-c9f4c.web.app/booking-manage';
const MAIL_TIMEOUT_MS = 90000;

function studentBlock(job) {
  return [
    `الطالب: ${job.studentName || '—'}`,
    `البريد: ${job.studentEmail || '—'}`,
    `الهاتف: ${job.studentPhone || '—'}`,
    `الموعد: ${job.when || job.date || '—'}`,
    `المدة: ${job.duration || job.hours || 1} ساعة`,
    `رقم الحجز: ${job.id || '—'}`,
  ].join('\n');
}

function buildReminderMail(job) {
  const start = dayjs(job.startIso || job.when);
  const link = calendarLink(
    start,
    job.duration,
    'محاضرة — معهد المعرفة',
    `الموعد ${job.when || ''}`
  );
  const calendarNote = [
    'يمكنك ربط هذه الرسالة بجدول هاتفك من هذا الرابط، فيصلك التذكير بسهولة:',
    link,
  ].join('\n');

  if (job.kind === 'hours3') {
    return {
      subject: `استعد — لديك حجز ${job.when || ''}`.trim(),
      student: [
        `مرحباً ${job.studentName || 'طالبنا'}،`,
        '',
        'استعد، لديك حجز.',
        `موعد حجزك في معهد المعرفة: ${job.when || '—'}.`,
        `مدة المحاضرة: ${job.duration || 1} ساعة.`,
        'كن مستعداً.',
        '',
        calendarNote,
        '',
        'معهد المعرفة',
      ].join('\n'),
      owner: [
        'تذكير قبل ٣ ساعات. الحجز لم يُلغَ.',
        '',
        studentBlock(job),
        '',
        'الرسالة للطالب: استعد، لديك حجز.',
      ].join('\n'),
    };
  }

  return {
    subject: `تذكير قبل ٣٦ ساعة من يوم المحاضرة — ${job.when || ''}`.trim(),
    student: [
      `مرحباً ${job.studentName || 'طالبنا'}،`,
      '',
      `تذكير من معهد المعرفة: موعد حجزك هو ${job.when || '—'}.`,
      `مدة المحاضرة: ${job.duration || 1} ساعة.`,
      'إذا لم ترد هذه المحاضرة، ألغِ الحجز من صفحة «مواعيدي».',
      'بعد الإلغاء تختفي تفاصيل الحجز وتعود الساعة إلى الجدول.',
      '',
      calendarNote,
      '',
      'معهد المعرفة',
    ].join('\n'),
    owner: [
      'تذكير قبل ٣٦ ساعة من يوم المحاضرة.',
      '',
      studentBlock(job),
      '',
      'طُلب من الطالب الإلغاء من «مواعيدي» إذا لم يرد المحاضرة.',
    ].join('\n'),
  };
}

function buildBookingConfirmMail(booking = {}) {
  const when = booking.when || booking.date || '—';
  const byOwner = booking.bookedBy === 'owner';
  return {
    subject: `معهد المعرفة — ${byOwner ? 'تم حجز محاضرة لك' : 'تأكيد حجزك'} ${when}`.trim(),
    student: [
      `مرحباً ${booking.studentName || 'طالبنا'}،`,
      '',
      byOwner
        ? 'قام معهد المعرفة بحجز محاضرة لك.'
        : 'تم تأكيد حجز محاضرتك في معهد المعرفة.',
      '',
      studentBlock({ ...booking, when }),
      booking.note ? `ملاحظة: ${booking.note}` : '',
      '',
      'راجع صفحة «مواعيدي» في الموقع.',
      'إذا لم ترد هذه المحاضرة، يمكنك إلغاء الحجز من «مواعيدي».',
      '',
      'معهد المعرفة',
    ].filter(Boolean).join('\n'),
  };
}

function buildOwnerBookingMail(booking = {}) {
  const when = booking.when || booking.date || '—';
  const byOwner = booking.bookedBy === 'owner';
  return {
    subject: `حجز جديد — ${booking.studentName || 'طالب'} — ${when}`.trim(),
    owner: [
      byOwner
        ? 'تم حجز محاضرة لطالب من إدارة المعهد.'
        : 'حجز ساعة دراسية جديد من طالب.',
      '',
      studentBlock({ ...booking, when }),
      booking.note ? `ملاحظة: ${booking.note}` : '',
      '',
      'الحجز مؤكد. راجع صفحة إدارة الحجوزات للتفاصيل.',
    ].filter(Boolean).join('\n'),
  };
}

async function sendOwnerBookingMail(booking = {}) {
  const mail = buildOwnerBookingMail(booking);
  const results = await Promise.all(OWNERS.map(async (owner) => {
    try {
      return await postMail(owner, mail.subject, mail.owner);
    } catch (e) {
      console.error('Owner booking email failed', booking.id || '', e.message || 'mail-failed');
      return false;
    }
  }));
  return { sent: results.filter(Boolean).length };
}

async function sendStudentMail(to, subject, message) {
  const email = String(to || '').trim();
  if (!email.includes('@')) return false;
  return postMail(email, subject, message);
}

/** Deliver the owner message to student inboxes through the already activated institute mailbox. */
async function sendOwnerNoticeMail(studentEmails, subject, message) {
  const emails = [...new Set(
    (studentEmails || [])
      .map((email) => String(email || '').trim().toLowerCase())
      .filter((email) => email.includes('@') && !OWNERS.includes(email))
  )];
  let sent = 0;
  let failed = 0;
  const size = 40;
  for (let i = 0; i < emails.length; i += size) {
    const chunk = emails.slice(i, i + size);
    const ok = await postMail(OWNER_MAILBOX, subject, message, chunk.join(','));
    if (ok) sent += chunk.length;
    else failed += chunk.length;
  }
  return { sent, failed, total: emails.length };
}

async function postMail(to, subject, message, cc) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MAIL_TIMEOUT_MS);
  try {
    const payload = {
      _subject: subject,
      name: 'معهد المعرفة',
      email: OWNER_MAILBOX,
      message,
      _captcha: 'false',
      _template: 'box',
      _url: SITE_URL,
    };
    if (cc) payload._cc = cc;
    const res = await fetch(`https://formsubmit.co/ajax/${encodeURIComponent(to)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Referer: SITE_URL,
        Origin: 'https://msacademic-c9f4c.web.app',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    const accepted = data && (data.success === true || data.success === 'true');
    if (!accepted) {
      console.error('Mail post rejected', String((data && data.message) || res.status).slice(0, 180));
    }
    return accepted;
  } catch (e) {
    console.error('Mail post failed', e.name || e.message || 'mail-failed');
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function sendReminderEmails(job) {
  const mail = buildReminderMail(job);
  const targets = [];
  const studentEmail = String(job.studentEmail || '').trim();
  if (job.emailReminderOptIn !== false && studentEmail.includes('@')) {
    targets.push({ to: studentEmail, body: mail.student });
  }
  OWNERS.forEach((owner) => targets.push({ to: owner, body: mail.owner }));

  let sent = 0;
  for (const row of targets) {
    try {
      const ok = await postMail(row.to, mail.subject, row.body);
      if (ok) sent += 1;
    } catch (e) {
      console.error('Reminder email failed', job.id, e.message || 'mail-failed');
    }
  }
  return { sent };
}

module.exports = {
  buildReminderMail,
  sendReminderEmails,
  buildBookingConfirmMail,
  buildOwnerBookingMail,
  sendOwnerBookingMail,
  sendStudentMail,
  sendOwnerNoticeMail,
  postMail,
};
