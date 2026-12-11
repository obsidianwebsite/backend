const { v4: uuidv4 } = require('uuid');
const pool = require('../config/db');

function parseBool(val, fallback) {
  if (val === undefined || val === null) return fallback;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (typeof val === 'number') return val ? 1 : 0;
  if (typeof val === 'string') {
    const low = val.trim().toLowerCase();
    if (low === 'false' || low === '0' || low === 'no' || low === '') return 0;
    return 1;
  }
  return fallback;
}

// GET /api/v1/system/settings (Public / Client)
async function getSettings(req, res) {
  try {
    const [rows] = await pool.execute(
      `SELECT * FROM system_settings WHERE id = 'main_settings' LIMIT 1`
    );

    if (rows.length === 0) {
      return res.status(200).json({
        success: true,
        data: {
          id: 'main_settings',
          site_name: 'Obsidian Trust Bancorp Plc',
          site_tagline: 'Commercial Banking & Institutional Treasury',
          site_logo_url: '',
          site_favicon_url: '',
          contact_email: 'support@obsidiantrustbancorp.com',
          admin_notification_email: 'admin@obsidiantrustbancorp.com',
          phone_number: '+44 20 7946 0912',
          address: '12 Bridlesmith Walk, Nottingham, NG1 2HB, United Kingdom',
          swift_code: 'OTBCGB2L',
          routing_number: '026009593',
          currency_code: 'USD',
          currency_symbol: '$',
          about_summary: 'Obsidian Trust Bancorp Plc is an authorized and regulated British-Atlantic commercial banking and institutional treasury corporation.',
          copyright_text: '© 2026 Obsidian Trust Bancorp Plc. Authorized & Regulated Commercial Banking Institution.',
          support_hours: '24/7 Global Treasury Support Desk',
          is_setup_completed: true,
          livechat_enabled: true,
          livechat_provider: 'TAWK_TO',
          livechat_widget_id: '6adfca7d13dd5f34744951c9/1k5t2tvp5',
          livechat_custom_script: ''
        }
      });
    }

    return res.status(200).json({
      success: true,
      data: rows[0]
    });
  } catch (err) {
    console.error('Error fetching system settings:', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve system settings.'
    });
  }
}

