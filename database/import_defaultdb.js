const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

// Load .env
const envPath = fs.existsSync(path.join(__dirname, '../.env'))
  ? path.join(__dirname, '../.env')
  : path.join(__dirname, '.env');
require('dotenv').config({ path: envPath });

async function importDefaultDb() {
  const host = process.env.DB_HOST || 'localhost';
  const port = parseInt(process.env.DB_PORT, 10) || 3306;
  const user = process.env.DB_USER || 'root';
  const password = process.env.DB_PASSWORD || '';
  const database = process.env.DB_NAME || 'defaultdb';
  const useSsl = process.env.DB_SSL === 'true' || 
    (host && !['localhost', '127.0.0.1', ''].includes(host.trim()));

  console.log('====================================================');
  console.log('🚀 Obsidian Trust Bank - defaultdb Database Importer');
  console.log('====================================================');
  console.log(`📡 Connecting to host: ${host}:${port}`);
  console.log(`👤 User:             ${user}`);
  console.log(`📦 Database:         ${database}`);
  console.log(`🔒 SSL Enabled:      ${useSsl ? 'YES' : 'NO'}`);
  console.log('----------------------------------------------------');

  const connectionConfig = {
    host,
    port,
    user,
    password,
    database,
    multipleStatements: true
  };

  if (useSsl) {
    connectionConfig.ssl = { rejectUnauthorized: false };
  }

  let connection;
  try {
    connection = await mysql.createConnection(connectionConfig);
    console.log('✅ Connected to MySQL successfully!');

    const sqlFilePath = path.join(__dirname, 'defaultdb_import.sql');
    if (!fs.existsSync(sqlFilePath)) {
      throw new Error(`SQL file not found at: ${sqlFilePath}`);
    }

    console.log(`📄 Reading SQL file: defaultdb_import.sql...`);
    let sqlContent = fs.readFileSync(sqlFilePath, 'utf8');
    sqlContent = sqlContent.replace(/CREATE DATABASE IF NOT EXISTS[^;]+;/gi, '');
    sqlContent = sqlContent.replace(/USE `?[^;`]+`?;/gi, '');

    console.log(`⚡ Executing database import into '${database}'...`);
    await connection.query(sqlContent);

    // Verify created tables
    const [tables] = await connection.query('SHOW TABLES');
    const tableList = tables.map(row => Object.values(row)[0]);

    console.log('\n🎉 ====================================================');
    console.log(`✅ IMPORT COMPLETED SUCCESSFULLY! (${tableList.length} tables created)`);
    console.log('====================================================');
    console.log('Tables in defaultdb:');
    tableList.forEach((t, i) => console.log(`  ${(i + 1).toString().padStart(2, ' ')}. ${t}`));
    console.log('----------------------------------------------------');
    console.log('Default Logins:');
    console.log('  👑 Admin User:    admin@otbplcfin.com / AdminPassword123! (PIN: 9999)');
    console.log('  💼 Customer Demo: demo@otbplcfin.com  / Password123!      (PIN: 1234)');
    console.log('  💼 Customer Demo: david.chen@example.com / Password123!   (PIN: 1234)');
    console.log('====================================================\n');

  } catch (err) {
    console.error('\n❌ Import Error:', err.message);
    process.exit(1);
  } finally {
    if (connection) {
      await connection.end();
    }
  }
}

importDefaultDb();
