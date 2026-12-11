const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const pool = require('../config/db');
const { roundMoney, requireUserAccount } = require('../utils/ledger.util');

const VALID_CARD_TYPES = new Set(['DEBIT', 'CREDIT', 'VIRTUAL']);
const VALID_BRANDS = new Set(['VISA', 'MASTERCARD', 'AMEX', 'DISCOVER']);
const VALID_TIERS = new Set(['STANDARD', 'GOLD', 'PLATINUM', 'OBSIDIAN_BLACK']);

// List Cards associated with user's account (CVV masked for PCI hygiene)
async function listCards(req, res) {
  try {
    const userAccount = requireUserAccount(req, res);
    if (!userAccount) return;
    const accountId = userAccount.id;

    const [cards] = await pool.execute(
      `SELECT id, card_number_masked, card_holder_name, expiry_date, card_type, tier, brand, spending_limit, status, created_at
       FROM cards
       WHERE account_id = ?
       ORDER BY created_at DESC`,
      [accountId]
    );

    return res.status(200).json({
      success: true,
      status: 'SUCCESS',
      data: cards.map(c => ({ ...c, cvv: '•••' }))
    });
  } catch (err) {
    console.error('Error in listCards:', err);
    return res.status(500).json({
      success: false,
      status: 'SERVER_ERROR',
      message: 'Failed to retrieve card records.'
    });
  }
}

// Toggle Card Status (ACTIVE <-> FROZEN)
async function toggleCardStatus(req, res) {
  try {
    const userAccount = requireUserAccount(req, res);
    if (!userAccount) return;
    const accountId = userAccount.id;
    const { id } = req.params;
    const { status } = req.body || {};

    const validStatuses = ['ACTIVE', 'INACTIVE', 'FROZEN'];
    if (!status || typeof status !== 'string' || !validStatuses.includes(status.toUpperCase())) {
      return res.status(400).json({
        success: false,
        status: 'INVALID_STATUS',
        message: 'Valid card status is required: ACTIVE, INACTIVE, or FROZEN.'
      });
    }

    const newStatus = status.toUpperCase();

    const [result] = await pool.execute(
      `UPDATE cards SET status = ? WHERE id = ? AND account_id = ?`,
      [newStatus, id, accountId]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({
        success: false,
        status: 'NOT_FOUND',
        message: 'Card record not found.'
      });
    }

    // Audit Log
    await pool.execute(
      `INSERT INTO audit_logs (id, user_id, event_type, ip_address, user_agent, metadata)
       VALUES (?, ?, 'CARD_STATUS_UPDATED', ?, ?, ?)`,
      [
        uuidv4(),
        req.user.id,
        req.user.clientIp,
        (req.headers['user-agent'] || 'Browser Client').slice(0, 255),
        JSON.stringify({ cardId: id, newStatus })
      ]
    );

    return res.status(200).json({
      success: true,
      status: 'SUCCESS',
      message: `Card has been set to ${newStatus}.`,
      data: {
        cardId: id,
        status: newStatus
      }
    });
  } catch (err) {
    console.error('Error in toggleCardStatus:', err);
    return res.status(500).json({
      success: false,
      status: 'SERVER_ERROR',
      message: 'Failed to update card status.'
    });
  }
}

// Request New Virtual or Physical Card with Tiers
async function requestCard(req, res) {
  try {
    const userAccount = requireUserAccount(req, res);
    if (!userAccount) return;
    const accountId = userAccount.id;
    const {
      cardType = 'VIRTUAL',
      brand = 'VISA',
      tier = 'STANDARD',
      spendingLimit = 15000
    } = req.body || {};

    const safeType = String(cardType).trim().toUpperCase();
    const safeBrand = String(brand).trim().toUpperCase();
    const safeTier = String(tier).trim().toUpperCase();
    const safeLimit = roundMoney(parseFloat(spendingLimit));

    if (!VALID_CARD_TYPES.has(safeType)) {
      return res.status(400).json({ success: false, message: 'Invalid card type (DEBIT, CREDIT, VIRTUAL).' });
    }
    if (!VALID_BRANDS.has(safeBrand)) {
      return res.status(400).json({ success: false, message: 'Invalid card brand (VISA, MASTERCARD, AMEX, DISCOVER).' });
    }
    if (!VALID_TIERS.has(safeTier)) {
      return res.status(400).json({ success: false, message: 'Invalid card tier (STANDARD, GOLD, PLATINUM, OBSIDIAN_BLACK).' });
    }
    if (isNaN(safeLimit) || safeLimit < 100 || safeLimit > 250000) {
      return res.status(400).json({ success: false, message: 'Spending limit must be between $100 and $250,000.' });
    }

    const cardId = uuidv4();
    const lastFour = crypto.randomInt(1000, 9999);
    let prefix = '4111';
    if (safeBrand === 'MASTERCARD') prefix = '5425';
    else if (safeBrand === 'AMEX') prefix = '3782';
    else if (safeBrand === 'DISCOVER') prefix = '6011';

    const cardMasked = `${prefix} •••• •••• ${lastFour}`;
    const cvv = String(crypto.randomInt(100, 999));

    const expDate = new Date();
    expDate.setFullYear(expDate.getFullYear() + 4);
    const expStr = `${String(expDate.getMonth() + 1).padStart(2, '0')}/${String(expDate.getFullYear()).slice(-2)}`;

    await pool.execute(
      `INSERT INTO cards (id, account_id, card_number_masked, card_holder_name, expiry_date, cvv, card_type, tier, brand, spending_limit, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`,
      [
        cardId,
        accountId,
        cardMasked,
        req.user.fullName.toUpperCase(),
        expStr,
        cvv,
        safeType,
        safeTier,
        safeBrand,
        safeLimit
      ]
    );

    await pool.execute(
      `INSERT INTO audit_logs (id, user_id, event_type, ip_address, user_agent, metadata)
       VALUES (?, ?, 'CARD_ISSUED', ?, ?, ?)`,
      [
        uuidv4(),
        req.user.id,
        req.user.clientIp,
        (req.headers['user-agent'] || 'Browser Client').slice(0, 255),
        JSON.stringify({ cardId, cardType: safeType, brand: safeBrand, tier: safeTier, spendingLimit: safeLimit })
      ]
    );

    return res.status(201).json({
      success: true,
      status: 'SUCCESS',
      message: `New ${safeTier} ${safeBrand} ${safeType} card issued with instant virtual access.`,
      data: {
        id: cardId,
        cardNumberMasked: cardMasked,
        expiryDate: expStr,
        cvv: '•••',
        cardType: safeType,
        tier: safeTier,
        brand: safeBrand,
        spendingLimit: safeLimit,
        status: 'ACTIVE'
      }
    });
  } catch (err) {
    console.error('Error in requestCard:', err);
    return res.status(500).json({
      success: false,
      status: 'SERVER_ERROR',
      message: 'Failed to issue card.'
    });
  }
}

module.exports = {
  listCards,
  toggleCardStatus,
  requestCard
};
