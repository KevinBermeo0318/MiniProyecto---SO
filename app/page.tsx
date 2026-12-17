"use client";

import { useEffect, useState } from "react";

type Job = { running: boolean; requests: number; errors: number; active: number };
type Metrics = {
  nodeCpuPercent: number;
  nodeMemoryMb: number;
  dbActive: number;
  dbIdle: number;
  dbLockWait: number;
  jobs: Record<string, Job>;
};

const definitions = [
  { id: "http", title: "HTTP Flood", description: "Peticiones concurrentes al endpoint /api/ping.", className: "http", batch: false },
  { id: "query", title: "Query Flood", description: "JOIN, agregación y ordenamiento pesado en PostgreSQL.", className: "query", batch: false },
  { id: "insert", title: "Insert Batch", description: "Transacciones y escritura masiva al WAL.", className: "insert", batch: true },
  { id: "lock", title: "Lock Contention", description: "Filas bloqueadas con SELECT FOR UPDATE.", className: "lock", batch: false }
] as const;

export default function Dashboard() {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [config, setConfig] = useState<Record<string, { connections: number; duration: number; batchSize: number }>>(
    Object.fromEntries(definitions.map((item) => [item.id, { connections: 20, duration: 60, batchSize: 1000 }]))
  );

  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      try {
        const response = await fetch("/api/metrics", { cache: "no-store" });
        if (response.ok && alive) setMetrics(await response.json());
      } catch {
        // Keep the last valid metrics during a transient network failure.
      }
    };
    refresh();
    const timer = setInterval(refresh, 1000);
    return () => { alive = false; clearInterval(timer); };
  }, []);

  const control = async (mechanism: string, action: "start" | "stop") => {
    await fetch(`/api/stress/${mechanism}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...config[mechanism] })
    });
  };

  const change = (mechanism: string, field: "connections" | "duration" | "batchSize", value: string) => {
    setConfig((current) => ({
      ...current,
      [mechanism]: { ...current[mechanism], [field]: Number(value) }
    }));
  };

  return (
    <main className="shell">
      <header>
        <div>
          <h1>Servidor bajo estrés</h1>
          <p className="subtitle">Laboratorio de procesos, PostgreSQL, CPU, RAM y I/O</p>
        </div>
        <span className="badge">Next.js 14 · PostgreSQL 16</span>
      </header>

      <section className="metrics">
        <div className="metric"><span>CPU Node.js</span><strong>{metrics?.nodeCpuPercent.toFixed(1) ?? "0.0"}%</strong></div>
        <div className="metric"><span>RAM Node.js</span><strong>{metrics?.nodeMemoryMb.toFixed(0) ?? "0"} MB</strong></div>
        <div className="metric"><span>PostgreSQL</span><strong>{metrics?.dbActive ?? 0} activas · {metrics?.dbLockWait ?? 0} locks</strong></div>
      </section>

      <section className="grid">
        {definitions.map((item) => {
          const job = metrics?.jobs[item.id];
          const values = config[item.id];
          return (
            <article className={`card ${item.className}`} key={item.id}>
              <div className="card-head">
                <div>
                  <h2>{item.title}</h2>
                  <p className="subtitle">{item.description}</p>
                </div>
                <span className={`badge ${job?.running ? "on" : ""}`}>{job?.running ? "ACTIVO" : "DETENIDO"}</span>
              </div>
              <div className="controls">
                <label>Conexiones<input type="number" min="1" max="200" value={values.connections} onChange={(event) => change(item.id, "connections", event.target.value)} /></label>
                <label>Duración (s)<input type="number" min="5" max="3600" value={values.duration} onChange={(event) => change(item.id, "duration", event.target.value)} /></label>
                {item.batch
                  ? <label>Filas/lote<input type="number" min="10" max="50000" value={values.batchSize} onChange={(event) => change(item.id, "batchSize", event.target.value)} /></label>
                  : <label>Workers<input type="number" value={values.connections} readOnly /></label>}
              </div>
              <div className="actions">
                <button onClick={() => control(item.id, "start")} disabled={job?.running}>Iniciar</button>
                <button className="stop" onClick={() => control(item.id, "stop")} disabled={!job?.running}>Detener</button>
              </div>
              <div className="stats">
                <div><span>Operaciones</span><strong>{job?.requests ?? 0}</strong></div>
                <div><span>Activos</span><strong>{job?.active ?? 0}</strong></div>
                <div><span>Errores</span><strong>{job?.errors ?? 0}</strong></div>
              </div>
            </article>
          );
        })}
      </section>
    </main>
  );
}
