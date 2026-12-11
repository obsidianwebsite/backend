const { v4: uuidv4 } = require('uuid');
const pool = require('../config/db');
const { generateRef, roundMoney, requireUserAccount } = require('../utils/ledger.util');

// List customer's multi-currency wallets and exchange rates
async function listWallets(req, res) {
  try {
    const userAccount = requireUserAccount(req, res);
    if (!userAccount) return;
    const userId = req.user.id;
    const accountId = userAccount.id;

    // Fetch authoritative primary account currency & available_balance
    const [accRows] = await pool.execute(
      `SELECT currency, available_balance FROM accounts WHERE id = ? LIMIT 1`,
      [accountId]
    );
    const primaryCurrency = accRows[0]?.currency || 'USD';
    const primaryBalance = accRows[0]?.available_balance || '0.0000';

    // Ensure all supported wallets exist atomically (INSERT IGNORE avoids duplicate-key races)
    const supported = Array.from(new Set(['USD', 'EUR', 'GBP', 'NGN', primaryCurrency]));
    for (const curr of supported) {
      const initialBal = curr === primaryCurrency ? primaryBalance : 0.0000;
      await pool.execute(
        `INSERT IGNORE INTO wallets (id, user_id, account_id, currency, balance)
         VALUES (?, ?, ?, ?, ?)`,
        [uuidv4(), userId, accountId, curr, initialBal]
      );
    }

    // Keep primary currency wallet strictly synchronized with primary account available_balance
    await pool.execute(
      `UPDATE wallets SET balance = ? WHERE user_id = ? AND currency = ?`,
      [primaryBalance, userId, primaryCurrency]
    );

    const [updatedWallets] = await pool.execute(
      `SELECT * FROM wallets WHERE user_id = ? ORDER BY currency`,
      [userId]
    );

    const [rates] = await pool.execute(
      `SELECT from_currency, to_currency, rate FROM exchange_rates ORDER BY from_currency, to_currency`
    );

    return res.status(200).json({
      success: true,
      data: {
        primaryCurrency,
        wallets: updatedWallets.map(w => ({
          id: w.id,
          currency: w.currency,
          balance: parseFloat(w.balance).toFixed(2),
          updatedAt: w.updated_at
        })),
        exchangeRates: rates
      }
    });
  } catch (err) {
    console.error('Error in listWallets:', err);
    return res.status(500).json({ success: false, message: 'Failed to fetch wallets.' });
  }
}

