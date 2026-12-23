import React, { useEffect, useState } from 'react';
import { Alert, Box } from '@mui/material';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../../services/FirebaseService';
import { BOOKING_SETTINGS_ID } from '../../services/BookingSettingsService';
import { useLanguage } from '../../context/LanguageContext';

export default function StudentSiteNotice() {
  const { isHe } = useLanguage();
  const [message, setMessage] = useState('');

  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'site_settings', BOOKING_SETTINGS_ID),
      (snap) => {
        const data = snap.exists() ? snap.data() : {};
        const text = isHe
          ? (data.noteHe || data.noteAr || '')
          : (data.noteAr || data.noteHe || '');
        setMessage(String(text || '').trim());
      },
      () => setMessage('')
    );
    return unsub;
  }, [isHe]);

  if (!message) return null;

  return (
    <Box sx={{ px: { xs: 1.5, md: 3 }, pt: 1.5, direction: 'rtl' }}>
      <Alert severity="info" sx={{ borderRadius: 2.5, fontWeight: 700, textAlign: 'right' }}>
        {message}
      </Alert>
    </Box>
  );
}
