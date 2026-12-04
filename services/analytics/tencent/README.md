# Tencent analytics service

This independent service reuses the existing anonymous collector, schema and admin UI.
It has no dependency on gallery model requests, image jobs or editable exports.

- Public collector: `https://analysis.topconf-paper-figure-gallery.cn/stats/collect`
- Owner dashboard: `https://analysis.topconf-paper-figure-gallery.cn/stats/admin`
- Node 22 / SQLite, loopback-only port 8091, Caddy `/stats/*` reverse proxy.
- Service user: `gallery-analytics`; code: `/opt/gallery-analytics/current`.
- Database and root-provisioned secrets: `/var/lib/gallery-analytics/` (private).
- Preserve `VISITOR_SECRET` during migration to retain UV identity. Preserve the existing
  password hash and session signing secret; use a separate `__Host-gallery_stats` cookie.
- Exact allowed gallery origins and original payload validation remain unchanged.
- Caddy must overwrite `X-Gallery-Client-IP` with `{remote_host}`. Never expose 8091 publicly.
- Country lookup uses a local IPtoASN country range snapshot (PDDL public domain,
  https://iptoasn.com/). IP addresses are used transiently, never stored in events.
  An authenticated legacy bridge preserves the original Cloudflare country classification.
- `legacy-bridge.mjs` is deployed only at the old Worker URL: old collectors forward to
  Tencent with event IDs intact; old admin links redirect. New pages bypass the Worker.
- Daily online SQLite backups retain 14 copies. Secrets are excluded from database backups.
- Imports must use `INSERT OR IGNORE` by event ID, preserving concurrent live traffic.
- PV = page views; UV = anonymous visitors; uses = generation starts, not successful model
  completions. Browser privacy tools or lost requests can still cause missing analytics.

Validation: `node --test services/analytics/test-worker.mjs services/analytics/tencent/test-server.mjs`.
No model calls or test API keys are needed for analytics verification.
