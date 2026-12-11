const { v4: uuidv4 } = require('uuid');
const pool = require('../config/db');
const { generateRef, roundMoney, requireUserAccount } = require('../utils/ledger.util');

const VALID_METHODS = new Set(['BANK_TRANSFER', 'CHECK_DEPOSIT', 'WIRE_DEPOSIT']);
const VALID_CURRENCIES = new Set(['USD', 'EUR', 'GBP', 'NGN', 'CNY']);

// Customer submits a deposit simulation (held in PENDING_APPROVAL)
async function createDeposit(req, res) {
  try {
    if (req.user.status === 'INACTIVE' || req.user.account?.status === 'DORMANT' || req.user.account?.status === 'FROZEN' || req.user.account?.status === 'CLOSED') {
      return res.status(403).json({
        success: false,
        status: 'ACCOUNT_INACTIVE',
        message: 'This account is currently inactive. Deposits are disabled. Kindly contact customer support.'
      });
    }

    const userAccount = requireUserAccount(req, res);
    if (!userAccount) return;
    const accountId = userAccount.id;

    const {
      amount,
      currency,
      method,
      payerName,
      payerBank,
      checkNumber,
      proofNote
    } = req.body || {};

    const depositAmount = roundMoney(parseFloat(amount));
    if (isNaN(depositAmount) || depositAmount <= 0) {
      return res.status(400).json({ success: false, message: 'Deposit amount must be a positive number.' });
    }

    const safeMethod = method ? String(method).trim().toUpperCase() : 'BANK_TRANSFER';
    if (!VALID_METHODS.has(safeMethod)) {
      return res.status(400).json({
        success: false,
        message: 'Deposit method must be BANK_TRANSFER, CHECK_DEPOSIT, or WIRE_DEPOSIT.'
      });
    }

    const safeCurrency = currency
      ? String(currency).trim().toUpperCase()
      : (userAccount.currency || 'USD');
    if (!VALID_CURRENCIES.has(safeCurrency)) {
      return res.status(400).json({
        success: false,
        message: 'Unsupported currency specified for deposit.'
      });
    }

    const refNumber = generateRef('DEP');

    await pool.execute(
      `INSERT INTO deposits (
        id, account_id, amount, currency, method, reference_number,
        payer_name, payer_bank, check_number, proof_note, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_APPROVAL')`,
      [
        uuidv4(),
        accountId,
        depositAmount,
        safeCurrency,
        safeMethod,
        refNumber,
        typeof payerName === 'string' && payerName.trim() ? payerName.trim() : 'Self Inward Wire',
        typeof payerBank === 'string' && payerBank.trim() ? payerBank.trim() : 'External Financial Institution',
        typeof checkNumber === 'string' && checkNumber.trim() ? checkNumber.trim() : null,
        typeof proofNote === 'string' && proofNote.trim() ? proofNote.trim() : null
      ]
    );

    return res.status(201).json({
      success: true,
      status: 'PENDING_APPROVAL',
      message: 'Deposit simulation submitted successfully. It has been routed to the Master Admin queue for compliance verification and ledger settlement.',
      data: {
        referenceNumber: refNumber,
        amount: depositAmount.toFixed(2),
        currency: safeCurrency,
        method: safeMethod,
        status: 'PENDING_APPROVAL'
      }
    });
  } catch (err) {
    console.error('Error in createDeposit:', err);
    return res.status(500).json({ success: false, message: 'Failed to submit deposit simulation.' });
  }
}

// Customer retrieves their deposit requests
async function listUserDeposits(req, res) {
  try {
    const userAccount = requireUserAccount(req, res);
    if (!userAccount) return;
    const accountId = userAccount.id;
    const [rows] = await pool.execute(
      `SELECT * FROM deposits WHERE account_id = ? ORDER BY created_at DESC`,
      [accountId]
    );
    return res.status(200).json({ success: true, data: rows });
  } catch (err) {
    console.error('Error in listUserDeposits:', err);
    return res.status(500).json({ success: false, message: 'Failed to fetch deposits.' });
  }
}

module.exports = {
  createDeposit,
  listUserDeposits
};
