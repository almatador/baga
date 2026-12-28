import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

/**
 * Small file-backed job store.
 *
 * AI image jobs are operational metadata, not money: losing the newest job on a
 * hard crash is acceptable, but losing all jobs on every deploy is not. A JSON
 * file keeps the feature durable without a schema migration and works with the
 * single-process deployment in `ecosystem.config.cjs`.
 *
 * Set `AI_JOB_STORE_PATH=:memory:` to disable file persistence (tests/CI).
 * Every write is atomic: a temp file is renamed over the live file.
 */

export type StoredJob = {
  id: string;
  created_at: string;
};

type StoreOptions = {
  maxJobs?: number;
  ttlMs?: number;
  now?: () => number;
};

type StoreFile<T> = {
  version: 1;
  saved_at: string;
  items: T[];
};

const DEFAULT_MAX_JOBS = 200;
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;

export function defaultJobStorePath(): string | null {
  const configured = process.env.AI_JOB_STORE_PATH?.trim();
  if (configured === ':memory:') return null;
  return resolve(process.cwd(), configured || 'data/ai-jobs.json');
}

export class PersistentJobStore<T extends StoredJob> {
  private readonly jobs = new Map<string, T>();
  private readonly maxJobs: number;
  private readonly ttlMs: number;
  private readonly now: () => number;
  private writeChain: Promise<void> = Promise.resolve();
  private loaded = false;

  constructor(
    readonly filePath: string | null = defaultJobStorePath(),
    options: StoreOptions = {},
  ) {
    this.maxJobs = options.maxJobs ?? DEFAULT_MAX_JOBS;
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
    this.now = options.now ?? Date.now;
  }

  get durable() {
    return this.filePath !== null;
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    if (!this.filePath) return;

    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoreFile<T>>;
      const items = Array.isArray(parsed.items) ? parsed.items : [];
      for (const item of items) {
        if (item && typeof item.id === 'string' && typeof item.created_at === 'string') {
          this.jobs.set(item.id, item);
        }
      }
      this.pruneMemory();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') {
        console.error('[ai-job-store] failed to read job store:', error);
      }
    }
  }

  list(): T[] {
    this.pruneMemory();
    return [...this.jobs.values()];
  }

  get(id: string): T | undefined {
    const job = this.jobs.get(id);
    if (!job) return undefined;
    if (this.isExpired(job)) {
      this.jobs.delete(id);
      this.persistSoon();
      return undefined;
    }
    return job;
  }

  async put(job: T): Promise<void> {
    this.jobs.set(job.id, job);
    this.pruneMemory();
    await this.persist();
  }

  async remove(id: string): Promise<void> {
    if (this.jobs.delete(id)) await this.persist();
  }

  async flush(): Promise<void> {
    await this.writeChain;
  }

  private isExpired(job: T) {
    const created = new Date(job.created_at).getTime();
    return Number.isFinite(created) && created < this.now() - this.ttlMs;
  }

  private pruneMemory() {
    let changed = false;
    for (const [id, job] of this.jobs) {
      if (this.isExpired(job)) {
        this.jobs.delete(id);
        changed = true;
      }
    }
    while (this.jobs.size > this.maxJobs) {
      const oldest = this.jobs.keys().next().value;
      if (!oldest) break;
      this.jobs.delete(oldest);
      changed = true;
    }
    if (changed) this.persistSoon();
  }

  private persistSoon() {
    void this.persist();
  }

  private persist(): Promise<void> {
    if (!this.filePath) return Promise.resolve();

    const payload: StoreFile<T> = {
      version: 1,
      saved_at: new Date(this.now()).toISOString(),
      items: [...this.jobs.values()],
    };

    this.writeChain = this.writeChain
      .then(() => this.writeAtomic(JSON.stringify(payload, null, 2)))
      .catch((error) => {
        console.error('[ai-job-store] failed to write job store:', error);
      });

    return this.writeChain;
  }

  private async writeAtomic(contents: string) {
    if (!this.filePath) return;
    await mkdir(dirname(this.filePath), { recursive: true });
    const temp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(temp, contents, 'utf8');
    try {
      await rename(temp, this.filePath);
    } catch (error) {
      // Windows can refuse to replace an open file; retry after removing it.
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EPERM' && code !== 'EEXIST') throw error;
      await unlink(this.filePath).catch(() => undefined);
      await rename(temp, this.filePath);
    }
  }
}
