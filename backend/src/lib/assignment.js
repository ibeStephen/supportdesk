'use strict';

/**
 * Assignment engine: round-robin with eligibility filters (online, capacity,
 * skills/team) plus a least-loaded strategy. Pure and deterministic given
 * its inputs, which keeps it unit-testable. Callers persist the returned
 * cursor (in memory for one instance, Redis/DB when scaled out).
 */

function isEligible(agent, opts = {}) {
  if (!agent || agent.id === undefined || agent.id === null) return false;
  if (agent.active === false || agent.is_active === false) return false;
  if (opts.requireOnline && agent.online === false) return false;
  const capacity = agent.capacity !== undefined ? agent.capacity : opts.capacity;
  const load = agent.open_count !== undefined ? agent.open_count : agent.load || 0;
  if (typeof capacity === 'number' && capacity > 0 && load >= capacity) return false;
  if (opts.teamId && agent.team_id !== undefined && String(agent.team_id) !== String(opts.teamId)) return false;
  if (Array.isArray(opts.skills) && opts.skills.length) {
    const skills = Array.isArray(agent.skills) ? agent.skills : [];
    if (!opts.skills.every((s) => skills.includes(s))) return false;
  }
  if (Array.isArray(opts.excludeIds) && opts.excludeIds.map(String).includes(String(agent.id))) return false;
  return true;
}

function eligibleAgents(agents, opts) {
  return (Array.isArray(agents) ? agents : []).filter((a) => isEligible(a, opts));
}

/**
 * Pick the next agent in rotation after `lastAssignedId`. Falls back to the
 * first eligible agent when the cursor is unknown or no longer eligible.
 * Returns { agent, nextCursor } with agent=null when nobody is eligible.
 */
function pickRoundRobin(agents, lastAssignedId, opts = {}) {
  const pool = eligibleAgents(agents, opts);
  if (!pool.length) return { agent: null, nextCursor: lastAssignedId || null };
  const idx = pool.findIndex((a) => String(a.id) === String(lastAssignedId));
  const agent = pool[(idx + 1) % pool.length];
  return { agent, nextCursor: agent.id };
}

/** Pick the eligible agent with the fewest open items (ties: list order). */
function pickLeastLoaded(agents, opts = {}) {
  const pool = eligibleAgents(agents, opts);
  if (!pool.length) return { agent: null, nextCursor: null };
  const load = (a) => (a.open_count !== undefined ? a.open_count : a.load || 0);
  const agent = pool.reduce((best, a) => (load(a) < load(best) ? a : best), pool[0]);
  return { agent, nextCursor: agent.id };
}

function pickAgent(agents, state = {}, opts = {}) {
  const strategy = opts.strategy || state.strategy || 'round_robin';
  return strategy === 'least_loaded'
    ? pickLeastLoaded(agents, opts)
    : pickRoundRobin(agents, state.lastAssignedId, opts);
}

/** Stateful round-robin for a single process. */
function createRoundRobin(initialCursor = null) {
  let cursor = initialCursor;
  return {
    next(agents, opts = {}) {
      const { agent, nextCursor } = pickAgent(agents, { lastAssignedId: cursor }, opts);
      if (agent) cursor = nextCursor;
      return agent;
    },
    get cursor() { return cursor; },
    reset(value = null) { cursor = value; },
  };
}

module.exports = { isEligible, eligibleAgents, pickRoundRobin, pickLeastLoaded, pickAgent, createRoundRobin };
