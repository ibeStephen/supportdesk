'use strict';

const { evaluateAutomations } = require('../lib/automations');
const { assignNext } = require('./assignmentService');

/**
 * Runs automation rules for an event. Context carries the conversation or
 * ticket row; actions mutate that row (scoped by org_id) or enqueue work.
 * Every action is best-effort: one failing rule never blocks the others or
 * the request that triggered it.
 */
async function runAutomations({ query, queue, realtime }, { orgId, triggerType, context }) {
  let rules;
  try {
    const result = await query(
      `SELECT id, name, trigger_type, conditions, actions, enabled, priority
         FROM automations WHERE org_id = $1 AND trigger_type = $2 AND enabled
        ORDER BY priority ASC`,
      [orgId, triggerType]
    );
    rules = result.rows;
  } catch (err) {
    console.error('[automations] load failed:', err.message);
    return [];
  }
  const actions = evaluateAutomations(rules, triggerType, context);
  const applied = [];
  for (const action of actions) {
    try {
      await applyAction({ query, queue, realtime }, { orgId, context, action });
      applied.push(action);
      if (action.rule_id) {
        await query('UPDATE automations SET run_count = run_count + 1 WHERE org_id = $1 AND id = $2',
          [orgId, action.rule_id]).catch(() => {});
      }
    } catch (err) {
      console.error('[automations] action failed:', action.type, err.message);
    }
  }
  return applied;
}

async function applyAction({ query, queue, realtime }, { orgId, context, action }) {
  const table = context.conversation_id || context.channel_type ? 'conversations' : 'tickets';
  const entityId = context.id;
  switch (action.type) {
    case 'assign_round_robin': {
      const agent = await assignNext(query, { orgId, teamId: context.team_id || action.team_id });
      if (agent) await query(`UPDATE ${table} SET assignee_id = $3 WHERE org_id = $1 AND id = $2`, [orgId, entityId, agent.id]);
      break;
    }
    case 'assign_user':
      if (action.user_id) await query(`UPDATE ${table} SET assignee_id = $3 WHERE org_id = $1 AND id = $2`, [orgId, entityId, action.user_id]);
      break;
    case 'assign_team':
      if (action.team_id) await query(`UPDATE ${table} SET team_id = $3 WHERE org_id = $1 AND id = $2`, [orgId, entityId, action.team_id]);
      break;
    case 'set_priority':
      if (['low', 'medium', 'high', 'critical'].includes(action.priority)) {
        await query(`UPDATE ${table} SET priority = $3 WHERE org_id = $1 AND id = $2`, [orgId, entityId, action.priority]);
      }
      break;
    case 'set_status': {
      const allowed = table === 'conversations'
        ? ['open', 'pending', 'on_hold', 'resolved', 'closed']
        : ['open', 'in_progress', 'on_hold', 'resolved', 'closed'];
      if (allowed.includes(action.status)) {
        await query(`UPDATE ${table} SET status = $3 WHERE org_id = $1 AND id = $2`, [orgId, entityId, action.status]);
      }
      break;
    }
    case 'add_tag':
      if (action.tag) {
        await query(`UPDATE ${table} SET tags = array_append(tags, $3) WHERE org_id = $1 AND id = $2 AND NOT ($3 = ANY(tags))`,
          [orgId, entityId, String(action.tag).slice(0, 40)]);
      }
      break;
    case 'send_reply':
      if (queue && action.body) await queue.enqueue('outbound_message', { orgId, conversationId: context.conversation_id || entityId, body: action.body, source: 'automation' });
      break;
    case 'notify':
      if (realtime) realtime.broadcast(orgId, 'notification', { message: action.message || 'Automation notification', entity_id: entityId });
      if (queue) await queue.enqueue('notify', { orgId, message: action.message || '', entityId });
      break;
    case 'create_ticket':
      if (queue) await queue.enqueue('create_ticket_from_conversation', { orgId, conversationId: entityId });
      break;
    case 'handoff':
      if (realtime) realtime.broadcast(orgId, 'handoff_requested', { entity_id: entityId });
      break;
    default:
      break;
  }
}

module.exports = { runAutomations };
