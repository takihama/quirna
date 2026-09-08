# ADR-0007: Hosting — VPS propio + Coolify self-hosted, no PaaS gestionado

## Status

accepted

## Context

ZUR-5 (prod launch: hosting & infra) requiere elegir dónde correr `apps/api`
(runtime Bun) y `apps/dashboard` (estático). Las opciones evaluadas:

- **PaaS gestionado** (Railway, Fly.io, Render): deploy simple, TLS y
  volúmenes gestionados, pero más caro por servicio, y el argumento de
  "quiero un solo lugar donde meter cualquier otro proyecto side" no es
  exclusivo de este camino — Railway/Fly también permiten correr múltiples
  servicios en una misma cuenta.
- **VPS pelado** (Hetzner, DigitalOcean): el más barato, pero implica asumir
  a mano TLS/certs, que el volumen de `data/quirna.sqlite` sobreviva a
  redeploys, zero-downtime deploy, parches de seguridad del SO, backups de
  la SQLite, y observabilidad básica (logs, restart si se cuelga). Es
  DevOps real, no solo "subir el código".
- **Coolify/Dokploy cloud (pago)**: son la misma herramienta self-hosted,
  pero con el panel de control alojado por el proveedor en vez de por
  nosotros. El VPS de abajo se sigue pagando y gestionando igual — lo único
  que compra el plan pago es no mantener la instancia de Coolify en sí
  (updates, backups de su config, soporte, gestión multi-servidor). Con un
  solo VPS y un dueño, ese valor no justifica ~$5-25/mes hoy.

## Decision

**VPS barato (Hetzner CX22 o similar, ~€4-5/mes) + Coolify self-hosted
(gratis, open source) encima.**

Coolify da TLS automático (Caddy/Let's Encrypt), deploy por git push,
volúmenes persistentes para la SQLite, y una UI donde meter cualquier otro
proyecto en la misma caja — sin pagar de más por PaaS gestionado, y sin
reinventar nginx/certbot/systemd a mano como en un VPS pelado.

Seguimos siendo responsables de: actualizar el SO, vigilar que el servicio
no se caiga, y backups de la SQLite (ver §2 de
`docs/production-launch-todo.md`) — Coolify no resuelve eso, solo evita
reinventar TLS/deploy/volúmenes.

## Consequences

- ZUR-5 se implementa como: provisionar VPS → instalar Coolify → apuntar
  `apps.quirna.com` / `console.quirna.com` / `quirna.com` (ADR-0008,
  `apps/site`) vía Coolify → conectar el volumen persistente para
  `data/quirna.sqlite`.
- El plan pago de Coolify/Dokploy queda descartado por ahora; se
  reconsidera solo si en algún momento se gestionan varios servidores o
  clientes y el mantenimiento del panel empieza a pesar.
- No resuelve backup/durabilidad de SQLite (ADR pendiente / §2 del TODO) —
  sigue siendo una decisión aparte (persistir + litestream vs migrar a
  Postgres/Turso).
