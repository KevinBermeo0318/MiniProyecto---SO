import { pool } from "@/lib/db";
import { getJobs } from "@/lib/stress";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const startedCpu = process.cpuUsage();
const startedAt = process.hrtime.bigint();

export async function GET() {
  let dbActive = 0;
  let dbIdle = 0;
  let dbLockWait = 0;
  try {
    const result = await pool.query(`
      SELECT count(*) FILTER (WHERE state = 'active') AS active,
             count(*) FILTER (WHERE state = 'idle') AS idle,
             count(*) FILTER (WHERE wait_event_type = 'Lock') AS lock_wait
      FROM pg_stat_activity
      WHERE datname = current_database()
    `);
    dbActive = Number(result.rows[0].active);
    dbIdle = Number(result.rows[0].idle);
    dbLockWait = Number(result.rows[0].lock_wait);
  } catch {
    // The dashboard remains available while PostgreSQL starts.
  }

  const elapsedMicroseconds = Number(process.hrtime.bigint() - startedAt) / 1000;
  const usage = process.cpuUsage(startedCpu);
  const cpuPercent = elapsedMicroseconds > 0
    ? Math.min(100, ((usage.user + usage.system) / elapsedMicroseconds) * 100)
    : 0;
  const memory = process.memoryUsage();

  return Response.json({
    nodeCpuPercent: Number(cpuPercent.toFixed(2)),
    nodeMemoryMb: Number((memory.rss / 1024 / 1024).toFixed(2)),
    dbActive,
    dbIdle,
    dbLockWait,
    jobs: getJobs()
  });
}
