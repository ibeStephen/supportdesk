'use strict';

const express = require('express');
const { query } = require('../db');
const { config } = require('../config');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { asyncHandler, HttpError } = require('../middleware/http');
const chatbot = require('../lib/chatbot');

const router = express.Router();

// POST /api/chatbot/message { text } -> intent, reply, handoff, KB suggestions.
router.post('/message', requireAuth, requirePermission('chatbot:use'), asyncHandler(async (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text || text.length > 2000) throw new HttpError(400, 'text must be 1-2000 characters.');
  const result = chatbot.respond(text, { threshold: config.chatbot.handoffThreshold });
  let suggestions = [];
  try {
    const terms = text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 3).slice(0, 5);
    if (terms.length) {
      const kb = await query(
        `SELECT id, title, slug, category FROM kb_articles
          WHERE org_id = $1 AND status = 'published'
            AND (title ILIKE ANY($2) OR body ILIKE ANY($2))
          ORDER BY view_count DESC LIMIT 3`,
        [req.user.org_id, terms.map((t) => '%' + t + '%')]
      );
      suggestions = kb.rows;
    }
  } catch { suggestions = []; }
  return res.json({ data: { ...result, kb_suggestions: suggestions } });
}));

router.get('/intents', requireAuth, requirePermission('chatbot:use'), (req, res) => {
  res.json({ data: chatbot.INTENTS.map(({ name, handoff }) => ({ name, handoff })) });
});

module.exports = router;
