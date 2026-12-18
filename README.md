# Mini-Proyecto de Sistemas Operativos: Análisis de Rendimiento y Contención en WSL2 + Docker

Este repositorio documenta la arquitectura, scripts de automatización, consultas de diagnóstico y resultados cuantitativos obtenidos al evaluar el comportamiento de un sistema compuesto por **servidor web (Next.js/Node.js)**, **base de datos (PostgreSQL)** y **cómputo/IA (Jupyter/Python)** bajo diferentes escenarios de estrés, concurrencia y recuperación.

---

## 1. Entorno Experimental

* **Sistema Operativo / Kernel:** Ubuntu sobre WSL2 (`Linux 6.6.114.1-microsoft-standard-WSL2`)
* **Recursos del Host:** `6` vCPUs, `3.51 GiB` RAM, almacenamiento en `/dev/sdd`
* **Contenedores evaluados:**
  * `stress_next`: Servidor web y API (`/api/health` y `/api/stress`)
  * `stress_postgres`: Motor de base de datos PostgreSQL
  * `stress_jupyter`: Entorno de cómputo/IA (Python)
  * `stress_pgadmin`: Administración (sin actividad efectiva durante las pruebas)
* **Herramientas de observabilidad:** `vmstat`, `iostat`, `docker stats`, `ps`, `curl` y vistas internas de PostgreSQL (`pg_stat_activity`, `pg_locks`, `pg_stat_user_tables`).
* **Fecha de recolección:** `2026-12-17`

---

## 2. Estructura de Scripts y Evidencias

Todas las evidencias y scripts se ejecutaron desde `~/miniproyecto-so/evidencias`.

### 2.1 Escenarios de IA y concurrencia (`correr_ia.sh`)

Script utilizado para ejecutar y medir `ia_solo` (cálculo matricial en CPU dentro de `stress_jupyter`) y `web_bd_ia` (carga de IA simultánea con `query_flood`):

```bash
cat <<'EOF' > correr_ia.sh
#!/usr/bin/env bash
set -u

API="http://localhost:3000/api/stress"
HEALTH="http://localhost:3000/api/health"

medir_ia() {
  local NAME="$1"
  local CON_WEB="$2"
  local DUR=35

  echo "=========================================="
  echo ">>> ESCENARIO: $NAME (con_web=$CON_WEB)"
  echo "=========================================="

  # Inicia carga de IA (cálculo matricial en CPU) dentro de stress_jupyter
  docker exec -d stress_jupyter python3 -c "
import time, math
end = time.time() + $DUR
a = [float(i) for i in range(1, 2000)]
while time.time() < end:
    s = 0.0
    for x in a:
        s += math.sin(x) * math.cos(x)
"

  if [ "$CON_WEB" = "si" ]; then
    curl -s -X POST "$API/start" \
      -H "Content-Type: application/json" \
      -d "{\"mechanism\":\"query_flood\",\"connections\":10,\"durationSec\":$DUR,\"batchSize\":200}" > /dev/null
  fi

  sleep 6

  vmstat 2 10 > "vmstat_${NAME}.txt" &
  local PID_VM=$!
  iostat -xz 2 10 > "iostat_${NAME}.txt" &
  local PID_IO=$!

  sleep 4
  docker stats --no-stream > "docker_stats_${NAME}.txt"
  curl -s "$API/status" > "status_${NAME}.json"

  python3 - <<PYEOF > "latencia_${NAME}.txt"
import statistics, subprocess
vals = []
for _ in range(20):
    try:
        t = subprocess.check_output(
            ["curl", "-s", "-m", "5", "-o", "/dev/null", "-w", "%{time_total}", "$HEALTH"],
            text=True
        ).strip()
        vals.append(float(t) * 1000.0)
    except Exception:
        pass
if vals:
    vals.sort()
    p50 = statistics.median(vals)
    p95 = vals[int(0.95 * (len(vals) - 1))]
    print(f"p50={p50:.2f} ms | p95={p95:.2f} ms | n={len(vals)}")
else:
    print("p50=TIMEOUT | p95=TIMEOUT | n=0")
PYEOF

  wait "$PID_VM" "$PID_IO"

  if [ "$CON_WEB" = "si" ]; then
    curl -s -X POST "$API/stop" \
      -H "Content-Type: application/json" \
      -d '{"mechanism":"query_flood"}' > /dev/null
  fi

  sleep 6

  echo "--- Resumen $NAME ---"
  awk 'NR>2 && $1 ~ /^[0-9]+$/ {r+=$1; si+=$7; so+=$8; id+=$15; wa+=$16; n++} END {if(n) printf "VMSTAT: cpu_ocupada_prom=%.1f%% | r_prom=%.2f | wa_prom=%.1f%% | si_max=%d | so_max=%d\n", 100-(id/n), r/n, wa/n, si, so}' "vmstat_${NAME}.txt"
  awk '$1 ~ /^(sd|nvme|vd|dm-)/ {await+=$10; util+=$NF; n++} END {if(n) printf "IOSTAT: await_prom=%.2f ms | util_prom=%.1f%%\n", await/n, util/n}' "iostat_${NAME}.txt"
  cat "latencia_${NAME}.txt"
  python3 - <<PYEOF
import json
try:
    with open("status_${NAME}.json") as f:
        d = json.load(f)
    print(f"PG: active={d.get('pgActiveConnections')} | locks={d.get('pgWaitingLocks')} | host_ram={d.get('usedRamGb')}/{d.get('totalRamGb')}GB")
except Exception as e:
    print("PG: error leyendo status", e)
PYEOF
  cat "docker_stats_${NAME}.txt"
  echo ""
}

medir_ia "ia_solo" "no"
medir_ia "web_bd_ia" "si"
EOF

chmod +x correr_ia.sh
./correr_ia.sh | tee resumen_ia.txt
```

