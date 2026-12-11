const mysql = require('mysql2/promise');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });

const isRemoteHost = process.env.DB_SSL === 'true' ||
  (process.env.DB_HOST && !['localhost', '127.0.0.1', ''].includes(process.env.DB_HOST.trim()));

const poolConfig = process.env.DATABASE_URL
  ? {
      uri: process.env.DATABASE_URL,
      waitForConnections: true,
      connectionLimit: 15,
      queueLimit: 0,
      decimalNumbers: false
    }
  : {
      host: process.env.DB_HOST || 'localhost',
      port: parseInt(process.env.DB_PORT, 10) || 3306,
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD !== undefined ? process.env.DB_PASSWORD : '',
      database: process.env.DB_NAME || 'obsidian_trust_bank_db',
      waitForConnections: true,
      connectionLimit: 15,
      queueLimit: 0,
      decimalNumbers: false // Ensure decimals are returned as strings to maintain precision
    };

// Enable SSL for remote cloud databases like Aiven or Railway
if (isRemoteHost || process.env.DB_SSL === 'true') {
  poolConfig.ssl = {
    rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED === 'true'
  };
}

const pool = mysql.createPool(poolConfig);

// Self-test connection pool
pool.getConnection()
  .then((conn) => {
    console.log('✅ [Database] MySQL Connection Pool initialized successfully (Database: ' + (process.env.DB_NAME || 'obsidian_trust_bank_db') + ')');
    conn.release();
  })
  .catch((err) => {
    console.error('❌ [Database Connection Error]:', err.message);
  });

module.exports = pool;
