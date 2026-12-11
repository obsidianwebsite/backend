const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');

/**
 * Cryptographically strong, collision-resistant transaction/record reference number.
 */
function generateRef(prefix) {
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const hex = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `${prefix}-${dateStr}-${hex}`;
}

/**
 * Round monetary amount safely to 2 decimal places via integer cents.
 */
function roundMoney(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

/**
 * Synchronize the user's primary-currency wallet row with accounts.available_balance
 * inside the active database transaction (conn).
 */
async function syncPrimaryWallet(conn, accountId) {
  if (!accountId) return;
  const [rows] = await conn.execute(
    `SELECT user_id, currency, available_balance FROM accounts WHERE id = ? LIMIT 1`,
    [accountId]
  );
  if (!rows || rows.length === 0) return;
  const { user_id, currency, available_balance } = rows[0];
  await conn.execute(
    `INSERT INTO wallets (id, user_id, account_id, currency, balance)
     VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE balance = VALUES(balance), account_id = VALUES(account_id)`,
    [uuidv4(), user_id, accountId, currency, available_balance]
  );
}

/**
 * Guard helper to prevent null dereference when req.user.account is null.
 */
function requireUserAccount(req, res) {
  if (!req.user || !req.user.account || !req.user.account.id) {
    res.status(404).json({
      success: false,
      status: 'ACCOUNT_NOT_FOUND',
      message: 'No active bank account is linked to this profile.'
    });
    return null;
  }
  return req.user.account;
}

/**
 * Escape HTML special characters to prevent HTML/XSS injection in emails.
 */
function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

module.exports = {
  generateRef,
  roundMoney,
  syncPrimaryWallet,
  requireUserAccount,
  escapeHtml
};
