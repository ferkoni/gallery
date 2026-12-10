# Gallery

A self-hostable photo management app. Organise images into albums, tag and favourite them, search your library, and download a whole album as a zip. Images live in your own S3 bucket, not on the server. Built with React and Rails.

## Self-hosting

### Requirements

- Docker with the Compose plugin
- `curl` and `openssl` — the install script uses both and exits early if either is missing
- An S3 bucket for image storage, plus an access key that can read and write it, and a lifecycle rule that clears `downloads/` (see [Album downloads](#album-downloads))
- Optional, for AI search: an x86-64 host, ideally with an NVIDIA GPU — see [Enabling AI search](#enabling-ai-search)

> Image storage is **not** included. Each user enters their own S3 credentials on the Settings page, so an AWS account (or another S3-compatible provider) is required for now. Support for a bundled MinIO service, which would remove that dependency, is planned.

### Install

```bash
mkdir gallery && cd gallery
curl -sSL https://github.com/ferkoni/gallery/releases/latest/download/install.sh | bash
```

The script checks prerequisites, downloads `docker-compose.yml`, `docker-compose.cpu.yml` and `setup.sh`, generates secrets into `.env`, pulls the images, starts everything, and prompts for the email and password of your first account.

The app is then at **http://localhost:8080**. Log in and add your S3 credentials on the Settings page before uploading anything.

Four containers start: `nginx` (serves the built frontend and proxies the API, the only one with a published port), `api`, `worker` (background jobs such as album downloads), and `db` (PostgreSQL, storing its data in a `postgres_data` volume). A fifth, `inference`, runs the optional AI search and does not start by default — see [Enabling AI search](#enabling-ai-search).

**Photo size.** Uploads are capped at 25 MB per photo, and a larger file is refused with a message naming the limit. If you put your own reverse proxy in front of Gallery, give it a body-size limit of at least that: an out-of-the-box nginx allows 1 MB, which refuses most photos taken on a phone (`client_max_body_size 30m;`).

### Album downloads

Downloading a folder builds a zip **in your own bucket**, under `downloads/<user id>/<download id>/album.zip`. The browser fetches it through a link that expires after 15 minutes. Gallery never deletes the zip afterwards, so without the rule below every download stays in the bucket for good, as a second copy of those photos that you pay to store.

Give the bucket a lifecycle rule that expires objects under the `downloads/` prefix after **1 day**. That is long enough for any download to finish and short enough that a zip costs a day's storage. Each person using Gallery sets this on their own bucket, since that is where their zips go.

In the AWS console: the bucket → **Management** → **Create lifecycle rule**, scope it to the prefix `downloads/`, and choose **Expire current versions of objects** after 1 day. With the AWS CLI:

```bash
aws s3api put-bucket-lifecycle-configuration --bucket YOUR-BUCKET --lifecycle-configuration '{
  "Rules": [{
    "ID": "gallery-downloads",
    "Filter": { "Prefix": "downloads/" },
    "Status": "Enabled",
    "Expiration": { "Days": 1 }
  }]
}'
```

That command **replaces** any lifecycle rules the bucket already has, so on a bucket with rules of its own, add this one in the console instead. Other S3-compatible providers have an equivalent: look for "lifecycle" or "object expiration" in their settings. On a versioned bucket, expiring the current version leaves a noncurrent one behind; add a noncurrent-version expiration to the same rule if you want those gone too.

### Reaching it from another machine

If you browse the app from anywhere other than the host itself — the usual case for a home server — set `CORS_ALLOWED_ORIGINS` in `.env` to the address you actually type, then restart:

```bash
CORS_ALLOWED_ORIGINS=http://192.168.1.50:8080   # in .env, comma-separated for several
docker compose up -d
```

Skipping this is a quiet failure: pages load and uploads work, but album downloads never finish, because the browser's WebSocket is refused.

If you put your own reverse proxy in front of Gallery (for TLS, say), Gallery sees every request as coming from that proxy, so login throttling applies to everyone behind it at once.

### Adding people

There is no sign-up page: every account is made on the host. `install.sh` makes the first one. To add another:

```bash
EMAIL=them@example.com PASSWORD='a password' \
  docker compose exec -T -e EMAIL -e PASSWORD api bin/rails users:create
```

`-e EMAIL -e PASSWORD` with no values copies them from the command's environment, so the password never appears on the `docker` command line. Each person sees only their own folders and photos, and connects their own S3 bucket in Settings. To see who has an account:

```bash
docker compose exec api bin/rails runner 'puts User.pluck(:email)'
```

### Enabling AI search

By default, search matches photo titles and tags. AI search also finds photos by what is in them — "dog on a beach" finds that photo whatever it is called. On a 235-photo personal library it moved P@5 from 0.05 to 0.62 against a hand-judged answer key ([`eval/README.md`](eval/README.md)).

It runs in a fifth container, `inference`, which does not start unless you ask for it. Set both of these in `.env`:

```bash
INFERENCE_MODE=local
COMPOSE_PROFILES=inference
```

An `.env` from a recent install already has them, switched off, under an `# AI search` comment; an older one needs them added. Then:

```bash
docker compose up -d
```

That starts `inference` and recreates `api` and `worker`, which read `INFERENCE_MODE`. `docker compose ps` now lists five containers.

**Both lines are needed, and either one alone fails silently.** `COMPOSE_PROFILES` without `INFERENCE_MODE=local` runs a healthy container that nothing uses. `INFERENCE_MODE=local` without the container leaves search on titles and tags, and stores new uploads without indexing them; the only sign is a warning in `docker compose logs api` at startup: `inference: dimension check skipped, adapter unavailable`.

The first start downloads about 1.4 GB of model weights. While it does, `docker compose ps` shows `inference` as `health: starting` and then, after about three minutes, `unhealthy` — expected until the download finishes, after which it turns `healthy` on its own (5 to 12 minutes in testing, depending on the connection). Once it is healthy, index the photos you already have — including any uploaded while it was starting:

```bash
docker compose exec api bin/rails inference:backfill   # queues the work
docker compose exec api bin/rails inference:status     # progress
```

Hardware:

- **An NVIDIA GPU is used if there is one** and Docker can reach it (the NVIDIA Container Toolkit). Otherwise, also set this in `.env` to run the container on the CPU — about 3x slower per photo, which for a personal library means a longer backfill rather than a slower gallery:
  ```bash
  COMPOSE_FILE=docker-compose.yml:docker-compose.cpu.yml
  ```
  Its log then opens with `WARNING: The NVIDIA Driver was not detected`. That is expected on this path, and harmless.
- **AMD, Intel and Apple GPUs are not used.** Those hosts take the CPU path above.
- **x86-64 only.** The image is not built for ARM, so a Raspberry Pi, an ARM NAS or VPS, or an Apple Silicon Mac cannot run AI search yet. The rest of the gallery is unaffected.
- **The image is a multi-GB download**, on the CPU path too.

Everything about the container itself — the model, its API, its settings and benchmarks — is in [`sidecar/README.md`](sidecar/README.md).

### Update

Re-run the install command. `setup.sh` will not overwrite an existing `.env`, the account prompt is skipped once a user exists, and database migrations run automatically on start. With AI search enabled, this updates `inference` too; there is nothing extra to run.

Photos uploaded before thumbnails existed load at full size in the album grid until they have one. Generate them once after updating — safe to re-run, and it lists any photo it could not process:

```bash
docker compose exec api bin/rails images:backfill_thumbnails
docker compose exec api bin/rails images:thumbnail_status   # how many have one
```

```bash
curl -sSL https://github.com/ferkoni/gallery/releases/latest/download/install.sh | bash
```

### Configuration

All configuration lives in `.env` (created by `setup.sh`, mode `600`):

| Variable | Description |
|---|---|
| `POSTGRES_PASSWORD` | Generated on first run |
| `GALLERY_API_DATABASE_PASSWORD` | Generated on first run — the same value as `POSTGRES_PASSWORD`; the database is created with one and connected to with the other, so change both together or neither |
| `SECRET_KEY_BASE` | Generated on first run |
| `ACTIVE_RECORD_ENCRYPTION_*` | Generated on first run — **back these up**, they are the only way to decrypt your stored S3 credentials |
| `CORS_ALLOWED_ORIGINS` | Address(es) you reach the app on — defaults to `http://localhost:8080` |
| `INFERENCE_MODE` | `none` (default) or `local` — see [Enabling AI search](#enabling-ai-search) |
| `COMPOSE_PROFILES` | `inference` starts the AI search container; nothing uses it unless `INFERENCE_MODE=local` |
| `COMPOSE_FILE` | `docker-compose.yml:docker-compose.cpu.yml` runs that container on the CPU, for hosts without an NVIDIA GPU |
| `INFERENCE_ENDPOINT` | Defaults to `http://inference:8000`; change it only to use an AI search container running elsewhere |
| `MODEL_NAME` | Defaults to `xlm-roberta-base-ViT-B-32`; read [`sidecar/README.md`](sidecar/README.md) before changing this or the next |
| `MODEL_PRETRAINED` | Defaults to `laion5b_s13b_b90k` |

### Privacy: photo metadata

Photos straight off a phone carry EXIF metadata — GPS coordinates accurate to a few
metres, the capture timestamp, the camera make, model and serial number, and an
embedded thumbnail that is a full second copy of the image. Shared as a link, a photo
shares all of it.

**Gallery strips metadata from every photo as it is uploaded** — EXIF, XMP, IPTC,
comments, and anything appended after the image, such as a motion photo's video. What
reaches your bucket is the image exactly as it was encoded, and nothing else: the photo
is never re-compressed, and animations keep every frame. Two things are deliberately
kept:

- **The ICC colour profile.** Removing it would make wide-gamut photos render as sRGB —
  a visible desaturation, with no error to explain it.
- **Orientation**, as the one tag left in a JPEG, so that a portrait photo stays portrait
  without being re-compressed. (A PNG or WebP carrying an orientation is rotated instead,
  losslessly.)

Two limits worth stating plainly:

- **Photos uploaded before this shipped keep their metadata.** Rewriting objects already
  in your bucket is not something the app does on its own. To clear them, re-upload.
- **Stripping happens server-side**, so the original bytes do travel from your browser to
  your Gallery instance. On a self-hosted install that is your own machine.

### Stop / remove

```bash
docker compose down        # stop containers
docker compose down -v     # stop and delete all data
```

---

## Local development

### Prerequisites

- Ruby 3.4 (see `gallery-api/.ruby-version`)
- Node.js 24 (see `gallery-app/.nvmrc`)
- libvips, which the API's `ruby-vips` gem loads at boot, so every `rails` command fails without it (`LoadError: Could not open library 'vips.so.42'`). On Debian or Ubuntu: `sudo apt install libvips42`
- Docker with the Compose plugin, for PostgreSQL. On Linux, to run `docker` without `sudo`, follow Docker's [post-installation steps](https://docs.docker.com/engine/install/linux-postinstall/). Joining the `docker` group takes effect only in a new login session, and that includes a terminal or editor that was already open.

PostgreSQL must have the [pgvector](https://github.com/pgvector/pgvector) extension available, **version 0.8 or later** — `db/schema.rb` enables it, so `db:migrate` and `db:schema:load` both fail without it. The 0.8 minimum is for iterative index scans, which keep filtered vector search from silently returning too few rows. The bundled `gallery-api/docker-compose.yml` uses `pgvector/pgvector:0.8.7-pg16` and needs no extra setup; a system-installed PostgreSQL needs the extension added separately.

That container publishes port 5432, so a PostgreSQL already installed on the machine and running there stops it from starting (`failed to bind host port 0.0.0.0:5432/tcp: address already in use`). Stop it first, for example `sudo systemctl stop postgresql` (and `disable` to keep it from starting at boot), or set `POSTGRES_PORT` in `gallery-api/.env` to a free port and use that port in every `DATABASE_URL`. If the container was created while the port was taken, `docker compose ps` shows it running with no ports. Recreate it with `docker compose up -d --force-recreate`; the data volume is kept.

### API (`gallery-api/`)

```bash
cd gallery-api
bundle install
cp .env.example .env
bin/rails db:encryption:init   # prints three keys: add them to .env as below
docker compose up -d   # starts PostgreSQL
rails db:create db:migrate
rails server           # http://localhost:3000
bin/rails solid_queue:start   # in a second terminal: runs background jobs
```

S3 credentials are stored encrypted, and the encryption keys in `.env.example` are empty. Fill them in `.env` with the three that `db:encryption:init` printed, or saving credentials and the specs that touch them fail with `Missing Active Record encryption credential: active_record_encryption.primary_key`:

```bash
ACTIVE_RECORD_ENCRYPTION_PRIMARY_KEY=<primary_key>
ACTIVE_RECORD_ENCRYPTION_DETERMINISTIC_KEY=<deterministic_key>
ACTIVE_RECORD_ENCRYPTION_KEY_DERIVATION_SALT=<key_derivation_salt>
```

Development runs jobs through Solid Queue, as production does, so album downloads and AI search indexing happen only while `solid_queue:start` is running. Without it nothing fails: the job is queued and waits.

See [`gallery-api/README.md`](gallery-api/README.md) for full details.

### AI search (optional)

Off in development too, and the rest of the app works without it. Turning it on takes the sidecar, two variables, and the worker above. [Enabling AI search](#enabling-ai-search) describes the feature; this is the same thing outside Docker.

**1. Start the sidecar on port 8000.** With Docker, from the repo root, built from this checkout:

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml \
  --profile inference up -d --build inference
```

Without an NVIDIA GPU, add `-f docker-compose.cpu.yml` after the other two. The build override is required, not just convenient: it is the only file that publishes port 8000, because the released compose file keeps the sidecar internal. Compose also warns that `GHCR_OWNER`, `SECRET_KEY_BASE` and several others are not set. Those belong to the other services in the file and do not affect this one.

Or without Docker, which is quicker to iterate on (Python 3.12):

```bash
cd sidecar
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
.venv/bin/uvicorn app:app --port 8000
```

**2. Point the API at it**, in `gallery-api/.env`:

```bash
INFERENCE_MODE=local
INFERENCE_ENDPOINT=http://localhost:8000
```

Then restart `rails server` and `solid_queue:start`, which read both at boot. Unlike the Docker install, `INFERENCE_ENDPOINT` has no default here: `local` without it stops the app at boot with `INFERENCE_MODE=local requires INFERENCE_ENDPOINT`.

**3. Wait for the model, then index.** The first start downloads about 1.4 GB of weights; the sidecar is ready when this answers:

```bash
curl localhost:8000/health
```

The API asks the sidecar on every upload and search, so it needs no restart when the sidecar comes up. It does not catch up on its own, though: a photo uploaded while the sidecar was down is stored without being queued for indexing. With the worker running, index everything missing:

```bash
cd gallery-api
bin/rails inference:backfill   # queues the work
bin/rails inference:status     # progress
```

If the API booted before the sidecar was ready, its log has `inference: dimension check skipped, adapter unavailable`. That check runs once at boot, so the line stays after the sidecar comes up; restart `rails server` to run it again.

Model choice, settings and the sidecar's own tests are in [`sidecar/README.md`](sidecar/README.md).

### Node API (`gallery-api-node/`)

A port of the Rails API in progress. It uses the same PostgreSQL and the schema Rails creates, so set up `gallery-api/` first.

```bash
cd gallery-api-node
npm ci                 # also runs prisma generate
cp .env.example .env   # then replace USER:PASSWORD with POSTGRES_USER and POSTGRES_PASSWORD from gallery-api/.env,
                       # and set SECRET_KEY_BASE to the contents of gallery-api/tmp/local_secret.txt
npm run start:dev      # http://localhost:4000
```

`SECRET_KEY_BASE` must be the secret Rails uses, or each backend refuses the other's login tokens. Rails writes `tmp/local_secret.txt` the first time it boots in development.

Checks: `npm run lint && npm run typecheck && npx vitest run`. The tests read `.env.test`, never `.env`, and truncate every table, so they use a database of their own, whose name must end in `_test`. Create it once:

```bash
cd gallery-api && POSTGRES_DB=gallery_api_node_test bin/rails db:prepare
cd ../gallery-api-node
cp .env.test.example .env.test   # then replace USER:PASSWORD as for .env
```

### Frontend (`gallery-app/`)

```bash
cd gallery-app
npm install
npm run dev            # http://localhost:5173
```

The dev server reads `VITE_API_URL` from `gallery-app/.env.development`, which points at `http://localhost:3000`. In the Docker build it is baked in empty, so the SPA calls the API on its own origin.

See [`gallery-app/README.md`](gallery-app/README.md) for full details.
