import React, { useEffect, useState } from 'react';
import {
  Alert, Box, Button, CircularProgress, Stack, TextField, Typography,
} from '@mui/material';
import { Save } from '@mui/icons-material';
import { auth } from '../../services/FirebaseService';
import UsersService from '../../services/UsersService';
import AppointmentsService from '../../services/AppointmentsService';
import { useLanguage } from '../../context/LanguageContext';

export default function ProfileEditor() {
  const { t } = useLanguage();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [email, setEmail] = useState('');
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    phoneNumber: '',
  });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const user = auth.currentUser;
      if (!user) {
        setLoading(false);
        return;
      }
      try {
        const profile = await UsersService.getUser(user.uid);
        if (cancelled) return;
        setEmail(profile?.email || user.email || '');
        setForm({
          firstName: profile?.firstName || '',
          lastName: profile?.lastName || '',
          phoneNumber: profile?.phoneNumber || profile?.phone || '',
        });
      } catch (e) {
        if (!cancelled) setError(e.message || t('تعذر تحميل الملف', 'טעינת הפרופיל נכשלה'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [t]);

  const save = async () => {
    setSaving(true);
    setError('');
    setOk('');
    try {
      const saved = await UsersService.updateOwnProfile(form);
      const studentName = `${saved.firstName} ${saved.lastName}`.trim();
      try {
        await AppointmentsService.syncStudentContact(auth.currentUser.uid, {
          studentName,
          studentPhone: saved.phoneNumber,
        });
      } catch (syncErr) {
        console.warn('profile booking contact sync', syncErr);
      }
      setForm(saved);
      setOk(t('تم حفظ بيانات الملف ورقم الهاتف.', 'פרטי הפרופיל ומספר הטלפון נשמרו.'));
    } catch (e) {
      setError(e.message || t('فشل حفظ الملف', 'שמירת הפרופיל נכשלה'));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 2 }}>
        <CircularProgress size={28} />
      </Box>
    );
  }

  return (
    <Box sx={{ mb: 2.5 }}>
      <Typography variant="h6" sx={{ fontWeight: 900, mb: 0.5 }}>
        {t('بيانات الملف', 'פרטי הפרופיל')}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        {t(
          'يمكنك تحديث الاسم ورقم الهاتف. البريد يبقى كما هو لأنه حساب الدخول. الرقم يُستخدم للحجز وللرسائل.',
          'אפשר לעדכן שם ומספר טלפון. האימייל נשאר כי הוא חשבון הכניסה. המספר משמש להזמנה ולהודעות.'
        )}
      </Typography>
      <Stack spacing={1.5}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
          <TextField
            label={t('الاسم الأول', 'שם פרטי')}
            value={form.firstName}
            onChange={(e) => setForm((f) => ({ ...f, firstName: e.target.value }))}
            fullWidth
          />
          <TextField
            label={t('اسم العائلة', 'שם משפחה')}
            value={form.lastName}
            onChange={(e) => setForm((f) => ({ ...f, lastName: e.target.value }))}
            fullWidth
          />
        </Stack>
        <TextField
          label={t('رقم الهاتف', 'מספר טלפון')}
          type="tel"
          value={form.phoneNumber}
          onChange={(e) => setForm((f) => ({ ...f, phoneNumber: e.target.value }))}
          helperText={t('مثال: 0548010225', 'לדוגמה: 0548010225')}
          fullWidth
        />
        <TextField
          label={t('البريد الإلكتروني', 'אימייל')}
          value={email}
          fullWidth
          InputProps={{ readOnly: true }}
        />
        {error && <Alert severity="error">{error}</Alert>}
        {ok && <Alert severity="success">{ok}</Alert>}
        <Button
          variant="contained"
          startIcon={saving ? <CircularProgress size={16} color="inherit" /> : <Save />}
          onClick={save}
          disabled={saving}
          sx={{ fontWeight: 900, alignSelf: 'flex-start' }}
        >
          {t('حفظ بيانات الملف', 'שמירת פרטי הפרופיל')}
        </Button>
      </Stack>
    </Box>
  );
}
