# Self-Hosting Guide — CS AGIL Finance (`/brasil`)

This guide covers deploying **CS AGIL Finance** (`svenners/csagil`) on the same Fasthosts Linux VPS as `svenners/csltd_ledger` (*UK Ledger Pro v2*), served at **`https://finance.charltonshaw.co.uk/brasil`** behind **Caddy**.

## 1. Port & Container Layout
| App | Directory on VPS | Internal Bind | Public URL |
| :--- | :--- | :--- | :--- |
| UK Ledger (`svenners/csltd_ledger`) | `~/uk-ledger-v2` | `127.0.0.1:3000` | `https://finance.charltonshaw.co.uk` |
| CS Agil (`svenners/csagil`) | `~/csagil` | `127.0.0.1:3001` | `https://finance.charltonshaw.co.uk/brasil` |
| CS Agil PostgreSQL 18 | Docker network only | Not exposed on host | Internal (`postgres:5432`) |

## 2. Initial Server Setup (One-Time)
```bash
# 1. Clone the repository on the VPS
git clone https://github.com/svenners/csagil.git ~/csagil
cd ~/csagil

# 2. Create .env from template
cp .env.example .env

# 3. Generate a strong PostgreSQL password and put it in .env
openssl rand -hex 24
nano .env
# Set POSTGRES_PASSWORD=<generated-password>
# Keep NEXT_PUBLIC_BASE_PATH="/brasil" and COOKIE_SECURE="true"
# Optionally set GEMINI_API_KEY and TOKEN_ENCRYPTION_KEY (preserve TOKEN_ENCRYPTION_KEY if migrating saved Google Drive connections)

# 4. Build and start PostgreSQL + CS Agil
docker compose up -d --build --wait
```

## 3. Migrate an Existing PostgreSQL Dump
Upload your `.dump`, `.backup`, `.sql`, or `.sql.gz` file to the VPS (e.g., via `scp csagil.dump user@vps:~/csagil-backup.dump`), then run:
```bash
cd ~/csagil
./scripts/restore-db.sh ~/csagil-backup.dump
```
The script will:
1. Stop the `csagil` web container (keeping PostgreSQL up).
2. Reset the `public` schema cleanly and restore the dump (stripping cloud-provider `OWNER TO` / `GRANT` lines so Neon/Supabase/RDS dumps import cleanly).
3. Restart `csagil` and print row counts for every table so you can confirm the data migrated intact.

*(If starting fresh without a dump instead, push the Drizzle schema once: `docker compose run --rm ...` or `DATABASE_URL=... npx drizzle-kit push`.)*

## 4. Caddy Reverse Proxy (`/etc/caddy/Caddyfile`)
Add a `handle /brasil*` block **before** the fallback `handle` for `uk-ledger`.
Use `handle` (not `handle_path`) so the `/brasil` prefix is preserved for Next.js `basePath`:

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

Validate and reload Caddy:
```bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

Verify live health:
```bash
curl -fsS https://finance.charltonshaw.co.uk/brasil/api/health
```

## 5. GitHub Actions Auto-Deploy
In GitHub (`svenners/csagil` → **Settings → Secrets and variables → Actions**), add the same 4 repository secrets used by `svenners/csltd_ledger`:
- `VPS_HOST`
- `VPS_USER`
- `VPS_SSH_KEY`
- `VPS_PORT` (defaults to `22` if omitted)

Every push to `main` (or manual `workflow_dispatch`) will run TypeScript checks, Vitest, a `/brasil` production build, and deploy automatically via SSH to `~/csagil`.

## 6. Backups
Run a compressed `pg_dump` backup anytime (or schedule via `crontab -e`):
```bash
cd ~/csagil
./scripts/backup-db.sh
# Saves to ~/csagil/backups/csagil-YYYYMMDD-HHMMSS.dump
```
