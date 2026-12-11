const { v4: uuidv4 } = require('uuid');
const bcrypt = require('bcryptjs');
const pool = require('../config/db');
const emailService = require('../services/email.service');
const { generateRef, roundMoney, syncPrimaryWallet, requireUserAccount } = require('../utils/ledger.util');

const VALID_TRANSFER_TYPES = new Set(['LT', 'DT', 'IT']);

// Initiate Domestic, Local, or International Wire Transfer
async function createTransfer(req, res) {
  if (req.user.status === 'INACTIVE' || req.user.account?.status === 'DORMANT' || req.user.account?.status === 'FROZEN' || req.user.account?.status === 'CLOSED') {
    return res.status(403).json({
      success: false,
      status: 'ACCOUNT_INACTIVE',
      message: 'This account is currently inactive. Transfers are disabled. Kindly contact customer support.'
    });
  }

  const userAccount = requireUserAccount(req, res);
  if (!userAccount) return;

  const conn = await pool.getConnection();
  try {
    const accountId = userAccount.id;
    const userId = req.user.id;

    const {
      rname,
      rbank,
      iban,
      accno,
      swift,
      type,
      amt,
      comment,
      saveBeneficiary,
      pin,
      cotCode,
      taxCode,
      imfCode
    } = req.body || {};

    // Validate Input
    if (!rname || !rbank || !accno || !amt || !type) {
      return res.status(400).json({
        success: false,
        status: 'VALIDATION_ERROR',
        message: "One (1) or more receiver's fields not completed. Please fill all required fields."
      });
    }

    const normalizedType = String(type).trim().toUpperCase();
    if (!VALID_TRANSFER_TYPES.has(normalizedType)) {
      return res.status(400).json({
        success: false,
        status: 'INVALID_TRANSFER_TYPE',
        message: 'Transfer type must be LT (Local), DT (Domestic), or IT (International Wire).'
      });
    }

    if (!pin) {
      return res.status(400).json({
        success: false,
        status: 'PIN_REQUIRED',
        message: 'Account Transfer PIN is required to authorize transaction.'
      });
    }

    // Verify user Transfer PIN (HTTP 400 on mismatch so JWT 401 interceptor never logs user out)
    const [userRows] = await pool.execute(
      `SELECT pin_hash FROM users WHERE id = ? LIMIT 1`,
      [userId]
    );

    if (!userRows || userRows.length === 0) {
      return res.status(404).json({
        success: false,
        status: 'USER_NOT_FOUND',
        message: 'User account not found.'
      });
    }

    const isPinValid = await bcrypt.compare(String(pin).trim(), userRows[0].pin_hash);
    if (!isPinValid) {
      return res.status(400).json({
        success: false,
        status: 'INVALID_PIN',
        message: 'Invalid Transfer PIN entered. Please verify your transaction PIN and try again.'
      });
    }

    const transferAmount = roundMoney(parseFloat(amt));
    if (isNaN(transferAmount) || transferAmount <= 0) {
      return res.status(400).json({
        success: false,
        status: 'INVALID_AMOUNT',
        message: 'Transfer amount must be a valid positive number.'
      });
    }

    let channel = 'LOCAL_TRANSFER';
    let fee = 0.00;
    if (normalizedType === 'DT') {
      channel = 'DOMESTIC_TRANSFER';
      fee = 5.00;
    } else if (normalizedType === 'IT') {
      channel = 'INTERNATIONAL_WIRE';
      fee = 25.00;
    }

    const totalDeduction = roundMoney(transferAmount + fee);

    await conn.beginTransaction();

    // Check Current Balance, Live Status & Clearance Requirements with FOR UPDATE lock
    const [accRows] = await conn.execute(
      `SELECT available_balance, ledger_balance, currency, status,
              cot_code, tax_code, imf_code,
              COALESCE(cot_required, 0) AS cot_required,
              COALESCE(tax_required, 0) AS tax_required,
              COALESCE(imf_required, 0) AS imf_required
       FROM accounts
       WHERE id = ? FOR UPDATE`,
      [accountId]
    );

    if (!accRows || accRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        success: false,
        status: 'ACCOUNT_NOT_FOUND',
        message: 'Account not found.'
      });
    }

    const account = accRows[0];

    // Re-check account status inside transaction (prevents TOCTOU against concurrent freeze)
    if (account.status !== 'ACTIVE') {
      await conn.rollback();
      return res.status(403).json({
        success: false,
        status: 'ACCOUNT_INACTIVE',
        message: 'This account is not active. Transfers are disabled.'
      });
    }

    // Enforce administrative clearance codes if toggled on
    if (account.cot_required) {
      if (!cotCode || String(cotCode).trim().toUpperCase() !== String(account.cot_code || '').trim().toUpperCase()) {
        await conn.rollback();
        return res.status(400).json({
          success: false,
          status: 'INVALID_COT_CODE',
          message: 'Cost of Transfer (COT) authorization code is invalid or missing. Please request your code from the treasury compliance desk.'
        });
      }
    }

    if (account.tax_required) {
      if (!taxCode || String(taxCode).trim().toUpperCase() !== String(account.tax_code || '').trim().toUpperCase()) {
        await conn.rollback();
        return res.status(400).json({
          success: false,
          status: 'INVALID_TAX_CODE',
          message: 'Federal Tax Clearance certificate code is invalid or missing. Please contact the compliance desk.'
        });
      }
    }

    if (account.imf_required) {
      if (!imfCode || String(imfCode).trim().toUpperCase() !== String(account.imf_code || '').trim().toUpperCase()) {
        await conn.rollback();
        return res.status(400).json({
          success: false,
          status: 'INVALID_IMF_CODE',
          message: 'International Monetary Fund (IMF) cross-border protocol code is invalid or missing. Please contact the compliance desk.'
        });
      }
    }

    const currentBalance = parseFloat(account.available_balance);
    if (currentBalance < totalDeduction) {
      await conn.rollback();
      return res.status(400).json({
        success: false,
        status: 'INSUFFICIENT_FUNDS',
        message: `Insufficient funds. Available balance: ${currentBalance.toFixed(2)}, Required: ${totalDeduction.toFixed(2)} (including ${fee.toFixed(2)} wire fee).`
      });
    }

    // Deduct Funds from Account & sync primary wallet
    const newAvailable = roundMoney(currentBalance - totalDeduction);
    const newLedger = roundMoney(parseFloat(account.ledger_balance) - totalDeduction);

    await conn.execute(
      `UPDATE accounts
       SET available_balance = ?, ledger_balance = ?
       WHERE id = ?`,
      [newAvailable, newLedger, accountId]
    );
    await syncPrimaryWallet(conn, accountId);

    const referenceNumber = generateRef('TXN-OTB');
    const txnId = uuidv4();
    const cleanRname = String(rname).trim();
    const cleanRbank = String(rbank).trim();
    const cleanAccno = String(accno).trim();
    const cleanSwift = swift ? String(swift).trim() : null;
    const cleanIban = iban ? String(iban).trim() : null;
    const cleanComment = comment ? String(comment).trim() : `Outward ${channel.replace('_', ' ')} to ${cleanRname}`;

    // Insert Debit Transaction
    await conn.execute(
      `INSERT INTO transactions (
        id, account_id, reference_number, transaction_type, channel,
        amount, fee, currency, counterparty_name, counterparty_bank,
        counterparty_account, counterparty_swift_routing, narration, status
      ) VALUES (?, ?, ?, 'DEBIT', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED')`,
      [
        txnId,
        accountId,
        referenceNumber,
        channel,
        transferAmount,
        fee,
        account.currency,
        cleanRname,
        cleanRbank,
        cleanAccno,
        cleanSwift,
        cleanComment
      ]
    );

    // Optionally Save Beneficiary
    if (saveBeneficiary) {
      const [existingBen] = await conn.execute(
        `SELECT id FROM beneficiaries WHERE account_id = ? AND account_number = ? LIMIT 1`,
        [accountId, cleanAccno]
      );

      if (existingBen.length === 0) {
        await conn.execute(
          `INSERT INTO beneficiaries (id, account_id, name, bank_name, account_number, swift_routing, bank_address)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            uuidv4(),
            accountId,
            cleanRname,
            cleanRbank,
            cleanAccno,
            cleanSwift,
            cleanIban
          ]
        );
      }
    }

    // Insert Audit Log
    await conn.execute(
      `INSERT INTO audit_logs (id, user_id, event_type, ip_address, user_agent, metadata)
       VALUES (?, ?, 'FUNDS_TRANSFERRED', ?, ?, ?)`,
      [
        uuidv4(),
        userId,
        req.user.clientIp,
        (req.headers['user-agent'] || 'Browser Client').slice(0, 255),
        JSON.stringify({
          referenceNumber,
          channel,
          amount: transferAmount,
          fee,
          recipient: cleanRname
        })
      ]
    );

    await conn.commit();

    // Asynchronously dispatch Resend Debit Alert
    if (req.user && req.user.email) {
      emailService.sendDebitAlert({
        to: req.user.email,
        customerName: req.user.fullName || 'Valued Client',
        amount: transferAmount,
        fee,
        currency: account.currency,
        recipientName: cleanRname,
        recipientBank: cleanRbank,
        recipientAccount: cleanAccno,
        reference: referenceNumber,
        channel: channel.replace('_', ' '),
        newBalance: newAvailable
      }).catch(err => console.error('[Email Debit Alert Error]:', err));
    }

    return res.status(200).json({
      success: true,
      status: 'SUCCESS',
      message: 'Funds transfer successfully dispatched and debited from your account.',
      data: {
        referenceNumber,
        amount: transferAmount.toFixed(2),
        fee: fee.toFixed(2),
        totalDebited: totalDeduction.toFixed(2),
        currency: account.currency,
        recipient: cleanRname,
        remainingBalance: newAvailable.toFixed(2),
        postDate: new Date().toISOString()
      }
    });
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('Error in createTransfer:', err);
    return res.status(500).json({
      success: false,
      status: 'TRANSFER_FAILED',
      message: 'Transaction failed due to an unexpected system error. No funds were debited.'
    });
  } finally {
    conn.release();
  }
}

// Internal User-to-User Transfer (via Email or Account Number)
async function createInternalTransfer(req, res) {
  if (req.user.status === 'INACTIVE' || req.user.account?.status === 'DORMANT' || req.user.account?.status === 'FROZEN' || req.user.account?.status === 'CLOSED') {
    return res.status(403).json({
      success: false,
      status: 'ACCOUNT_INACTIVE',
      message: 'This account is currently inactive. Transfers are disabled. Kindly contact customer support.'
    });
  }

  const userAccount = requireUserAccount(req, res);
  if (!userAccount) return;

  const conn = await pool.getConnection();
  try {
    const senderAccountId = userAccount.id;
    const senderUserId = req.user.id;
    const { recipientIdentifier, amount, narration, pin, cotCode, taxCode, imfCode } = req.body || {};

    if (!recipientIdentifier || !amount) {
      return res.status(400).json({
        success: false,
        status: 'VALIDATION_ERROR',
        message: 'Recipient identifier (email or account number) and amount are required.'
      });
    }

    if (!pin) {
      return res.status(400).json({
        success: false,
        status: 'PIN_REQUIRED',
        message: 'Account Transfer PIN is required to authorize transaction.'
      });
    }

    const [userRows] = await pool.execute(
      `SELECT pin_hash FROM users WHERE id = ? LIMIT 1`,
      [senderUserId]
    );

    if (!userRows || userRows.length === 0) {
      return res.status(404).json({
        success: false,
        status: 'USER_NOT_FOUND',
        message: 'User account not found.'
      });
    }

    const isPinValid = await bcrypt.compare(String(pin).trim(), userRows[0].pin_hash);
    if (!isPinValid) {
      return res.status(400).json({
        success: false,
        status: 'INVALID_PIN',
        message: 'Invalid Transfer PIN entered. Please verify your transaction PIN and try again.'
      });
    }

    const transferAmount = roundMoney(parseFloat(amount));
    if (isNaN(transferAmount) || transferAmount <= 0) {
      return res.status(400).json({
        success: false,
        status: 'INVALID_AMOUNT',
        message: 'Transfer amount must be a positive number.'
      });
    }

    const cleanRecipient = String(recipientIdentifier).trim();

    // Resolve recipient account ID first so we can lock both accounts in canonical ID order (deadlock-free)
    const [recipLookup] = await conn.execute(
      `SELECT a.id AS account_id, u.id AS user_id
       FROM accounts a
       JOIN users u ON u.id = a.user_id
       WHERE (LOWER(u.email) = LOWER(?) OR a.account_number = ?) AND a.status = 'ACTIVE' AND u.status = 'ACTIVE'
       LIMIT 1`,
      [cleanRecipient, cleanRecipient]
    );

    if (!recipLookup || recipLookup.length === 0) {
      return res.status(404).json({
        success: false,
        status: 'RECIPIENT_NOT_FOUND',
        message: 'Recipient account or email not found, or recipient account is not active.'
      });
    }

    const recipientAccountId = recipLookup[0].account_id;
    if (recipientAccountId === senderAccountId || recipLookup[0].user_id === senderUserId) {
      return res.status(400).json({
        success: false,
        status: 'INVALID_RECIPIENT',
        message: 'You cannot perform an internal transfer to your own account.'
      });
    }

    await conn.beginTransaction();

    // Lock both accounts in deterministic canonical order to prevent deadlocks
    const orderedIds = [senderAccountId, recipientAccountId].sort();
    const [lockedRows] = await conn.execute(
      `SELECT a.id AS account_id, a.available_balance, a.ledger_balance, a.currency, a.account_number, a.status AS account_status,
              a.cot_code, a.tax_code, a.imf_code,
              COALESCE(a.cot_required, 0) AS cot_required,
              COALESCE(a.tax_required, 0) AS tax_required,
              COALESCE(a.imf_required, 0) AS imf_required,
              u.id AS user_id, u.first_name, u.last_name, u.email, u.status AS user_status
       FROM accounts a
       JOIN users u ON u.id = a.user_id
       WHERE a.id IN (?, ?)
       ORDER BY a.id ASC
       FOR UPDATE`,
      orderedIds
    );

    const sender = lockedRows.find(r => r.account_id === senderAccountId);
    const recipient = lockedRows.find(r => r.account_id === recipientAccountId);

    if (!sender || sender.account_status !== 'ACTIVE' || sender.user_status !== 'ACTIVE') {
      await conn.rollback();
      return res.status(403).json({ success: false, status: 'ACCOUNT_INACTIVE', message: 'Sender account is not active.' });
    }

    if (!recipient || recipient.account_status !== 'ACTIVE' || recipient.user_status !== 'ACTIVE') {
      await conn.rollback();
      return res.status(404).json({ success: false, status: 'RECIPIENT_NOT_FOUND', message: 'Recipient account is not active.' });
    }

    // Enforce administrative clearance codes on internal transfers too
    if (sender.cot_required && (!cotCode || String(cotCode).trim().toUpperCase() !== String(sender.cot_code || '').trim().toUpperCase())) {
      await conn.rollback();
      return res.status(400).json({ success: false, status: 'INVALID_COT_CODE', message: 'Cost of Transfer (COT) authorization code is invalid or missing.' });
    }
    if (sender.tax_required && (!taxCode || String(taxCode).trim().toUpperCase() !== String(sender.tax_code || '').trim().toUpperCase())) {
      await conn.rollback();
      return res.status(400).json({ success: false, status: 'INVALID_TAX_CODE', message: 'Federal Tax Clearance code is invalid or missing.' });
    }
    if (sender.imf_required && (!imfCode || String(imfCode).trim().toUpperCase() !== String(sender.imf_code || '').trim().toUpperCase())) {
      await conn.rollback();
      return res.status(400).json({ success: false, status: 'INVALID_IMF_CODE', message: 'IMF cross-border protocol code is invalid or missing.' });
    }

    const senderBal = parseFloat(sender.available_balance);
    if (senderBal < transferAmount) {
      await conn.rollback();
      return res.status(400).json({
        success: false,
        status: 'INSUFFICIENT_FUNDS',
        message: `Insufficient funds. Available: ${sender.currency} ${senderBal.toFixed(2)}, Required: ${sender.currency} ${transferAmount.toFixed(2)}.`
      });
    }

    // Handle cross-currency internal transfers via exchange_rates (no 1:1 arbitrary currency conversion!)
    let recipientCreditAmount = transferAmount;
    if (sender.currency !== recipient.currency) {
      const [rateRows] = await conn.execute(
        `SELECT rate FROM exchange_rates WHERE from_currency = ? AND to_currency = ? LIMIT 1`,
        [sender.currency, recipient.currency]
      );
      if (rateRows.length > 0 && parseFloat(rateRows[0].rate) > 0) {
        recipientCreditAmount = roundMoney(transferAmount * parseFloat(rateRows[0].rate));
      } else {
        const [revRows] = await conn.execute(
          `SELECT rate FROM exchange_rates WHERE from_currency = ? AND to_currency = ? LIMIT 1`,
          [recipient.currency, sender.currency]
        );
        if (revRows.length > 0 && parseFloat(revRows[0].rate) > 0) {
          recipientCreditAmount = roundMoney(transferAmount / parseFloat(revRows[0].rate));
        } else {
          await conn.rollback();
          return res.status(400).json({
            success: false,
            status: 'CURRENCY_MISMATCH',
            message: `Cross-currency internal transfer from ${sender.currency} to ${recipient.currency} is not supported (no exchange rate configured).`
          });
        }
      }
    }

    // Atomically update sender and recipient balances + synchronize both wallets
    const newSenderBal = roundMoney(senderBal - transferAmount);
    const newSenderLedger = roundMoney(parseFloat(sender.ledger_balance) - transferAmount);
    await conn.execute(
      `UPDATE accounts SET available_balance = ?, ledger_balance = ? WHERE id = ?`,
      [newSenderBal, newSenderLedger, senderAccountId]
    );
    await syncPrimaryWallet(conn, senderAccountId);

    const newRecipBal = roundMoney(parseFloat(recipient.available_balance) + recipientCreditAmount);
    const newRecipLedger = roundMoney(parseFloat(recipient.ledger_balance) + recipientCreditAmount);
    await conn.execute(
      `UPDATE accounts SET available_balance = ?, ledger_balance = ? WHERE id = ?`,
      [newRecipBal, newRecipLedger, recipientAccountId]
    );
    await syncPrimaryWallet(conn, recipientAccountId);

    const refDebit = generateRef('TXN-INT-D');
    const refCredit = generateRef('TXN-INT-C');

    const senderFullName = `${sender.first_name} ${sender.last_name}`;
    const recipientFullName = `${recipient.first_name} ${recipient.last_name}`;

    // Sender Debit
    await conn.execute(
      `INSERT INTO transactions (
        id, account_id, reference_number, transaction_type, channel,
        amount, fee, currency, counterparty_name, counterparty_bank,
        counterparty_account, narration, status
      ) VALUES (?, ?, ?, 'DEBIT', 'LOCAL_TRANSFER', ?, 0, ?, ?, 'Obsidian Trust Bancorp Internal', ?, ?, 'COMPLETED')`,
      [uuidv4(), senderAccountId, refDebit, transferAmount, sender.currency, recipientFullName, recipient.account_number, narration || 'Internal Peer-to-Peer Transfer']
    );

    // Recipient Credit
    await conn.execute(
      `INSERT INTO transactions (
        id, account_id, reference_number, transaction_type, channel,
        amount, fee, currency, counterparty_name, counterparty_bank,
        counterparty_account, narration, status
      ) VALUES (?, ?, ?, 'CREDIT', 'LOCAL_TRANSFER', ?, 0, ?, ?, 'Obsidian Trust Bancorp Internal', ?, ?, 'COMPLETED')`,
      [uuidv4(), recipientAccountId, refCredit, recipientCreditAmount, recipient.currency, senderFullName, sender.account_number, narration || `Internal Transfer from ${senderFullName}`]
    );

    await conn.execute(
      `INSERT INTO audit_logs (id, user_id, event_type, ip_address, user_agent, metadata)
       VALUES (?, ?, 'INTERNAL_TRANSFER', ?, ?, ?)`,
      [
        uuidv4(),
        senderUserId,
        req.user.clientIp,
        (req.headers['user-agent'] || 'Browser Client').slice(0, 255),
        JSON.stringify({ refDebit, refCredit, amount: transferAmount, currency: sender.currency, recipientAccount: recipient.account_number })
      ]
    );

    await conn.commit();

    return res.status(200).json({
      success: true,
      status: 'SUCCESS',
      message: `Successfully transferred ${sender.currency} ${transferAmount.toFixed(2)} to ${recipientFullName}.`,
      data: {
        referenceNumber: refDebit,
        amount: transferAmount.toFixed(2),
        creditedAmount: recipientCreditAmount.toFixed(2),
        currency: sender.currency,
        recipient: recipientFullName,
        recipientAccount: recipient.account_number,
        remainingBalance: newSenderBal.toFixed(2),
        postDate: new Date().toISOString()
      }
    });
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('Error in createInternalTransfer:', err);
    return res.status(500).json({
      success: false,
      status: 'TRANSFER_FAILED',
      message: 'Internal transfer failed due to a system error.'
    });
  } finally {
    conn.release();
  }
}

// Standalone PIN verification before proceeding to multi-stage clearance
async function verifyTransferPin(req, res) {
  try {
    const { pin } = req.body || {};
    const userId = req.user.id;

    if (!pin) {
      return res.status(400).json({
        success: false,
        status: 'PIN_REQUIRED',
        message: 'Account Transfer PIN is required.'
      });
    }

    const [users] = await pool.execute(
      `SELECT pin_hash FROM users WHERE id = ? LIMIT 1`,
      [userId]
    );

    if (!users || users.length === 0) {
      return res.status(404).json({
        success: false,
        status: 'USER_NOT_FOUND',
        message: 'User account not found.'
      });
    }

    const isPinValid = await bcrypt.compare(String(pin).trim(), users[0].pin_hash);
    if (!isPinValid) {
      // Return HTTP 400 (not 401) so the client JWT 401 interceptor does not force-logout the user
      return res.status(400).json({
        success: false,
        status: 'INVALID_PIN',
        message: 'Incorrect Transfer PIN. Please verify your transaction PIN and try again.'
      });
    }

    return res.status(200).json({
      success: true,
      status: 'PIN_VERIFIED',
      message: 'Transfer PIN verified successfully.'
    });
  } catch (err) {
    console.error('Error in verifyTransferPin:', err);
    return res.status(500).json({
      success: false,
      status: 'SERVER_ERROR',
      message: 'Failed to verify Transfer PIN.'
    });
  }
}

module.exports = {
  createTransfer,
  createInternalTransfer,
  verifyTransferPin
};
