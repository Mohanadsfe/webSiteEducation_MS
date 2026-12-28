const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getMessaging } = require('firebase-admin/messaging');
const { selectSmsJobs, parseStart, toE164 } = require('./reminders');
const { sendReminderEmails } = require('./mail');
const { noticeMessage, reminderMessage, sendToTokens, tokensFromDocs } = require('./fcm');
const { deleteAccountData } = require('./account');
const { getAuth } = require('firebase-admin/auth');
const { sendSms } = require('./sms');
const { sendBookingConfirmation, sendMailToStudents, sendOwnerNoticeMail } = require('./notify');
const {
  submitCancellationRequest,
  decideCancellation,
  handleWhatsAppDecision,
  twilioRequestValid,
  managementWhatsAppMatches,
  whatsappCreds,
} = require('./cancellation');

const OWNER_EMAILS = new Set([
  'safi89099@gmail.com',
  'mohanadsfe@gmail.com',
]);

initializeApp();

const FLAG = {
  hours36: 'reminderHours36CloudSent',
  hours3: 'reminderHours3CloudSent',
};
const EMAIL_FLAG = {
  hours36: 'reminderHours36EmailSent',
  hours3: 'reminderHours3EmailSent',
};
const EMAIL_ATTEMPT_FLAG = {
  hours36: 'reminderHours36EmailAttempts',
  hours3: 'reminderHours3EmailAttempts',
};
const MAX_REMINDER_EMAIL_ATTEMPTS = 3;

async function claimBookingConfirm(bookingId) {
  const db = getFirestore();
  const ref = db.collection('appointments').doc(bookingId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const status = String(snap.get('status') || '').toLowerCase();
    if (status !== 'confirmed') return null;
    if (snap.get('bookingConfirmSent')) return null;
    tx.update(ref, {
      bookingConfirmSent: true,
      bookingConfirmSentAt: new Date(),
    });
    return { ...snap.data(), id: bookingId };
  });
}

async function deliverBookingConfirmation(bookingId) {
  const claimed = await claimBookingConfirm(bookingId);
  if (!claimed) return { ok: true, skipped: true };
  try {
    const booking = await hydrateBookingStudent(claimed);
    const missingIdentity = {};
    if (!String(claimed.studentName || '').trim() && booking.studentName) {
      missingIdentity.studentName = booking.studentName;
    }
    if (!String(claimed.studentEmail || '').includes('@') && String(booking.studentEmail || '').includes('@')) {
      missingIdentity.studentEmail = booking.studentEmail;
    }
    if (!String(claimed.studentPhone || '').trim() && booking.studentPhone) {
      missingIdentity.studentPhone = booking.studentPhone;
    }
    if (Object.keys(missingIdentity).length) {
      try {
        await getFirestore().collection('appointments').doc(bookingId).update(missingIdentity);
      } catch (e) {
        console.error('Booking student identity save failed', bookingId, e.message || 'save-failed');
      }
    }
    const result = await sendBookingConfirmation(booking);
    await getFirestore().collection('appointments').doc(bookingId).update({
      bookingConfirmEmailSent: Boolean(result.email),
      bookingConfirmSmsSent: Boolean(result.sms),
      bookingOwnerEmailSent: Number(result.ownerEmail || 0) > 0,
    });
    const hadEmail = String(booking.studentEmail || '').includes('@');
    const hadPhone = Boolean(booking.studentPhone);
    if (!result.email && !result.sms && (hadEmail || hadPhone)) {
      throw new Error('confirm-not-delivered');
    }
    console.log('Booking confirm', bookingId, 'email', result.email, 'sms', result.sms, 'ownerEmail', result.ownerEmail);
    return { ok: true, ...result };
  } catch (e) {
    console.error('Booking confirm failed', bookingId, e.message || 'confirm-failed');
    await getFirestore().collection('appointments').doc(bookingId).update({
      bookingConfirmSent: FieldValue.delete(),
      bookingConfirmSentAt: FieldValue.delete(),
    });
    throw e;
  }
}

function profileStudentName(profile) {
  if (!profile || !profile.exists) return '';
  return `${profile.get('firstName') || ''} ${profile.get('lastName') || ''}`.trim()
    || String(profile.get('fullName') || profile.get('displayName') || '').trim();
}

