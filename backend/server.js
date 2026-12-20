import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import multer from 'multer'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import crypto from 'crypto'
import { createClient } from '@supabase/supabase-js'
import { config as C } from './config.js'

// Supabase = Postgres (metadata) + Storage (file bytes). Nothing is kept on this server's disk.
const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY)
const store = db.storage.from(C.BUCKET)
await db.storage.createBucket(C.BUCKET, { public: false }).catch(() => {}) // fine if it already exists

const app = express()
app.set('trust proxy', 1)
app.use(cors())
app.use(express.json())
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } })

// ---------- helpers ----------
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)
const ok = async (p) => { const { data, error } = await p; if (error) throw error; return data }
const fail = (res, code, error, extra = {}) => res.status(code).json({ error, ...extra })
const clean = (s) => (s || '').trim().toLowerCase()
const sign = (u) => jwt.sign({ uid: u.id, tid: u.tenant_id, role: u.role, email: u.email }, process.env.JWT_SECRET, { expiresIn: '7d' })
const log = (tid, email, action, detail) => ok(db.from('activity').insert({ tenant_id: tid, user_email: email, action, detail }))

const auth = (req, res, next) => {
  try {
    req.user = jwt.verify((req.headers.authorization || '').replace('Bearer ', ''), process.env.JWT_SECRET)
    next()
  } catch { fail(res, 401, 'Login required') }
}

const usage = async (tid) => {
  const v = await ok(db.from('versions').select('size').eq('tenant_id', tid))
  const used = v.reduce((s, x) => s + Number(x.size), 0)
  return { quota: C.QUOTA_BYTES, used, remaining: C.QUOTA_BYTES - used, versions: v.length }
}

// Tenant isolation: every file lookup is filtered by the tenant id inside the signed token, never by the request.
const getFile = async (req, res) => {
  const [f] = await ok(db.from('files').select().eq('id', req.params.id).eq('tenant_id', req.user.tid))
  if (!f) fail(res, 404, 'File not found')
  return f
}
const pickVersion = async (fileId, v) => {
  let q = db.from('versions').select().eq('file_id', fileId)
  q = v ? q.eq('version', v) : q.order('version', { ascending: false }).limit(1)
  return (await ok(q))[0]
}
const signed = async (path, name) => (await ok(store.createSignedUrl(path, 60, { download: name }))).signedUrl

// Quota check + store new version + delete versions beyond the latest 3.
async function saveVersion(res, user, name, size, mime, put) {
  const tid = user.tid
  let [file] = await ok(db.from('files').select().eq('tenant_id', tid).eq('name', name))
  const old = file ? await ok(db.from('versions').select().eq('file_id', file.id).order('version')) : []
  const prune = old.slice(0, Math.max(0, old.length + 1 - C.MAX_VERSIONS))
  const freed = prune.reduce((s, v) => s + Number(v.size), 0)
  const u = await usage(tid)
  if (u.used + size - freed > C.QUOTA_BYTES) {
    fail(res, 413, `Quota exceeded: this file is ${size} bytes but only ${u.remaining} of ${C.QUOTA_BYTES} bytes remain`,
      { quota: C.QUOTA_BYTES, used: u.used, remaining: u.remaining, file_size: size })
    return null
  }
  if (!file) file = await ok(db.from('files').insert({ tenant_id: tid, name, created_by: user.uid }).select().single())
  const version = old.length ? old[old.length - 1].version + 1 : 1
  const path = `${tid}/${file.id}/${version}-${crypto.randomUUID()}`
  await put(path)
  await ok(db.from('versions').insert({ file_id: file.id, tenant_id: tid, version, storage_path: path, size, mime, uploaded_by_email: user.email }))
  if (prune.length) {
    await ok(store.remove(prune.map((v) => v.storage_path)))
    await ok(db.from('versions').delete().in('id', prune.map((v) => v.id)))
  }
  return { file, version }
}

// ---------- public ----------
app.get('/', (_, res) => res.send('CampusDrive API is running. See /health'))
app.get('/health', (_, res) => res.json({
  roll_no: process.env.ROLL_NO,
  problem: 3,
  commit: (process.env.RENDER_GIT_COMMIT || process.env.COMMIT || 'local').slice(0, 7),
}))