// Convert funds between currency wallets with atomic account/wallet synchronization
async function convertCurrency(req, res) {
  const conn = await pool.getConnection();
  try {
    const userAccount = requireUserAccount(req, res);
    if (!userAccount) return;
    const userId = req.user.id;
    const accountId = userAccount.id;
    const { fromCurrency, toCurrency, amount } = req.body || {};

    const fromCurr = typeof fromCurrency === 'string' ? fromCurrency.trim().toUpperCase() : '';
    const toCurr = typeof toCurrency === 'string' ? toCurrency.trim().toUpperCase() : '';
    const convertAmount = roundMoney(parseFloat(amount));

    if (!fromCurr || !toCurr || fromCurr === toCurr || isNaN(convertAmount) || convertAmount <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Invalid currency pair or non-positive conversion amount.'
      });
    }

    await conn.beginTransaction();

    // 1. Lock primary account first (canonical lock order prevents deadlocks & negative balances)
    const [accRows] = await conn.execute(
      `SELECT id, currency, available_balance, ledger_balance, status
       FROM accounts WHERE id = ? FOR UPDATE`,
      [accountId]
    );

    if (!accRows || accRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Primary account not found.' });
    }

    const primaryAccount = accRows[0];
    if (primaryAccount.status !== 'ACTIVE') {
      await conn.rollback();
      return res.status(403).json({ success: false, status: 'ACCOUNT_INACTIVE', message: 'Account is not active for FX conversion.' });
    }

    const primaryCurrency = primaryAccount.currency || 'USD';
    const primaryAvail = parseFloat(primaryAccount.available_balance);

    // Ensure primary currency wallet reflects live account available_balance before checking funds
    await conn.execute(
      `INSERT INTO wallets (id, user_id, account_id, currency, balance)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE balance = VALUES(balance)`,
      [uuidv4(), userId, accountId, primaryCurrency, primaryAvail]
    );

    // 2. Lock source wallet
    const [sourceWallets] = await conn.execute(
      `SELECT * FROM wallets WHERE user_id = ? AND currency = ? FOR UPDATE`,
      [userId, fromCurr]
    );

    if (sourceWallets.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: `Source wallet for ${fromCurr} not found.` });
    }

    const sourceWallet = sourceWallets[0];
    const sourceBalance = fromCurr === primaryCurrency ? primaryAvail : parseFloat(sourceWallet.balance);

    if (sourceBalance < convertAmount) {
      await conn.rollback();
      return res.status(400).json({
        success: false,
        message: `Insufficient ${fromCurr} funds. Available: ${sourceBalance.toFixed(2)}, Requested: ${convertAmount.toFixed(2)}.`
      });
    }

    // 3. Get exchange rate
    const [rateRows] = await conn.execute(
      `SELECT rate FROM exchange_rates WHERE from_currency = ? AND to_currency = ? LIMIT 1`,
      [fromCurr, toCurr]
    );

    let rate = 1.0;
    if (rateRows.length > 0) {
      rate = parseFloat(rateRows[0].rate);
    } else {
      const [revRows] = await conn.execute(
        `SELECT rate FROM exchange_rates WHERE from_currency = ? AND to_currency = ? LIMIT 1`,
        [toCurr, fromCurr]
      );
      if (revRows.length > 0 && parseFloat(revRows[0].rate) > 0) {
        rate = 1 / parseFloat(revRows[0].rate);
      } else {
        await conn.rollback();
        return res.status(400).json({
          success: false,
          message: `Exchange rate for ${fromCurr} -> ${toCurr} is not configured.`
        });
      }
    }

    const targetCredit = roundMoney(convertAmount * rate);

    // 4. Deduct source wallet
    const newSourceBal = roundMoney(sourceBalance - convertAmount);
    await conn.execute(
      `UPDATE wallets SET balance = ? WHERE id = ?`,
      [newSourceBal, sourceWallet.id]
    );

    // 5. Credit destination wallet
    const [destWallets] = await conn.execute(
      `SELECT * FROM wallets WHERE user_id = ? AND currency = ? FOR UPDATE`,
      [userId, toCurr]
    );

    if (destWallets.length === 0) {
      await conn.execute(
        `INSERT INTO wallets (id, user_id, account_id, currency, balance) VALUES (?, ?, ?, ?, ?)`,
        [uuidv4(), userId, accountId, toCurr, targetCredit]
      );
    } else {
      const newDestBal = roundMoney(parseFloat(destWallets[0].balance) + targetCredit);
      await conn.execute(
        `UPDATE wallets SET balance = ? WHERE id = ?`,
        [newDestBal, destWallets[0].id]
      );
    }

    // 6. Synchronize primary account available_balance & ledger_balance against actual primaryCurrency
    if (fromCurr === primaryCurrency) {
      await conn.execute(
        `UPDATE accounts SET available_balance = ?, ledger_balance = ledger_balance - ? WHERE id = ?`,
        [newSourceBal, convertAmount, accountId]
      );
    } else if (toCurr === primaryCurrency) {
      await conn.execute(
        `UPDATE accounts SET available_balance = available_balance + ?, ledger_balance = ledger_balance + ? WHERE id = ?`,
        [targetCredit, targetCredit, accountId]
      );
    }

    // 7. Post Transaction Record (CREDIT if inflow to primary currency, DEBIT otherwise)
    const ref = generateRef('FX');
    const txnType = toCurr === primaryCurrency ? 'CREDIT' : 'DEBIT';
    const txnAmount = toCurr === primaryCurrency ? targetCredit : convertAmount;
    const txnCurrency = toCurr === primaryCurrency ? toCurr : fromCurr;

    await conn.execute(
      `INSERT INTO transactions (
        id, account_id, reference_number, transaction_type, channel,
        amount, fee, currency, counterparty_name, counterparty_bank,
        counterparty_account, narration, status, post_date
      ) VALUES (?, ?, ?, ?, 'WALLET_EXCHANGE', ?, 0.0000, ?, ?, 'Obsidian Trust Bancorp Multi-Currency FX Engine', 'FX-DESK', ?, 'COMPLETED', NOW())`,
      [
        uuidv4(),
        accountId,
        ref,
        txnType,
        txnAmount,
        txnCurrency,
        `Multi-Currency FX (${fromCurr} -> ${toCurr})`,
        `Exchanged ${convertAmount.toFixed(2)} ${fromCurr} to ${targetCredit.toFixed(2)} ${toCurr} @ rate ${rate.toFixed(4)}`
      ]
    );

    await conn.commit();

    return res.status(200).json({
      success: true,
      message: `Successfully exchanged ${convertAmount.toFixed(2)} ${fromCurr} to ${targetCredit.toFixed(2)} ${toCurr}!`,
      data: {
        referenceNumber: ref,
        fromCurrency: fromCurr,
        toCurrency: toCurr,
        exchangedAmount: convertAmount.toFixed(2),
        creditedAmount: targetCredit.toFixed(2),
        rate: rate.toFixed(6)
      }
    });
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('Error in convertCurrency:', err);
    return res.status(500).json({ success: false, message: 'Failed to execute currency conversion.' });
  } finally {
    conn.release();
  }
}

module.exports = {
  listWallets,
  convertCurrency
};