async function hydrateBookingStudent(booking = {}) {
  const next = { ...booking };
  const studentId = String(booking.studentId || '').trim();
  if (!studentId) return next;

  try {
    const profile = await getFirestore().collection('users').doc(studentId).get();
    if (!String(next.studentName || '').trim()) {
      next.studentName = profileStudentName(profile);
    }
    if (!String(next.studentEmail || '').includes('@')) {
      const fromDoc = String((profile.exists && (profile.get('email') || profile.get('studentEmail'))) || '').trim();
      if (fromDoc.includes('@')) next.studentEmail = fromDoc;
    }
    if (!String(next.studentPhone || '').trim() && profile.exists) {
      next.studentPhone = String(profile.get('phoneNumber') || profile.get('phone') || '').trim();
    }
  } catch (e) {
    console.error('Student profile lookup failed', e.code || 'lookup-failed');
  }

  if (!String(next.studentEmail || '').includes('@')) {
    next.studentEmail = await studentMailbox(studentId);
  }
  if (!String(next.studentName || '').trim()) {
    try {
      const user = await getAuth().getUser(studentId);
      next.studentName = String(user.displayName || '').trim();
    } catch (e) {
      console.error('Student auth name lookup failed', e.code || 'auth-lookup-failed');
    }
  }
  return next;
}

async function studentMailbox(studentId) {
  const id = String(studentId || '').trim();
  if (!id) return '';
  try {
    const profile = await getFirestore().collection('users').doc(id).get();
    const fromDoc = String((profile.exists && (profile.get('email') || profile.get('studentEmail'))) || '').trim();
    if (fromDoc.includes('@')) return fromDoc;
  } catch (e) {
    console.error('Student email lookup failed', e.code || 'lookup-failed');
  }
  try {
    const user = await getAuth().getUser(id);
    return String(user.email || '').trim();
  } catch (e) {
    console.error('Student auth email lookup failed', e.code || 'auth-lookup-failed');
    return '';
  }
}

async function loadStudentTokens(studentId) {
  const snap = await getFirestore()
    .collection('users')
    .doc(studentId)
    .collection('fcmTokens')
    .get();
  return tokensFromDocs(snap.docs.map((row) => ({
    id: row.id,
    token: row.get('token'),
  })));
}

async function deleteStaleTokens(studentId, ids) {
  if (!ids.length) return;
  const db = getFirestore();
  const batch = db.batch();
  ids.forEach((id) => {
    batch.delete(db.collection('users').doc(studentId).collection('fcmTokens').doc(id));
  });
  await batch.commit();
}

async function deliverToStudent(studentId, message) {
  const db = getFirestore();
  const profile = await db.collection('users').doc(studentId).get();
  if (profile.exists && profile.get('notificationOptOut') === true) {
    return { stored: false, pushed: 0, failed: 0, skipped: true };
  }
  await db.collection('notifications').add({
    userId: studentId,
    title: message.title,
    body: message.body,
    read: false,
    url: message.data.url || '/my-bookings',
    bookingId: message.data.bookingId || '',
    kind: message.data.kind || '',
    createdAt: new Date(),
  });

  const tokens = await loadStudentTokens(studentId);
  let result = { pushed: 0, staleIds: [], failed: 0 };
  if (tokens.length) {
    try {
      result = await sendToTokens(getMessaging(), tokens, message);
    } catch (e) {
      console.error('FCM batch failed', message.data.bookingId || '', e.code || 'send-failed');
      result = { pushed: 0, staleIds: [], failed: tokens.length };
    }
  }
  if (result.staleIds.length) {
    try {
      await deleteStaleTokens(studentId, result.staleIds);
    } catch (e) {
      console.error('FCM token cleanup failed', message.data.bookingId || '', e.code || 'cleanup-failed');
    }
  }
  return { stored: true, pushed: result.pushed, failed: result.failed };
}

