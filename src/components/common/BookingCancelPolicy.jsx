import React from 'react';
import { Alert, Typography } from '@mui/material';
import { useLanguage } from '../../context/LanguageContext';

/** Cancellation is a request. The 36-hour window is measured from the booking datetime. */
export default function BookingCancelPolicy({ dense = false }) {
  const { t } = useLanguage();
  return (
    <Alert
      severity="warning"
      sx={{
        textAlign: 'right',
        direction: 'rtl',
        py: dense ? 0.75 : 1.25,
        '& .MuiAlert-message': { width: '100%' },
      }}
    >
      <Typography fontWeight={900} sx={{ mb: 0.5, fontSize: dense ? '0.9rem' : '1rem' }}>
        {t('سياسة إلغاء المحاضرة', 'מדיניות ביטול שיעור')}
      </Typography>
      <Typography fontWeight={700} sx={{ lineHeight: 1.85, fontSize: dense ? '0.82rem' : '0.92rem' }}>
        {t(
          'يمكن للطالب الضغط على زر واحد فقط: «واتساب: أريد إلغاء هذا الحجز». الضغطة ترسل رسالة واتساب للإدارة مع تفاصيل الحجز، وتضع الطلب في صفحة الإدارة للقبول أو الرفض. الطلب متاح فقط إذا بقي ٣٦ ساعة على الأقل قبل موعد الحجز، ولا يلغي الحجز فوراً.',
          'תלמיד לוחץ על כפתור אחד בלבד: «וואטסאפ: אני רוצה לבטל את ההזמנה». הלחיצה שולחת להנהלה הודעת וואטסאפ עם פרטי ההזמנה, ומעבירה את הבקשה לדף ההנהלה לאישור או לדחייה. הבקשה אפשרית רק אם נשארו לפחות 36 שעות לפני מועד ההזמנה, ואינה מבטלת מיד.'
        )}
      </Typography>
    </Alert>
  );
}
