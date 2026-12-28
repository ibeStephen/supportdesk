'use strict';

/**
 * Job queue abstraction.
 *
 * InMemoryQueue: concurrency-limited, retries with exponential backoff,
 * dead-letter list. Right for a single instance and for tests.
 *
 * RedisQueue: interface stub with the same shape. It deliberately does not
 * pretend to work: wire it to Redis/BullMQ (add the client dependency and
 * implement enqueue/process against it) before running more than one
 * instance, so jobs survive restarts and are shared across processes.
 */

class InMemoryQueue {
  constructor({ concurrency = 5, maxAttempts = 3, backoffMs = 1000, sleep } = {}) {
    this.concurrency = Math.max(1, concurrency);
    this.maxAttempts = Math.max(1, maxAttempts);
    this.backoffMs = backoffMs;
    this.sleep = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.handlers = new Map();
    this.pending = [];
    this.running = 0;
    this.deadLetter = [];
    this.completed = 0;
    this._idleWaiters = [];
  }

  process(type, handler) {
    this.handlers.set(type, handler);
    this._drain();
    return this;
  }

  /** Enqueue a job. Returns the job record; processing is async. */
  async enqueue(type, payload = {}, opts = {}) {
    const job = {
      id: opts.id || Math.random().toString(36).slice(2) + Date.now().toString(36),
      type, payload, attempts: 0,
      maxAttempts: opts.maxAttempts || this.maxAttempts,
      enqueuedAt: new Date(),
    };
    this.pending.push(job);
    this._drain();
    return job;
  }

  _drain() {
    while (this.running < this.concurrency && this.pending.length) {
      const idx = this.pending.findIndex((j) => this.handlers.has(j.type));
      if (idx === -1) break;
      const [job] = this.pending.splice(idx, 1);
      this.running += 1;
      this._run(job).finally(() => {
        this.running -= 1;
        this._drain();
        this._notifyIdle();
      });
    }
    this._notifyIdle();
  }

  async _run(job) {
    const handler = this.handlers.get(job.type);
    for (;;) {
      job.attempts += 1;
      try {
        await handler(job.payload, job);
        this.completed += 1;
        return;
      } catch (err) {
        job.lastError = err && err.message ? err.message : String(err);
        if (job.attempts >= job.maxAttempts) {
          this.deadLetter.push(job);
          return;
        }
        await this.sleep(this.backoffMs * 2 ** (job.attempts - 1));
      }
    }
  }

  _notifyIdle() {
    if (this.running === 0 && this.pending.length === 0) {
      this._idleWaiters.splice(0).forEach((resolve) => resolve());
    }
  }

  /** Resolves when no jobs are pending or running (tests, shutdown). */
  onIdle() {
    if (this.running === 0 && this.pending.length === 0) return Promise.resolve();
    return new Promise((resolve) => this._idleWaiters.push(resolve));
  }

  stats() {
    return { pending: this.pending.length, running: this.running, completed: this.completed, deadLetter: this.deadLetter.length };
  }

  async close() { await this.onIdle(); }
}

class RedisQueue {
  constructor({ redisUrl } = {}) {
    this.redisUrl = redisUrl || '';
    this.handlers = new Map();
  }
  process(type, handler) { this.handlers.set(type, handler); return this; }
  async enqueue() {
    throw new Error(
      'RedisQueue is an interface stub. Add a Redis client (e.g. bullmq + ioredis), ' +
      'implement enqueue/process against REDIS_URL, or set QUEUE_DRIVER=memory for a single instance.'
    );
  }
  stats() { return { pending: null, running: null, completed: null, deadLetter: null, driver: 'redis-stub' }; }
  async close() {}
}

function createQueue(config = {}) {
  if ((config.driver || config.queueDriver) === 'redis') {
    return new RedisQueue({ redisUrl: config.redisUrl });
  }
  return new InMemoryQueue({ concurrency: config.concurrency || config.queueConcurrency || 5 });
}

module.exports = { InMemoryQueue, RedisQueue, createQueue };