### 2.2 Comandos rápidos para Evidencias Gráficas (Tabla IV.D)

#### Figura 1 — Entorno y línea base
```bash
free -h && nproc && df -h /
docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
```

#### Figura 2 — Latencia baseline (`p50` / `p95`)
```bash
cat latencia_reposo.txt
```

#### Figura 3 — `pg_stat_activity` durante `Query Flood`
```bash
curl -s -X POST "http://localhost:3000/api/stress/start" -H "Content-Type: application/json" -d '{"mechanism":"query_flood","connections":10,"durationSec":30,"batchSize":200}' > /dev/null && \
sleep 3 && \
docker exec -it stress_postgres sh -c 'psql -U "${POSTGRES_USER:-$(ls /var/lib/postgresql | head -n1)}" -d "${POSTGRES_DB:-postgres}" -c "SELECT pid, usename, state, wait_event_type, wait_event, ROUND(EXTRACT(EPOCH FROM (now() - query_start))::numeric, 2) AS duracion_s, LEFT(REGEXP_REPLACE(query, E'\''\\s+'\'' , '\'' '\'' , '\''g'\''), 105) AS consulta FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND state = '\''active'\'' ORDER BY duracion_s DESC NULLS LAST;"' && \
curl -s -X POST "http://localhost:3000/api/stress/stop" -H "Content-Type: application/json" -d '{"mechanism":"query_flood"}' > /dev/null
```

#### Figura 4 — `iostat`, `docker stats` y filas insertadas durante `Insert Batch`
```bash
curl -s -X POST "http://localhost:3000/api/stress/start" -H "Content-Type: application/json" -d '{"mechanism":"insert_flood","connections":15,"durationSec":35,"batchSize":300}' > /dev/null && \
sleep 4 && iostat -xz 2 2 && docker stats --no-stream && \
docker exec -it stress_postgres sh -c 'psql -U "${POSTGRES_USER:-$(ls /var/lib/postgresql | head -n1)}" -d "${POSTGRES_DB:-postgres}" -c "SELECT relname AS tabla, n_tup_ins AS filas_insertadas, n_live_tup AS filas_vivas FROM pg_stat_user_tables ORDER BY n_tup_ins DESC;"' && \
curl -s -X POST "http://localhost:3000/api/stress/stop" -H "Content-Type: application/json" -d '{"mechanism":"insert_flood"}' > /dev/null
```

#### Figura 5 — `pg_stat_activity` / `pg_locks` durante `Lock Contention`
```bash
curl -s -X POST "http://localhost:3000/api/stress/start" -H "Content-Type: application/json" -d '{"mechanism":"lock_contention","connections":15,"durationSec":35,"batchSize":250}' > /dev/null && \
sleep 4 && \
docker exec -it stress_postgres sh -c 'psql -U "${POSTGRES_USER:-$(ls /var/lib/postgresql | head -n1)}" -d "${POSTGRES_DB:-postgres}" -c "SELECT a.pid, a.usename, a.state, a.wait_event_type, a.wait_event, l.locktype, l.mode, l.granted, ROUND(EXTRACT(EPOCH FROM (now() - a.query_start))::numeric, 2) AS duracion_s, LEFT(REGEXP_REPLACE(a.query, E'\''\\s+'\'' , '\'' '\'' , '\''g'\''), 80) AS consulta FROM pg_stat_activity a LEFT JOIN pg_locks l ON a.pid = l.pid WHERE a.pid <> pg_backend_pid() AND (a.wait_event_type = '\''Lock'\'' OR NOT l.granted) ORDER BY a.pid, l.granted;"' && \
curl -s -X POST "http://localhost:3000/api/stress/stop" -H "Content-Type: application/json" -d '{"mechanism":"lock_contention"}' > /dev/null
```

