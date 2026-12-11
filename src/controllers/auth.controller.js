const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const pool = require('../config/db');
const {
  getClientIp,
  getJwtSecret,
  getPreAuthSecret,
  consumePreAuthToken,
  recordPreAuthFailure
} = require('../middleware/auth.middleware');
const emailService = require('../services/email.service');

const VALID_GENDERS = new Set(['Male', 'Female', 'Other']);
const VALID_ACCOUNT_TYPES = new Set([
  'Savings Account',
  'Current Account',
  'Checking Account',
  'Fixed Deposit Account',
  'Off Shore Account'
]);
const VALID_CURRENCIES = new Set(['USD', 'EUR', 'GBP', 'NGN', 'CNY']);

// Stage 1 Login: Email & Password verification
async function loginStage1(req, res) {
  try {
    const { email, password } = req.body || {};

    if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({
        success: false,
        status: 'REQUIRED_FIELD',
        message: 'Email and Password are required.'
      });
    }

    const [rows] = await pool.execute(
      `SELECT id, role, first_name, last_name, email, password_hash, status
       FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1`,
      [email.trim()]
    );

    if (!rows || rows.length === 0) {
      return res.status(401).json({
        success: false,
        status: 'INVALID_CREDENTIALS',
        message: 'Invalid Email or Password. Try Again or contact support to recover your password.'
      });
    }

    const user = rows[0];

    // Verify Password Hash BEFORE checking status to prevent account enumeration
    const isPasswordValid = await bcrypt.compare(password, user.password_hash);
    if (!isPasswordValid) {
      return res.status(401).json({
        success: false,
        status: 'INVALID_CREDENTIALS',
        message: 'Invalid Email or Password. Try Again or contact support to recover your password.'
      });
    }

    // Check Account Status - Suspended accounts are completely blocked from logging in
    if (user.status === 'SUSPENDED') {
      return res.status(403).json({
        success: false,
        status: 'SUSPENDED',
        message: 'Your account has been suspended. Please contact customer support.'
      });
    }

    // Generate Stage 1 Pre-Auth Token (10 Minutes, single-use JTI)
    const preAuthToken = jwt.sign(
      { userId: user.id, email: user.email, tokenType: 'preauth', jti: uuidv4() },
      getPreAuthSecret(),
      { expiresIn: process.env.JWT_PREAUTH_EXPIRES_IN || '10m' }
    );

    return res.status(200).json({
      success: true,
      status: 'SUCCESS',
      nextStep: 'PIN_VERIFICATION',
      preAuthToken,
      user: {
        role: user.role || 'CUSTOMER',
        status: user.status,
        firstName: user.first_name,
        lastName: user.last_name,
        email: user.email
      }
    });
  } catch (err) {
    console.error('Error in loginStage1:', err);
    return res.status(500).json({
      success: false,
      status: 'SERVER_ERROR',
      message: 'An unexpected authentication error occurred.'
    });
  }
}

