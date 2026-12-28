'use strict';

/**
 * Rule-based chatbot intent engine. Scores a customer message against
 * keyword/regex intents, returns a canned-but-helpful reply, a confidence
 * score, extracted entities, and whether to hand off to a human agent.
 * Pure logic: no network, no ML dependency. Swap `detectIntent` for an LLM
 * call later without changing callers.
 */

const INTENTS = Object.freeze([
  {
    name: 'greeting',
    keywords: ['hello', 'hi', 'hey', 'good morning', 'good afternoon', 'habari', 'jambo'],
    reply: 'Hello, and welcome to support. How can I help you today?',
    handoff: false,
  },
  {
    name: 'password_reset',
    keywords: ['password', 'forgot', 'reset', 'locked out', 'cannot log in', "can't log in", 'login'],
    reply: 'You can reset your password from the sign-in page using "Forgot password". A reset link is emailed to you and expires in 30 minutes. If it does not arrive, check spam, then reply here and an agent will help.',
    handoff: false,
  },
  {
    name: 'billing',
    keywords: ['invoice', 'billing', 'charged', 'payment', 'refund', 'receipt', 'mpesa', 'm-pesa'],
    reply: 'For billing, please share your invoice number or the email on the account and I will pull up the details. Refunds are processed back to the original payment method within 5 working days.',
    handoff: false,
  },
  {
    name: 'order_status',
    keywords: ['order', 'delivery', 'tracking', 'parcel', 'shipment', 'where is my'],
    reply: 'Please share your order number (for example ORD-1234) and I will check its status right away.',
    handoff: false,
  },
  {
    name: 'technical_issue',
    keywords: ['not working', 'error', 'broken', 'crash', 'bug', 'wifi', 'wi-fi', 'internet', 'printer', 'slow'],
    reply: 'Sorry about that. Please tell me what you see on screen, when it started, and whether restarting helped. I will open a ticket with those details if it persists.',
    handoff: false,
  },
  {
    name: 'pricing',
    keywords: ['price', 'pricing', 'cost', 'how much', 'quote', 'plan'],
    reply: 'Our plans and current pricing are on the pricing page. Tell me roughly how many people will use it and I can recommend the right plan.',
    handoff: false,
  },
  {
    name: 'human_agent',
    keywords: ['human', 'agent', 'real person', 'talk to someone', 'representative', 'escalate', 'manager'],
    reply: 'Of course. I am connecting you to a support agent now. Please stay in this chat.',
    handoff: true,
  },
  {
    name: 'complaint',
    keywords: ['angry', 'unacceptable', 'terrible', 'worst', 'complaint', 'frustrated', 'disappointed'],
    reply: 'I am very sorry for the experience. I have flagged this for a senior agent who will take it from here.',
    handoff: true,
  },
  {
    name: 'thanks',
    keywords: ['thank', 'asante', 'great', 'perfect', 'sorted'],
    reply: 'You are welcome. Anything else I can help with?',
    handoff: false,
  },
  {
    name: 'goodbye',
    keywords: ['bye', 'goodbye', 'that is all', "that's all"],
    reply: 'Thanks for contacting support. Have a great day.',
    handoff: false,
  },
]);

function normalise(text) {
  return String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function extractEntities(text) {
  const raw = String(text || '');
  const entities = {};
  const email = raw.match(/[^\s@]+@[^\s@]+\.[^\s@]+/);
  if (email) entities.email = email[0];
  const order = raw.match(/\bORD[-\s#]*([a-z0-9]{3,})\b/i) || raw.match(/\border\s*#?\s*([a-z0-9]{3,})\b/i);
  if (order) entities.order_id = 'ORD-' + order[1].toUpperCase();
  const phone = raw.match(/(?:\+?254|0)[17]\d{8}\b/);
  if (phone) entities.phone = phone[0];
  return entities;
}

/**
 * Score every intent. A keyword hit scores 1, a whole-phrase hit scores 2;
 * confidence is the winner's share of the best possible score, capped at 1.
 */
function detectIntent(text, intents = INTENTS) {
  const message = normalise(text);
  if (!message) return { intent: 'unknown', confidence: 0, reply: null, handoff: true, entities: {}, scores: {} };
  const scores = {};
  let best = null;
  for (const intent of intents) {
    let score = 0;
    for (const keyword of intent.keywords) {
      // Short keywords need word boundaries so "hi" does not match "this".
      const hit = keyword.length <= 3
        ? new RegExp('\\b' + keyword + '\\b').test(message)
        : message.includes(keyword);
      if (hit) score += keyword.includes(' ') ? 2 : 1;
    }
    scores[intent.name] = score;
    if (score > 0 && (!best || score > best.score)) best = { intent, score };
  }
  const entities = extractEntities(text);
  if (!best) {
    return {
      intent: 'unknown', confidence: 0, handoff: true, entities, scores,
      reply: 'Thanks for your message. I have passed it to a support agent who will reply here shortly.',
    };
  }
  const confidence = Math.min(1, Math.round((best.score / 3) * 100) / 100);
  return {
    intent: best.intent.name,
    confidence,
    reply: best.intent.reply,
    handoff: best.intent.handoff === true,
    entities,
    scores,
  };
}

/**
 * Decide the bot's action: answer, ask a clarifying question, or hand off.
 * Low confidence or an explicit handoff intent goes to a human.
 */
function respond(text, { threshold = 0.45, intents } = {}) {
  const result = detectIntent(text, intents);
  if (result.handoff || result.confidence < threshold) {
    return { ...result, action: 'handoff', reply: result.reply || 'Connecting you to a support agent.' };
  }
  return { ...result, action: 'reply' };
}

module.exports = { INTENTS, normalise, extractEntities, detectIntent, respond };
