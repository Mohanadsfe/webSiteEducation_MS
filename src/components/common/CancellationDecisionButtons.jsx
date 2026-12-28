import React, { useState } from 'react';
import { Button, Stack, Typography } from '@mui/material';
import AppointmentsService, { isCancellationPending } from '../../services/AppointmentsService';
import { useLanguage } from '../../context/LanguageContext';

/** Only management uses these buttons. Students never see an automatic cancel. */
export default function CancellationDecisionButtons({ booking, onDecided }) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  if (!isCancellationPending(booking)) return null;

  const decide = async (decision) => {
    setBusy(decision);
    setError('');
    try {
      await AppointmentsService.decideBookingCancellation(booking.id, decision);
      onDecided?.(booking.id, decision);
    } catch (e) {
      setError(e?.message || t('تعذر حفظ القرار', 'לא ניתן לשמור את ההחלטה'));
    } finally {
      setBusy('');
    }
  };

  return (
    <Stack spacing={0.75} sx={{ mt: 1.25 }}>
      <Typography fontWeight={800} sx={{ color: '#b45309' }}>
        {t('طلب إلغاء بانتظار قرار الإدارة', 'בקשת ביטול ממתינה להחלטת ההנהלה')}
      </Typography>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        <Button
          variant="contained"
          color="error"
          disabled={Boolean(busy)}
          onClick={() => decide('approved')}
          sx={{ fontWeight: 900 }}
        >
          {busy === 'approved' ? t('جارٍ القبول...', 'מאשר...') : t('APPROVE — قبول الإلغاء', 'APPROVE — אישור ביטול')}
        </Button>
        <Button
          variant="outlined"
          color="success"
          disabled={Boolean(busy)}
          onClick={() => decide('rejected')}
          sx={{ fontWeight: 900 }}
        >
          {busy === 'rejected' ? t('جارٍ الرفض...', 'דוחה...') : t('REJECT — إبقاء الحجز', 'REJECT — השארת ההזמנה')}
        </Button>
      </Stack>
      {error ? (
        <Typography color="error" fontWeight={800}>{error}</Typography>
      ) : null}
    </Stack>
  );
}
