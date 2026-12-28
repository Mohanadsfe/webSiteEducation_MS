import React, { useState } from 'react';
import { Button, Typography } from '@mui/material';
import AppointmentsService, {
  isCancellationPending,
  isCancelledAppointment,
  studentCanCancelBooking,
} from '../../services/AppointmentsService';
import { useLanguage } from '../../context/LanguageContext';

/** Students can only request cancellation. Management must approve before the hour is freed. */
export default function CancelBookingButton({ booking, fullWidth = true, onCancelled }) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (isCancelledAppointment(booking)) return null;

  if (isCancellationPending(booking)) {
    return (
      <Typography sx={{ display: 'block', mt: 1, fontWeight: 800, color: '#b45309' }}>
        {t(
          'طلب الإلغاء قيد المراجعة. الحجز ما زال مؤكداً حتى تقرر الإدارة.',
          'בקשת הביטול בבדיקה. ההזמנה נשארת מאושרת עד החלטת ההנהלה.'
        )}
      </Typography>
    );
  }

  if (!studentCanCancelBooking(booking)) {
    return (
      <Typography sx={{ display: 'block', mt: 1, fontWeight: 800, color: 'text.secondary' }}>
        {t(
          'يمكن طلب الإلغاء فقط قبل ٣٦ ساعة على الأقل من موعد الحجز.',
          'אפשר לבקש ביטול רק לפחות 36 שעות לפני מועד ההזמנה.'
        )}
      </Typography>
    );
  }

  const requestCancel = async () => {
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

  return (
    <>
      <Button
        variant="contained"
        color="error"
        fullWidth={fullWidth}
        disabled={busy}
        onClick={requestCancel}
        sx={{ fontWeight: 900, mt: 1 }}
      >
        {busy ? t('جارٍ إرسال الطلب...', 'שולח בקשה...') : t('طلب إلغاء الحجز', 'בקשת ביטול הזמנה')}
      </Button>
      {error ? (
        <Typography color="error" sx={{ display: 'block', mt: 1, fontWeight: 800 }}>
          {error}
        </Typography>
      ) : null}
    </>
  );
}
