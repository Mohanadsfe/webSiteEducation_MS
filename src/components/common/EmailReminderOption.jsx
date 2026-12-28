import React, { useEffect, useState } from 'react';
import {
  Alert, FormControlLabel, Stack, Switch, Typography,
} from '@mui/material';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../../services/FirebaseService';
import UsersService from '../../services/UsersService';
import { useLanguage } from '../../context/LanguageContext';

export default function EmailReminderOption() {
  const { t } = useLanguage();
  const [uid, setUid] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setUid(user ? user.uid : '');
      setError('');
      setOk('');
      if (!user) return;
      try {
        const profile = await UsersService.getUser(user.uid);
        setEnabled(!(profile && profile.emailReminderOptIn === false));
      } catch (e) {
        setError(e.message || t('تعذر تحميل خيار التذكير', 'טעינת אפשרות התזכורת נכשלה'));
      }
    });
    return unsub;
  }, [t]);

  if (!uid) return null;

  const toggle = async (next) => {
    setBusy(true);
    setError('');
    setOk('');
    try {
      await UsersService.setEmailReminderOptIn(next);
      setEnabled(next);
      setOk(next
        ? t('سيصلك تذكير بموعد الحجز على البريد باللغة العربية.', 'תזכורת למועד ההזמנה תגיע למייל.')
        : t('تم إيقاف تذكير البريد لموعد الحجز.', 'תזכורת המייל למועד ההזמנה כבויה.'));
    } catch (e) {
      setError(e.message || t('تعذر حفظ خيار التذكير', 'שמירת אפשרות התזכורת נכשלה'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack spacing={1} sx={{ mt: 2.5, mb: 1 }}>
      <Typography variant="h6" sx={{ fontWeight: 900 }}>
        {t('تذكير موعد الحجز بالبريد', 'תזכורת למועד ההזמנה במייל')}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {t(
          'فعّل هذا الخيار ليصلك تذكير عربي على بريدك بتاريخ الحجز وساعته.',
          'הפעילו אפשרות זו כדי לקבל תזכורת במייל על תאריך ושעת ההזמנה.'
        )}
      </Typography>
      <FormControlLabel
        control={(
          <Switch
            checked={enabled}
            disabled={busy}
            onChange={(e) => toggle(e.target.checked)}
          />
        )}
        label={t('ذكّرني بموعد الحجز على البريد الإلكتروني', 'הזכירו לי במייל את מועד ההזמנה')}
      />
      {error && <Alert severity="error">{error}</Alert>}
      {ok && <Alert severity="success">{ok}</Alert>}
    </Stack>
  );
}
