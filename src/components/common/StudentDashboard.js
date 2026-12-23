// src/components/StudentDashboard.jsx
import React, { useEffect, useState } from 'react';
import {
  Container, Grid, Card, CardContent, Typography, LinearProgress,
  Chip, Box, Paper, Button, Stack
} from '@mui/material';
import { EventAvailable, EventNote, MenuBook, Settings } from '@mui/icons-material';
import PageHero from './PageHero';
import { useLanguage } from '../../context/LanguageContext';
import { auth, db } from '../../services/FirebaseService';
import { onAuthStateChanged } from 'firebase/auth';
import {
  collection, query, where, onSnapshot, orderBy
} from 'firebase/firestore';
import { useNavigate } from 'react-router-dom';


export default function StudentDashboard() {
  const { t } = useLanguage();
  const [enrollments, setEnrollments] = useState([]);
  const [me, setMe] = useState(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (window.location.hash === '#settings' || window.location.hash === '#phone') {
      navigate('/settings');
    }
  }, [me, navigate]);

  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, (user) => {
      if (!user) {
        navigate('/login');
        return;
      }
      setMe(user);

      // live query by studentId (consistent with data model)
      const q1 = query(
        collection(db, 'enrollments'),
        where('studentId', '==', user.uid),
        orderBy('createdAt', 'desc')
      );
      const stop1 = onSnapshot(q1, (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setEnrollments(rows);
      });

      // (Optional fallback) if older docs only stored email
      let stop2 = () => {};
      if (user.email) {
        const q2 = query(
          collection(db, 'enrollments'),
          where('studentEmail', '==', user.email),
          orderBy('createdAt', 'desc')
        );
        stop2 = onSnapshot(q2, (snap) => {
          const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          // merge unique
          setEnrollments((current) => {
            const map = new Map(current.map((x) => [x.id, x]));
            rows.forEach((r) => map.set(r.id, r));
            return Array.from(map.values());
          });
        });
      }

      return () => {
        stop1();
        stop2();
      };
    });

    return () => unsubAuth();
  }, [navigate]);

  if (!me) return null;

  return (
    <Container sx={{ py: 3, direction: 'rtl' }}>
      <PageHero
        title={t('حسابي', 'החשבון שלי')}
        subtitle={t('ساعات الرزمة، الحجز، والدورات في مكان واحد.', 'שעות החבילה, ההזמנה והקורסים במקום אחד.')}
      />

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} sx={{ mb: 2.5 }}>
        <Button variant="contained" startIcon={<EventAvailable />} onClick={() => navigate('/#book')} sx={{ fontWeight: 900 }}>
          {t('احجز ساعة', 'הזמינו שעה')}
        </Button>
        <Button variant="outlined" startIcon={<EventNote />} onClick={() => navigate('/my-bookings')} sx={{ fontWeight: 800, bgcolor: '#fff' }}>
          {t('مواعيدي', 'התורים שלי')}
        </Button>
        <Button variant="outlined" startIcon={<MenuBook />} onClick={() => navigate('/courses')} sx={{ fontWeight: 800, bgcolor: '#fff' }}>
          {t('دوراتي', 'הקורסים שלי')}
        </Button>
        <Button variant="outlined" startIcon={<Settings />} onClick={() => navigate('/settings')} sx={{ fontWeight: 800, bgcolor: '#fff' }}>
          {t('اعدادات', 'הגדרות')}
        </Button>
      </Stack>

      {enrollments.length === 0 ? (
        <Paper sx={{ p: 3, borderRadius: 3, textAlign: 'center', mb: 2 }}>
          <Typography color="text.secondary" fontWeight={700}>
            {t('لا توجد رزمات مفعّلة حتى الآن.', 'אין חבילות פעילות עדיין.')}
          </Typography>
        </Paper>
      ) : (
        <Grid container spacing={2}>
          {enrollments.map((e) => {
            const hoursPurchased = Number(e.hoursPurchased ?? e.bundle?.hours ?? e.hours ?? 0);
            const hoursUsed = Number(e.hoursUsed ?? 0);
            const remaining = Math.max(0, hoursPurchased - hoursUsed);
            const ratio = hoursPurchased > 0 ? Math.min(100, Math.max(0, (hoursUsed / hoursPurchased) * 100)) : 0;

            return (
              <Grid item xs={12} md={6} key={e.id}>
                <Card elevation={0} sx={{ borderRadius: 3, overflow: 'hidden', border: '1px solid rgba(26,107,181,0.12)', boxShadow: '0 12px 28px rgba(11,61,92,0.08)' }}>
                  <CardContent>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
                      <Typography variant="h6" sx={{ fontWeight: 700 }}>
                        {e.bundleTitle || e.title || 'الرزمة'}
                      </Typography>
                      <Chip
                        size="small"
                        label={(e.category === 'exam' ? 'محاضرات امتحانات' : 'دروس خصوصية')}
                        color="default"
                      />
                    </Box>

                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                      السعر: ₪{e.price ?? e.bundle?.price ?? '—'}
                    </Typography>

                    <Typography variant="body2" sx={{ mb: 0.5 }}>
                      الساعات المشتراة: <b>{hoursPurchased}</b>
                    </Typography>
                    <Typography variant="body2" sx={{ mb: 0.5 }}>
                      الساعات المستهلكة: <b>{hoursUsed}</b>
                    </Typography>
                    <Typography variant="body2" sx={{ mb: 1 }}>
                      الساعات المتبقية: <b>{remaining}</b>
                    </Typography>

                    <LinearProgress variant="determinate" value={ratio} sx={{ height: 10, borderRadius: 5, mb: 1 }} />
                    <Typography variant="caption" color="text.secondary">
                      {Math.round(ratio)}% من الرزمة مُستخدم
                    </Typography>
                  </CardContent>
                </Card>
              </Grid>
            );
          })}
        </Grid>
      )}
      <Paper id="settings" sx={{ p: 2.5, mt: 4, borderRadius: 3 }}>
        <Typography variant="h5" sx={{ fontWeight: 900, mb: 0.5 }}>
          {t('اعدادات', 'הגדרות')}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {t('حدّثي رقم الهاتف من صفحة الاعدادات.', 'עדכנו את מספר הטלפון מדף ההגדרות.')}
        </Typography>
        <Button variant="contained" onClick={() => navigate('/settings')} sx={{ fontWeight: 900 }}>
          {t('فتح صفحة الاعدادات', 'פתיחת דף ההגדרות')}
        </Button>
      </Paper>
    </Container>
  );
}
