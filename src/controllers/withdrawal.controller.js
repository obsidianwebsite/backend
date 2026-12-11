const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const pool = require('../config/db');
const { generateRef, roundMoney, syncPrimaryWallet, requireUserAccount } = require('../utils/ledger.util');
const emailService = require('../services/email.service');

// Customer: Submit a withdrawal request (Bank Wire, ACH, or SWIFT)
async function createWithdrawal(req, res) {
  if (req.user.status === 'INACTIVE' || req.user.account?.status === 'DORMANT' || req.user.account?.status === 'FROZEN' || req.user.account?.status === 'CLOSED') {
    return res.status(403).json({
      success: false,
      status: 'ACCOUNT_INACTIVE',
      message: 'This account is currently inactive. Withdrawals are disabled. Kindly contact customer support.'
    });
  }

  const userAccount = requireUserAccount(req, res);
  if (!userAccount) return;

  const conn = await pool.getConnection();
  try {
    const accountId = userAccount.id;
    const userId = req.user.id;
    const { amount, method, destinationDetails, pin, cotCode, taxCode, imfCode } = req.body || {};

    if (!amount || !method || !destinationDetails || typeof destinationDetails !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Amount, withdrawal method, and destination details are required.'
      });
    }

    // Require and verify Transaction PIN
    if (!pin) {
      return res.status(400).json({
        success: false,
        status: 'PIN_REQUIRED',
        message: 'Account Transaction PIN is required to authorize withdrawal.'
      });
    }

    const [userRows] = await pool.execute(`SELECT pin_hash FROM users WHERE id = ? LIMIT 1`, [userId]);
    if (!userRows || userRows.length === 0) {
      return res.status(404).json({ success: false, message: 'User account not found.' });
    }
    const isPinValid = await bcrypt.compare(String(pin).trim(), userRows[0].pin_hash);
    if (!isPinValid) {
      return res.status(400).json({
        success: false,
        status: 'INVALID_PIN',
        message: 'Invalid Transaction PIN entered. Please verify your PIN and try again.'
      });
    }

    const withdrawalAmount = roundMoney(parseFloat(amount));
    if (isNaN(withdrawalAmount) || withdrawalAmount <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Withdrawal amount must be a valid positive number.'
      });
    }

    const validMethods = ['BANK_WIRE', 'ACH_TRANSFER', 'SWIFT_WIRE'];
    if (!validMethods.includes(method)) {
      return res.status(400).json({
        success: false,
        message: `Method must be one of: ${validMethods.join(', ')}`
      });
    }

    await conn.beginTransaction();

    // Check account balance, live status, and clearance codes with FOR UPDATE lock
    const [accRows] = await conn.execute(
      `SELECT available_balance, ledger_balance, currency, status,
              cot_code, tax_code, imf_code,
              COALESCE(cot_required, 0) AS cot_required,
              COALESCE(tax_required, 0) AS tax_required,
              COALESCE(imf_required, 0) AS imf_required
       FROM accounts WHERE id = ? FOR UPDATE`,
      [accountId]
    );

    if (!accRows || accRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Account not found.' });
    }

    const account = accRows[0];
    if (account.status !== 'ACTIVE') {
      await conn.rollback();
      return res.status(403).json({
        success: false,
        status: 'ACCOUNT_INACTIVE',
        message: 'Account is not active. Withdrawals are currently disabled.'
      });
    }

    // Enforce administrative clearance codes if toggled on
    if (account.cot_required) {
      if (!cotCode || String(cotCode).trim().toUpperCase() !== String(account.cot_code || '').trim().toUpperCase()) {
        await conn.rollback();
        return res.status(400).json({
          success: false,
          status: 'INVALID_COT_CODE',
          message: 'Cost of Transfer (COT) authorization code is invalid or missing.'
        });
      }
    }
    if (account.tax_required) {
      if (!taxCode || String(taxCode).trim().toUpperCase() !== String(account.tax_code || '').trim().toUpperCase()) {
        await conn.rollback();
        return res.status(400).json({
          success: false,
          status: 'INVALID_TAX_CODE',
          message: 'Federal Tax Clearance code is invalid or missing.'
        });
      }
    }
    if (account.imf_required) {
      if (!imfCode || String(imfCode).trim().toUpperCase() !== String(account.imf_code || '').trim().toUpperCase()) {
        await conn.rollback();
        return res.status(400).json({
          success: false,
          status: 'INVALID_IMF_CODE',
          message: 'International Monetary Fund (IMF) protocol code is invalid or missing.'
        });
      }
    }

    const currentBal = parseFloat(account.available_balance);
    const fee = method === 'BANK_WIRE' ? 15.00 : (method === 'SWIFT_WIRE' ? 25.00 : 0.00);
    const totalDeduction = roundMoney(withdrawalAmount + fee);

    if (currentBal < totalDeduction) {
      await conn.rollback();
      return res.status(400).json({
        success: false,
        message: `Insufficient funds. Available: $${currentBal.toFixed(2)}, Required: $${totalDeduction.toFixed(2)} (including $${fee.toFixed(2)} wire processing fee).`
      });
    }

    // Hold funds by deducting from available_balance and syncing primary wallet
    const newAvailable = roundMoney(currentBal - totalDeduction);
    await conn.execute(
      `UPDATE accounts SET available_balance = ? WHERE id = ?`,
      [newAvailable, accountId]
    );
    await syncPrimaryWallet(conn, accountId);

    const referenceNumber = generateRef('WTH-OTB');
    const withdrawalId = uuidv4();

    await conn.execute(
      `INSERT INTO withdrawals (
        id, account_id, user_id, reference_number, amount, fee,
        currency, method, destination_details, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_APPROVAL')`,
      [
        withdrawalId,
        accountId,
        userId,
        referenceNumber,
        withdrawalAmount,
        fee,
        account.currency,
        method,
        destinationDetails.trim()
      ]
    );

    await conn.execute(
      `INSERT INTO audit_logs (id, user_id, event_type, ip_address, user_agent, metadata)
       VALUES (?, ?, 'WITHDRAWAL_REQUESTED', ?, ?, ?)`,
      [
        uuidv4(),
        userId,
        req.user.clientIp,
        (req.headers['user-agent'] || 'Browser Client').slice(0, 255),
        JSON.stringify({ withdrawalId, referenceNumber, amount: withdrawalAmount, fee, method })
      ]
    );

    await conn.commit();

    return res.status(201).json({
      success: true,
      message: 'Withdrawal request submitted successfully. Held in pending queue for administrative authorization.',
      data: {
        id: withdrawalId,
        referenceNumber,
        amount: withdrawalAmount.toFixed(2),
        fee: fee.toFixed(2),
        method,
        status: 'PENDING_APPROVAL',
        remainingBalance: newAvailable.toFixed(2)
      }
    });
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('Error in createWithdrawal:', err);
    return res.status(500).json({ success: false, message: 'Failed to process withdrawal request.' });
  } finally {
    conn.release();
  }
}

