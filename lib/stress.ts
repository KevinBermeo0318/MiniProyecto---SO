import { pool } from "./db";

export type Mechanism = "http" | "query" | "insert" | "lock";

type Job = {
  running: boolean;
  startedAt: number;
  requests: number;
  errors: number;
  active: number;
  stop: () => void;
};

declare global {
  var stressJobs: Partial<Record<Mechanism, Job>> | undefined;
}

const jobs = globalThis.stressJobs ?? {};
globalThis.stressJobs = jobs;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function getJobs() {
  const result: Record<string, object> = {};
  for (const name of ["http", "query", "insert", "lock"] as Mechanism[]) {
    const job = jobs[name];
    result[name] = {
      running: job?.running ?? false,
      startedAt: job?.startedAt ?? null,
      requests: job?.requests ?? 0,
      errors: job?.errors ?? 0,
      active: job?.active ?? 0
    };
  }
  return result;
}

export function stopJob(name: Mechanism) {
  jobs[name]?.stop();
  if (jobs[name]) jobs[name]!.running = false;
}

export async function startJob(name: Mechanism, connections: number, duration: number, batchSize: number) {
  if (jobs[name]?.running) return jobs[name];
  let stopped = false;
  const stop = () => { stopped = true; };
  const job: Job = { running: true, startedAt: Date.now(), requests: 0, errors: 0, active: 0, stop };
  jobs[name] = job;

  const deadline = Date.now() + duration * 1000;
  const baseUrl = process.env.APP_URL ?? "http://localhost:3000";

  const loop = async () => {
    const untilDeadline = async (task: () => Promise<void>) => {
      while (!stopped && Date.now() < deadline) await task();
    };

    if (name === "http") {
      await Promise.all(Array.from({ length: connections }, async () => {
        job.active++;
        await untilDeadline(async () => {
          try {
            const response = await fetch(`${baseUrl}/api/ping?nonce=${Math.random()}`);
            await response.text();
            if (!response.ok) job.errors++;
          } catch {
            job.errors++;
          }
          job.requests++;
        });
        job.active--;
      }));
    }

    if (name === "query") {
      await Promise.all(Array.from({ length: connections }, async () => {
        job.active++;
        await untilDeadline(async () => {
          try {
            await pool.query(`
              SELECT s.category,
                     COUNT(*) AS items,
                     SUM(s.quantity) AS quantity,
                     AVG(s.price) AS average_price
              FROM stress_items s
              JOIN stress_items j ON j.category = s.category
              WHERE s.quantity > ($1::int)
              GROUP BY s.category
              ORDER BY quantity DESC
            `, [Math.floor(Math.random() * 1000)]);
          } catch {
            job.errors++;
          }
          job.requests++;
        });
        job.active--;
      }));
    }

    if (name === "insert") {
      await Promise.all(Array.from({ length: connections }, async (_, worker) => {
        job.active++;
        await untilDeadline(async () => {
          const client = await pool.connect();
          try {
            await client.query("BEGIN");
            await client.query(`
              INSERT INTO stress_items (name, category, quantity, price)
              SELECT 'batch-' || $1::text || '-' || g,
                     CASE g % 5 WHEN 0 THEN 'batch-a' ELSE 'batch-b' END,
                     (random() * 1000)::integer,
                     (random() * 500)::numeric(12,2)
              FROM generate_series(1, $2::integer) AS g
            `, [`${worker}-${Date.now()}`, batchSize]);
            await client.query("COMMIT");
          } catch {
            await client.query("ROLLBACK").catch(() => undefined);
            job.errors++;
          } finally {
            client.release();
          }
          job.requests++;
        });
        job.active--;
      }));
    }

    if (name === "lock") {
      await Promise.all(Array.from({ length: connections }, async (_, worker) => {
        job.active++;
        await untilDeadline(async () => {
          const client = await pool.connect();
          try {
            await client.query("BEGIN");
            await client.query("SELECT id FROM stress_items WHERE id = 1 FOR UPDATE");
            await sleep(250);
            await client.query("UPDATE stress_items SET updated_at = NOW() WHERE id = 1");
            await client.query("COMMIT");
          } catch {
            await client.query("ROLLBACK").catch(() => undefined);
            job.errors++;
          } finally {
            client.release();
          }
          job.requests++;
        });
        job.active--;
      }));
    }

    job.running = false;
  };

  void loop();
  setTimeout(() => {
    stopped = true;
  }, duration * 1000);
  return job;
}
