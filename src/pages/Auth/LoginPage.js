import React, { useState } from 'react';
import {
  Button, TextField, Typography, Paper, Box,
  InputAdornment, IconButton, CircularProgress, Stack
} from '@mui/material';
import {
  Visibility, VisibilityOff, Login as LoginIcon, Email as EmailIcon, Instagram
} from '@mui/icons-material';
import { signInWithEmailAndPassword } from 'firebase/auth';
import { auth, db } from '../../services/FirebaseService';
import { doc, getDoc } from 'firebase/firestore';
import { useNavigate, Link } from 'react-router-dom';
import { AuthError } from '../../components/common/ErrorDisplay';
import useErrorHandler from '../../hooks/useErrorHandler';
import MsEducationIcon from '../../components/common/MsEducationIcon';
import LanguageToggle from '../../components/common/LanguageToggle';
import { useLanguage } from '../../context/LanguageContext';
import './LoginPage.css';

function LoginPage() {
  const navigate = useNavigate();
  const { t } = useLanguage();
  const { error, isLoading, handleError, clearError, executeWithErrorHandling } = useErrorHandler();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isNavigating, setIsNavigating] = useState(false);

  const handleLogin = async () => {
    clearError();

    if (!email || !password) {
      handleError({ code: 'required', message: 'رجاءً املأ كل الحقول المطلوبة.' }, 'validation');
      return;
    }

    setIsNavigating(true);

    const result = await executeWithErrorHandling(async () => {
      await signInWithEmailAndPassword(auth, email.trim(), password);
      const user = auth.currentUser;

      if (user) {
        try {
          await getDoc(doc(db, 'users', user.uid));
        } catch (e) {
          console.error('Firestore read failed:', e.code, e.message);
        }
      }

      await new Promise((resolve) => setTimeout(resolve, 1000));
      navigate('/');
      return { success: true };
    }, 'auth');

    if (!result?.success) {
      setIsNavigating(false);
    }
  };

  const handleKeyPress = (event) => {
    if (event.key === 'Enter') {
      handleLogin();
    }
  };

  return (
    <Box className="login-container" dir="rtl">
      <Box className="login-topbar">
        <Stack direction="row" spacing={1} alignItems="center">
          <MsEducationIcon size={42} />
          <Box>
            <Typography sx={{ fontWeight: 900, color: '#0b3d5c', lineHeight: 1.1 }}>MS Education</Typography>
            <Typography sx={{ fontWeight: 700, color: '#5a6f82', fontSize: '0.8rem' }}>
              {t('معهد المعرفة', 'מכון הידע')}
            </Typography>
          </Box>
        </Stack>
        <Stack direction="row" spacing={1} alignItems="center">
          <LanguageToggle />
          <IconButton
            aria-label="Instagram"
            onClick={() => window.open('https://www.instagram.com/allinone_mm?igsh=enV2aGs4YnJzdzIy&utm_source=qr', '_blank')}
            sx={{ bgcolor: '#fff', boxShadow: '0 6px 16px rgba(11,61,92,0.12)' }}
          >
            <Instagram sx={{ color: '#E4405F' }} />
          </IconButton>
        </Stack>
      </Box>

      <Paper elevation={0} className="login-form-paper">
        <Box sx={{ textAlign: 'center', mb: 3 }}>
          <Typography variant="h4" sx={{ fontWeight: 900, color: '#0b3d5c', mb: 0.75 }}>
            {t('تسجيل الدخول', 'התחברות')}
          </Typography>
          <Typography color="text.secondary" sx={{ fontWeight: 600 }}>
            {t('ادخل لحجز درس ومتابعة مواعيدك ودوراتك', 'היכנסו כדי להזמין שיעור ולעקוב אחרי התורים והקורסים')}
          </Typography>
        </Box>

        {error && (
          <Box sx={{ mb: 2 }}>
            <AuthError
              error={error}
              onDismiss={clearError}
              actions={[
                {
                  label: t('إنشاء حساب جديد', 'יצירת חשבון חדש'),
                  onClick: () => navigate('/signup'),
                  variant: 'outlined',
                  color: 'primary',
                },
              ]}
            />
          </Box>
        )}

        <TextField
          label={t('البريد الإلكتروني', 'אימייל')}
          type="email"
          fullWidth
          margin="normal"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onKeyPress={handleKeyPress}
          inputProps={{ dir: 'rtl' }}
          InputProps={{
            endAdornment: (
              <InputAdornment position="end">
                <EmailIcon sx={{ color: 'primary.main', opacity: 0.7 }} />
              </InputAdornment>
            ),
          }}
        />

        <TextField
          label={t('كلمة المرور', 'סיסמה')}
          type={showPassword ? 'text' : 'password'}
          fullWidth
          margin="normal"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onKeyPress={handleKeyPress}
          inputProps={{ dir: 'rtl' }}
          InputProps={{
            endAdornment: (
              <InputAdornment position="end">
                <IconButton
                  aria-label="toggle password visibility"
                  onClick={() => setShowPassword(!showPassword)}
                  edge="end"
                >
                  {showPassword ? <VisibilityOff /> : <Visibility />}
                </IconButton>
              </InputAdornment>
            ),
          }}
        />

        <Button
          variant="contained"
          fullWidth
          onClick={handleLogin}
          disabled={isLoading || isNavigating}
          startIcon={(isLoading || isNavigating) ? <CircularProgress size={20} color="inherit" /> : <LoginIcon />}
          sx={{ py: 1.4, mt: 2.5, mb: 1.5, fontWeight: 900 }}
        >
          {isLoading
            ? t('جاري تسجيل الدخول...', 'מתחברים...')
            : isNavigating
              ? t('جاري الانتقال...', 'עוברים...')
              : t('تسجيل الدخول', 'התחברות')}
        </Button>

        <Box sx={{ textAlign: 'center' }}>
          <Link to="/forgot-password" className="login-text-link">
            {t('نسيت كلمة المرور؟', 'שכחתם סיסמה?')}
          </Link>
        </Box>

        <Box sx={{ textAlign: 'center', mt: 2.5 }}>
          <Typography color="text.secondary" sx={{ mb: 1, fontWeight: 600 }}>
            {t('ليس لديك حساب؟', 'אין לכם חשבון?')}
          </Typography>
          <Button component={Link} to="/signup" variant="outlined" sx={{ fontWeight: 800 }}>
            {t('إنشاء حساب جديد', 'יצירת חשבון חדש')}
          </Button>
        </Box>
      </Paper>
    </Box>
  );
}

export default LoginPage;
