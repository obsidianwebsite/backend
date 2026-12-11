const { v4: uuidv4 } = require('uuid');
const pool = require('../config/db');
const { generateRef, roundMoney, syncPrimaryWallet, requireUserAccount } = require('../utils/ledger.util');

const VALID_SIGNAL_TYPES = new Set(['FOREX', 'INDICES', 'COMMODITY']);
const VALID_DIRECTIONS = new Set(['BUY', 'SELL']);

// List live trading signals
async function listSignals(req, res) {
  try {
    const [signals] = await pool.execute(`SELECT * FROM trading_signals ORDER BY created_at DESC`);
    return res.status(200).json({ success: true, data: signals });
  } catch (err) {
    console.error('Error in listSignals:', err);
    return res.status(500).json({ success: false, message: 'Failed to list signals.' });
  }
}

// List MT4 copy trading masters
async function listMasters(req, res) {
  try {
    const [masters] = await pool.execute(`SELECT * FROM copy_trading_masters ORDER BY win_rate DESC`);
    return res.status(200).json({ success: true, data: masters });
  } catch (err) {
    console.error('Error in listMasters:', err);
    return res.status(500).json({ success: false, message: 'Failed to list master traders.' });
  }
}

// User: Subscribe / copy a master trader with atomic balance check & deduction
async function subscribeMaster(req, res) {
  const userAccount = requireUserAccount(req, res);
  if (!userAccount) return;

  const conn = await pool.getConnection();
  try {
    const userId = req.user.id;
    const accountId = userAccount.id;
    const { masterId, allocatedAmount } = req.body || {};

    if (!masterId || !allocatedAmount) {
      return res.status(400).json({ success: false, message: 'Master trader ID and allocated amount are required.' });
    }

    const amount = roundMoney(parseFloat(allocatedAmount));
    if (isNaN(amount) || amount <= 0) {
      return res.status(400).json({ success: false, message: 'Allocated amount must be a positive number.' });
    }

    await conn.beginTransaction();

    // 1. Verify master trader exists
    const [masters] = await conn.execute(
      `SELECT id, trader_name, strategy_name FROM copy_trading_masters WHERE id = ? LIMIT 1`,
      [masterId]
    );
    if (!masters || masters.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Master trader not found.' });
    }
    const master = masters[0];

    // 2. Lock user's primary account
    const [accRows] = await conn.execute(
      `SELECT available_balance, ledger_balance, currency, status FROM accounts WHERE id = ? FOR UPDATE`,
      [accountId]
    );
    if (!accRows || accRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Account not found.' });
    }
    if (accRows[0].status !== 'ACTIVE') {
      await conn.rollback();
      return res.status(403).json({ success: false, status: 'ACCOUNT_INACTIVE', message: 'Account is not active for copy trading.' });
    }

    // 3. Check if subscription already exists to compute delta & avoid inflating copiers_count
    const [existingSubs] = await conn.execute(
      `SELECT id, allocated_amount, status FROM user_copy_subscriptions WHERE user_id = ? AND master_id = ? FOR UPDATE`,
      [userId, masterId]
    );

    const existingSub = existingSubs[0] || null;
    const previousAllocated = existingSub && existingSub.status === 'ACTIVE'
      ? roundMoney(parseFloat(existingSub.allocated_amount))
      : 0;
    const delta = roundMoney(amount - previousAllocated); // positive = additional debit, negative = refund

    const currentAvail = parseFloat(accRows[0].available_balance);
    if (delta > 0 && currentAvail < delta) {
      await conn.rollback();
      return res.status(400).json({
        success: false,
        message: `Insufficient funds. Available: $${currentAvail.toFixed(2)}, Additional Allocation Needed: $${delta.toFixed(2)}.`
      });
    }

    // 4. Adjust account balance & sync primary wallet
    const newAvail = roundMoney(currentAvail - delta);
    const newLedger = roundMoney(parseFloat(accRows[0].ledger_balance) - delta);
    if (delta !== 0) {
      await conn.execute(
        `UPDATE accounts SET available_balance = ?, ledger_balance = ? WHERE id = ?`,
        [newAvail, newLedger, accountId]
      );
      await syncPrimaryWallet(conn, accountId);

      await conn.execute(
        `INSERT INTO transactions (
          id, account_id, reference_number, transaction_type, channel,
          amount, fee, currency, counterparty_name, counterparty_bank,
          counterparty_account, narration, status
        ) VALUES (?, ?, ?, ?, 'WALLET_EXCHANGE', ?, 0, ?, ?, 'Obsidian MT4 Copy Desk', 'OTB-COPY-DESK', ?, 'COMPLETED')`,
        [
          uuidv4(),
          accountId,
          generateRef('TXN-CPY'),
          delta > 0 ? 'DEBIT' : 'CREDIT',
          Math.abs(delta),
          accRows[0].currency,
          `MT4 Copy: ${master.trader_name}`,
          `${delta > 0 ? 'Allocated' : 'Rebalanced'} $${Math.abs(delta).toFixed(2)} for ${master.strategy_name}`
        ]
      );
    }

    let subId;
    if (existingSub) {
      subId = existingSub.id;
      await conn.execute(
        `UPDATE user_copy_subscriptions SET allocated_amount = ?, status = 'ACTIVE' WHERE id = ?`,
        [amount, subId]
      );
    } else {
      subId = uuidv4();
      await conn.execute(
        `INSERT INTO user_copy_subscriptions (id, user_id, master_id, allocated_amount, status)
         VALUES (?, ?, ?, ?, 'ACTIVE')`,
        [subId, userId, masterId, amount]
      );
      // Only increment copiers_count on brand-new subscriptions
      await conn.execute(`UPDATE copy_trading_masters SET copiers_count = copiers_count + 1 WHERE id = ?`, [masterId]);
    }

    await conn.commit();

    return res.status(200).json({
      success: true,
      message: `Successfully allocated $${amount.toFixed(2)} to mirror ${master.trader_name}'s MT4 strategy.`,
      data: {
        subscriptionId: subId,
        allocatedAmount: amount.toFixed(2),
        remainingBalance: newAvail.toFixed(2),
        status: 'ACTIVE'
      }
    });
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('Error in subscribeMaster:', err);
    return res.status(500).json({ success: false, message: 'Failed to copy trader.' });
  } finally {
    conn.release();
  }
}

