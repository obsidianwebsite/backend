const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const pool = require('../config/db');

// Ephemeral dev fallback secrets (never static hardcoded strings; production requires env vars)
const EPHEMERAL_JWT_SECRET = crypto.randomBytes(32).toString('hex');
const EPHEMERAL_PREAUTH_SECRET = crypto.randomBytes(32).toString('hex');

function getJwtSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET environment variable must be configured in production.');
  }
  return EPHEMERAL_JWT_SECRET;
}

function getPreAuthSecret() {
  if (process.env.JWT_PREAUTH_SECRET) return process.env.JWT_PREAUTH_SECRET;
  if (process.env.JWT_SECRET) {
    return crypto.createHmac('sha256', process.env.JWT_SECRET).update('otb-preauth-token-v1').digest('hex');
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET or JWT_PREAUTH_SECRET environment variable must be configured in production.');
  }
  return EPHEMERAL_PREAUTH_SECRET;
}

// Track consumed / locked pre-auth JTIs in memory (single-use + max 5 failed PIN attempts)
const preAuthState = new Map();
const MAX_PREAUTH_PIN_ATTEMPTS = 5;

function consumePreAuthToken(jti) {
  if (!jti) return;
  preAuthState.set(jti, { consumed: true, attempts: MAX_PREAUTH_PIN_ATTEMPTS, expiresAt: Date.now() + 15 * 60 * 1000 });
}

function recordPreAuthFailure(jti) {
  if (!jti) return 1;
  const entry = preAuthState.get(jti) || { consumed: false, attempts: 0, expiresAt: Date.now() + 15 * 60 * 1000 };
  entry.attempts += 1;
  if (entry.attempts >= MAX_PREAUTH_PIN_ATTEMPTS) {
    entry.consumed = true;
  }
  preAuthState.set(jti, entry);
  return entry.attempts;
}

function isPreAuthInvalidated(jti) {
  if (!jti) return false;
  const entry = preAuthState.get(jti);
  if (!entry) return false;
  if (entry.expiresAt <= Date.now()) {
    preAuthState.delete(jti);
    return false;
  }
  return entry.consumed || entry.attempts >= MAX_PREAUTH_PIN_ATTEMPTS;
}

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  const raw = forwarded
    ? String(forwarded).split(',')[0].trim()
    : (req.socket?.remoteAddress || req.ip || '127.0.0.1');
  // Sanitize and enforce VARCHAR(45) max length for audit_logs & users.last_login_ip
  return raw.replace(/[^a-fA-F0-9.:]/g, '').slice(0, 45) || '127.0.0.1';
}

// Stage 2 & Protected Routes: Verify full session JWT
async function verifyAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        status: 'UNAUTHORIZED',
        message: 'Access denied. Valid Bearer authorization token is required.'
      });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, getJwtSecret());

    // Reject pre-auth tokens if accidentally signed with the same secret
    if (decoded.tokenType && decoded.tokenType !== 'session') {
      return res.status(401).json({
        success: false,
        status: 'INVALID_TOKEN',
        message: 'Invalid session token type.'
      });
    }

    // Fetch user and primary account (LEFT JOIN allows Admin users without direct customer accounts)
    const [users] = await pool.execute(
      `SELECT u.id, u.role, u.first_name, u.last_name, u.email, u.phone, u.status,
              u.kyc_status, u.kyc_document_type,
              u.last_login_at, u.last_login_ip, u.kyc_photo_url,
              u.address, u.city, u.state, u.zip_code, u.country, u.date_of_birth, u.gender, u.created_at,
              a.id AS account_id, a.account_number, a.account_type, a.currency,
              a.available_balance, a.ledger_balance,
              COALESCE(a.savings_balance, 0) AS savings_balance,
              COALESCE(a.bonus_balance, 0) AS bonus_balance,
              COALESCE(a.investment_earnings, 0) AS investment_earnings,
              COALESCE(a.cot_required, 0) AS cot_required,
              COALESCE(a.tax_required, 0) AS tax_required,
              COALESCE(a.imf_required, 0) AS imf_required,
              a.status AS account_status
       FROM users u
       LEFT JOIN accounts a ON a.user_id = u.id
       WHERE u.id = ? LIMIT 1`,
      [decoded.userId]
    );

    if (!users || users.length === 0) {
      return res.status(401).json({
        success: false,
        status: 'USER_NOT_FOUND',
        message: 'User account could not be found.'
      });
    }

    const user = users[0];

    if (user.status === 'SUSPENDED') {
      return res.status(403).json({
        success: false,
        status: 'SUSPENDED',
        message: 'Your account has been suspended. Please contact customer support.'
      });
    }

    req.user = {
      id: user.id,
      role: user.role || 'CUSTOMER',
      status: user.status,
      kycStatus: user.kyc_status || 'PENDING',
      kycDocumentType: user.kyc_document_type || 'Passport',
      impersonated: !!decoded.impersonated,
      adminId: decoded.adminId || null,
      firstName: user.first_name,
      lastName: user.last_name,
      fullName: `${user.first_name} ${user.last_name}`,
      email: user.email,
      phone: user.phone,
      address: user.address,
      city: user.city,
      state: user.state,
      zipCode: user.zip_code,
      country: user.country || 'United Kingdom',
      dateOfBirth: user.date_of_birth,
      gender: user.gender,
      createdAt: user.created_at,
      kycPhotoUrl: user.kyc_photo_url,
      lastLoginAt: user.last_login_at,
      lastLoginIp: user.last_login_ip,
      clientIp: getClientIp(req),
      account: user.account_id ? {
        id: user.account_id,
        accountNumber: user.account_number,
        accountType: user.account_type,
        currency: user.currency,
        availableBalance: parseFloat(user.available_balance || 0).toFixed(2),
        ledgerBalance: parseFloat(user.ledger_balance || 0).toFixed(2),
        savingsBalance: parseFloat(user.savings_balance || 0).toFixed(2),
        bonusBalance: parseFloat(user.bonus_balance || 0).toFixed(2),
        investmentEarnings: parseFloat(user.investment_earnings || 0).toFixed(2),
        cotRequired: !!user.cot_required,
        taxRequired: !!user.tax_required,
        imfRequired: !!user.imf_required,
        status: user.account_status
      } : null
    };

    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        status: 'TOKEN_EXPIRED',
        message: 'Your banking session has expired. Please log in again.'
      });
    }
    return res.status(401).json({
      success: false,
      status: 'INVALID_TOKEN',
      message: 'Invalid session token.'
    });
  }
}