// Stage 2 Login: PIN verification & Full JWT session generation
async function verifyPinStage2(req, res) {
  try {
    const { pin } = req.body || {};
    const user = req.preAuthUser;
    const clientIp = req.clientIp || getClientIp(req);

    if (!pin) {
      return res.status(400).json({
        success: false,
        status: 'REQUIRED_FIELD',
        message: 'Account Pin is required.'
      });
    }

    // Verify PIN against secure hash
    const isPinValid = await bcrypt.compare(pin.toString().trim(), user.pin_hash);
    if (!isPinValid) {
      recordPreAuthFailure(req.preAuthJti);
      return res.status(401).json({
        success: false,
        status: 'INVALID_PIN',
        message: 'Invalid Account Pin. Try Again or contact your home branch to reset pin.'
      });
    }

    // Consume single-use pre-auth token so it cannot be replayed
    consumePreAuthToken(req.preAuthJti);

    // Generate Full Session JWT (24 Hours)
    const token = jwt.sign(
      { userId: user.id, role: user.role || 'CUSTOMER', tokenType: 'session' },
      getJwtSecret(),
      { expiresIn: process.env.JWT_EXPIRES_IN || '24h' }
    );

    // Update Last Login IP and Timestamp
    await pool.execute(
      `UPDATE users SET last_login_at = NOW(), last_login_ip = ? WHERE id = ?`,
      [clientIp, user.id]
    );

    // Log Audit Event
    await pool.execute(
      `INSERT INTO audit_logs (id, user_id, event_type, ip_address, user_agent, metadata)
       VALUES (?, ?, 'LOGIN_SUCCESS', ?, ?, ?)`,
      [
        uuidv4(),
        user.id,
        clientIp,
        (req.headers['user-agent'] || 'Browser Client').slice(0, 255),
        JSON.stringify({ method: '2_STAGE_PIN_VERIFIED' })
      ]
    );

    // Fetch primary account info (NEVER expose secret cot_code/tax_code/imf_code)
    const [accounts] = await pool.execute(
      `SELECT id, account_number, account_type, currency, available_balance, ledger_balance,
              COALESCE(savings_balance, 0) AS savings_balance,
              COALESCE(bonus_balance, 0) AS bonus_balance,
              COALESCE(investment_earnings, 0) AS investment_earnings,
              COALESCE(cot_required, 0) AS cot_required,
              COALESCE(tax_required, 0) AS tax_required,
              COALESCE(imf_required, 0) AS imf_required,
              status
       FROM accounts WHERE user_id = ? LIMIT 1`,
      [user.id]
    );

    // Asynchronously dispatch Resend Security Sign-In Alert
    if (user && user.email) {
      emailService.sendSecurityLoginAlert({
        to: user.email,
        customerName: `${user.first_name} ${user.last_name}`,
        ipAddress: clientIp,
        userAgent: req.headers['user-agent'] || 'Web Browser',
        timestamp: new Date().toUTCString()
      }).catch(err => console.error('[Email Security Alert Error]:', err));
    }

    return res.status(200).json({
      success: true,
      status: 'SUCCESS',
      message: 'Authentication successful. Welcome to Obsidian Trust Bancorp E-Banking.',
      token,
      user: {
        id: user.id,
        role: user.role || 'CUSTOMER',
        status: user.status,
        firstName: user.first_name,
        lastName: user.last_name,
        fullName: `${user.first_name} ${user.last_name}`,
        email: user.email,
        lastLoginIp: clientIp,
        lastLoginAt: new Date().toISOString()
      },
      account: accounts[0] ? {
        id: accounts[0].id,
        accountNumber: accounts[0].account_number,
        accountType: accounts[0].account_type,
        currency: accounts[0].currency,
        availableBalance: parseFloat(accounts[0].available_balance || 0).toFixed(2),
        ledgerBalance: parseFloat(accounts[0].ledger_balance || 0).toFixed(2),
        savingsBalance: parseFloat(accounts[0].savings_balance || 0).toFixed(2),
        bonusBalance: parseFloat(accounts[0].bonus_balance || 0).toFixed(2),
        investmentEarnings: parseFloat(accounts[0].investment_earnings || 0).toFixed(2),
        cotRequired: !!accounts[0].cot_required,
        taxRequired: !!accounts[0].tax_required,
        imfRequired: !!accounts[0].imf_required,
        status: accounts[0].status
      } : null
    });
  } catch (err) {
    console.error('Error in verifyPinStage2:', err);
    return res.status(500).json({
      success: false,
      status: 'SERVER_ERROR',
      message: 'Failed to complete PIN verification.'
    });
  }
}

