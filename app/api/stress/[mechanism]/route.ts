import { NextRequest } from "next/server";
import { getJobs, startJob, stopJob, type Mechanism } from "@/lib/stress";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function isMechanism(value: string): value is Mechanism {
  return value === "http" || value === "query" || value === "insert" || value === "lock";
}

export async function POST(request: NextRequest, context: { params: { mechanism: string } }) {
  const { mechanism } = context.params;
  if (!isMechanism(mechanism)) return Response.json({ error: "Mecanismo inválido" }, { status: 400 });
  const body = await request.json().catch(() => ({}));
  const action = body.action ?? "start";
  if (action === "stop") {
    stopJob(mechanism);
    return Response.json({ ok: true, jobs: getJobs() });
  }
  const connections = Math.min(Math.max(Number(body.connections) || 10, 1), 200);
  const duration = Math.min(Math.max(Number(body.duration) || 60, 5), 3600);
  const batchSize = Math.min(Math.max(Number(body.batchSize) || 1000, 10), 50000);
  await startJob(mechanism, connections, duration, batchSize);
  return Response.json({ ok: true, jobs: getJobs() });
}
