# Self-Hosting Guide — CS AGIL Finance (`/brasil`)

This guide covers deploying **CS AGIL Finance (`svenners/csagil`)** on the same VPS as **UK Ledger (`svenners/csltd_ledger`)** using Docker Compose and Caddy.

## Port Allocation
| App | Container | Host Binding | Public URL |
| :--- | :--- | :--- | :--- |
| UK Ledger (`csltd_ledger`) | `uk-ledger` | `127.0.0.1:3000` | `https://finance.charltonshaw.co.uk/` |
| CS AGIL (`csagil`) | `csagil` | `127.0.0.1:3001` | `https://finance.charltonshaw.co.uk/brasil` |
| CS AGIL PostgreSQL | `csagil-postgres` | *(internal Docker network only)* | *(not exposed)* |

---

## 1. Clone & Configure on the VPS
```bash
git clone https://github.com/svenners/csagil.git /opt/csagil
cd /opt/csagil

cp .env.example .env
```
Edit `.env` and set:
- `POSTGRES_PASSWORD`: a strong random password (e.g. `openssl rand -hex 24`)
- `TOKEN_ENCRYPTION_KEY`: `openssl rand -hex 32`
- `DEV_AUTH_BYPASS="false"`
- `GEMINI_API_KEY`: optional

Keep `NEXT_PUBLIC_BASE_PATH="/brasil"` and `APP_PORT="3001"`.

---

## 2. Start Docker Compose & Apply Schema
```bash
docker compose -f docker-compose.prod.yml up -d --build
```

Push the Drizzle schema to the new `csagil-postgres` database (run from a machine with Node & repo deps, or via a one-off container on the same Docker network):
```bash
docker run --rm -it \
  --network csagil_default \
  -v "$PWD:/app" -w /app \
  -e DATABASE_URL="postgres://csagil_user:<POSTGRES_PASSWORD>@postgres:5432/csagil_db" \
  node:22-bookworm-slim \
  sh -c "npm ci --ignore-scripts && npx drizzle-kit push --force"
```
*(Or if you have an existing Postgres dump to restore, skip `drizzle-kit push` and restore the dump in step 4 below.)*

---

## 3. Configure Caddy (`/etc/caddy/Caddyfile`)
Use `handle` (not `handle_path`) so the `/brasil` prefix is preserved when forwarded to Next.js:

```caddy
finance.charltonshaw.co.uk {
    handle /brasil* {
        reverse_proxy 127.0.0.1:3001
    }

    handle {
        reverse_proxy 127.0.0.1:3000
    }
}
```

Reload Caddy:
```bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

---

## 4. Migrating an Existing Database

### Option A: From an existing PostgreSQL database (Neon, Supabase, or local Docker)
```bash
# 1. Dump from your source database (use quotes around the URL)
pg_dump --no-owner --no-privileges --clean --if-exists \
  "<SOURCE_DATABASE_URL>" > csagil_dump.sql

# 2. Restore into the VPS csagil-postgres container
docker compose -f docker-compose.prod.yml exec -T postgres \
  psql -U csagil_user -d csagil_db < csagil_dump.sql

# 3. Ensure schema is up to date with the latest code (optional, safe to run)
# (run drizzle-kit push as shown in step 2)

# 4. Delete the temporary dump file once verified
rm -f csagil_dump.sql
```

### Option B: From legacy `csfinance`
Export your JSON backup from `csfinance`, log in to `https://finance.charltonshaw.co.uk/brasil`, and import it under **Settings → Restore from csfinance Backup JSON**.

---

## 5. Verification
```bash
# Local health check on the VPS
curl -fsS http://127.0.0.1:3001/brasil/api/health

# Public HTTPS health check
curl -fsS https://finance.charltonshaw.co.uk/brasil/api/health
```
Then open `https://finance.charltonshaw.co.uk/brasil` and verify login/registration and API requests work cleanly.

---

## 6. Daily PostgreSQL Backups (Cron)
Add to `crontab -e`:
```cron
0 3 * * * docker compose -f /opt/csagil/docker-compose.prod.yml exec -T postgres pg_dump -U csagil_user csagil_db | gzip > /var/backups/csagil_$(date +\%F).sql.gz && find /var/backups -name 'csagil_*.sql.gz' -mtime +30 -delete
```