/** Owner sends one notice to a chosen student, or the same notice to every student. */
exports.sendStudentSms = onCall(
  {
    region: 'europe-west1',
    cors: true,
    invoker: 'public',
    timeoutSeconds: 540,
    memory: '256MiB',
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'يجب تسجيل الدخول');
    }
    const email = String(request.auth.token.email || '').toLowerCase();
    if (!OWNER_EMAILS.has(email)) {
      throw new HttpsError('permission-denied', 'الإرسال للمالك فقط');
    }

    const message = String(request.data?.message || '').trim();
    const studentId = String(request.data?.studentId || '').trim();
    const all = request.data?.all === true;
    if (!message || message.length > 480) {
      throw new HttpsError('invalid-argument', 'اكتب رسالة قصيرة');
    }
    if (!all && !studentId) {
      throw new HttpsError('invalid-argument', 'اختر طالباً');
    }

    const notice = noticeMessage(message);
    if (!all) {
      const result = await deliverToStudent(studentId, notice);
      const email = await studentMailbox(studentId);
      const mailed = email
        ? await sendOwnerNoticeMail([email], 'رسالة من معهد المعرفة', message)
        : { sent: 0, failed: 1 };
      return {
        ok: true,
        sent: result.skipped ? 0 : 1,
        pushed: result.pushed,
        failed: result.failed,
        skipped: result.skipped ? 1 : 0,
        emailed: mailed.sent,
        emailFailed: mailed.failed,
      };
    }

    const snap = await getFirestore().collection('users').where('role', '==', 'student').get();
    const ids = snap.docs.map((row) => row.id).filter(Boolean);
    const mailboxes = await Promise.all(ids.map((id) => studentMailbox(id)));
    const mailPromise = sendMailToStudents(
      mailboxes.map((email) => ({ email })),
      'رسالة من معهد المعرفة',
      message
    );
    let sent = 0;
    let pushed = 0;
    let failed = 0;
    let skipped = 0;
    const size = 8;
    for (let i = 0; i < ids.length; i += size) {
      const chunk = ids.slice(i, i + size);
      const results = await Promise.all(chunk.map(async (id) => {
        try {
          return await deliverToStudent(id, notice);
        } catch (e) {
          console.error('Notice failed', e.code || 'send-failed');
          return { pushed: 0, failed: 1 };
        }
      }));
      results.forEach((result) => {
        if (result.skipped) skipped += 1;
        else sent += 1;
        pushed += result.pushed || 0;
        failed += result.failed || 0;
      });
    }
    const mailed = await mailPromise;
    console.log('Owner notice', 'students', sent, 'pushed', pushed, 'emailed', mailed.sent, 'failed', failed, 'skipped', skipped);
    return { ok: true, sent, pushed, failed, skipped, emailed: mailed.sent, emailFailed: mailed.failed };
  }
);

exports.onBookingCreated = onDocumentCreated(
  {
    document: 'appointments/{bookingId}',
    region: 'europe-west1',
    timeoutSeconds: 60,
    memory: '256MiB',
  },
  async (event) => {
    const bookingId = String(event.params.bookingId || '');
    if (!bookingId) return;
    try {
      await deliverBookingConfirmation(bookingId);
    } catch (e) {
      console.error('Booking create notify failed', bookingId, e.message || 'confirm-failed');
    }
  }
);

exports.notifyBookingCreated = onCall(
  {
    region: 'europe-west1',
    cors: true,
    invoker: 'public',
    timeoutSeconds: 60,
    memory: '256MiB',
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'يجب تسجيل الدخول');
    }
    const bookingId = String(request.data?.bookingId || '').trim();
    if (!bookingId) {
      throw new HttpsError('invalid-argument', 'اختر الحجز');
    }
    const snap = await getFirestore().collection('appointments').doc(bookingId).get();
    if (!snap.exists) {
      throw new HttpsError('not-found', 'الحجز غير موجود');
    }
    const email = String(request.auth.token.email || '').toLowerCase();
    const owner = OWNER_EMAILS.has(email);
    if (!owner && snap.get('studentId') !== request.auth.uid) {
      throw new HttpsError('permission-denied', 'هذا الحجز ليس لك');
    }
    return deliverBookingConfirmation(bookingId);
  }
);

/**
 * Every 15 minutes, with no click. Each lesson is emailed twice:
 * 1) About 36 hours before the booked day starts, asking the student to cancel if they do not want the lecture
 * 2) About 3 hours before it starts, telling the student to be ready
 * The same note is saved in the site and pushed when the student allowed notifications.
 */