// Customer: List user withdrawals
async function listUserWithdrawals(req, res) {
  try {
    const userId = req.user.id;
    const [rows] = await pool.execute(
      `SELECT * FROM withdrawals WHERE user_id = ? ORDER BY created_at DESC`,
      [userId]
    );
    return res.status(200).json({ success: true, data: rows });
  } catch (err) {
    console.error('Error in listUserWithdrawals:', err);
    return res.status(500).json({ success: false, message: 'Failed to list withdrawals.' });
  }
}

// Admin: List all pending and processed withdrawals
async function listAdminWithdrawals(req, res) {
  try {
    const { status } = req.query;
    let query = `
      SELECT w.*, a.account_number, u.first_name, u.last_name, u.email
      FROM withdrawals w
      JOIN accounts a ON a.id = w.account_id
      JOIN users u ON u.id = w.user_id
    `;
    const params = [];
    if (status) {
      query += ` WHERE w.status = ?`;
      params.push(status);
    }
    query += ` ORDER BY w.created_at DESC`;

    const [rows] = await pool.execute(query, params);
    return res.status(200).json({ success: true, data: rows });
  } catch (err) {
    console.error('Error in listAdminWithdrawals:', err);
    return res.status(500).json({ success: false, message: 'Failed to list admin withdrawals.' });
  }
}

