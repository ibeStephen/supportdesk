'use strict';

const express = require('express');
const { query } = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

// GET /api/users
// Lists staff who can be assigned tickets. Admin and agent roles only.
// Pass ?role=agent or ?role=admin to narrow the list.
router.get('/', requireAuth, requireRole('admin', 'agent'), async (req, res, next) => {
  try {
    const params = [];
    let roleFilter = '';
    if (req.query.role === 'admin' || req.query.role === 'agent') {
      params.push(req.query.role);
      roleFilter = 'AND u.role = $1';
    }
    const result = await query(
      `SELECT u.id, u.name, u.email, u.role, u.department_id,
              d.name AS department_name
         FROM users u
         LEFT JOIN departments d ON d.id = u.department_id
        WHERE u.role IN ('admin', 'agent') ${roleFilter}
        ORDER BY u.name ASC`,
      params
    );
    return res.json({ users: result.rows });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