exports.sendLectureSmsReminders = onSchedule(
  {
    schedule: 'every 15 minutes',
    timeZone: 'Asia/Jerusalem',
    region: 'europe-west1',
    timeoutSeconds: 300,
    memory: '256MiB',
  },
  async () => {
    const db = getFirestore();
    const snap = await db.collection('appointments').get();
    const appointments = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    for (const appt of appointments) {
      if (appt.startAt) continue;
      const start = parseStart(appt.date)
        || (appt.dateKey && appt.startTime
          ? parseStart(`${appt.dateKey}T${appt.startTime}:00`)
          : null);
      if (!start) continue;
      await db.collection('appointments').doc(appt.id).update({ startAt: start.toDate() });
      appt.startAt = start.toDate();
    }
    const jobs = selectSmsJobs(appointments, new Date());
    console.log(`Lecture reminder jobs: ${jobs.length}`);

    for (const job of jobs) {
      const ref = db.collection('appointments').doc(job.id);
      const flag = FLAG[job.kind];
      const emailFlag = EMAIL_FLAG[job.kind];
      if (!job.emailOnly) {
        const claimed = await db.runTransaction(async (tx) => {
          const fresh = await tx.get(ref);
          if (!fresh.exists || fresh.get(flag)) return false;
          tx.update(ref, {
            [flag]: true,
            [`${flag}At`]: new Date(),
          });
          return true;
        });
        if (!claimed) continue;
        try {
          const result = await deliverToStudent(job.studentId, reminderMessage(job));
          console.log('Reminder stored', job.id, job.kind, 'pushed', result.pushed);
        } catch (e) {
          console.error('Reminder failed', job.id, job.kind, e.message);
          await ref.update({
            [flag]: FieldValue.delete(),
            [`${flag}At`]: FieldValue.delete(),
          });
          continue;
        }
      }

      try {
        const profile = await getFirestore().collection('users').doc(job.studentId).get();
        const emailReminderOptIn = !(profile.exists && profile.get('emailReminderOptIn') === false);
        const mailed = await sendReminderEmails({ ...job, emailReminderOptIn });
        const attemptFlag = EMAIL_ATTEMPT_FLAG[job.kind];
        const attempts = Number(appt[attemptFlag] || 0) + 1;
        const studentDone = Boolean(mailed.studentSent || mailed.studentSkipped);
        const stopSending = studentDone || attempts >= MAX_REMINDER_EMAIL_ATTEMPTS;
        console.log('Reminder email', job.id, job.kind, 'sent', mailed.sent, 'studentEmail', emailReminderOptIn, 'attempts', attempts);
        await ref.update({
          [attemptFlag]: attempts,
          ...(stopSending ? {
            [emailFlag]: true,
            [`${emailFlag}At`]: new Date(),
          } : {}),
        });
      } catch (e) {
        console.error('Reminder email failed', job.id, job.kind, e.message || 'mail-failed');
      }

      const phone = toE164(job.studentPhone || '');
      if (phone && job.kind === 'hours36' && !job.emailOnly) {
        try {
          const sms = await sendSms(phone, job.body, {
            accountSid: process.env.TWILIO_ACCOUNT_SID || '',
            authToken: process.env.TWILIO_AUTH_TOKEN || '',
            fromNumber: process.env.TWILIO_FROM_NUMBER || '',
          });
          console.log('Reminder SMS', job.id, job.kind, 'sent', Boolean(sms && sms.ok));
        } catch (e) {
          console.error('Reminder SMS failed', job.id, job.kind, e.message || 'sms-failed');
        }
      }
    }
  }
);

/** The signed-in user deletes her own login and the records stored for that account. */
exports.deleteMyAccount = onCall(
  {
    region: 'europe-west1',
    cors: true,
    invoker: 'public',
    timeoutSeconds: 120,
    memory: '256MiB',
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'يجب تسجيل الدخول');
    }
    const uid = request.auth.uid;
    const email = String(request.auth.token.email || '').toLowerCase();
    if (OWNER_EMAILS.has(email)) {
      throw new HttpsError('permission-denied', 'لا يمكن حذف حساب المالك');
    }
    await deleteAccountData(getFirestore(), uid, email);
    try {
      await getAuth().deleteUser(uid);
    } catch (e) {
      if (e.code !== 'auth/user-not-found') {
        console.error('Auth delete failed', e.code || 'auth-delete-failed');
        throw new HttpsError('internal', 'حُذفت البيانات وتعذر إغلاق تسجيل الدخول');
      }
    }
    console.log('Account deleted');
    return { ok: true };
  }
);

const cancellationCall = {
  region: 'europe-west1',
  cors: true,
  invoker: 'public',
  timeoutSeconds: 60,
  memory: '256MiB',
};

function cancellationRequestError(outcome) {
  if (outcome?.error === 'not-found') throw new HttpsError('not-found', 'الحجز غير موجود');
  if (outcome?.error === 'denied') throw new HttpsError('permission-denied', 'هذا الحجز ليس لك');
  if (outcome?.error === 'closed') throw new HttpsError('failed-precondition', 'هذا الحجز ملغى');
  if (outcome?.error === 'duplicate') {
    throw new HttpsError('already-exists', 'يوجد طلب إلغاء قيد المراجعة لهذا الحجز');
  }
  if (outcome?.error === 'too-late') {
    throw new HttpsError('failed-precondition', 'يمكن طلب الإلغاء فقط قبل ٣٦ ساعة على الأقل من موعد الحجز');
  }
}

