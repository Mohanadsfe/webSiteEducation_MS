/**
 * Payment / owner contact settings.
 * Fill VISA_* fields when you have a real Israeli card gateway (PayPlus / Cardcom / Stripe).
 */
export const OWNER_PHONE_DISPLAY = '054-801-0225';
export const OWNER_PHONE_DIGITS = '0548010225';
export const OWNER_WHATSAPP = '972548010225'; // wa.me format, no +

/**
 * Visa / credit-card online checkout
 * Leave empty until you get merchant credentials — the UI will offer WhatsApp for a payment link.
 *
 * What to send the developer to connect Visa:
 * - Provider name: PayPlus | Cardcom | Tranzila | Meshulam/Grow | Stripe
 * - Public/publishable key or payment-page URL
 * - Terminal / merchant / page ID
 * - (Secret keys go only in a server/Cloud Function — never in this frontend file)
 */
export const VISA_PAYMENT_PAGE_URL = ''; // e.g. 'https://payments.payplus.co.il/...'
export const VISA_PROVIDER_NAME = ''; // e.g. 'PayPlus'

export function buildWhatsAppUrl(message) {
  return `https://wa.me/${OWNER_WHATSAPP}?text=${encodeURIComponent(message)}`;
}

/** Booking details for WhatsApp. audience: 'owner' (to the institute) or 'student'. */
export function buildBookingWhatsAppText({
  audience = 'student',
  studentName,
  date,
  duration,
  studentPhone,
  studentEmail,
  note,
} = {}) {
  const hours = duration || 1;
  if (audience === 'owner') {
    return [
      'معهد المعرفة — MS Education',
      'حجز محاضرة جديد',
      '',
      `الطالبة: ${studentName || '—'}`,
      `الموعد: ${date || '—'}`,
      `المدة: ${hours} ساعة`,
      studentPhone ? `الهاتف: ${studentPhone}` : '',
      studentEmail ? `البريد: ${studentEmail}` : '',
      note ? `ملاحظة: ${note}` : '',
    ].filter(Boolean).join('\n');
  }
  return [
    'معهد المعرفة — MS Education',
    '',
    `مرحباً ${studentName || ''}، تم تأكيد حجز محاضرتك.`,
    `الموعد: ${date || '—'}`,
    `المدة: ${hours} ساعة`,
    note ? `ملاحظة: ${note}` : '',
    'للإلغاء من الموقع: قبل أكثر من ٢٤ ساعة من يوم بدء الحجز، وليس من ساعة المحاضرة.',
    '',
    'معهد المعرفة',
  ].filter(Boolean).join('\n');
}

/** Student cancel request sent to the institute WhatsApp, with the booking details. */
export function buildCancelBookingWhatsAppText({
  studentName,
  studentPhone,
  studentEmail,
  date,
  duration,
  title,
  note,
  bookingId,
} = {}) {
  const hours = duration || 1;
  return [
    'معهد المعرفة — MS Education',
    'أريد إلغاء حجزي.',
    '',
    `الطالب: ${studentName || '—'}`,
    `الهاتف: ${studentPhone || '—'}`,
    studentEmail ? `البريد: ${studentEmail}` : '',
    `الموعد: ${date || '—'}`,
    `المحاضرة: ${title || 'محاضرة'}`,
    `المدة: ${hours} ساعة`,
    bookingId ? `رقم الحجز: ${bookingId}` : '',
    note ? `ملاحظة: ${note}` : '',
  ].filter(Boolean).join('\n');
}

/** Digits only for wa.me — keep leading country code when possible */
export function normalizePhoneForWhatsApp(phone) {
  let digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0') && digits.length >= 9) {
    digits = `972${digits.slice(1)}`;
  }
  return digits;
}

/** WhatsApp chat to a student (or any) phone with prefilled text */
export function buildWhatsAppToPhone(phone, message) {
  const to = normalizePhoneForWhatsApp(phone);
  if (!to) {
    return `https://wa.me/?text=${encodeURIComponent(message || '')}`;
  }
  return `https://wa.me/${to}?text=${encodeURIComponent(message || '')}`;
}

/** SMS compose link (works on mobile) */
export function buildSmsUrl(phone, message) {
  const digits = String(phone || '').replace(/\D/g, '');
  const body = encodeURIComponent(message || '');
  if (digits) return `sms:${digits}?&body=${body}`;
  return `sms:?&body=${body}`;
}

/** Arabic reminder texts for student lecture */
export function buildStudentLectureReminderMessage(booking, kind = 'day_before') {
  const name = booking?.studentName || 'طالبنا العزيز';
  const when = booking?.date || '—';
  const hours = booking?.duration || booking?.hours || 1;
  if (kind === 'hours3' || kind === 'hours5') {
    return (
      `مرحباً ${name} 👋\n\n`
      + `استعد، لديك حجز.\n`
      + `📅 الموعد: ${when}\n`
      + `⏰ المدة: ${hours} ساعة\n\n`
      + `كن مستعداً — معهد المعرفة.`
    );
  }
  return (
    `مرحباً ${name} 👋\n\n`
    + `تذكير: محاضرتك بعد حوالي ٤٨ ساعة.\n`
    + `📅 الموعد: ${when}\n`
    + `⏰ المدة: ${hours} ساعة\n\n`
    + `يمكن الإلغاء قبل 24 ساعة من يوم الحجز، وليس قبل 24 ساعة من ساعة المحاضرة.\n`
    + `إذا لم يُلغَ قبل ذلك يُحتسب الحجز ولا يُرد المبلغ.\n\n`
    + `معهد المعرفة`
  );
}

export function buildPurchaseContextMessage(item) {
  if (!item) return '';
  const lines = [];
  if (item.title) lines.push(`📌 ${item.title}`);
  if (item.hours) lines.push(`⏰ ${item.hours} שעות / ساعات`);
  if (item.price != null && item.price !== '') lines.push(`💰 ₪${item.price}`);
  if (item.category) {
    const catMap = {
      exam: 'محاضرات امتحانات / הרצאות לבחינות',
      bagrut: 'בגרות / مدرسة',
      academic: 'أكاديمي / אקדמי',
      tutoring: 'دروس خصوصية / שיעורים פרטיים',
    };
    lines.push(`📖 ${catMap[item.category] || String(item.category)}`);
  }
  return lines.join('\n');
}
