'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { detectIntent, respond, extractEntities } = require('../src/lib/chatbot');

test('detects password reset intent with a helpful reply', () => {
  const result = detectIntent('I forgot my password and cannot log in');
  assert.equal(result.intent, 'password_reset');
  assert.ok(result.confidence > 0.45);
  assert.equal(result.handoff, false);
  assert.match(result.reply, /reset/i);
});

test('explicit request for a human triggers handoff', () => {
  const result = respond('Please connect me to a human agent');
  assert.equal(result.intent, 'human_agent');
  assert.equal(result.action, 'handoff');
});

test('complaints are handed to a senior agent', () => {
  assert.equal(respond('This is unacceptable, I want to make a complaint').action, 'handoff');
});

test('unknown messages hand off instead of guessing', () => {
  const result = respond('zxqv blorp fnord');
  assert.equal(result.intent, 'unknown');
  assert.equal(result.confidence, 0);
  assert.equal(result.action, 'handoff');
});

test('short keywords do not match inside other words', () => {
  // "hi" must not fire the greeting intent for "this".
  assert.notEqual(detectIntent('this printer is broken').intent, 'greeting');
  assert.equal(detectIntent('hi there').intent, 'greeting');
});

test('extracts email, order id and Kenyan phone entities', () => {
  const entities = extractEntities('My order ORD-4821, email me at grace@example.co.ke or 0712345678');
  assert.equal(entities.email, 'grace@example.co.ke');
  assert.equal(entities.order_id, 'ORD-4821');
  assert.equal(entities.phone, '0712345678');
});

test('billing and order intents are distinguished', () => {
  assert.equal(detectIntent('I was charged twice, please refund the invoice').intent, 'billing');
  assert.equal(detectIntent('Where is my delivery? Tracking has not moved').intent, 'order_status');
});

test('empty input is a safe handoff', () => {
  assert.equal(respond('').action, 'handoff');
  assert.equal(respond(null).action, 'handoff');
});