#### Figura 6 — Entrenamiento/cómputo IA en `stress_jupyter`
```bash
docker exec -d stress_jupyter python3 -c "import time, math; end = time.time() + 25; a = [float(i) for i in range(1, 3000)]; [sum(math.sin(x) * math.cos(x) for x in a) for _ in iter(lambda: time.time() < end, False)]" && \
sleep 3 && docker stats --no-stream && docker exec stress_jupyter ps -eo pid,ppid,%cpu,%mem,rss,cmd --sort=-%cpu | head -n 8
```

#### Figura 7 — Captura simultánea (`Web/BD + IA`)
```bash
curl -s -X POST "http://localhost:3000/api/stress/start" -H "Content-Type: application/json" -d '{"mechanism":"query_flood","connections":10,"durationSec":35,"batchSize":200}' > /dev/null && \
docker exec -d stress_jupyter python3 -c "import time, math; end = time.time() + 35; a = [float(i) for i in range(1, 3000)]; [sum(math.sin(x) * math.cos(x) for x in a) for _ in iter(lambda: time.time() < end, False)]" && \
sleep 4 && docker stats --no-stream && ps -eo pid,ppid,%cpu,%mem,comm --sort=-%cpu | head -n 10 && \
curl -s -X POST "http://localhost:3000/api/stress/stop" -H "Content-Type: application/json" -d '{"mechanism":"query_flood"}' > /dev/null
```

#### Figura 8 — Recuperación tras detener cargas (~2 minutos)
```bash
curl -s -X POST "http://localhost:3000/api/stress/stop" -H "Content-Type: application/json" -d '{"mechanism":"all"}' > /dev/null ; \
sleep 120 ; docker stats --no-stream ; vmstat 2 5 ; \
python3 -c "import statistics, subprocess; vals=[float(subprocess.check_output(['curl','-s','-m','5','-o','/dev/null','-w','%{time_total}','http://localhost:3000/api/health'],text=True))*1000 for _ in range(20)]; vals.sort(); print(f'p50={statistics.median(vals):.2f} ms | p95={vals[int(0.95*(len(vals)-1))]:.2f} ms')" ; \
docker exec -it stress_postgres sh -c 'psql -U "${POSTGRES_USER:-$(ls /var/lib/postgresql | head -n1)}" -d "${POSTGRES_DB:-postgres}" -c "SELECT count(*) AS sesiones_activas FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND state = '\''active'\'';"'
```

---

## 3. Resultados Consolidados

### Tabla IV.B — Comparación cuantitativa por escenario

| Escenario | CPU host / contenedor | RAM host / contenedor | PG active / locks | Latencia p95 |
| :--- | :--- | :--- | :--- | :--- |
| **Reposo** | Host `8.7%` (`r_prom=1.20`). `stress_next` `0.00%`, `stress_postgres` `0.00%`, `stress_jupyter` `1.18%` | Host `0.96 / 3.51 GB`. `stress_next` `44.43MiB`, `stress_postgres` `55.65MiB`, `stress_jupyter` `138.3MiB` | `1` activa / `0` bloqueos | `36.37 ms` (`p50=19.70 ms`) |
| **HTTP Flood** | Host `37.9%` (`r_prom=2.50`). `stress_next` `167.22%`, `stress_postgres` `0.00%`, `stress_jupyter` `0.00%` | Host `1.07 / 3.51 GB`. `stress_next` `153MiB`, `stress_postgres` `58.81MiB`, `stress_jupyter` `136.3MiB` | `1` activa / `0` bloqueos | `939.54 ms` (`p50=215.18 ms`) |
| **Query Flood** | Host `55.5%` (`r_prom=4.50`). `stress_postgres` `162.54%`, `stress_jupyter` `118.57%`, `stress_next` `114.30%` | Host `1.09 / 3.51 GB`. `stress_postgres` `81.45MiB`, `stress_next` `150.2MiB`, `stress_jupyter` `153.6MiB` | `1` activa / `0` bloqueos | `88.41 ms` (`p50=61.13 ms`) |
| **Insert Batch** | Host `68.7%` (`r_prom=10.10`). `stress_postgres` `315.65%`, `stress_jupyter` `133.17%`, `stress_next` `55.42%` | Host `1.12 / 3.51 GB`. `stress_postgres` `116.8MiB`, `stress_next` `150.3MiB`, `stress_jupyter` `136.4MiB` | `15` activas / `4` bloqueos | `80.53 ms` (`p50=31.39 ms`) |
| **Lock Contention** | Host `11.9%` (`r_prom=1.20`). `stress_jupyter` `66.35%`, `stress_next` `3.69%`, `stress_postgres` `3.46%` | Host `1.13 / 3.51 GB`. `stress_postgres` `139.8MiB`, `stress_next` `150.4MiB`, `stress_jupyter` `136.5MiB` | `14` activas / `13` bloqueos | `88.51 ms` (`p50=19.35 ms`) |
| **IA solo** | Host `24.1%` (`r_prom=1.80`). `stress_jupyter` `151.38%`, `stress_next` `0.00%`, `stress_postgres` `0.00%` | Host `1.01 / 3.51 GB`. `stress_jupyter` `140.2MiB`, `stress_postgres` `106.4MiB`, `stress_next` `55.49MiB` | `1` activa / `0` bloqueos | `45.16 ms` (`p50=22.15 ms`) |
| **Web/BD + IA** | Host `66.7%` (`r_prom=7.60`). `stress_postgres` `124.24%`, `stress_jupyter` `112.40%`, `stress_next` `99.55%` | Host `1.04 / 3.51 GB`. `stress_postgres` `122.8MiB`, `stress_jupyter` `140MiB`, `stress_next` `62.2MiB` | `5` activas / `0` bloqueos | `79.23 ms` (`p50=33.58 ms`) |
| **Recuperación (2 min)** | Host `12.5%` (`r_prom=0.90`). `stress_postgres` `1.53%`, `stress_jupyter` `0.01%`, `stress_next` `0.00%` | Host `1.01 / 3.51 GB`. `stress_postgres` `106.2MiB`, `stress_jupyter` `136.5MiB`, `stress_next` `54.55MiB` | `1` activa / `0` bloqueos | `20.78 ms` (`p50=16.12 ms`) |

