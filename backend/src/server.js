'use strict';

require('dotenv').config();

const express = require('express');
const cors = require('cors');
const { query } = require('./db');
const authRoutes = require('./routes/auth');
const ticketRoutes = require('./routes/tickets');
const assetRoutes = require('./routes/assets');
const userRoutes = require('./routes/users');
const kbRoutes = require('./routes/kb');

const app = express();

app.use(cors());
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', async (req, res) => {
  try {
    await query('SELECT 1');
    return res.json({ status: 'ok', database: 'connected' });
  } catch (err) {
    return res.status(503).json({ status: 'error', database: 'unavailable' });
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/tickets', ticketRoutes);
app.use('/api/assets', assetRoutes);
app.use('/api/users', userRoutes);
app.use('/api/kb', kbRoutes);

app.use((req, res) => {
  res.status(404).json({ error: 'Route not found.' });
});

// Central error handler. Keeps stack traces out of API responses.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Request body must be valid JSON.' });
  }
  return res.status(500).json({ error: 'Something went wrong on the server.' });
});

if (require.main === module) {
  const port = Number(process.env.PORT) || 4000;
  app.listen(port, () => {
    console.log('SupportDesk API listening on port ' + port);
  });
}

module.exports = app;