// Admin: Approve withdrawal
async function approveWithdrawal(req, res) {
  const conn = await pool.getConnection();
  try {
    const { id } = req.params;
    const { adminRemarks } = req.body || {};
    const adminId = req.user.id;

    await conn.beginTransaction();

    const [rows] = await conn.execute(
      `SELECT w.*, a.ledger_balance, a.available_balance, a.account_number, a.currency AS account_currency,
              u.email AS customer_email, CONCAT(u.first_name, ' ', u.last_name) AS customer_name
       FROM withdrawals w
       JOIN accounts a ON a.id = w.account_id
       JOIN users u ON u.id = w.user_id
       WHERE w.id = ? FOR UPDATE`,
      [id]
    );

    if (!rows || rows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Withdrawal request not found.' });
    }

    const withdrawal = rows[0];
    if (withdrawal.status !== 'PENDING_APPROVAL') {
      await conn.rollback();
      return res.status(400).json({
        success: false,
        message: `Withdrawal has already been marked as ${withdrawal.status}.`
      });
    }

    const totalDeduction = roundMoney(parseFloat(withdrawal.amount) + parseFloat(withdrawal.fee));
    const newLedger = roundMoney(parseFloat(withdrawal.ledger_balance) - totalDeduction);

    if (newLedger < 0) {
      await conn.rollback();
      return res.status(400).json({
        success: false,
        message: 'Insufficient ledger balance to finalize this withdrawal.'
      });
    }

    await conn.execute(
      `UPDATE accounts SET ledger_balance = ? WHERE id = ?`,
      [newLedger, withdrawal.account_id]
    );

    await conn.execute(
      `UPDATE withdrawals
       SET status = 'APPROVED', admin_remarks = ?, reviewed_by = ?, reviewed_at = NOW()
       WHERE id = ?`,
      [adminRemarks || 'Approved and disbursed via secure gateway', adminId, id]
    );

    // Map accurate transaction channel instead of hardcoding INTERNATIONAL_WIRE
    const txnChannel = withdrawal.method === 'SWIFT_WIRE'
      ? 'INTERNATIONAL_WIRE'
      : (withdrawal.method === 'ACH_TRANSFER' ? 'LOCAL_TRANSFER' : 'DOMESTIC_TRANSFER');

    await conn.execute(
      `INSERT INTO transactions (
        id, account_id, reference_number, transaction_type, channel,
        amount, fee, currency, counterparty_name, counterparty_bank,
        counterparty_account, narration, status
      ) VALUES (?, ?, ?, 'DEBIT', ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED')`,
      [
        uuidv4(),
        withdrawal.account_id,
        withdrawal.reference_number,
        txnChannel,
        withdrawal.amount,
        withdrawal.fee,
        withdrawal.currency || withdrawal.account_currency,
        withdrawal.method.replace('_', ' '),
        'Disbursed Gateway',
        withdrawal.destination_details.slice(0, 48),
        `Withdrawal Authorized: ${withdrawal.destination_details}`
      ]
    );

    await conn.execute(
      `INSERT INTO audit_logs (id, user_id, event_type, ip_address, user_agent, metadata)
       VALUES (?, ?, 'WITHDRAWAL_APPROVED', ?, ?, ?)`,
      [
        uuidv4(),
        adminId,
        req.user.clientIp,
        (req.headers['user-agent'] || 'Admin Console').slice(0, 255),
        JSON.stringify({ withdrawalId: id, referenceNumber: withdrawal.reference_number, amount: withdrawal.amount })
      ]
    );

    await conn.commit();

    if (withdrawal.customer_email) {
      emailService.sendDebitAlert({
        to: withdrawal.customer_email,
        customerName: withdrawal.customer_name || 'Valued Client',
        amount: parseFloat(withdrawal.amount),
        fee: parseFloat(withdrawal.fee),
        currency: withdrawal.currency || withdrawal.account_currency || 'USD',
        recipientName: withdrawal.method.replace('_', ' '),
        recipientBank: 'External Withdrawal Gateway',
        recipientAccount: withdrawal.destination_details.slice(0, 48),
        reference: withdrawal.reference_number,
        channel: txnChannel.replace('_', ' '),
        newBalance: parseFloat(withdrawal.available_balance)
      }).catch(err => console.error('[Email Withdrawal Alert Error]:', err));
    }

    return res.status(200).json({
      success: true,
      message: 'Withdrawal successfully approved and disbursed.',
      data: { id, status: 'APPROVED' }
    });
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('Error in approveWithdrawal:', err);
    return res.status(500).json({ success: false, message: 'Failed to approve withdrawal.' });
  } finally {
    conn.release();
  }
}

