# 1. Project overview

- **Project name:** CampusDrive
- **Name and roll number:** Harsh Sirohi, 2500320100532
- **Problem chosen:** Problem 3, CampusDrive (multi-tenant SaaS file vault)
- **Summary:** Multi-tenant SaaS file vault with quotas, versions and expiring share links.

# 2. System parameters

| Parameter | Value |
|---|---|
| Quota per tenant | 15 MB |
| Share-link expiry | 10 minutes |
| Versions kept | 3 (older versions deleted automatically) |
| Allowed file types | PDF, PNG, JPG, DOCX (anything else is rejected) |

All four values are set in one file: [`backend/config.js`](backend/config.js).

# 3. Technical architecture

[Architecture diagram (PDF)](docs/architecture.pdf)

| Layer | Technology | Runs on | Service model | Why |
|---|---|---|---|---|
| Frontend | React + Vite | Vercel (Hobby) | PaaS (static hosting + CDN) | No server to manage; global CDN; deploys on every push |
| Backend | Node.js + Express REST API | Render (Free web service) | PaaS | Push-to-deploy, managed runtime, scales by adding instances |
| Database | Postgres | Supabase (Free) | Managed database (PaaS) | Relational data: tenants, users, files, versions, shares, activity log |
| Object storage | Supabase Storage (private bucket) | Supabase (Free) | Managed object storage (PaaS) | Files never touch the server disk; Render's disk is wiped on every restart |

- **CampusDrive itself is SaaS:** many clubs and departments (tenants) use one shared deployment through the browser.
- **Deployment model:** public cloud.
- **Multi-tenancy:** every record carries a `tenant_id`. The backend takes the tenant from the signed JWT, never from the request, so changing an ID in the URL or API call returns 404/403.
- **Stateless:** no sessions in memory, no local disk. A restart or redeploy loses no data.
- **Secrets:** only in platform environment variables. `.env` is git-ignored and `.env.example` lists the names.

# 4. Proof of zero cost

| Service | Plan used |
|---|---|
| Vercel | Hobby (free) |
| Render | Free web service |
| Supabase | Free (Postgres + Storage) |
| GitHub | Free, public repository |

No card was entered and no paid plan was started.

# 5. Scaling to 800 users

**What fails first:**
1. The Render free instance (0.1 CPU, 512 MB RAM). It also sleeps after 15 minutes idle, so the first request takes about 50 seconds.
2. Uploads are buffered in memory (multer), so many large parallel uploads would exhaust RAM.
3. Supabase free limits (500 MB database, 1 GB storage, 5 GB egress, limited connections).

**How elasticity would handle it:**
- The API is stateless, so more instances can run behind a load balancer (Render scale-out, or serverless functions).
- Downloads and share links already go straight to storage through 60-second signed URLs, so file traffic does not pass through the API.
- Uploads could go directly from the browser to storage with signed upload URLs, removing the RAM bottleneck.
- The frontend is static on a CDN and already scales.
- Database connection pooling and a paid database tier would remove the Supabase limits.

# 6. Setup and API

**Run locally**

```bash
# backend
cd backend
npm install
cp .env.example .env     # fill in the values
npm start                # http://localhost:5000

# frontend
cd frontend
npm install
npm run dev              # http://localhost:5173
```

Create the tables by running [`backend/schema.sql`](backend/schema.sql) in the Supabase SQL Editor. The private storage bucket `campusdrive` is created automatically on first start.

**Environment variables**
- Backend (`backend/.env.example`): `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `JWT_SECRET`, `ROLL_NO`, `PORT`
- Frontend (`frontend/.env.example`): `VITE_API_URL`

**API endpoints**

| Method | Path | What it does |
|---|---|---|
| GET | `/health` | Returns roll number, problem number and git commit |
| POST | `/api/auth/signup` | Create a tenant and become its owner |
| POST | `/api/auth/join` | Join a tenant with an invite code (member) |
| POST | `/api/auth/login` | Login, returns a JWT |
| GET | `/api/me` | Current user and tenant (owner sees the invite code) |
| POST | `/api/files` | Upload a file (multipart, field `file`). Same name creates a new version |
| GET | `/api/files` | List the tenant's files |
| GET | `/api/files/:id/versions` | List versions of a file |
| GET | `/api/files/:id/download?version=N` | Returns a 60-second signed download URL |
| POST | `/api/files/:id/restore` | Restore an old version (body `{ "version": N }`) as a new version |
| DELETE | `/api/files/:id` | Delete a file and all its versions (owner or uploader) |
| POST | `/api/files/:id/share` | Create a share link valid for 10 minutes |
| GET | `/s/:token` | Public download; HTTP 410 after expiry |
| GET | `/api/tenants/:id/usage` | Used, remaining and quota (own tenant only) |
| GET | `/api/activity` | Activity log of the tenant |

**Error behaviour:** 413 with exact byte numbers when the quota would be crossed, 415 for a disallowed file type, 410 for an expired share link, 404 for another tenant's file.

# 7. Important links

- **Live demo:** https://campus-drive-gold.vercel.app
- **Backend /health:** https://campusdrive-api-r5uk.onrender.com/health
- **GitHub repository:** https://github.com/harshsirohi418/CampusDrive
- **Demo video:** https://drive.google.com/file/d/1MqCeGv-hh6VyHrUGj4RLgdR_PqrdfET9/view?usp=sharing
- **Test login for evaluators:** `evaluator@example.com` / `Evaluate123`

# 8. Declaration

This work is my own individual work and I can explain every part of it.

**AI tools used:** ChatGPT (initial project setup and frontend) and Claude (backend code, debugging and deployment guidance). I reviewed, tested and deployed the code myself.