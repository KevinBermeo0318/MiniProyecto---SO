# Servidor de Aplicaciones Bajo Estrés

Aplicación Next.js 14 con App Router y PostgreSQL para generar y observar cargas HTTP, SQL y de bloqueos.

## Requisitos

- Docker Desktop con integración Linux.
- 8 GB de RAM libres recomendados.
- Puertos disponibles: 3000, 5050, 5432 y 8888.

## Instalación

```bash
docker compose up -d --build
docker compose ps
```

Accesos:

- Dashboard: <http://localhost:3000>
- PgAdmin: <http://localhost:5050>
- JupyterLab: <http://localhost:8888> con token `stress`
- PostgreSQL: `localhost:5432`, base `stresslab`, usuario `stress`, contraseña `stress`

## Mecanismos

1. **HTTP Flood:** crea workers que solicitan `/api/ping` concurrentemente. Aumenta trabajo de Node.js y el event loop.
2. **Query Flood:** ejecuta JOINs y agregaciones sobre `stress_items` en paralelo. Incrementa CPU y actividad de PostgreSQL.
3. **Insert Batch:** abre transacciones, genera muchas filas y las confirma. Ejercita WAL, procesos de PostgreSQL y I/O.
4. **Lock Contention:** varias transacciones solicitan `SELECT FOR UPDATE` sobre las mismas filas y muestran `lock wait`.

Todos los mecanismos tienen parámetros de conexiones, duración y, para inserción, tamaño de lote.

## Monitoreo

Ejecutar las herramientas desde una terminal Linux o WSL:

```bash
htop
watch -n1 'docker stats --no-stream'
vmstat 2 60 > vmstat_estres.txt
iostat -xz 2 10
docker top stress_next
docker top stress_postgres
```

Diagnóstico PostgreSQL:

```sql
SELECT state, count(*) FROM pg_stat_activity GROUP BY state;
SELECT pid, now()-query_start AS duration, state, wait_event_type,
       left(query, 100)
FROM pg_stat_activity
WHERE state <> 'idle'
ORDER BY duration DESC;
SELECT pid, relation::regclass, mode, granted
FROM pg_locks
WHERE NOT granted;
```

## Notebook

El notebook incluido es `notebooks/training_ai_model.ipynb`. Ajustar `IMG_RESIZE` según la RAM: 1500 para 8 GB, 2000 para 12 GB y 2500 para 16 GB o más. Mantener `BATCH_SIZE=1` sin GPU.

## Optimización

Ejemplo de limitación del Jupyter después de observar saturación:

```bash
docker update --cpus 1.0 --memory 3g stress_jupyter
```

El proceso de entrenamiento puede disminuir prioridad con:

```bash
docker exec stress_jupyter sh -c 'ps aux'
renice -n 10 -p <PID>
```

## Detener

Use el botón correspondiente en el dashboard y, al finalizar, detenga los servicios:

```bash
docker compose down
```
