'use strict';

/** Small pure validators shared by routes. Each returns {valid, errors, value}. */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function isUuid(v) { return typeof v === 'string' && UUID_RE.test(v); }
function isEmail(v) { return typeof v === 'string' && v.length <= 254 && EMAIL_RE.test(v.trim()); }
function isSlug(v) { return typeof v === 'string' && v.length >= 2 && v.length <= 64 && SLUG_RE.test(v); }

function str(v, { min = 0, max = 5000, trim = true } = {}) {
  if (typeof v !== 'string') return { valid: false, value: '' };
  const value = trim ? v.trim() : v;
  return { valid: value.length >= min && value.length <= max, value };
}

function oneOf(v, allowed, fallback) {
  const value = v === undefined || v === null || v === '' ? fallback : v;
  return { valid: allowed.includes(value), value };
}

/** Parse ?limit=&offset= defensively (bounded page size). */
function pagination(query = {}) {
  let limit = Number.parseInt(query.limit, 10);
  let offset = Number.parseInt(query.offset, 10);
  if (!Number.isFinite(limit) || limit < 1) limit = 25;
  if (!Number.isFinite(offset) || offset < 0) offset = 0;
  return { limit: Math.min(limit, 100), offset };
}

function validateRegister(input = {}) {
  const errors = [];
  const orgName = str(input.org_name || input.orgName, { min: 2, max: 120 });
  if (!orgName.valid) errors.push('Organisation name must be 2-120 characters.');
  const name = str(input.name, { min: 2, max: 120 });
  if (!name.valid) errors.push('Name must be 2-120 characters.');
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (!isEmail(email)) errors.push('A valid email address is required.');
  const password = typeof input.password === 'string' ? input.password : '';
  if (password.length < 10) errors.push('Password must be at least 10 characters.');
  if (password.length > 200) errors.push('Password must be 200 characters or fewer.');
  let slug = typeof input.org_slug === 'string' ? input.org_slug.trim().toLowerCase() : '';
  if (!slug && orgName.valid) {
    slug = orgName.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
  }
  if (!isSlug(slug)) errors.push('Organisation slug must be lowercase letters, numbers and hyphens.');
  return { valid: errors.length === 0, errors, value: { org_name: orgName.value, org_slug: slug, name: name.value, email, password } };
}

function validateLogin(input = {}) {
  const errors = [];
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (!isEmail(email)) errors.push('A valid email address is required.');
  const password = typeof input.password === 'string' ? input.password : '';
  if (!password) errors.push('Password is required.');
  return { valid: errors.length === 0, errors, value: { email, password } };
}

function validateMessage(input = {}) {
  const errors = [];
  const body = str(input.body, { min: 1, max: 10000 });
  if (!body.valid) errors.push('Message body must be 1-10000 characters.');
  const kind = oneOf(input.kind, ['text', 'note', 'image', 'file', 'system'], 'text');
  if (!kind.valid) errors.push('Message kind is not recognised.');
  return { valid: errors.length === 0, errors, value: { body: body.value, kind: kind.value, is_internal: input.is_internal === true || kind.value === 'note' } };
}

function validateKbArticle(input = {}, { partial = false } = {}) {
  const errors = [];
  const value = {};
  if (!partial || input.title !== undefined) {
    const title = str(input.title, { min: 3, max: 200 });
    if (!title.valid) errors.push('Title must be 3-200 characters.');
    value.title = title.value;
  }
  if (!partial || input.body !== undefined) {
    const body = str(input.body, { min: 10, max: 50000 });
    if (!body.valid) errors.push('Body must be 10-50000 characters.');
    value.body = body.value;
  }
  if (input.category !== undefined) {
    const c = str(input.category, { min: 1, max: 60 });
    if (!c.valid) errors.push('Category must be 1-60 characters.');
    value.category = c.value.toLowerCase();
  } else if (!partial) value.category = 'general';
  if (input.status !== undefined) {
    const s = oneOf(input.status, ['draft', 'published', 'archived'], 'draft');
    if (!s.valid) errors.push('Status must be draft, published or archived.');
    value.status = s.value;
  } else if (!partial) value.status = 'draft';
  if (input.tags !== undefined) {
    if (!Array.isArray(input.tags) || input.tags.some((t) => typeof t !== 'string' || t.length > 40)) {
      errors.push('Tags must be an array of short strings.');
    } else value.tags = [...new Set(input.tags.map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 20);
  }
  return { valid: errors.length === 0, errors, value };
}

function slugify(text) {
  return String(text || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120) || 'article';
}

module.exports = {
  UUID_RE, isUuid, isEmail, isSlug, str, oneOf, pagination, slugify,
  validateRegister, validateLogin, validateMessage, validateKbArticle,
};