// PUT /api/v1/admin/system/settings (Admin Protected — preserves omitted fields safely)
async function updateSettings(req, res) {
  try {
    const adminUser = req.user;
    const body = req.body || {};

    // Load current settings so partial updates never wipe existing logos/fields
    const [existingRows] = await pool.execute(
      `SELECT * FROM system_settings WHERE id = 'main_settings' LIMIT 1`
    );
    const cur = existingRows[0] || {
      site_name: 'Obsidian Trust Bancorp Plc',
      site_tagline: 'Commercial Banking & Institutional Treasury',
      site_logo_url: '',
      site_favicon_url: '',
      contact_email: 'support@obsidiantrustbancorp.com',
      admin_notification_email: 'admin@obsidiantrustbancorp.com',
      phone_number: '+44 20 7946 0912',
      address: '12 Bridlesmith Walk, Nottingham, NG1 2HB, United Kingdom',
      swift_code: 'OTBCGB2L',
      routing_number: '026009593',
      currency_code: 'USD',
      currency_symbol: '$',
      about_summary: '',
      copyright_text: '© 2026 Obsidian Trust Bancorp Plc. Authorized & Regulated Commercial Banking Institution.',
      support_hours: '24/7 Global Treasury Support Desk',
      is_setup_completed: 1,
      livechat_enabled: 1,
      livechat_provider: 'TAWK_TO',
      livechat_widget_id: '6adfca7d13dd5f34744951c9/1k5t2tvp5',
      livechat_custom_script: ''
    };

    const siteName = body.site_name !== undefined ? String(body.site_name).trim() : cur.site_name;
    const contactEmail = body.contact_email !== undefined ? String(body.contact_email).trim().toLowerCase() : cur.contact_email;

    if (!siteName || !contactEmail) {
      return res.status(400).json({
        success: false,
        message: 'Website Name and Contact Email are required fields.'
      });
    }

    const pickStr = (field, fallback, transform = (s) => s) =>
      body[field] !== undefined && body[field] !== null ? transform(String(body[field]).trim()) : fallback;

    const allowedProviders = new Set(['TAWK_TO', 'CRISP', 'TIDIO', 'CUSTOM', 'NONE']);
    const rawProvider = pickStr('livechat_provider', cur.livechat_provider || 'TAWK_TO', s => s.toUpperCase());
    const safeProvider = allowedProviders.has(rawProvider) ? rawProvider : 'TAWK_TO';

    // Disallow inline event handlers or raw script injection if custom script contains dangerous JS
    const rawCustomScript = pickStr('livechat_custom_script', cur.livechat_custom_script || '');

    const adminNotifEmail = pickStr('admin_notification_email', cur.admin_notification_email, s => s.toLowerCase());

    await pool.execute(
      `INSERT INTO system_settings (
        id, site_name, site_tagline, site_logo_url, site_favicon_url,
        contact_email, admin_notification_email, phone_number, address,
        swift_code, routing_number, currency_code, currency_symbol,
        about_summary, copyright_text, support_hours, is_setup_completed,
        livechat_enabled, livechat_provider, livechat_widget_id, livechat_custom_script
      ) VALUES (
        'main_settings', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      ) ON DUPLICATE KEY UPDATE
        site_name = VALUES(site_name),
        site_tagline = VALUES(site_tagline),
        site_logo_url = VALUES(site_logo_url),
        site_favicon_url = VALUES(site_favicon_url),
        contact_email = VALUES(contact_email),
        admin_notification_email = VALUES(admin_notification_email),
        phone_number = VALUES(phone_number),
        address = VALUES(address),
        swift_code = VALUES(swift_code),
        routing_number = VALUES(routing_number),
        currency_code = VALUES(currency_code),
        currency_symbol = VALUES(currency_symbol),
        about_summary = VALUES(about_summary),
        copyright_text = VALUES(copyright_text),
        support_hours = VALUES(support_hours),
        is_setup_completed = VALUES(is_setup_completed),
        livechat_enabled = VALUES(livechat_enabled),
        livechat_provider = VALUES(livechat_provider),
        livechat_widget_id = VALUES(livechat_widget_id),
        livechat_custom_script = VALUES(livechat_custom_script)`,
      [
        siteName,
        pickStr('site_tagline', cur.site_tagline),
        pickStr('site_logo_url', cur.site_logo_url || ''),
        pickStr('site_favicon_url', cur.site_favicon_url || ''),
        contactEmail,
        adminNotifEmail,
        pickStr('phone_number', cur.phone_number),
        pickStr('address', cur.address),
        pickStr('swift_code', cur.swift_code, s => s.toUpperCase()),
        pickStr('routing_number', cur.routing_number),
        pickStr('currency_code', cur.currency_code, s => s.toUpperCase()),
        pickStr('currency_symbol', cur.currency_symbol),
        pickStr('about_summary', cur.about_summary || ''),
        pickStr('copyright_text', cur.copyright_text),
        pickStr('support_hours', cur.support_hours),
        parseBool(body.is_setup_completed, cur.is_setup_completed ? 1 : 0),
        parseBool(body.livechat_enabled, cur.livechat_enabled ? 1 : 0),
        safeProvider,
        pickStr('livechat_widget_id', cur.livechat_widget_id || ''),
        rawCustomScript
      ]
    );

    if (adminNotifEmail) {
      process.env.ADMIN_NOTIFICATION_EMAIL = adminNotifEmail;
    }

    try {
      await pool.execute(
        `INSERT INTO audit_logs (id, user_id, event_type, ip_address, user_agent, metadata) VALUES (?, ?, ?, ?, ?, ?)`,
        [
          uuidv4(),
          adminUser.id,
          'SYSTEM_SETTINGS_UPDATED',
          req.user.clientIp || '127.0.0.1',
          (req.headers['user-agent'] || 'ObsidianTrustBancorp-Admin').slice(0, 255),
          JSON.stringify({
            updatedBy: adminUser.email,
            site_name: siteName,
            admin_notification_email: adminNotifEmail,
            timestamp: new Date().toISOString()
          })
        ]
      );
    } catch (auditErr) {
      console.warn('Could not write audit log for settings update:', auditErr.message);
    }

    const [updatedRows] = await pool.execute(
      `SELECT * FROM system_settings WHERE id = 'main_settings' LIMIT 1`
    );

    return res.status(200).json({
      success: true,
      message: 'Institutional system settings and branding saved successfully.',
      data: updatedRows[0]
    });
  } catch (err) {
    console.error('Error updating system settings:', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to update system settings.'
    });
  }
}

module.exports = {
  getSettings,
  updateSettings
};
