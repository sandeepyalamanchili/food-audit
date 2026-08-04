require('dotenv').config();
const { migrate, pool } = require('../src/db');

migrate()
  .then(() => {
    console.log('Migration complete.');
    return pool.end();
  })
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Migration failed:', err);
    process.exit(1);
  });