/** Student asks to cancel. The booking stays active until management decides. */
async function handleCancellationRequest(request) {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'يجب تسجيل الدخول');
  }
  const bookingId = String(request.data?.bookingId || '').trim();
  if (!bookingId) {
    throw new HttpsError('invalid-argument', 'اختر الحجز');
  }
  let outcome;
  try {
    outcome = await submitCancellationRequest(getFirestore(), request.auth.uid, bookingId);
  } catch (e) {
    console.error('Cancellation request failed', e.code || 'request-failed');
    throw new HttpsError('internal', 'تعذر إرسال طلب الإلغاء');
  }
  cancellationRequestError(outcome);
  return outcome;
}

exports.requestBookingCancellation = onCall(cancellationCall, handleCancellationRequest);
/** Old clients still call this name. It now only opens a pending request. */
exports.cancelMyBooking = onCall(cancellationCall, handleCancellationRequest);

exports.decideBookingCancellation = onCall(
  cancellationCall,
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'يجب تسجيل الدخول');
    }
    const email = String(request.auth.token.email || '').toLowerCase();
    if (!OWNER_EMAILS.has(email)) {
      throw new HttpsError('permission-denied', 'قرار الإلغاء للإدارة فقط');
    }
    const bookingId = String(request.data?.bookingId || '').trim();
    const decision = String(request.data?.decision || '').trim().toLowerCase();
    if (!bookingId) {
      throw new HttpsError('invalid-argument', 'اختر الحجز');
    }
    if (decision !== 'approved' && decision !== 'rejected') {
      throw new HttpsError('invalid-argument', 'اختر الموافقة أو الرفض');
    }
    let outcome;
    try {
      outcome = await decideCancellation(getFirestore(), {
        bookingId,
        decision,
        decidedBy: email,
      });
    } catch (e) {
      console.error('Cancellation decision failed', e.code || 'decide-failed');
      throw new HttpsError('internal', 'تعذر حفظ قرار الإلغاء');
    }
    if (outcome?.error === 'not-found') throw new HttpsError('not-found', 'الحجز غير موجود');
    if (outcome?.error === 'not-pending') {
      throw new HttpsError('failed-precondition', 'لا يوجد طلب إلغاء قيد المراجعة');
    }
    if (outcome?.error === 'invalid') throw new HttpsError('invalid-argument', 'اختر الموافقة أو الرفض');
    return outcome;
  }
);

/** Twilio WhatsApp inbound webhook. APPROVE / REJECT only from the management number. */
exports.whatsappCancellationWebhook = onRequest(
  {
    region: 'europe-west1',
    cors: false,
    invoker: 'public',
    timeoutSeconds: 60,
    memory: '256MiB',
  },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).send('Method Not Allowed');
      return;
    }
    const creds = whatsappCreds();
    if (!req.body || typeof req.body !== 'object' || Buffer.isBuffer(req.body)) {
      const raw = typeof req.body === 'string'
        ? req.body
        : (req.rawBody ? req.rawBody.toString() : '');
      req.body = Object.fromEntries(new URLSearchParams(raw));
    }
    if (!twilioRequestValid(req, creds)) {
      console.error('WhatsApp webhook rejected: invalid Twilio signature');
      res.status(403).send('Forbidden');
      return;
    }
    const from = String(req.body?.From || '');
    if (!managementWhatsAppMatches(from, creds.to)) {
      console.error('WhatsApp webhook rejected: sender is not management');
      res.status(403).send('Forbidden');
      return;
    }

    let outcome;
    try {
      outcome = await handleWhatsAppDecision(getFirestore(), req.body || {});
    } catch (e) {
      console.error('WhatsApp cancellation decision failed', e.message || 'decide-failed');
      res.status(500).type('text/xml').send('<Response></Response>');
      return;
    }

    if (outcome?.error === 'need-code') {
      console.log('WhatsApp cancellation needs a request code');
    } else if (outcome?.error && outcome.error !== 'ignored') {
      console.log('WhatsApp cancellation ignored', outcome.error);
    } else if (outcome?.ok) {
      console.log('WhatsApp cancellation', outcome.decision);
    }
    res.status(200).type('text/xml').send('<Response></Response>');
  }
);
