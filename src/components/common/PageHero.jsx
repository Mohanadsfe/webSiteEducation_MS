import React from 'react';
import { Box, Typography } from '@mui/material';

export default function PageHero({ icon, title, subtitle, action }) {
  return (
    <Box
      sx={{
        p: { xs: 2.25, sm: 3 },
        mb: 2.5,
        borderRadius: 3.5,
        color: '#fff',
        background: 'linear-gradient(120deg, #0b3d5c 0%, #1a6bb5 55%, #1a9b8e 100%)',
        boxShadow: '0 16px 40px rgba(11, 61, 92, 0.2)',
        direction: 'rtl',
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
        {icon && (
          <Box
            sx={{
              width: 52,
              height: 52,
              borderRadius: '50%',
              bgcolor: 'rgba(255,255,255,0.18)',
              display: 'grid',
              placeItems: 'center',
              border: '1px solid rgba(255,255,255,0.35)',
              flexShrink: 0,
            }}
          >
            {icon}
          </Box>
        )}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 900, fontSize: { xs: '1.4rem', sm: '1.75rem' }, lineHeight: 1.25 }}>
            {title}
          </Typography>
          {subtitle && (
            <Typography sx={{ opacity: 0.92, fontWeight: 600, mt: 0.4 }}>
              {subtitle}
            </Typography>
          )}
        </Box>
        {action}
      </Box>
    </Box>
  );
}