### Tabla IV.C — Swap e I/O

| Escenario | `vmstat` `si` / `so` | `iostat` `await` / `%util` | Docker `BLOCK I/O` | Observación |
| :--- | :--- | :--- | :--- | :--- |
| **Reposo** | `si_max=0` / `so_max=1` (`wa_prom=0.1%`) | `w_await` prom. `21.07 ms`, `%util` prom. `2.20%` (`sdd`/`sdg`) | `stress_next`: `1.81MB / 4.1kB`; `stress_postgres`: `40MB / 66.3kB`; `stress_jupyter`: `92.8MB / 12.3kB` | Línea base estable |
| **Insert Batch** | `si_max=0` / `so_max=1` (`wa_prom=2.3%`) | `await_prom=4.51 ms` / `util_prom=19.8%` | `stress_postgres`: `40.3MB / 195MB` (hasta `1.59GB` en corrida de evidencias) | Mayor `%util` y escritura acumulada; `2,891,700` filas en `stress_orders` |
| **IA solo** | `si_max=0` / `so_max=1` (`wa_prom=0.0%`) | `await_prom=3.96 ms` / `util_prom=0.4%` | `stress_jupyter`: `92.9MB / 12.3kB`; `stress_postgres`: `40.3MB / 399MB` | Carga de CPU sin espera de I/O |
| **Web/BD + IA** | `si_max=0` / `so_max=1` (`wa_prom=0.1%`) | `await_prom=7.30 ms` / `util_prom=1.4%` | `stress_postgres`: `40.3MB / 399MB`; `stress_jupyter`: `92.9MB / 12.3kB` | Reparto concurrente de CPU (`r_prom=7.60`) |
| **Recuperación** | `si_max=0` / `so_max=1` (`wa_prom=0.3%`) | `await_prom=6.75 ms` / `util_prom=1.2%` | `stress_postgres`: `40.3MB / 353MB` (hasta `1.81GB` acumulado) | Retorno estable sin paginación entrante (`si=0`) |

---

## 4. Conclusiones y Mitigaciones Propuestas

1. **HTTP Flood** generó la mayor degradación de latencia (`p95 = 939.54 ms`) al saturar el event loop de `stress_next` (`167.22%` CPU) con un pico `so_max = 221`.
2. **Insert Batch** presentó la mayor presión de cola de ejecución (`r_prom = 10.10`, CPU host `68.7%`) y escritura sostenida en disco (`%util = 19.8%`).
3. **Lock Contention** demostró que una baja utilización de CPU (`11.9%`) puede coexistir con alta latencia (`p95 = 88.51 ms`) debido a serialización lógica (`13` de `14` sesiones esperando `AccessExclusiveLock` / `ShareLock` en `FOR UPDATE`).
4. **Mitigaciones propuestas (sin medición posterior):**
   * Limitar núcleos de `stress_jupyter` (`--cpus` / `cpuset`) para proteger la latencia web y de BD.
   * Reducir resolución (`IMG_RESIZE`), tamaño de lote y `workers` en cargas reales de IA para acotar el pico de RAM (`RSS`) en hosts de `3.51 GiB`.
   * Ajustar prioridades con `nice`/`renice` o `ionice` para tareas interactivas bajo saturación de CPU (no sustituye el rediseño de transacciones cortas para resolver bloqueos en BD).