// Customer Onboarding / Account Opening (/open-account)
async function register(req, res) {
  const conn = await pool.getConnection();
  try {
    const {
      firstName,
      lastName,
      email,
      phone,
      password,
      confirmPassword,
      pin,
      confirmPin,
      dateOfBirth,
      gender,
      address,
      city,
      state,
      zipCode,
      country,
      accountType,
      currency,
      kycPhotoUrl
    } = req.body || {};

    // Validate Required Inputs
    if (!firstName || !lastName || !email || !phone || !password || !pin || !dateOfBirth || !address) {
      return res.status(400).json({
        success: false,
        status: 'VALIDATION_ERROR',
        message: 'All personal, residential, and security credentials are required.'
      });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (typeof email !== 'string' || !emailRegex.test(email.trim())) {
      return res.status(400).json({
        success: false,
        status: 'VALIDATION_ERROR',
        message: 'Please provide a valid email address.'
      });
    }

    if (typeof password !== 'string' || password.length < 6) {
      return res.status(400).json({
        success: false,
        status: 'PASSWORD_TOO_SHORT',
        message: 'Password must be at least 6 characters long.'
      });
    }

    if (password !== confirmPassword) {
      return res.status(400).json({
        success: false,
        status: 'PASSWORD_MISMATCH',
        message: 'Password confirmation does not match.'
      });
    }

    const pinStr = String(pin).trim();
    const confirmPinStr = confirmPin !== undefined && confirmPin !== null ? String(confirmPin).trim() : '';
    if (!/^\d{4,6}$/.test(pinStr)) {
      return res.status(400).json({
        success: false,
        status: 'INVALID_PIN_FORMAT',
        message: 'Account PIN must be a 4 to 6 digit numeric code.'
      });
    }

    if (pinStr !== confirmPinStr) {
      return res.status(400).json({
        success: false,
        status: 'PIN_MISMATCH',
        message: 'Account Pin confirmation does not match.'
      });
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateOfBirth))) {
      return res.status(400).json({
        success: false,
        status: 'VALIDATION_ERROR',
        message: 'Date of birth must be in YYYY-MM-DD format.'
      });
    }

    const safeGender = VALID_GENDERS.has(gender) ? gender : 'Other';
    const safeAccountType = VALID_ACCOUNT_TYPES.has(accountType) ? accountType : 'Savings Account';
    const safeCurrency = VALID_CURRENCIES.has(String(currency || 'USD').toUpperCase())
      ? String(currency || 'USD').toUpperCase()
      : 'USD';

    // Check if email already registered
    const [existing] = await conn.execute(
      `SELECT id FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1`,
      [email.trim()]
    );

    if (existing.length > 0) {
      return res.status(409).json({
        success: false,
        status: 'DUPLICATE_EMAIL',
        message: 'An account with this email address already exists in our system.'
      });
    }

    await conn.beginTransaction();

    const userId = uuidv4();
    const accountId = uuidv4();
    const cardId = uuidv4();

    // Hash Password and PIN
    const passwordHash = await bcrypt.hash(password, 10);
    const pinHash = await bcrypt.hash(pinStr, 10);

    // Generate cryptographically random 10-digit Account Number
    const randomSuffix = crypto.randomInt(1000000000, 9999999999);
    const accountNumber = `OTB-${randomSuffix}`;

    // 1. Insert User
    await conn.execute(
      `INSERT INTO users (
        id, first_name, last_name, email, password_hash, pin_hash, phone,
        date_of_birth, gender, address, city, state, zip_code, country, kyc_photo_url, kyc_status, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 'ACTIVE')`,
      [
        userId,
        String(firstName).trim(),
        String(lastName).trim(),
        email.trim().toLowerCase(),
        passwordHash,
        pinHash,
        String(phone).trim(),
        String(dateOfBirth),
        safeGender,
        String(address).trim(),
        typeof city === 'string' ? city.trim() : '',
        typeof state === 'string' ? state.trim() : '',
        typeof zipCode === 'string' ? zipCode.trim() : '',
        typeof country === 'string' && country.trim() ? country.trim() : 'United Kingdom',
        typeof kycPhotoUrl === 'string' && kycPhotoUrl.trim() ? kycPhotoUrl.trim() : null
      ]
    );

    // 2. Insert Primary Account (Strict $0.00 initial balances across all buckets)
    await conn.execute(
      `INSERT INTO accounts (
        id, user_id, account_number, account_type, currency,
        available_balance, ledger_balance, savings_balance, bonus_balance, investment_earnings, status
      ) VALUES (?, ?, ?, ?, ?, 0.0000, 0.0000, 0.0000, 0.0000, 0.0000, 'ACTIVE')`,
      [
        accountId,
        userId,
        accountNumber,
        safeAccountType,
        safeCurrency
      ]
    );

    // 2b. Provision synchronized primary currency wallet at 0.0000
    await conn.execute(
      `INSERT IGNORE INTO wallets (id, user_id, account_id, currency, balance)
       VALUES (?, ?, ?, ?, 0.0000)`,
      [uuidv4(), userId, accountId, safeCurrency]
    );

    // 3. Provision Default Masked Visa Debit Card
    const cardLastFour = crypto.randomInt(1000, 9999);
    await conn.execute(
      `INSERT INTO cards (
        id, account_id, card_number_masked, card_holder_name, expiry_date, card_type, brand, status
      ) VALUES (?, ?, ?, ?, '12/30', 'DEBIT', 'VISA', 'ACTIVE')`,
      [
        cardId,
        accountId,
        `4111 •••• •••• ${cardLastFour}`,
        `${String(firstName).trim().toUpperCase()} ${String(lastName).trim().toUpperCase()}`
      ]
    );

    // 4. Log Audit Event
    await conn.execute(
      `INSERT INTO audit_logs (id, user_id, event_type, ip_address, user_agent, metadata)
       VALUES (?, ?, 'ACCOUNT_OPENED', ?, ?, ?)`,
      [
        uuidv4(),
        userId,
        getClientIp(req),
        (req.headers['user-agent'] || 'Browser Client').slice(0, 255),
        JSON.stringify({ accountNumber, accountType: safeAccountType, currency: safeCurrency })
      ]
    );

    await conn.commit();

    return res.status(201).json({
      success: true,
      status: 'SUCCESS',
      message: 'Your Obsidian Trust Bancorp account has been successfully provisioned.',
      accountNumber,
      currency: safeCurrency,
      initialBalance: '0.00'
    });
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('Error in registration:', err);
    return res.status(500).json({
      success: false,
      status: 'REGISTRATION_ERROR',
      message: 'Failed to open account. Please try again or contact support.'
    });
  } finally {
    conn.release();
  }
}

