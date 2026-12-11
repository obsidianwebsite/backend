const app = require('./app');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const pool = require('./config/db');
const { initSystemSettingsTable } = require('./config/migrate-settings');
const { initSupportTables } = require('./config/migrate-support');

const PORT = parseInt(process.env.PORT, 10) || 5000;
let server;

async function startServer() {
  try {
    await initSystemSettingsTable();
    await initSupportTables();
  } catch (err) {
    console.error('⚠️ Startup schema initialization warning:', err.message);
  }

  server = app.listen(PORT, () => {
    console.log('================================================================');
    console.log(`🏦  Obsidian Trust Bank (OTB PLC) Core API Server Started`);
    console.log(`📡  Listening on: http://localhost:${PORT}`);
    console.log(`🛡️   Environment:  ${process.env.NODE_ENV || 'development'}`);
    console.log(`🔗  Healthcheck:  http://localhost:${PORT}/health`);
    console.log(`🎯  API V1 Base:  http://localhost:${PORT}/api/v1`);
    console.log('================================================================');
  });
}

function shutdown(signal) {
  console.log(`🛑 [${signal}] Shutting down gracefully...`);
  const closePool = () => pool.end().catch(() => {}).finally(() => process.exit(0));
  if (server) {
    server.close(() => {
      console.log('HTTP server closed.');
      closePool();
    });
  } else {
    closePool();
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

startServer();