// Admin: Reject withdrawal (atomically refund held available balance + sync primary wallet)
async function rejectWithdrawal(req, res) {
  const conn = await pool.getConnection();
  try {
    const { id } = req.params;
    const { adminRemarks } = req.body || {};
    const adminId = req.user.id;

    await conn.beginTransaction();

    const [rows] = await conn.execute(
      `SELECT w.*, a.available_balance
       FROM withdrawals w
       JOIN accounts a ON a.id = w.account_id
       WHERE w.id = ? FOR UPDATE`,
      [id]
    );

    if (!rows || rows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Withdrawal not found.' });
    }

    const withdrawal = rows[0];
    if (withdrawal.status !== 'PENDING_APPROVAL') {
      await conn.rollback();
      return res.status(400).json({
        success: false,
        message: `Withdrawal has already been marked as ${withdrawal.status}.`
      });
    }

    const totalRefund = roundMoney(parseFloat(withdrawal.amount) + parseFloat(withdrawal.fee));
    const restoredBal = roundMoney(parseFloat(withdrawal.available_balance) + totalRefund);

    await conn.execute(
      `UPDATE accounts SET available_balance = ? WHERE id = ?`,
      [restoredBal, withdrawal.account_id]
    );
    await syncPrimaryWallet(conn, withdrawal.account_id);

    await conn.execute(
      `UPDATE withdrawals
       SET status = 'REJECTED', admin_remarks = ?, reviewed_by = ?, reviewed_at = NOW()
       WHERE id = ?`,
      [adminRemarks || 'Declined during administrative compliance review. Held funds restored.', adminId, id]
    );

    await conn.execute(
      `INSERT INTO audit_logs (id, user_id, event_type, ip_address, user_agent, metadata)
       VALUES (?, ?, 'WITHDRAWAL_REJECTED', ?, ?, ?)`,
      [
        uuidv4(),
        adminId,
        req.user.clientIp,
        (req.headers['user-agent'] || 'Admin Console').slice(0, 255),
        JSON.stringify({ withdrawalId: id, refundedAmount: totalRefund })
      ]
    );

    await conn.commit();

    return res.status(200).json({
      success: true,
      message: 'Withdrawal request rejected. Held funds restored to customer available balance.',
      data: { id, status: 'REJECTED' }
    });
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('Error in rejectWithdrawal:', err);
    return res.status(500).json({ success: false, message: 'Failed to reject withdrawal.' });
  } finally {
    conn.release();
  }
}

module.exports = {
  createWithdrawal,
  listUserWithdrawals,
  listAdminWithdrawals,
  approveWithdrawal,
  rejectWithdrawal
};