// Current User Profile & Audit Context
async function getMe(req, res) {
  try {
    return res.status(200).json({
      success: true,
      status: 'SUCCESS',
      user: req.user
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      status: 'SERVER_ERROR',
      message: 'Failed to retrieve profile.'
    });
  }
}

// Dedicated Admin Login: Single-stage authentication restricted to administrative officers
async function adminLogin(req, res) {
  try {
    const { email, password } = req.body || {};
    const clientIp = req.clientIp || getClientIp(req);

    if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({
        success: false,
        status: 'REQUIRED_FIELD',
        message: 'Admin email and password are required.'
      });
    }

    const [rows] = await pool.execute(
      `SELECT id, role, first_name, last_name, email, password_hash, status
       FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1`,
      [email.trim()]
    );

    if (!rows || rows.length === 0) {
      return res.status(401).json({
        success: false,
        status: 'INVALID_CREDENTIALS',
        message: 'Invalid administrative credentials.'
      });
    }

    const user = rows[0];

    // Verify password BEFORE checking role/status to prevent admin account enumeration
    const isPasswordValid = await bcrypt.compare(password, user.password_hash);
    if (!isPasswordValid) {
      return res.status(401).json({
        success: false,
        status: 'INVALID_CREDENTIALS',
        message: 'Invalid administrative credentials.'
      });
    }

    // Enforce administrative role
    if (user.role !== 'ADMIN') {
      return res.status(403).json({
        success: false,
        status: 'ACCESS_DENIED',
        message: 'Access Denied: Administrative credentials required. This portal is restricted to authorized bank officers.'
      });
    }

    if (user.status === 'SUSPENDED') {
      return res.status(403).json({
        success: false,
        status: 'SUSPENDED',
        message: 'This administrative account has been deactivated.'
      });
    }

    // Generate Direct Admin Session JWT (24 Hours)
    const token = jwt.sign(
      { userId: user.id, role: 'ADMIN', tokenType: 'session' },
      getJwtSecret(),
      { expiresIn: process.env.JWT_EXPIRES_IN || '24h' }
    );

    // Update Last Login IP and Timestamp
    await pool.execute(
      `UPDATE users SET last_login_at = NOW(), last_login_ip = ? WHERE id = ?`,
      [clientIp, user.id]
    );

    // Log Audit Event
    await pool.execute(
      `INSERT INTO audit_logs (id, user_id, event_type, ip_address, user_agent, metadata)
       VALUES (?, ?, 'ADMIN_LOGIN_SUCCESS', ?, ?, ?)`,
      [
        uuidv4(),
        user.id,
        clientIp,
        (req.headers['user-agent'] || 'Browser Client').slice(0, 255),
        JSON.stringify({ method: 'DIRECT_ADMIN_AUTH' })
      ]
    );

    return res.status(200).json({
      success: true,
      status: 'SUCCESS',
      message: 'Admin authorization successful.',
      token,
      user: {
        id: user.id,
        role: 'ADMIN',
        status: user.status,
        firstName: user.first_name,
        lastName: user.last_name,
        fullName: `${user.first_name} ${user.last_name}`,
        email: user.email,
        lastLoginIp: clientIp,
        lastLoginAt: new Date().toISOString()
      }
    });
  } catch (err) {
    console.error('Error in adminLogin:', err);
    return res.status(500).json({
      success: false,
      status: 'SERVER_ERROR',
      message: 'An unexpected error occurred during administrative authentication.'
    });
  }
}