// ---------- auth ----------
async function credsOk(res, email, password) {
  if (!/^\S+@\S+\.\S+$/.test(email) || (password || '').length < 6) {
    fail(res, 400, 'Enter a valid email and a password of 6+ characters'); return false
  }
  if ((await ok(db.from('users').select('id').eq('email', email))).length) {
    fail(res, 409, 'This email is already registered'); return false
  }
  return true
}
const addUser = (tid, email, password, role) => bcrypt.hash(password, 10).then((password_hash) =>
  ok(db.from('users').insert({ tenant_id: tid, email, password_hash, role }).select().single()))

app.post('/api/auth/signup', h(async (req, res) => {
  const email = clean(req.body.email), name = (req.body.tenantName || '').trim()
  if (!name) return fail(res, 400, 'Enter a club or department name')
  if (!(await credsOk(res, email, req.body.password))) return
  const t = await ok(db.from('tenants').insert({ name, invite_code: crypto.randomBytes(3).toString('hex').toUpperCase() }).select().single())
  const u = await addUser(t.id, email, req.body.password, 'owner')
  await log(t.id, email, 'signup', `created ${t.name}`)
  res.status(201).json({ token: sign(u) })
}))

app.post('/api/auth/join', h(async (req, res) => {
  const email = clean(req.body.email)
  const [t] = await ok(db.from('tenants').select().eq('invite_code', (req.body.inviteCode || '').trim().toUpperCase()))
  if (!t) return fail(res, 404, 'Invalid invite code')
  if (!(await credsOk(res, email, req.body.password))) return
  const u = await addUser(t.id, email, req.body.password, 'member')
  await log(t.id, email, 'join', `joined ${t.name}`)
  res.status(201).json({ token: sign(u) })
}))

app.post('/api/auth/login', h(async (req, res) => {
  const [u] = await ok(db.from('users').select().eq('email', clean(req.body.email)))
  if (!u || !(await bcrypt.compare(req.body.password || '', u.password_hash))) return fail(res, 401, 'Wrong email or password')
  res.json({ token: sign(u) })
}))

app.get('/api/me', auth, h(async (req, res) => {
  const [t] = await ok(db.from('tenants').select().eq('id', req.user.tid))
  res.json({ email: req.user.email, role: req.user.role,
    tenant: { id: t.id, name: t.name, invite_code: req.user.role === 'owner' ? t.invite_code : undefined } })
}))

// ---------- files ----------
app.post('/api/files', auth, upload.single('file'), h(async (req, res) => {
  const f = req.file
  if (!f) return fail(res, 400, 'Choose a file to upload')
  const ext = f.originalname.split('.').pop().toLowerCase()
  const want = Object.hasOwn(C.ALLOWED_TYPES, ext) ? C.ALLOWED_TYPES[ext] : null
  if (!want || (f.mimetype !== want && f.mimetype !== 'application/octet-stream'))
    return fail(res, 415, 'File type not allowed. Only PDF, PNG, JPG and DOCX are accepted')
  const r = await saveVersion(res, req.user, f.originalname, f.size, want,
    async (p) => { await ok(store.upload(p, f.buffer, { contentType: want })) })
  if (!r) return
  await log(req.user.tid, req.user.email, 'upload', `${f.originalname} v${r.version}`)
  res.status(201).json({ id: r.file.id, name: r.file.name, version: r.version })
}))

app.get('/api/files', auth, h(async (req, res) => {
  const files = await ok(db.from('files').select('id,name,created_at').eq('tenant_id', req.user.tid).order('created_at', { ascending: false }))
  const vs = await ok(db.from('versions').select('file_id,version,size,created_at').eq('tenant_id', req.user.tid))
  res.json(files.map((f) => {
    const mine = vs.filter((v) => v.file_id === f.id).sort((a, b) => b.version - a.version)
    return { ...f, latest: mine[0], versions: mine.length }
  }))
}))

app.get('/api/files/:id/versions', auth, h(async (req, res) => {
  const f = await getFile(req, res); if (!f) return
  res.json(await ok(db.from('versions').select('version,size,created_at,uploaded_by_email').eq('file_id', f.id).order('version', { ascending: false })))
}))

