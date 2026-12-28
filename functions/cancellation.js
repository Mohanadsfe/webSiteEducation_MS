const crypto = require('crypto');
const dayjs = require('dayjs');
const utc = require('dayjs/plugin/utc');
const timezone = require('dayjs/plugin/timezone');
const { getAuth } = require('firebase-admin/auth');
const { FieldValue } = require('firebase-admin/firestore');
const { parseStart, toE164 } = require('./reminders');
const { sendSms, sendWhatsApp, whatsappAddress } = require('./sms');
const { sendStudentMail } = require('./mail');

dayjs.extend(utc);
dayjs.extend(timezone);

const TZ = 'Asia/Jerusalem';
const CANCEL_LEAD_MS = 36 * 60 * 60 * 1000;
const CLOSED = new Set(['cancelled', 'canceled', 'rejected', 'revoked']);
const PENDING_STATUS = 'cancellation_pending';
const MANAGEMENT_WHATSAPP_DEFAULT = '+972548010225';

function appointmentStart(appt = {}) {
  return parseStart(appt.date)
    || (appt.dateKey && appt.startTime
      ? parseStart(`${appt.dateKey}T${appt.startTime}:00`)
      : null)
    || (appt.startAt ? parseStart(appt.startAt) : null);
}

/** Students may request cancellation only while at least 36 hours remain before the booking datetime. */
function canRequestCancellation(start, nowInput = new Date()) {
  if (!start) return false;
  const startMs = typeof start.valueOf === 'function' ? Number(start.valueOf()) : new Date(start).getTime();
  const nowMs = nowInput instanceof Date ? nowInput.getTime() : new Date(nowInput).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(nowMs)) return false;
  return startMs - nowMs >= CANCEL_LEAD_MS;
}

function bookingWhen(appt = {}) {
  const start = appointmentStart(appt);
  if (start) return start.tz(TZ).format('YYYY-MM-DD HH:mm');
  return String(appt.date || '').trim();
}

function courseDetails(appt = {}) {
  const title = String(appt.title || appt.courseName || appt.subject || 'محاضرة').trim() || 'محاضرة';
  const hours = appt.duration || appt.hours || 1;
  const note = String(appt.note || '').trim();
  return note ? `${title} — ${hours} ساعة — ${note}` : `${title} — ${hours} ساعة`;
}

