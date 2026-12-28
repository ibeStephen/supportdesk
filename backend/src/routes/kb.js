'use strict';

const express = require('express');
const { query } = require('../db');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { asyncHandler, HttpError, requireUuidParam } = require('../middleware/http');
const { pagination, validateKbArticle, slugify } = require('../lib/validation');
const { auditFromReq } = require('../lib/audit');

const router = express.Router();

router.get('/', requireAuth, requirePermission('kb:read'), asyncHandler(async (req, res) => {
  const { limit, offset } = pagination(req.query);
  const where = ['org_id = $1'];
  const params = [req.user.org_id];
  // Requesters (and anyone without kb:write) only see published articles.
  const canSeeDrafts = ['owner', 'admin', 'agent'].includes(req.user.role);
  if (req.query.status && canSeeDrafts) { params.push(req.query.status); where.push('status = $' + params.length); }
  else if (!canSeeDrafts) where.push("status = 'published'");
  if (req.query.category) { params.push(req.query.category); where.push('category = $' + params.length); }
  if (req.query.q) {
    params.push('%' + String(req.query.q).slice(0, 100) + '%');
    where.push('(title ILIKE $' + params.length + ' OR body ILIKE $' + params.length + ')');
  }
  const whereSql = where.join(' AND ');
  const total = await query(`SELECT count(*)::int AS count FROM kb_articles WHERE ${whereSql}`, params);
  const rows = await query(
    `SELECT id, org_id, title, slug, category, status, tags, author_id, view_count, helpful_count, created_at, updated_at,
            left(body, 240) AS excerpt
       FROM kb_articles WHERE ${whereSql}
      ORDER BY updated_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  return res.json({ data: rows.rows, pagination: { limit, offset, total: total.rows[0].count } });
}));

router.get('/:id', requireAuth, requirePermission('kb:read'), requireUuidParam(), asyncHandler(async (req, res) => {
  const result = await query('SELECT * FROM kb_articles WHERE org_id = $1 AND id = $2', [req.user.org_id, req.params.id]);
  const article = result.rows[0];
  if (!article || (article.status !== 'published' && req.user.role === 'requester')) {
    throw new HttpError(404, 'Article not found.');
  }
  await query('UPDATE kb_articles SET view_count = view_count + 1 WHERE id = $1', [article.id]).catch(() => {});
  return res.json({ data: { ...article, view_count: article.view_count + 1 } });
}));

router.post('/', requireAuth, requirePermission('kb:write'), asyncHandler(async (req, res) => {
  const { valid, errors, value } = validateKbArticle(req.body || {});
  if (!valid) throw new HttpError(400, 'Validation failed.', errors);
  const slug = slugify(req.body.slug || value.title);
  const result = await query(
    `INSERT INTO kb_articles (org_id, title, slug, category, body, status, tags, author_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [req.user.org_id, value.title, slug, value.category, value.body, value.status, value.tags || [], req.user.id]
  );
  await auditFromReq(query, req, 'kb.create', 'kb_article', result.rows[0].id);
  return res.status(201).json({ data: result.rows[0] });
}));

router.patch('/:id', requireAuth, requirePermission('kb:write'), requireUuidParam(), asyncHandler(async (req, res) => {
  const { valid, errors, value } = validateKbArticle(req.body || {}, { partial: true });
  if (!valid) throw new HttpError(400, 'Validation failed.', errors);
  if (req.body.slug !== undefined) value.slug = slugify(req.body.slug);
  const names = Object.keys(value);
  if (!names.length) throw new HttpError(400, 'No updatable fields supplied.');
  const sets = names.map((n, i) => n + ' = $' + (i + 3));
  const result = await query(
    `UPDATE kb_articles SET ${sets.join(', ')} WHERE org_id = $1 AND id = $2 RETURNING *`,
    [req.user.org_id, req.params.id, ...names.map((n) => value[n])]
  );
  if (!result.rows[0]) throw new HttpError(404, 'Article not found.');
  await auditFromReq(query, req, 'kb.update', 'kb_article', req.params.id, { fields: names });
  return res.json({ data: result.rows[0] });
}));

router.post('/:id/helpful', requireAuth, requirePermission('kb:read'), requireUuidParam(), asyncHandler(async (req, res) => {
  const result = await query(
    'UPDATE kb_articles SET helpful_count = helpful_count + 1 WHERE org_id = $1 AND id = $2 RETURNING id, helpful_count',
    [req.user.org_id, req.params.id]
  );
  if (!result.rows[0]) throw new HttpError(404, 'Article not found.');
  return res.json({ data: result.rows[0] });
}));

router.delete('/:id', requireAuth, requirePermission('kb:delete'), requireUuidParam(), asyncHandler(async (req, res) => {
  const result = await query('DELETE FROM kb_articles WHERE org_id = $1 AND id = $2 RETURNING id', [req.user.org_id, req.params.id]);
  if (!result.rows[0]) throw new HttpError(404, 'Article not found.');
  await auditFromReq(query, req, 'kb.delete', 'kb_article', req.params.id);
  return res.status(204).send();
}));

module.exports = router;