app.get('/api/files/:id/download', auth, h(async (req, res) => {
  const f = await getFile(req, res); if (!f) return
  const v = await pickVersion(f.id, req.query.version)
  if (!v) return fail(res, 404, 'Version not found')
  await log(req.user.tid, req.user.email, 'download', `${f.name} v${v.version}`)
  res.json({ url: await signed(v.storage_path, f.name) }) // short-lived signed URL (60 s)
}))

app.post('/api/files/:id/restore', auth, h(async (req, res) => {
  const f = await getFile(req, res); if (!f) return
  const src = await pickVersion(f.id, req.body.version)
  if (!src) return fail(res, 404, 'Version not found')
  const r = await saveVersion(res, req.user, f.name, Number(src.size), src.mime,
    (p) => ok(store.copy(src.storage_path, p)))
  if (!r) return
  await log(req.user.tid, req.user.email, 'restore', `${f.name} v${src.version} -> v${r.version}`)
  res.json({ version: r.version })
}))

app.delete('/api/files/:id', auth, h(async (req, res) => {
  const f = await getFile(req, res); if (!f) return
  if (req.user.role !== 'owner' && f.created_by !== req.user.uid) return fail(res, 403, 'Only the owner or the uploader can delete this file')
  const vs = await ok(db.from('versions').select('storage_path').eq('file_id', f.id))
  if (vs.length) await ok(store.remove(vs.map((v) => v.storage_path)))
  await ok(db.from('files').delete().eq('id', f.id)) // versions + shares cascade, so quota is freed at once
  await log(req.user.tid, req.user.email, 'delete', f.name)
  res.json({ ok: true })
}))

// ---------- sharing ----------
app.post('/api/files/:id/share', auth, h(async (req, res) => {
  const f = await getFile(req, res); if (!f) return
  const token = crypto.randomBytes(16).toString('hex')
  const expires_at = new Date(Date.now() + C.SHARE_EXPIRY_MINUTES * 60000).toISOString()
  await ok(db.from('shares').insert({ token, file_id: f.id, tenant_id: f.tenant_id, expires_at }))
  await log(req.user.tid, req.user.email, 'share', `${f.name} (link valid ${C.SHARE_EXPIRY_MINUTES} min)`)
  res.json({ url: `${req.protocol}://${req.get('host')}/s/${token}`, expires_at })
}))

app.get('/s/:token', h(async (req, res) => {
  const [s] = await ok(db.from('shares').select().eq('token', req.params.token))
  if (!s) return res.status(404).type('text').send('Share link not found.')
  if (new Date(s.expires_at) < new Date()) return res.status(410).type('text').send('This share link has expired. Ask the owner for a new one.')
  const [f] = await ok(db.from('files').select().eq('id', s.file_id))
  const v = f && (await pickVersion(f.id))
  if (!v) return res.status(404).type('text').send('This file no longer exists.')
  await log(s.tenant_id, 'public share link', 'download', `${f.name} v${v.version}`)
  res.redirect(await signed(v.storage_path, f.name))
}))

// ---------- usage + activity ----------
app.get('/api/tenants/:id/usage', auth, h(async (req, res) => {
  if (req.params.id !== req.user.tid) return fail(res, 403, 'You can only view your own tenant')
  const files = await ok(db.from('files').select('id').eq('tenant_id', req.user.tid))
  res.json({ ...(await usage(req.user.tid)), files: files.length })
}))

app.get('/api/activity', auth, h(async (req, res) =>
  res.json(await ok(db.from('activity').select('user_email,action,detail,created_at').eq('tenant_id', req.user.tid).order('created_at', { ascending: false }).limit(100)))))

// ---------- errors ----------
app.use((e, req, res, next) => {
  if (e.code === 'LIMIT_FILE_SIZE') return fail(res, 413, 'File too large (50 MB upload limit)')
  if (e.code === '22P02') return fail(res, 404, 'Not found')
  console.error(e)
  fail(res, 500, 'Something went wrong on the server')
})

app.listen(process.env.PORT || 5000, () => console.log('CampusDrive API up'))