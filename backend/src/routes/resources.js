'use strict';

const { createCrudRouter } = require('./crud');

const teams = createCrudRouter({
  table: 'teams', entity: 'team',
  readPermission: 'teams:read', writePermission: 'teams:write', deletePermission: 'teams:write',
  fields: {
    name: { required: true, max: 120 },
    description: { max: 500 },
    assignment_strategy: { enum: ['round_robin', 'least_loaded', 'manual'] },
  },
  searchColumns: ['name'], orderBy: 'name ASC',
});

const departments = createCrudRouter({
  table: 'departments', entity: 'department',
  readPermission: 'departments:read', writePermission: 'departments:write', deletePermission: 'departments:write',
  fields: { name: { required: true, max: 120 }, location: { max: 200 } },
  searchColumns: ['name', 'location'], orderBy: 'name ASC',
});

const channels = createCrudRouter({
  table: 'channels', entity: 'channel',
  readPermission: 'channels:read', writePermission: 'channels:write', deletePermission: 'channels:write',
  fields: {
    type: { required: true, enum: ['whatsapp', 'messenger', 'telegram', 'email', 'webchat', 'sms'] },
    name: { required: true, max: 120 },
    external_id: { max: 200 },
    team_id: { type: 'uuid' },
    settings: { type: 'json' },
    is_active: { type: 'bool' },
  },
  searchColumns: ['name'], filterColumns: ['type', 'is_active'],
});

const customers = createCrudRouter({
  table: 'customers', entity: 'customer',
  readPermission: 'customers:read', writePermission: 'customers:write', deletePermission: 'customers:write',
  fields: {
    name: { max: 160 }, email: { max: 254 }, phone: { max: 40 },
    external_id: { max: 200 },
    source_channel: { enum: ['whatsapp', 'messenger', 'telegram', 'email', 'webchat', 'sms'] },
    tags: { type: 'text[]' }, metadata: { type: 'json' },
  },
  searchColumns: ['name', 'email', 'phone'], filterColumns: ['source_channel'],
});

const assets = createCrudRouter({
  table: 'assets', entity: 'asset',
  readPermission: 'assets:read', writePermission: 'assets:write', deletePermission: 'assets:write',
  fields: {
    asset_tag: { required: true, max: 60 },
    name: { required: true, max: 200 },
    category: { required: true, max: 60 },
    serial_number: { max: 120 },
    status: { enum: ['in_use', 'in_store', 'under_repair', 'retired'] },
    location: { max: 200 },
    assigned_to: { type: 'uuid' },
    department_id: { type: 'uuid' },
  },
  searchColumns: ['asset_tag', 'name', 'serial_number'], filterColumns: ['status', 'category'],
});

module.exports = { teams, departments, channels, customers, assets };
