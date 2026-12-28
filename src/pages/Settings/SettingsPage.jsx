import React, { useEffect, useState } from 'react';
import { Container, Paper, Typography } from '@mui/material';
import { onAuthStateChanged } from 'firebase/auth';
import { useNavigate } from 'react-router-dom';
import { auth } from '../../services/FirebaseService';
import { useLanguage } from '../../context/LanguageContext';
import PageHero from '../../components/common/PageHero';
import ProfileEditor from '../../components/common/ProfileEditor';
import EnableBookingNotifications from '../../components/common/EnableBookingNotifications';
import EmailReminderOption from '../../components/common/EmailReminderOption';
import DeleteMyAccount from '../../components/common/DeleteMyAccount';

export default function SettingsPage() {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      if (!user) {
        navigate('/login');
        return;
      }
      setReady(true);
    });
    return unsub;
  }, [navigate]);

  if (!ready) return null;

  return (
    <Container sx={{ py: 3, direction: 'rtl' }}>
      <PageHero
        title={t('اعدادات', 'הגדרות')}
        subtitle={t('من هنا تحدّثين الهاتف، وتختارين تذكير موعد الحجز بالبريد.', 'מכאן מעדכנים טלפון ובוחרים תזכורת למועד ההזמנה במייל.')}
      />
      <Paper sx={{ p: 2.5, borderRadius: 3 }}>
        <Typography variant="h5" sx={{ fontWeight: 900, mb: 0.5 }}>
          {t('رقم الهاتف والملف', 'טלפון ופרופיל')}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {t(
            'اكتبي رقم الهاتف الجديد في هذه الصفحة ثم احفظي.',
            'כתבו כאן את מספר הטלפון החדש ואז שמרו.'
          )}
        </Typography>
        <ProfileEditor />
        <EmailReminderOption />
        <EnableBookingNotifications variant="settings" />
        <DeleteMyAccount />
      </Paper>
    </Container>
  );
}