// User: List active subscriptions
async function listUserSubscriptions(req, res) {
  try {
    const userId = req.user.id;
    const [rows] = await pool.execute(
      `SELECT s.*, m.trader_name, m.strategy_name, m.win_rate, m.monthly_return, m.profit_share_percent, m.avatar_url
       FROM user_copy_subscriptions s
       JOIN copy_trading_masters m ON m.id = s.master_id
       WHERE s.user_id = ?`,
      [userId]
    );
    return res.status(200).json({ success: true, data: rows });
  } catch (err) {
    console.error('Error in listUserSubscriptions:', err);
    return res.status(500).json({ success: false, message: 'Failed to list subscriptions.' });
  }
}

// Admin: Publish new trading signal
async function publishSignal(req, res) {
  try {
    const { instrument, type, direction, entryPrice, stopLoss, takeProfit, timeframe } = req.body || {};
    if (!instrument || !direction || entryPrice === undefined || stopLoss === undefined || takeProfit === undefined) {
      return res.status(400).json({ success: false, message: 'All signal parameters are required.' });
    }

    const safeType = String(type || 'FOREX').trim().toUpperCase();
    const safeDir = String(direction).trim().toUpperCase();
    if (!VALID_SIGNAL_TYPES.has(safeType) || !VALID_DIRECTIONS.has(safeDir)) {
      return res.status(400).json({ success: false, message: 'Invalid signal type or direction.' });
    }

    const entry = parseFloat(entryPrice);
    const sl = parseFloat(stopLoss);
    const tp = parseFloat(takeProfit);
    if (isNaN(entry) || entry <= 0 || isNaN(sl) || sl <= 0 || isNaN(tp) || tp <= 0) {
      return res.status(400).json({ success: false, message: 'Entry, stop loss, and take profit must be valid positive numbers.' });
    }

    const signalId = uuidv4();
    await pool.execute(
      `INSERT INTO trading_signals (id, instrument, type, direction, entry_price, stop_loss, take_profit, timeframe, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`,
      [
        signalId,
        String(instrument).trim().toUpperCase(),
        safeType,
        safeDir,
        entry,
        sl,
        tp,
        typeof timeframe === 'string' && timeframe.trim() ? timeframe.trim().slice(0, 10) : '1H'
      ]
    );

    return res.status(201).json({
      success: true,
      message: 'Signal successfully broadcast to all active platform copiers.',
      data: { id: signalId }
    });
  } catch (err) {
    console.error('Error in publishSignal:', err);
    return res.status(500).json({ success: false, message: 'Failed to publish signal.' });
  }
}

// Admin: Delete signal
async function deleteSignal(req, res) {
  try {
    const { id } = req.params;
    const [result] = await pool.execute(`DELETE FROM trading_signals WHERE id = ?`, [id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ success: false, message: 'Signal not found.' });
    }
    return res.status(200).json({ success: true, message: 'Signal deleted.' });
  } catch (err) {
    console.error('Error in deleteSignal:', err);
    return res.status(500).json({ success: false, message: 'Failed to delete signal.' });
  }
}

module.exports = {
  listSignals,
  listMasters,
  subscribeMaster,
  listUserSubscriptions,
  publishSignal,
  deleteSignal
};