function requestCode() {
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

function whatsappCreds() {
  return {
    accountSid: process.env.TWILIO_ACCOUNT_SID || '',
    authToken: process.env.TWILIO_AUTH_TOKEN || '',
    from: process.env.TWILIO_WHATSAPP_FROM || '',
    to: process.env.TWILIO_WHATSAPP_TO || MANAGEMENT_WHATSAPP_DEFAULT,
    contentSid: process.env.TWILIO_WHATSAPP_CONTENT_SID || '',
    webhookUrl: process.env.WHATSAPP_WEBHOOK_URL || '',
  };
}

function smsCreds() {
  return {
    accountSid: process.env.TWILIO_ACCOUNT_SID || '',
    authToken: process.env.TWILIO_AUTH_TOKEN || '',
    fromNumber: process.env.TWILIO_FROM_NUMBER || '',
  };
}

function twilioSignature(authToken, url, params) {
  const data = Object.keys(params || {})
    .sort()
    .reduce((acc, key) => acc + key + String(params[key] ?? ''), String(url || ''));
  return crypto.createHmac('sha1', String(authToken || '')).update(Buffer.from(data, 'utf8')).digest('base64');
}

function signaturesMatch(expected, given) {
  const a = Buffer.from(String(expected || ''));
  const b = Buffer.from(String(given || ''));
  if (!a.length || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function webhookUrls(req, configured) {
  const urls = [];
  if (configured) urls.push(configured);
  const host = String(req.get?.('x-forwarded-host') || req.get?.('host') || '').split(',')[0].trim();
  const proto = String(req.get?.('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
  const path = String(req.originalUrl || req.url || '');
  if (host && path) urls.push(`${proto}://${host}${path}`);
  return [...new Set(urls.filter(Boolean))];
}

function twilioRequestValid(req, creds = whatsappCreds()) {
  const token = creds.authToken || '';
  const signature = String(req.get?.('x-twilio-signature') || req.headers?.['x-twilio-signature'] || '');
  if (!token || !signature) return false;
  const params = req.body && typeof req.body === 'object' ? req.body : {};
  return webhookUrls(req, creds.webhookUrl).some((url) => (
    signaturesMatch(twilioSignature(token, url, params), signature)
  ));
}

function managementWhatsAppMatches(from, expected = whatsappCreds().to) {
  const left = whatsappAddress(from);
  const right = whatsappAddress(expected);
  return Boolean(left && right && left === right);
}

function parseDecisionMessage(input = {}) {
  const payload = String(input.buttonPayload || input.ButtonPayload || '').trim();
  const buttonText = String(input.buttonText || input.ButtonText || '').trim();
  const body = String(input.body || input.Body || '').trim();
  const source = payload || buttonText || body;
  if (!source) return null;

  const packed = source.replace(/\s+/g, ' ').trim();
  const match = packed.match(/^(approve|reject|موافق|موافقة|رفض)(?:[:\s-]+([a-z0-9]{6,12}))?$/i);
  if (!match) return null;
  const verb = match[1].toLowerCase();
  const decision = (verb === 'reject' || verb === 'رفض') ? 'rejected' : 'approved';
  return {
    decision,
    code: match[2] ? match[2].toUpperCase() : '',
  };
}

function managementWhatsAppBody(request) {
  return [
    'طلب إلغاء حجز — معهد المعرفة',
    `الطالب: ${request.studentName || '—'}`,
    `الهاتف: ${request.studentPhone || '—'}`,
    `موعد الحجز: ${request.when || '—'}`,
    `المحاضرة: ${request.course || '—'}`,
    `تاريخ الطلب: ${request.requestedAtLabel || '—'}`,
    `رمز الطلب: ${request.code}`,
    '',
    'APPROVE — الموافقة على الإلغاء وإلغاء الحجز',
    'REJECT — رفض الطلب وإبقاء الحجز مؤكداً',
    '',
    `للموافقة أرسل: APPROVE ${request.code}`,
    `للرفض أرسل: REJECT ${request.code}`,
  ].join('\n');
}

function contentVariables(request) {
  return {
    1: request.studentName || '—',
    2: request.studentPhone || '—',
    3: request.when || '—',
    4: request.course || '—',
    5: request.requestedAtLabel || '—',
    6: request.code || '',
  };
}

async function hydrateStudent(db, booking) {
  const next = { ...booking };
  const studentId = String(booking.studentId || '').trim();
  if (!studentId) return next;
  try {
    const profile = await db.collection('users').doc(studentId).get();
    if (!String(next.studentName || '').trim() && profile.exists) {
      next.studentName = `${profile.get('firstName') || ''} ${profile.get('lastName') || ''}`.trim()
        || String(profile.get('fullName') || profile.get('displayName') || '').trim();
    }
    if (!String(next.studentEmail || '').includes('@') && profile.exists) {
      const email = String(profile.get('email') || profile.get('studentEmail') || '').trim();
      if (email.includes('@')) next.studentEmail = email;
    }
    if (!String(next.studentPhone || '').trim() && profile.exists) {
      next.studentPhone = String(profile.get('phoneNumber') || profile.get('phone') || '').trim();
    }
  } catch (e) {
    console.error('Cancellation student lookup failed', e.code || 'lookup-failed');
  }
  if (!String(next.studentName || '').trim() || !String(next.studentEmail || '').includes('@')) {
    try {
      const user = await getAuth().getUser(studentId);
      if (!String(next.studentName || '').trim()) next.studentName = String(user.displayName || '').trim();
      if (!String(next.studentEmail || '').includes('@')) next.studentEmail = String(user.email || '').trim();
    } catch (e) {
      console.error('Cancellation auth lookup failed', e.code || 'auth-lookup-failed');
    }
  }
  return next;
}

async function sendManagementWhatsApp(request) {
  const creds = whatsappCreds();
  const body = managementWhatsAppBody(request);
  const payload = creds.contentSid
    ? { contentSid: creds.contentSid, contentVariables: contentVariables(request) }
    : { body };
  const sent = await sendWhatsApp(creds.to, payload, creds);
  if (!sent.ok) {
    console.error('Cancellation WhatsApp failed', request.bookingId, sent.error || 'send-failed');
  }
  return sent;
}

async function notifyStudent(booking, decision) {
  const when = bookingWhen(booking);
  const approved = decision === 'approved';
  const subject = approved
    ? `تم قبول إلغاء حجزك ${when}`.trim()
    : `تم رفض طلب إلغاء حجزك ${when}`.trim();
  const text = [
    `مرحباً ${booking.studentName || 'طالبنا'}،`,
    '',
    approved
      ? `وافقت الإدارة على إلغاء حجزك في ${when}. الحجز ملغى.`
      : `رفضت الإدارة طلب إلغاء حجزك في ${when}. الحجز ما زال مؤكداً.`,
    '',
    'معهد المعرفة',
  ].join('\n');

  const result = { email: false, sms: false, whatsapp: false };
  const email = String(booking.studentEmail || '').trim();
  if (email.includes('@')) {
    try {
      result.email = await sendStudentMail(email, subject, text);
    } catch (e) {
      console.error('Cancellation student email failed', booking.id || '', e.message || 'mail-failed');
    }
  }

  const phone = toE164(booking.studentPhone || '');
  if (phone) {
    try {
      const sms = await sendSms(phone, text.replace(/\n+/g, ' '), smsCreds());
      result.sms = Boolean(sms && sms.ok);
    } catch (e) {
      console.error('Cancellation student SMS failed', booking.id || '', e.message || 'sms-failed');
    }
    const creds = whatsappCreds();
    if (creds.from) {
      try {
        const wa = await sendWhatsApp(phone, { body: text }, creds);
        result.whatsapp = Boolean(wa && wa.ok);
      } catch (e) {
        console.error('Cancellation student WhatsApp failed', booking.id || '', e.message || 'whatsapp-failed');
      }
    }
  }
  return result;
}

async function submitCancellationRequest(db, uid, bookingId) {
  const ref = db.collection('appointments').doc(bookingId);
  const requestRef = db.collection('cancellationRequests').doc(bookingId);
  const snap = await ref.get();
  if (!snap.exists) return { error: 'not-found' };
  if (snap.get('studentId') !== uid) return { error: 'denied' };

  const booking = await hydrateStudent(db, { id: bookingId, ...snap.data() });
  const status = String(booking.status || '').toLowerCase();
  if (CLOSED.has(status)) return { error: 'closed' };
  if (status === PENDING_STATUS) return { error: 'duplicate' };

  const start = appointmentStart(booking);
  if (!canRequestCancellation(start)) return { error: 'too-late' };

  const requestedAt = new Date();
  const code = requestCode();
  const requestedAtLabel = dayjs(requestedAt).tz(TZ).format('YYYY-MM-DD HH:mm');
  const record = {
    bookingId,
    studentId: uid,
    studentName: booking.studentName || '',
    studentPhone: booking.studentPhone || '',
    studentEmail: booking.studentEmail || '',
    when: bookingWhen(booking),
    course: courseDetails(booking),
    requestedAt,
    requestedAtLabel,
    code,
    status: 'pending',
  };

  const outcome = await db.runTransaction(async (tx) => {
    const fresh = await tx.get(ref);
    const existing = await tx.get(requestRef);
    if (!fresh.exists) return { error: 'not-found' };
    if (fresh.get('studentId') !== uid) return { error: 'denied' };
    const freshStatus = String(fresh.get('status') || '').toLowerCase();
    if (CLOSED.has(freshStatus)) return { error: 'closed' };
    if (freshStatus === PENDING_STATUS) return { error: 'duplicate' };
    if (existing.exists && String(existing.get('status') || '') === 'pending') {
      return { error: 'duplicate' };
    }
    if (!canRequestCancellation(appointmentStart(fresh.data()))) return { error: 'too-late' };

    tx.update(ref, {
      status: PENDING_STATUS,
      cancellationRequestedAt: requestedAt,
      cancellationDecision: FieldValue.delete(),
      cancellationDecidedAt: FieldValue.delete(),
      cancellationDecidedBy: FieldValue.delete(),
      updatedAt: requestedAt,
    });
    tx.set(requestRef, record);
    return { ok: true };
  });

  if (outcome.error) return outcome;

  const whatsapp = await sendManagementWhatsApp(record);
  try {
    await requestRef.update({
      whatsappSent: Boolean(whatsapp.ok),
      whatsappMessageSid: whatsapp.sid || '',
      whatsappError: whatsapp.ok ? '' : String(whatsapp.error || 'send-failed').slice(0, 180),
    });
  } catch (e) {
    console.error('Cancellation WhatsApp status save failed', bookingId, e.message || 'save-failed');
  }

  return {
    ok: true,
    status: PENDING_STATUS,
    whatsapp: Boolean(whatsapp.ok),
  };
}

async function findPendingRequest(db, { bookingId, code, messageSid }) {
  if (bookingId) {
    const snap = await db.collection('cancellationRequests').doc(bookingId).get();
    if (snap.exists && String(snap.get('status') || '') === 'pending') {
      return { id: snap.id, ...snap.data() };
    }
    return null;
  }
  if (messageSid) {
    const bySid = await db.collection('cancellationRequests')
      .where('whatsappMessageSid', '==', messageSid)
      .limit(1)
      .get();
    if (!bySid.empty) {
      const doc = bySid.docs[0];
      if (String(doc.get('status') || '') === 'pending') return { id: doc.id, ...doc.data() };
    }
  }
  if (code) {
    const byCode = await db.collection('cancellationRequests')
      .where('code', '==', code)
      .limit(5)
      .get();
    const pending = byCode.docs.find((doc) => String(doc.get('status') || '') === 'pending');
    if (pending) return { id: pending.id, ...pending.data() };
  }
  return null;
}

async function decideCancellation(db, { bookingId, decision, decidedBy }) {
  if (decision !== 'approved' && decision !== 'rejected') return { error: 'invalid' };
  const ref = db.collection('appointments').doc(bookingId);
  const requestRef = db.collection('cancellationRequests').doc(bookingId);
  const decidedAt = new Date();

  const outcome = await db.runTransaction(async (tx) => {
    const bookingSnap = await tx.get(ref);
    const requestSnap = await tx.get(requestRef);
    if (!bookingSnap.exists) return { error: 'not-found' };
    const status = String(bookingSnap.get('status') || '').toLowerCase();
    if (status !== PENDING_STATUS) return { error: 'not-pending' };
    if (!requestSnap.exists || String(requestSnap.get('status') || '') !== 'pending') {
      return { error: 'not-pending' };
    }

    if (decision === 'approved') {
      tx.update(ref, {
        status: 'cancelled',
        cancelKind: 'early',
        countsAsUsed: false,
        cancelledAt: decidedAt,
        cancelledBy: 'management',
        cancellationDecision: 'approved',
        cancellationDecidedAt: decidedAt,
        cancellationDecidedBy: decidedBy,
        updatedAt: decidedAt,
      });
      const studentId = String(bookingSnap.get('studentId') || '');
      if (studentId) {
        tx.set(db.collection('users').doc(studentId), {
          earlyCancelCount: FieldValue.increment(1),
        }, { merge: true });
      }
    } else {
      tx.update(ref, {
        status: 'confirmed',
        cancellationDecision: 'rejected',
        cancellationDecidedAt: decidedAt,
        cancellationDecidedBy: decidedBy,
        updatedAt: decidedAt,
      });
    }

    tx.update(requestRef, {
      status: decision,
      decidedAt,
      decidedBy,
    });

    return {
      ok: true,
      decision,
      booking: { id: bookingId, ...bookingSnap.data() },
    };
  });

  if (outcome.error) return outcome;

  const booking = await hydrateStudent(db, outcome.booking);
  const notified = await notifyStudent(booking, decision);
  try {
    await requestRef.update({
      studentNotifiedEmail: Boolean(notified.email),
      studentNotifiedSms: Boolean(notified.sms),
      studentNotifiedWhatsApp: Boolean(notified.whatsapp),
    });
  } catch (e) {
    console.error('Cancellation notify flags failed', bookingId, e.message || 'save-failed');
  }

  const creds = whatsappCreds();
  if (creds.from) {
    const confirm = decision === 'approved'
      ? `تم قبول إلغاء حجز ${booking.studentName || ''} — ${bookingWhen(booking)}. الحجز ملغى.`
      : `تم رفض طلب إلغاء حجز ${booking.studentName || ''} — ${bookingWhen(booking)}. الحجز ما زال مؤكداً.`;
    try {
      await sendWhatsApp(creds.to, { body: confirm }, creds);
    } catch (e) {
      console.error('Cancellation management confirm WhatsApp failed', bookingId, e.message || 'whatsapp-failed');
    }
  }

  return {
    ok: true,
    decision,
    status: decision === 'approved' ? 'cancelled' : 'confirmed',
  };
}

async function handleWhatsAppDecision(db, params = {}) {
  const parsed = parseDecisionMessage(params);
  if (!parsed) return { error: 'ignored' };

  const messageSid = String(params.OriginalRepliedMessageSid || params.originalRepliedMessageSid || '').trim();
  let request = null;
  if (parsed.code) {
    request = await findPendingRequest(db, { code: parsed.code });
  }
  if (!request && messageSid) {
    request = await findPendingRequest(db, { messageSid });
  }
  if (!request && !parsed.code) {
    const pending = await db.collection('cancellationRequests').where('status', '==', 'pending').limit(2).get();
    if (pending.size === 1) {
      const doc = pending.docs[0];
      request = { id: doc.id, ...doc.data() };
    } else if (pending.size > 1) {
      return { error: 'need-code' };
    }
  }
  if (!request) return { error: 'not-found' };
  return decideCancellation(db, {
    bookingId: request.bookingId || request.id,
    decision: parsed.decision,
    decidedBy: 'whatsapp',
  });
}

module.exports = {
  CANCEL_LEAD_MS,
  PENDING_STATUS,
  appointmentStart,
  canRequestCancellation,
  bookingWhen,
  courseDetails,
  whatsappCreds,
  twilioSignature,
  twilioRequestValid,
  managementWhatsAppMatches,
  parseDecisionMessage,
  managementWhatsAppBody,
  submitCancellationRequest,
  decideCancellation,
  handleWhatsAppDecision,
};