// Update User Profile Details
async function updateProfile(req, res) {
  try {
    const userId = req.user.id;
    const { phone, address, city, state, zipCode, country, kycPhotoUrl } = req.body || {};
    const safeTrim = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

    await pool.execute(
      `UPDATE users
       SET phone = COALESCE(?, phone),
           address = COALESCE(?, address),
           city = COALESCE(?, city),
           state = COALESCE(?, state),
           zip_code = COALESCE(?, zip_code),
           country = COALESCE(?, country),
           kyc_photo_url = COALESCE(?, kyc_photo_url)
       WHERE id = ?`,
      [
        safeTrim(phone),
        safeTrim(address),
        safeTrim(city),
        safeTrim(state),
        safeTrim(zipCode),
        safeTrim(country),
        safeTrim(kycPhotoUrl),
        userId
      ]
    );

    await pool.execute(
      `INSERT INTO audit_logs (id, user_id, event_type, ip_address, user_agent, metadata)
       VALUES (?, ?, 'PROFILE_UPDATED', ?, ?, ?)`,
      [
        uuidv4(),
        userId,
        req.user.clientIp,
        (req.headers['user-agent'] || 'Browser Client').slice(0, 255),
        JSON.stringify({ updatedFields: Object.keys(req.body || {}) })
      ]
    );

    // Fetch refreshed user record and return camelCase matching /auth/me
    const [rows] = await pool.execute(
      `SELECT id, role, first_name, last_name, email, phone, address, city, state, zip_code, country, kyc_photo_url, kyc_status, status
       FROM users WHERE id = ? LIMIT 1`,
      [userId]
    );

    const u = rows[0];
    return res.status(200).json({
      success: true,
      message: 'Profile information updated successfully.',
      user: u ? {
        id: u.id,
        role: u.role || 'CUSTOMER',
        status: u.status,
        kycStatus: u.kyc_status || 'PENDING',
        firstName: u.first_name,
        lastName: u.last_name,
        fullName: `${u.first_name} ${u.last_name}`,
        email: u.email,
        phone: u.phone,
        address: u.address,
        city: u.city,
        state: u.state,
        zipCode: u.zip_code,
        country: u.country || 'United Kingdom',
        kycPhotoUrl: u.kyc_photo_url
      } : null
    });
  } catch (err) {
    console.error('Error in updateProfile:', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to update profile information.'
    });
  }
}

module.exports = {
  loginStage1,
  verifyPinStage2,
  register,
  getMe,
  adminLogin,
  updateProfile
};
