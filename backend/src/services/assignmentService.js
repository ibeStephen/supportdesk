'use strict';

const { pickAgent } = require('../lib/assignment');

/**
 * DB-backed assignment: loads eligible agents for an org/team with their
 * current open load, picks one with the pure engine, and persists the
 * round-robin cursor on the team row so rotation survives restarts.
 */
async function listAgents(query, orgId, teamId) {
  const result = await query(
    `SELECT u.id, u.name, u.role, u.team_id, u.skills, u.capacity, u.is_online AS online,
            u.is_active AS active,
            (SELECT count(*)::int FROM conversations c
              WHERE c.assignee_id = u.id AND c.status NOT IN ('resolved','closed'))
            + (SELECT count(*)::int FROM tickets t
              WHERE t.assignee_id = u.id AND t.status NOT IN ('resolved','closed')) AS open_count
       FROM users u
      WHERE u.org_id = $1 AND u.is_active AND u.role IN ('owner','admin','agent')
        AND ($2::uuid IS NULL OR u.team_id = $2
             OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = $2 AND tm.user_id = u.id))
      ORDER BY u.created_at ASC`,
    [orgId, teamId || null]
  );
  return result.rows;
}

async function assignNext(query, { orgId, teamId, strategy, skills, requireOnline = false }) {
  const agents = await listAgents(query, orgId, teamId);
  let cursor = null;
  let teamStrategy = strategy;
  if (teamId) {
    const team = await query(
      'SELECT assignment_strategy, last_assigned_user_id FROM teams WHERE org_id = $1 AND id = $2',
      [orgId, teamId]
    );
    if (team.rows[0]) {
      cursor = team.rows[0].last_assigned_user_id;
      teamStrategy = teamStrategy || team.rows[0].assignment_strategy;
    }
  }
  if (teamStrategy === 'manual') return null;
  const { agent } = pickAgent(agents, { lastAssignedId: cursor }, {
    strategy: teamStrategy || 'round_robin', skills, requireOnline,
  });
  if (agent && teamId) {
    await query(
      'UPDATE teams SET last_assigned_user_id = $3 WHERE org_id = $1 AND id = $2',
      [orgId, teamId, agent.id]
    );
  }
  return agent;
}

module.exports = { listAgents, assignNext };
