const crypto = require('crypto');
const PDFDocument = require('pdfkit');
const pool = require('../config/db');
const { requireUserAccount } = require('../utils/ledger.util');
const { getJwtSecret } = require('../middleware/auth.middleware');

const CURRENCY_SYMBOLS = { USD: '$', EUR: '€', GBP: '£', NGN: '₦', CNY: '¥' };

async function downloadStatementPdf(req, res) {
  try {
    const userAccount = requireUserAccount(req, res);
    if (!userAccount) return;
    const accountId = userAccount.id;
    const user = req.user;
    const { from, to, type, channel, search } = req.query || {};

    // Fetch refreshed account details & system branding
    const [accRows] = await pool.execute(`SELECT * FROM accounts WHERE id = ? LIMIT 1`, [accountId]);
    const account = accRows[0] || userAccount;
    const sym = CURRENCY_SYMBOLS[account.currency] || `${account.currency} `;

    let siteName = 'Obsidian Trust Bancorp Plc';
    let siteAddress = '12 Bridlesmith Walk, Nottingham, NG1 2HB, United Kingdom';
    let contactEmail = 'support@obsidiantrustbancorp.com';
    let phoneNumber = '+44 20 7946 0912';
    try {
      const [settingsRows] = await pool.execute(`SELECT site_name, address, contact_email, phone_number FROM system_settings WHERE id = 'main_settings' LIMIT 1`);
      if (settingsRows[0]) {
        siteName = settingsRows[0].site_name || siteName;
        siteAddress = settingsRows[0].address || siteAddress;
        contactEmail = settingsRows[0].contact_email || contactEmail;
        phoneNumber = settingsRows[0].phone_number || phoneNumber;
      }
    } catch {}

    // Build shared filter WHERE clause so rows AND totals reconcile accurately
    let whereSql = ` WHERE account_id = ?`;
    const params = [accountId];
    if (from) { whereSql += ` AND post_date >= ?`; params.push(`${String(from).trim()} 00:00:00`); }
    if (to) { whereSql += ` AND post_date <= ?`; params.push(`${String(to).trim()} 23:59:59`); }
    if (type && type !== 'ALL') { whereSql += ` AND transaction_type = ?`; params.push(String(type).toUpperCase()); }
    if (channel && channel !== 'ALL') { whereSql += ` AND channel = ?`; params.push(String(channel).toUpperCase()); }
    if (search && typeof search === 'string' && search.trim()) {
      whereSql += ` AND (reference_number LIKE ? OR counterparty_name LIKE ? OR narration LIKE ?)`;
      const s = `%${search.trim()}%`;
      params.push(s, s, s);
    }

    const [transactions] = await pool.execute(
      `SELECT * FROM transactions ${whereSql} ORDER BY post_date DESC LIMIT 200`,
      params
    );

    // Compute totals over the exact rows printed in the statement so table reconciles 100%
    let totalInflow = 0;
    let totalOutflow = 0;
    for (const tx of transactions) {
      const amt = parseFloat(tx.amount || 0);
      if (tx.transaction_type === 'CREDIT') totalInflow += amt;
      else totalOutflow += amt;
    }

    const doc = new PDFDocument({ margin: 40, size: 'A4' });

    const safeAccNum = String(account.account_number || 'ACCOUNT').replace(/[^A-Za-z0-9_-]/g, '');
    const filename = `OTB_Bank_Statement_${safeAccNum}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

    doc.pipe(res);

    // --- 1. HEADER BANNER ---
    doc.rect(40, 40, 515, 60).fill('#003432');

    doc.fillColor('#0BB4D2')
       .fontSize(16)
       .font('Helvetica-Bold')
       .text(siteName.toUpperCase(), 55, 52, { width: 280 });

    doc.fillColor('#ffffff')
       .fontSize(8.5)
       .font('Helvetica')
       .text('Institutional Treasury & Commercial Banking Services', 55, 74)
       .text(siteAddress.slice(0, 72), 55, 86);

    doc.fillColor('#28a745')
       .fontSize(10)
       .font('Helvetica-Bold')
       .text('DIGITALLY CERTIFIED STATEMENT', 320, 52, { align: 'right', width: 220 });

    doc.fillColor('#cbd5e1')
       .fontSize(8)
       .font('Helvetica')
       .text(`Generated: ${new Date().toUTCString()}`, 320, 68, { align: 'right', width: 220 });

    doc.moveDown(4.5);

    // --- 2. CUSTOMER & ACCOUNT SUMMARY GRID ---
    const startY = 115;

    doc.rect(40, startY, 250, 85).fillAndStroke('#f8fafc', '#cbd5e1');
    doc.fillColor('#0f172a').fontSize(9).font('Helvetica-Bold').text('ACCOUNT HOLDER DETAILS', 50, startY + 10);
    doc.fillColor('#334155').fontSize(8).font('Helvetica')
       .text(`Name: ${user.fullName}`, 50, startY + 25)
       .text(`Email: ${user.email}`, 50, startY + 38)
       .text(`Phone: ${user.phone || phoneNumber}`, 50, startY + 51)
       .text(`Country: ${user.country || 'United Kingdom'}`, 50, startY + 64);

    doc.rect(305, startY, 250, 85).fillAndStroke('#f0f9ff', '#0284c7');
    doc.fillColor('#0369a1').fontSize(9).font('Helvetica-Bold').text('PORTFOLIO BALANCES', 315, startY + 10);
    doc.fillColor('#0f172a').fontSize(8).font('Helvetica')
       .text(`Account Number: ${account.account_number}`, 315, startY + 25)
       .text(`Account Type: ${account.account_type}`, 315, startY + 38)
       .text(`Available Balance: ${sym}${parseFloat(account.available_balance).toLocaleString('en-US', { minimumFractionDigits: 2 })} ${account.currency}`, 315, startY + 51)
       .text(`Ledger Balance: ${sym}${parseFloat(account.ledger_balance).toLocaleString('en-US', { minimumFractionDigits: 2 })} ${account.currency}`, 315, startY + 64);

    const flowY = startY + 95;
    doc.rect(40, flowY, 515, 25).fillAndStroke('#f1f5f9', '#94a3b8');
    doc.fillColor('#15803d').fontSize(8).font('Helvetica-Bold')
       .text(`Statement Credits: +${sym}${totalInflow.toLocaleString('en-US', { minimumFractionDigits: 2 })}`, 50, flowY + 8);
    doc.fillColor('#b91c1c').fontSize(8).font('Helvetica-Bold')
       .text(`Statement Debits: -${sym}${totalOutflow.toLocaleString('en-US', { minimumFractionDigits: 2 })}`, 220, flowY + 8);
    doc.fillColor('#475569').fontSize(8).font('Helvetica')
       .text(`Statement Postings: ${transactions.length} items`, 410, flowY + 8);

    // --- 3. TRANSACTION LEDGER TABLE ---
    const tableTop = flowY + 35;
    doc.rect(40, tableTop, 515, 20).fill('#1b2a47');
    doc.fillColor('#ffffff').fontSize(8).font('Helvetica-Bold')
       .text('DATE', 45, tableTop + 6)
       .text('REFERENCE', 105, tableTop + 6)
       .text('COUNTERPARTY / NARRATION', 190, tableTop + 6)
       .text('CHANNEL', 370, tableTop + 6)
       .text('AMOUNT', 440, tableTop + 6, { align: 'right', width: 65 })
       .text('STATUS', 510, tableTop + 6);

    let currentY = tableTop + 20;

    transactions.forEach((tx, index) => {
      if (currentY > 730) {
        doc.addPage();
        currentY = 40;
      }

      const isEven = index % 2 === 0;
      doc.rect(40, currentY, 515, 22).fill(isEven ? '#ffffff' : '#f8fafc');

      const dateStr = new Date(tx.post_date).toLocaleDateString('en-GB');
      const isCredit = tx.transaction_type === 'CREDIT';
      const txSym = CURRENCY_SYMBOLS[tx.currency] || sym;
      const amountStr = `${isCredit ? '+' : '-'}${txSym}${parseFloat(tx.amount).toFixed(2)}`;

      doc.fillColor('#475569').fontSize(7.5).font('Helvetica').text(dateStr, 45, currentY + 6);
      doc.fillColor('#0f172a').font('Helvetica-Bold').text(String(tx.reference_number || '').slice(0, 16), 105, currentY + 6);

      const desc = `${tx.counterparty_name || 'Bank Clearing'} - ${tx.narration || ''}`.slice(0, 36);
      doc.fillColor('#334155').font('Helvetica').text(desc, 190, currentY + 6);

      doc.fillColor('#64748b').text(String(tx.channel || '').replace(/_/g, ' '), 370, currentY + 6);

      doc.fillColor(isCredit ? '#16a34a' : '#dc2626')
         .font('Helvetica-Bold')
         .text(amountStr, 440, currentY + 6, { align: 'right', width: 65 });

      doc.fillColor('#0284c7').font('Helvetica').text(tx.status, 510, currentY + 6);

      currentY += 22;
    });

    // --- 4. OFFICIAL COMPLIANCE & VERIFICATION FOOTER ---
    const footerY = 760;
    const verificationMac = crypto
      .createHmac('sha256', getJwtSecret())
      .update(`${account.account_number}:${user.id}:${transactions.length}:${totalInflow.toFixed(2)}:${totalOutflow.toFixed(2)}`)
      .digest('hex')
      .slice(0, 24)
      .toUpperCase();

    doc.rect(40, footerY, 515, 45).fillAndStroke('#f8fafc', '#cbd5e1');
    doc.fillColor('#0f172a').fontSize(7.5).font('Helvetica-Bold')
       .text('OFFICIAL VERIFICATION NOTICE & REGULATORY COMPLIANCE', 48, footerY + 6);
    doc.fillColor('#64748b').fontSize(6.5).font('Helvetica')
       .text(`This document constitutes a certified account ledger statement generated by ${siteName} Core Banking Engine.`, 48, footerY + 18)
       .text(`For queries regarding transaction references or audit verification, contact ${contactEmail} or telephone ${phoneNumber}.`, 48, footerY + 28)
       .text(`HMAC Verification Digest: ${verificationMac} | Auth Code: OTB-VERIFIED-${new Date().getFullYear()}`, 48, footerY + 36);

    doc.end();
  } catch (err) {
    console.error('Error generating statement PDF:', err);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: 'Failed to generate statement PDF.' });
    }
  }
}

module.exports = {
  downloadStatementPdf
};
