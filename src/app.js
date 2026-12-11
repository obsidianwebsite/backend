const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const apiRoutes = require('./routes/api');
const { errorHandler, notFoundHandler } = require('./middleware/error.middleware');

const app = express();
app.set('trust proxy', 1);

// Basic Security Headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Middleware Stack — allow configured CORS_ORIGIN(s), trusted production domains, and local dev ports
const DEFAULT_TRUSTED_ORIGINS = [
  'https://obsidiantrustbancorp.com',
  'https://www.obsidiantrustbancorp.com',
  'https://otbplcfin.com',
  'https://www.otbplcfin.com'
];

const configuredOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map(o => o.trim().replace(/\/$/, ''))
  .filter(Boolean);

const allowAllOrigins = configuredOrigins.includes('*');
const allowedOrigins = new Set([...DEFAULT_TRUSTED_ORIGINS, ...configuredOrigins]);

app.use((req, res, next) => {
  cors({
    origin: (origin, callback) => {
      if (!origin || allowAllOrigins) return callback(null, true);
      const normalized = origin.replace(/\/$/, '');
      if (allowedOrigins.has(normalized)) return callback(null, true);

      // Allow same-origin requests forwarded through reverse proxies (Netlify, Vercel, Cloudflare)
      const forwardedHost = (req.headers['x-forwarded-host'] || '').toString().split(',')[0].trim();
      if (forwardedHost) {
        try {
          if (new URL(normalized).host === forwardedHost) return callback(null, true);
        } catch {}
      }

      // Allow localhost / 127.0.0.1 in non-production environments
      if (process.env.NODE_ENV !== 'production' && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(normalized)) {
        return callback(null, true);
      }

      // Allow Netlify / Vercel preview deployments for this app
      if (/^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.(netlify\.app|vercel\.app)$/i.test(normalized)) {
        return callback(null, true);
      }

      // Decline CORS gracefully without triggering a 500 Internal Server Error
      return callback(null, false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-PreAuth-Token']
  })(req, res, next);
});

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

if (process.env.NODE_ENV !== 'test') {
  app.use(morgan('dev'));
}

// System Health Check
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'ONLINE',
    service: 'Obsidian Trust Bank (OTB PLC) Core API Engine',
    timestamp: new Date().toISOString()
  });
});

// Mount V1 API Routes
app.use('/api/v1', apiRoutes);

// Error Handling Stack
app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