// Stage 1 to Stage 2: Verify Pre-Auth Token (Temporary for PIN Challenge)
async function verifyPreAuth(req, res, next) {
  try {
    const bearerToken = req.headers.authorization && req.headers.authorization.startsWith('Bearer ') 
      ? req.headers.authorization.split(' ')[1] 
      : null;
    const preAuthToken = req.body.preAuthToken || req.headers['x-preauth-token'] || bearerToken;
    if (!preAuthToken) {
      return res.status(400).json({
        success: false,
        status: 'PREAUTH_REQUIRED',
        message: 'Stage 1 Pre-Auth token is required to verify PIN.'
      });
    }

    const decoded = jwt.verify(preAuthToken, getPreAuthSecret());

    if (decoded.tokenType && decoded.tokenType !== 'preauth') {
      return res.status(401).json({
        success: false,
        status: 'PREAUTH_EXPIRED',
        message: 'Invalid pre-authentication token.'
      });
    }

    if (decoded.jti && isPreAuthInvalidated(decoded.jti)) {
      return res.status(401).json({
        success: false,
        status: 'PREAUTH_EXPIRED',
        message: 'Authentication session expired or exceeded PIN attempts. Please log in again.'
      });
    }

    const [users] = await pool.execute(
      `SELECT id, role, first_name, last_name, email, pin_hash, status 
       FROM users WHERE id = ? LIMIT 1`,
      [decoded.userId]
    );

    if (!users || users.length === 0) {
      return res.status(404).json({
        success: false,
        status: 'USER_NOT_FOUND',
        message: 'Account not found.'
      });
    }

    if (users[0].status === 'SUSPENDED') {
      return res.status(403).json({
        success: false,
        status: 'SUSPENDED',
        message: 'Your account has been suspended. Please contact customer support.'
      });
    }

    req.preAuthUser = users[0];
    req.preAuthJti = decoded.jti || null;
    req.clientIp = getClientIp(req);
    next();
  } catch (err) {
    return res.status(401).json({
      success: false,
      status: 'PREAUTH_EXPIRED',
      message: 'Authentication session expired. Please enter your email and password again.'
    });
  }
}

// Transaction Guard: Prevent INACTIVE, DORMANT, or FROZEN accounts from executing financial transactions
function requireActiveAccount(req, res, next) {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      status: 'UNAUTHORIZED',
      message: 'Access denied. Valid Bearer authorization token is required.'
    });
  }

  const isInactive = req.user.status === 'INACTIVE' || 
                     req.user.account?.status === 'DORMANT' || 
                     req.user.account?.status === 'FROZEN' || 
                     req.user.account?.status === 'CLOSED';

  if (isInactive) {
    return res.status(403).json({
      success: false,
      status: 'ACCOUNT_INACTIVE',
      message: 'This account is currently inactive. Deposits, transfers, and withdrawals are disabled. Kindly contact customer support.'
    });
  }

  if (req.user.status === 'SUSPENDED') {
    return res.status(403).json({
      success: false,
      status: 'ACCOUNT_SUSPENDED',
      message: 'This account is suspended. All transactional operations are restricted.'
    });
  }

  next();
}

// Master Admin Authorization Guard
function verifyAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'ADMIN') {
    return res.status(403).json({
      success: false,
      status: 'FORBIDDEN',
      message: 'Access restricted to Master System Administrators only.'
    });
  }
  next();
}

module.exports = {
  verifyAuth,
  verifyPreAuth,
  requireActiveAccount,
  verifyAdmin,
  getClientIp,
  getJwtSecret,
  getPreAuthSecret,
  consumePreAuthToken,
  recordPreAuthFailure
};
