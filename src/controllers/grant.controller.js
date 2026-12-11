const { v4: uuidv4 } = require('uuid');
const pool = require('../config/db');
const { generateRef, roundMoney, syncPrimaryWallet, requireUserAccount } = require('../utils/ledger.util');

// Customer: Submit Grant Application
async function applyGrant(req, res) {
  try {
    const userAccount = requireUserAccount(req, res);
    if (!userAccount) return;
    const accountId = userAccount.id;
    const userId = req.user.id;
    const { programmeName, category, amountRequested, businessPurpose } = req.body || {};

    if (!programmeName || !amountRequested || !businessPurpose) {
      return res.status(400).json({
        success: false,
        message: 'Programme name, amount requested, and business purpose are required.'
      });
    }

    const amount = roundMoney(parseFloat(amountRequested));
    if (isNaN(amount) || amount <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Requested amount must be a positive number.'
      });
    }

    const referenceNumber = generateRef('GRT-OTB');
    const grantId = uuidv4();

    await pool.execute(
      `INSERT INTO grants (
        id, user_id, account_id, reference_number, programme_name,
        category, amount_requested, business_purpose, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PROCESSING')`,
      [
        grantId,
        userId,
        accountId,
        referenceNumber,
        String(programmeName).trim(),
        typeof category === 'string' && category.trim() ? category.trim() : 'Business Development',
        amount,
        String(businessPurpose).trim()
      ]
    );

    return res.status(201).json({
      success: true,
      message: 'Grant application submitted successfully. Underwriting review in progress.',
      data: {
        id: grantId,
        referenceNumber,
        programmeName: String(programmeName).trim(),
        amountRequested: amount.toFixed(2),
        status: 'PROCESSING'
      }
    });
  } catch (err) {
    console.error('Error in applyGrant:', err);
    return res.status(500).json({ success: false, message: 'Failed to submit grant application.' });
  }
}

// Customer: List user grant applications
async function listUserGrants(req, res) {
  try {
    const userId = req.user.id;
    const [rows] = await pool.execute(
      `SELECT * FROM grants WHERE user_id = ? ORDER BY created_at DESC`,
      [userId]
    );
    return res.status(200).json({ success: true, data: rows });
  } catch (err) {
    console.error('Error in listUserGrants:', err);
    return res.status(500).json({ success: false, message: 'Failed to list grants.' });
  }
}

// Admin: List all grants
async function listAdminGrants(req, res) {
  try {
    const { status } = req.query;
    let query = `
      SELECT g.*, a.account_number, u.first_name, u.last_name, u.email
      FROM grants g
      JOIN accounts a ON a.id = g.account_id
      JOIN users u ON u.id = g.user_id
    `;
    const params = [];
    if (status) {
      query += ` WHERE g.status = ?`;
      params.push(status);
    }
    query += ` ORDER BY g.created_at DESC`;

    const [rows] = await pool.execute(query, params);
    return res.status(200).json({ success: true, data: rows });
  } catch (err) {
    console.error('Error in listAdminGrants:', err);
    return res.status(500).json({ success: false, message: 'Failed to list admin grants.' });
  }
}

