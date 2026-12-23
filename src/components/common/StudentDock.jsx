import React, { useEffect, useState } from 'react';
import { Button, Paper } from '@mui/material';
import { EventAvailable, EventNote, MenuBook, Person } from '@mui/icons-material';
import { Link, useLocation } from 'react-router-dom';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '../../services/FirebaseService';
import { useLanguage } from '../../context/LanguageContext';

const ITEMS = [
  { to: '/#book', match: '/', icon: EventAvailable, ar: 'احجز', he: 'הזמנה' },
  { to: '/my-bookings', match: '/my-bookings', icon: EventNote, ar: 'مواعيدي', he: 'התורים' },
  { to: '/courses', match: '/courses', icon: MenuBook, ar: 'دوراتي', he: 'קורסים' },
  { to: '/me', match: '/me', icon: Person, ar: 'حسابي', he: 'החשבון' },
];

export default function StudentDock() {
  const { t } = useLanguage();
  const location = useLocation();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        setVisible(false);
        return;
      }
      try {
        const snap = await getDoc(doc(db, 'users', user.uid));
        setVisible(snap.exists() && snap.data()?.role === 'student');
      } catch {
        setVisible(false);
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    document.body.classList.toggle('has-student-dock', visible);
    return () => document.body.classList.remove('has-student-dock');
  }, [visible]);

  if (!visible) return null;

  return (
    <Paper
      elevation={0}
      sx={{
        display: { xs: 'flex', md: 'none' },
        position: 'fixed',
        left: 10,
        right: 10,
        bottom: 10,
        zIndex: 1200,
        borderRadius: 3,
        px: 0.5,
        py: 0.5,
        direction: 'rtl',
        bgcolor: 'rgba(255,255,255,0.96)',
        border: '1px solid rgba(26,107,181,0.14)',
        boxShadow: '0 12px 32px rgba(11, 61, 92, 0.18)',
        backdropFilter: 'blur(12px)',
      }}
    >
      {ITEMS.map((item) => {
        const Icon = item.icon;
        const active = item.match === '/'
          ? location.pathname === '/'
          : location.pathname.startsWith(item.match);
        return (
          <Button
            key={item.to}
            component={Link}
            to={item.to}
            sx={{
              flex: 1,
              minWidth: 0,
              py: 0.8,
              borderRadius: 2.5,
              flexDirection: 'column',
              gap: 0.2,
              color: active ? '#0b3d5c' : '#5a6f82',
              bgcolor: active ? 'rgba(26,107,181,0.1)' : 'transparent',
              fontWeight: 800,
              fontSize: '0.72rem',
            }}
          >
            <Icon sx={{ fontSize: 22 }} />
            {t(item.ar, item.he)}
          </Button>
        );
      })}
    </Paper>
  );
}
