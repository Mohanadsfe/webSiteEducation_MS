import React, { useState } from 'react';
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

function openOwnerCancelWhatsApp(booking) {
  window.open(buildWhatsAppUrl(cancelWhatsAppMessage(booking)), '_blank', 'noopener,noreferrer');
}

/** Students can only request cancellation. Management must approve before the hour is freed. */
export default function CancelBookingButton({ booking, fullWidth = true, onCancelled }) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (isCancelledAppointment(booking)) return null;

  const pending = isCancellationPending(booking);
  const canRequest = studentCanCancelBooking(booking);

  const sendWhatsApp = async () => {
    openOwnerCancelWhatsApp(booking);
    if (pending || !canRequest) return;
    setBusy(true);
    setError('');
    try {
      await AppointmentsService.requestBookingCancellation(booking.id);
      onCancelled?.(booking.id);
    } catch (e) {
      setError(e?.message || t('فشل إرسال طلب الإلغاء', 'שליחת בקשת הביטול נכשלה'));
    } finally {
      setBusy(false);
    }
  };

  const requestCancel = async () => {
    openOwnerCancelWhatsApp(booking);
    setBusy(true);
    setError('');
    try {
      await AppointmentsService.requestBookingCancellation(booking.id);
      onCancelled?.(booking.id);
    } catch (e) {
      setError(e?.message || t('فشل إرسال طلب الإلغاء', 'שליחת בקשת הביטול נכשלה'));
    } finally {
      setBusy(false);
    }
  };

  if (pending) {
    return (
      <Stack spacing={1} sx={{ mt: 1 }}>
        <Typography sx={{ display: 'block', fontWeight: 800, color: '#b45309' }}>
          {t(
            'طلب الإلغاء قيد المراجعة. الحجز ما زال مؤكداً حتى تقرر الإدارة.',
            'בקשת הביטול בבדיקה. ההזמנה נשארת מאושרת עד החלטת ההנהלה.'
          )}
        </Typography>
        <Button
          variant="contained"
          fullWidth={fullWidth}
          startIcon={<WhatsApp />}
          onClick={() => openOwnerCancelWhatsApp(booking)}
          sx={{ fontWeight: 900, bgcolor: '#128C7E', '&:hover': { bgcolor: '#0f7a6d' } }}
        >
          {t('واتساب: أريد إلغاء هذا الحجز', 'וואטסאפ: אני רוצה לבטל את ההזמנה')}
        </Button>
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
        disabled={busy}
        onClick={requestCancel}
        sx={{ fontWeight: 900 }}
      >
        {busy ? t('جارٍ إرسال الطلب...', 'שולח בקשה...') : t('طلب إلغاء الحجز', 'בקשת ביטול הזמנה')}
      </Button>
      <Button
        variant="contained"
        fullWidth={fullWidth}
        disabled={busy}
        startIcon={<WhatsApp />}
        onClick={sendWhatsApp}
        sx={{ fontWeight: 900, bgcolor: '#128C7E', '&:hover': { bgcolor: '#0f7a6d' } }}
      >
        {t('واتساب: أريد إلغاء هذا الحجز', 'וואטסאפ: אני רוצה לבטל את ההזמנה')}
      </Button>
      {error ? (
        <Typography color="error" sx={{ display: 'block', fontWeight: 800 }}>
          {error}
        </Typography>
      ) : null}
    </Stack>
  );
}
