import { useState, useEffect, useCallback } from 'react'
import './App.css'

const API = import.meta.env.VITE_API_URL || 'http://localhost:5000'
const mb = (b) => (b / 1048576).toFixed(2) + ' MB'
const when = (d) => new Date(d).toLocaleString()

async function call(path, token, { method = 'GET', body, form } = {}) {
  const res = await fetch(API + path, {
    method,
    headers: {
      ...(token && { Authorization: 'Bearer ' + token }),
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: form || (body && JSON.stringify(body)),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Request failed')
  return data
}

function Auth({ onToken }) {
  const [mode, setMode] = useState('login')
  const [f, setF] = useState({ tenantName: '', inviteCode: '', email: '', password: '' })
  const [err, setErr] = useState('')
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const path = { login: '/api/auth/login', create: '/api/auth/signup', join: '/api/auth/join' }[mode]
  const submit = async (e) => {
    e.preventDefault()
    try {
      const r = await call(path, null, { method: 'POST', body: f })
      onToken(r.token)
    } catch (x) { setErr(x.message) }
  }
  return (
    <form className="card auth" onSubmit={submit}>
      <h1>CampusDrive</h1>
      <div className="tabs">
        {[['login', 'Login'], ['create', 'Create club'], ['join', 'Join with code']].map(([m, l]) => (
          <button type="button" key={m} className={mode === m ? 'on' : ''} onClick={() => { setMode(m); setErr('') }}>{l}</button>
        ))}
      </div>
      {mode === 'create' && <input placeholder="Club / department name" value={f.tenantName} onChange={set('tenantName')} />}
      {mode === 'join' && <input placeholder="Invite code" value={f.inviteCode} onChange={set('inviteCode')} />}
      <input type="email" placeholder="Email" value={f.email} onChange={set('email')} />
      <input type="password" placeholder="Password (6+ characters)" value={f.password} onChange={set('password')} />
      {err && <p className="err">{err}</p>}
      <button className="primary">{mode === 'login' ? 'Login' : mode === 'create' ? 'Create and become owner' : 'Join'}</button>
    </form>
  )
}

function Drive({ token, onLogout }) {
  const [me, setMe] = useState(null)
  const [files, setFiles] = useState([])
  const [usage, setUsage] = useState(null)
  const [log, setLog] = useState([])
  const [vers, setVers] = useState(null)
  const [msg, setMsg] = useState('')

  const run = async (fn) => {
    try { setMsg(''); await fn() }
    catch (e) { if (e.message === 'Login required') onLogout(); else setMsg(e.message) }
  }
  const refresh = useCallback(async () => {
    const m = await call('/api/me', token)
    const [fl, u, a] = await Promise.all([
      call('/api/files', token),
      call(`/api/tenants/${m.tenant.id}/usage`, token),
      call('/api/activity', token),
    ])
    setMe(m); setFiles(fl); setUsage(u); setLog(a)
  }, [token])
  useEffect(() => { run(refresh) }, [refresh])

  const upload = (e) => {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    run(async () => {
      const form = new FormData()
      form.append('file', file)
      await call('/api/files', token, { method: 'POST', form })
      await refresh()
    })
  }
  const download = (id, v) => run(async () => {
    const r = await call(`/api/files/${id}/download${v ? '?version=' + v : ''}`, token)
    await refresh()
    window.location.href = r.url
  })
  const share = (id) => run(async () => {
    const r = await call(`/api/files/${id}/share`, token, { method: 'POST' })
    await refresh()
    try { await navigator.clipboard.writeText(r.url) } catch { /* ignore */ }
    setMsg('Share link (valid 10 minutes, copied): ' + r.url)
  })
  const remove = (id) => {
    if (!window.confirm('Delete this file and all its versions?')) return
    run(async () => { await call(`/api/files/${id}`, token, { method: 'DELETE' }); setVers(null); await refresh() })
  }
  const showVersions = (file) => run(async () => setVers({ file, list: await call(`/api/files/${file.id}/versions`, token) }))
  const restore = (v) => run(async () => {
    await call(`/api/files/${vers.file.id}/restore`, token, { method: 'POST', body: { version: v } })
    setVers(null)
    await refresh()
  })

  if (!me || !usage) return <p className="msg">{msg || 'Loading...'}</p>
  const pct = Math.min(100, (usage.used / usage.quota) * 100)

  return (
    <div className="wrap">
      <header>
        <div>
          <h1>{me.tenant.name}</h1>
          <small>{me.email} · {me.role}{me.tenant.invite_code ? ` · invite code: ${me.tenant.invite_code}` : ''}</small>
        </div>
        <button onClick={onLogout}>Logout</button>
      </header>

      {msg && <p className="msg">{msg}</p>}

      <div className="card">
        <b>{mb(usage.used)} used of {mb(usage.quota)}</b>
        <small>{mb(usage.remaining)} left · {usage.files} files · {usage.versions} stored versions</small>
        <div className="bar"><div className={pct > 85 ? 'hot' : ''} style={{ width: pct + '%' }} /></div>
        <input type="file" onChange={upload} />
        <small>Allowed: PDF, PNG, JPG, DOCX. Same file name = new version (latest 3 kept).</small>
      </div>

      <div className="card">
        <h2>Files</h2>
        {files.length === 0 && <p>No files yet.</p>}
        {files.map((f) => (
          <div className="row" key={f.id}>
            <div>
              <b>{f.name}</b>
              <small>v{f.latest?.version} · {mb(f.latest?.size || 0)} · {f.versions} version(s)</small>
            </div>
            <div className="btns">
              <button onClick={() => download(f.id)}>Download</button>
              <button onClick={() => share(f.id)}>Share</button>
              <button onClick={() => showVersions(f)}>Versions</button>
              <button onClick={() => remove(f.id)}>Delete</button>
            </div>
          </div>
        ))}
      </div>

      {vers && (
        <div className="card">
          <h2>Versions of {vers.file.name} <button onClick={() => setVers(null)}>Close</button></h2>
          {vers.list.map((v) => (
            <div className="row" key={v.version}>
              <span>v{v.version} · {mb(v.size)} · {when(v.created_at)} · {v.uploaded_by_email}</span>
              <div className="btns">
                <button onClick={() => download(vers.file.id, v.version)}>Download</button>
                <button onClick={() => restore(v.version)}>Restore</button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="card">
        <h2>Activity log</h2>
        {log.map((a, i) => (
          <div className="row" key={i}>
            <span><b>{a.action}</b> {a.detail}</span>
            <small>{a.user_email} · {when(a.created_at)}</small>
          </div>
        ))}
      </div>
    </div>
  )
}

export default function App() {
  const [token, setToken] = useState(localStorage.getItem('token'))
  const save = (t) => {
    if (t) localStorage.setItem('token', t); else localStorage.removeItem('token')
    setToken(t)
  }
  return token ? <Drive token={token} onLogout={() => save(null)} /> : <Auth onToken={save} />
}