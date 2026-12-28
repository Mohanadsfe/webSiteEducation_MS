import React, { useMemo, useState } from 'react';
import { Button, Stack, Typography } from '@mui/material';
import WhatsApp from '@mui/icons-material/WhatsApp';
import AppointmentsService, {
  isCancellationPending,
  isCancelledAppointment,
  parseAppointmentStart,
  studentCanCancelBooking,
} from '../../services/AppointmentsService';
import { buildCancelBookingWhatsAppText, buildWhatsAppUrl } from '../../constants/payment';
import { auth } from '../../services/FirebaseService';
import { useLanguage } from '../../context/LanguageContext';

function cancelWhatsAppMessage(booking) {
  const start = parseAppointmentStart(booking);
  const user = auth.currentUser;
  return buildCancelBookingWhatsAppText({
    studentName: booking.studentName || user?.displayName || '',
    studentPhone: booking.studentPhone || '',
    studentEmail: booking.studentEmail || user?.email || '',
    date: start ? start.format('YYYY-MM-DD HH:mm') : (booking.date || ''),
    duration: booking.duration || booking.hours || 1,
    title: booking.title || '',
    note: booking.note || '',
    bookingId: booking.id || '',
  });
}

function cancelErrorText(error, t) {
  const code = String(error?.code || '').toLowerCase();
  const message = String(error?.message || '').trim();
  if (
    code.includes('internal')
    || code.includes('not-found')
    || message.toLowerCase() === 'internal'
    || message.toLowerCase() === 'not-found'
  ) {
    return t(
      'تعذر تسجيل طلب الإلغاء في النظام. أرسل رسالة واتساب للإدارة مع تفاصيل الحجز.',
      'לא ניתן לרשום את בקשת הביטול במערכת. שלחו להנהלה הודעת וואטסאפ עם פרטי ההזמנה.'
    );
  }
  return message || t('فشل إرسال طلب الإلغاء', 'שליחת בקשת הביטול נכשלה');
}

/** Students can only request cancellation. Management must approve before the hour is freed. */
export default function CancelBookingButton({ booking, fullWidth = true, onCancelled }) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const whatsappUrl = useMemo(
    () => buildWhatsAppUrl(cancelWhatsAppMessage(booking)),
    [booking]
  );

  if (isCancelledAppointment(booking)) return null;

  const pending = isCancellationPending(booking);
  const canRequest = studentCanCancelBooking(booking);

  const submitRequest = async () => {
    if (pending || !canRequest) return;
    setBusy(true);
    setError('');
    try {
      await AppointmentsService.requestBookingCancellation(booking.id);
      onCancelled?.(booking.id);
    } catch (e) {
      setError(cancelErrorText(e, t));
    } finally {
      setBusy(false);
    }
  };

  const whatsappButton = (
    <Button
      variant="contained"
      fullWidth={fullWidth}
      component="a"
      href={whatsappUrl}
      target="_blank"
      rel="noopener noreferrer"
      startIcon={<WhatsApp />}
      onClick={submitRequest}
      sx={{ fontWeight: 900, bgcolor: '#128C7E', '&:hover': { bgcolor: '#0f7a6d' } }}
    >
      {t('واتساب: أريد إلغاء هذا الحجز', 'וואטסאפ: אני רוצה לבטל את ההזמנה')}
    </Button>
  );

  if (pending) {
    return (
      <Stack spacing={1} sx={{ mt: 1 }}>
        <Typography sx={{ display: 'block', fontWeight: 800, color: '#b45309' }}>
          {t(
            'طلب الإلغاء قيد المراجعة. الحجز ما زال مؤكداً حتى تقرر الإدارة.',
            'בקשת הביטול בבדיקה. ההזמנה נשארת מאושרת עד החלטת ההנהלה.'
          )}
        </Typography>
        {whatsappButton}
      </Stack>
    );
  }

  if (!canRequest) {
    return (
      <Typography sx={{ display: 'block', mt: 1, fontWeight: 800, color: 'text.secondary' }}>
        {t(
          'يمكن طلب الإلغاء فقط قبل ٣٦ ساعة على الأقل من موعد الحجز.',
          'אפשר לבקש ביטול רק לפחות 36 שעות לפני מועד ההזמנה.'
        )}
      </Typography>
    );
  }

  return (
    <Stack spacing={1} sx={{ mt: 1 }}>
      <Button
        variant="contained"
        color="error"
        fullWidth={fullWidth}
        component="a"
        href={whatsappUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={submitRequest}
        sx={{ fontWeight: 900 }}
      >
        {busy ? t('جارٍ إرسال الطلب...', 'שולח בקשה...') : t('طلب إلغاء الحجز', 'בקשת ביטול הזמנה')}
      </Button>
      {whatsappButton}
      {error ? (
        <Typography color="error" sx={{ display: 'block', fontWeight: 800 }}>
          {error}
        </Typography>
      ) : null}
    </Stack>
  );
}