// Admin: Review Grant (Approve, Reject, or Disburse funds atomically with strict state machine)
async function reviewGrant(req, res) {
  const conn = await pool.getConnection();
  try {
    const { id } = req.params;
    const { action, adminRemarks } = req.body || {}; // action: 'APPROVE', 'REJECT', 'DISBURSE'

    if (!['APPROVE', 'REJECT', 'DISBURSE'].includes(action)) {
      return res.status(400).json({ success: false, message: 'Action must be APPROVE, REJECT, or DISBURSE.' });
    }

    await conn.beginTransaction();

    const [grants] = await conn.execute(
      `SELECT g.*, a.id as account_id, a.available_balance, a.ledger_balance, a.currency
       FROM grants g
       JOIN accounts a ON a.id = g.account_id
       WHERE g.id = ? FOR UPDATE`,
      [id]
    );

    if (!grants || grants.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Grant application not found.' });
    }

    const grant = grants[0];

    // Enforce terminal states
    if (grant.status === 'DISBURSED') {
      await conn.rollback();
      return res.status(400).json({ success: false, message: 'Grant funds have already been disbursed and cannot be modified.' });
    }
    if (grant.status === 'REJECTED') {
      await conn.rollback();
      return res.status(400).json({ success: false, message: 'Rejected grants cannot be approved or disbursed.' });
    }

    if (action === 'REJECT') {
      await conn.execute(
        `UPDATE grants SET status = 'REJECTED', admin_remarks = ? WHERE id = ?`,
        [adminRemarks || 'Application did not meet grant qualification requirements.', id]
      );
      await conn.execute(
        `INSERT INTO audit_logs (id, user_id, event_type, ip_address, user_agent, metadata)
         VALUES (?, ?, 'GRANT_REJECTED', ?, ?, ?)`,
        [uuidv4(), req.user.id, req.user.clientIp, (req.headers['user-agent'] || 'Admin Console').slice(0, 255), JSON.stringify({ grantId: id })]
      );
      await conn.commit();
      return res.status(200).json({ success: true, message: 'Grant marked as REJECTED.' });
    }

    if (action === 'APPROVE') {
      await conn.execute(
        `UPDATE grants SET status = 'APPROVED', admin_remarks = ? WHERE id = ?`,
        [adminRemarks || 'Grant application approved. Awaiting capital disbursement.', id]
      );
      await conn.execute(
        `INSERT INTO audit_logs (id, user_id, event_type, ip_address, user_agent, metadata)
         VALUES (?, ?, 'GRANT_APPROVED', ?, ?, ?)`,
        [uuidv4(), req.user.id, req.user.clientIp, (req.headers['user-agent'] || 'Admin Console').slice(0, 255), JSON.stringify({ grantId: id })]
      );
      await conn.commit();
      return res.status(200).json({ success: true, message: 'Grant status set to APPROVED.' });
    }

    if (action === 'DISBURSE') {
      const grantAmount = roundMoney(parseFloat(grant.amount_requested));
      const newAvail = roundMoney(parseFloat(grant.available_balance) + grantAmount);
      const newLedger = roundMoney(parseFloat(grant.ledger_balance) + grantAmount);

      await conn.execute(
        `UPDATE accounts SET available_balance = ?, ledger_balance = ? WHERE id = ?`,
        [newAvail, newLedger, grant.account_id]
      );

      await syncPrimaryWallet(conn, grant.account_id);

      await conn.execute(
        `UPDATE grants SET status = 'DISBURSED', disbursed_at = NOW(), admin_remarks = ? WHERE id = ?`,
        [adminRemarks || 'Grant funds disbursed into customer commercial checking account.', id]
      );

      await conn.execute(
        `INSERT INTO transactions (
          id, account_id, reference_number, transaction_type, channel,
          amount, fee, currency, counterparty_name, counterparty_bank,
          counterparty_account, narration, status
        ) VALUES (?, ?, ?, 'CREDIT', 'DEPOSIT', ?, 0, ?, 'Obsidian Trust Bancorp Capital Foundation', 'Obsidian Trust Bancorp PLC', 'FEDERAL-GRANT-VAULT', ?, 'COMPLETED')`,
        [
          uuidv4(),
          grant.account_id,
          grant.reference_number,
          grantAmount,
          grant.currency,
          `Grant Disbursement: ${grant.programme_name}`
        ]
      );

      await conn.execute(
        `INSERT INTO audit_logs (id, user_id, event_type, ip_address, user_agent, metadata)
         VALUES (?, ?, 'GRANT_DISBURSED', ?, ?, ?)`,
        [uuidv4(), req.user.id, req.user.clientIp, (req.headers['user-agent'] || 'Admin Console').slice(0, 255), JSON.stringify({ grantId: id, amount: grantAmount, accountId: grant.account_id })]
      );

      await conn.commit();

      return res.status(200).json({
        success: true,
        message: `Grant successfully disbursed! $${grantAmount.toFixed(2)} credited to customer account.`,
        data: { id, status: 'DISBURSED' }
      });
    }
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('Error in reviewGrant:', err);
    return res.status(500).json({ success: false, message: 'Failed to process grant review.' });
  } finally {
    conn.release();
  }
}

module.exports = {
  applyGrant,
  listUserGrants,
  listAdminGrants,
  reviewGrant
};
