import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PersistentJobStore } from '../src/domains/ai/services/job-store.js';

type Job = { id: string; created_at: string; status: string };

const dirs: string[] = [];

async function tempStore(options: { maxJobs?: number; ttlMs?: number; now?: () => number } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'bagaza-ai-jobs-'));
  dirs.push(dir);
  const path = join(dir, 'jobs.json');
  const store = new PersistentJobStore<Job>(path, options);
  await store.load();
  return { store, path };
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('AI job store', () => {
  it('reloads jobs from disk after a process restart', async () => {
    const now = Date.now();
    const { store, path } = await tempStore({ now: () => now });
    await store.put({ id: 'job-1', created_at: new Date(now).toISOString(), status: 'done' });

    const restarted = new PersistentJobStore<Job>(path, { now: () => now });
    await restarted.load();

    expect(restarted.list()).toEqual([
      { id: 'job-1', created_at: new Date(now).toISOString(), status: 'done' },
    ]);
  });

  it('drops expired jobs when reading them', async () => {
    let now = Date.now();
    const { store, path } = await tempStore({ ttlMs: 1_000, now: () => now });
    await store.put({ id: 'old', created_at: new Date(now).toISOString(), status: 'queued' });

    now += 2_000;
    expect(store.get('old')).toBeUndefined();
    await store.flush();

    const restarted = new PersistentJobStore<Job>(path, { ttlMs: 1_000, now: () => now });
    await restarted.load();
    expect(restarted.list()).toEqual([]);
  });

  it('enforces the maximum number of retained jobs', async () => {
    let now = Date.now();
    const { store } = await tempStore({ maxJobs: 2, now: () => now });
    for (const id of ['a', 'b', 'c']) {
      now += 1;
      await store.put({ id, created_at: new Date(now).toISOString(), status: 'queued' });
    }

    expect(store.list().map((job) => job.id)).toEqual(['b', 'c']);
  });

  it('never writes when persistence is disabled', async () => {
    const store = new PersistentJobStore<Job>(null);
    await store.load();
    await store.put({ id: 'memory', created_at: new Date().toISOString(), status: 'queued' });

    expect(store.durable).toBe(false);
    expect(store.list()).toHaveLength(1);
  });
});
