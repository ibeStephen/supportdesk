'use strict';

const express = require('express');
const { query } = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// GET /api/kb  with optional ?search= and ?category=
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const conditions = [];
    const params = [];

    if (typeof req.query.category === 'string' && req.query.category.trim()) {
      params.push(req.query.category.trim());
      conditions.push('category = $' + params.length);
    }
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      params.push('%' + req.query.search.trim() + '%');
      const ref = '$' + params.length;
      conditions.push('(title ILIKE ' + ref + ' OR body ILIKE ' + ref + ')');
    }

    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
    const result = await query(
      `SELECT id, title, category, body, created_at, updated_at
         FROM kb_articles
         ${where}
        ORDER BY title ASC`,
      params
    );
    return res.json({ articles: result.rows });
  } catch (err) {
    return next(err);
  }
});

// GET /api/kb/:id
router.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Article id must be a positive whole number.' });
    }
    const result = await query(
      `SELECT a.id, a.title, a.category, a.body, a.created_at, a.updated_at,
              u.name AS author_name
         FROM kb_articles a
         LEFT JOIN users u ON u.id = a.author_id
        WHERE a.id = $1`,
      [id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Article not found.' });
    }
    return res.json({ article: result.rows[0] });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
