import { useState, useRef, useEffect, useCallback } from 'react'
import './App.css'

const RESOLUTIONS = [512, 1024, 2048, 4096]
const FORMATS = {
  uastc: { label: 'UASTC (Alta Calidad)', desc: 'Mejor calidad visual. Mayor tamaño. Ideal para texturas de color y detalle.' },
  etc1s: { label: 'ETC1S (Alta Compresión)', desc: 'Menor tamaño de archivo. Algo menor calidad. Ideal para minimizar descarga.' },
}

// ─── Toast ───────────────────────────────────────────────────────────────────
function Toast({ msg, type, onClose }) {
  useEffect(() => {
    const t = setTimeout(onClose, 6000)
    return () => clearTimeout(t)
  }, [onClose])
  return (
    <div className={`toast ${type}`} onClick={onClose} style={{ cursor: 'pointer' }}>
      <span>{type === 'success' ? '✅' : '❌'}</span>
      <span>{msg}</span>
    </div>
  )
}

// ─── MimeBadge ───────────────────────────────────────────────────────────────
function MimeBadge({ mimeType }) {
  const ext = mimeType?.split('/')[1] || 'png'
  return <span className={`mime-badge ${ext}`}>{ext.toUpperCase()}</span>
}

// ─── TextureCard ─────────────────────────────────────────────────────────────
function TextureCard({ tex, globalResolution, textureSettings, onResChange, selectedFile }) {
  const setting = textureSettings[tex.name]
  const currentRes = setting?.resolution ?? globalResolution
  const isCustom = currentRes !== globalResolution
  const thumbUrl = `/api/image/${encodeURIComponent(selectedFile)}/${tex.index}`

  return (
    <div className={`texture-card ${isCustom ? 'texture-card-custom' : ''}`}>
      <div className="texture-thumb">
        {thumbUrl
          ? <img src={thumbUrl} alt={tex.name} loading="lazy" />
          : <div className="texture-thumb-placeholder">🖼️</div>
        }
        <MimeBadge mimeType={tex.mimeType} />
        {isCustom && <div className="custom-badge">✏️ {currentRes}px</div>}
      </div>
      <div className="texture-body">
        <div className="texture-name" title={tex.name}>{tex.name}</div>
        <div className="texture-meta">{tex.width}×{tex.height}px &nbsp;·&nbsp; {tex.sizeKB} KB</div>
        <div className="texture-usages">
          {tex.usages.slice(0, 2).map((u, i) => (
            <span key={i} className="usage-tag" title={u}>{u}</span>
          ))}
          {tex.usages.length > 2 && (
            <span className="usage-tag" style={{ color: 'var(--text-3)' }}>+{tex.usages.length - 2} más</span>
          )}
        </div>
        <div className="res-selector-wrapper">
          <div className="res-selector-label">
            {isCustom
              ? <span style={{ color: 'var(--accent)' }}>⚡ PERSONALIZADO</span>
              : <span style={{ color: 'var(--text-3)' }}>🌐 Global ({globalResolution}px)</span>
            }
          </div>
          <select
            className={`texture-res-select ${isCustom ? 'custom' : ''}`}
            value={currentRes}
            onChange={e => onResChange(tex.name, parseInt(e.target.value))}
          >
            {RESOLUTIONS.map(r => (
              <option key={r} value={r}>{r}×{r}px{r === globalResolution ? ' (global)' : ''}</option>
            ))}
          </select>
          {isCustom && (
            <button className="res-reset-btn" onClick={() => onResChange(tex.name, globalResolution)}>
              ↩ Reset a global
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// ─── VerificationPanel ───────────────────────────────────────────────────────
function VerificationPanel({ verification, isVerifying, onClose }) {
  if (isVerifying) {
    return (
      <div className="verify-panel">
        <div className="verify-header">
          <span>🔬 Verificando resultado...</span>
          <span className="spinner" />
        </div>
      </div>
    )
  }
  if (!verification) return null

  const { report, summary } = verification
  const allPassed = summary.failed === 0

  return (
    <div className="verify-panel">
      <div className="verify-header">
        <span>🔬 Verificación de Resultado</span>
        <div className="verify-summary">
          <span className={`verify-badge ${allPassed ? 'ok' : 'fail'}`}>
            {allPassed ? `✅ Todas OK (${summary.total})` : `⚠️ ${summary.failed} con problemas`}
          </span>
          {summary.customTotal > 0 && (
            <span className="verify-badge custom">
              ⚡ Custom: {summary.customOk}/{summary.customTotal} OK
            </span>
          )}
        </div>
        <button className="btn btn-ghost" style={{ padding: '4px 10px', fontSize: 11, marginLeft: 'auto' }} onClick={onClose}>✕</button>
      </div>
      <div className="verify-body">
        <table className="verify-table">
          <thead>
            <tr>
              <th>Textura</th>
              <th>Tipo</th>
              <th>Esperado</th>
              <th>Real (W×H)</th>
              <th>Estado</th>
            </tr>
          </thead>
          <tbody>
            {report.map((r, i) => (
              <tr key={i} className={`verify-row ${r.status}`}>
                <td className="verify-tex-name">
                  {r.isCustom && <span className="verify-custom-dot" title="Resolución personalizada">⚡</span>}
                  {r.name}
                </td>
                <td><span className={`mime-badge ${r.mimeType?.split('/')[1]}`} style={{ position: 'static', fontSize: 9 }}>{r.mimeType?.split('/')[1]?.toUpperCase()}</span></td>
                <td className="verify-expected">≤ {r.expected}×{r.expected}px</td>
                <td className="verify-actual">{r.actualW}×{r.actualH}px</td>
                <td>
                  {r.status === 'exact' && <span className="verify-status ok">✅ Exacto</span>}
                  {r.status === 'ok_smaller' && <span className="verify-status ok-sm">✓ Menor (OK)</span>}
                  {r.status === 'fail_oversized' && <span className="verify-status fail">❌ Excede límite</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ─── OptimizationModal ───────────────────────────────────────────────────────
function OptimizationModal({ logs, isRunning, onClose, onDownload }) {
  const bottomRef = useRef(null)
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [logs])

  if (!isRunning && logs.length === 0) return null

  const isComplete = logs.some(l => l.type === 'success' || l.type === 'error')
  const error = logs.find(l => l.type === 'error')
  const reductionLog = logs.find(l => l.msg.includes('Reducción:'))
  const lastProgressLog = logs.slice().reverse().find(l => l.msg.includes('Paso') || l.msg.includes('Reduciendo') || l.msg.includes('Convirtiendo'))

  return (
    <div className="modal-overlay">
      <div className="modal-content">
        <div className="modal-header">
          <h2>🚀 Optimizando GLB</h2>
        </div>
        <div className="modal-body">
          {isRunning && (
            <div style={{ marginBottom: 10 }}>
              <div className="progress-bar"><div className="progress-bar-fill progress-anim" /></div>
              <div style={{ color: 'var(--text-2)', fontSize: 13, marginTop: 10, minHeight: 20 }}>
                {lastProgressLog ? lastProgressLog.msg : 'Iniciando...'}
              </div>
            </div>
          )}

          <div className="log-body" style={{ maxHeight: 200, overflowY: 'auto', background: 'var(--bg-panel)', padding: 10, borderRadius: 8 }}>
            {logs.length === 0 && <span style={{ color: 'var(--text-3)' }}>Esperando proceso...</span>}
            {logs.map((l, i) => (
              <div key={i} className={`log-line ${l.type}`} style={{ fontSize: 11 }}>
                <span>{l.msg}</span>
              </div>
            ))}
            <div ref={bottomRef} />
          </div>

          {!isRunning && isComplete && (
            <div style={{ marginTop: 20, display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center' }}>
              {error ? (
                <div style={{ color: 'var(--red)', marginBottom: 5 }}>❌ Hubo un error en la optimización</div>
              ) : (
                <>
                  <div style={{ color: 'var(--green)', fontSize: 16, fontWeight: 600 }}>✅ ¡Optimización Completada!</div>
                  {reductionLog && <div style={{ color: 'var(--accent)', fontSize: 13 }}>{reductionLog.msg}</div>}
                  <button className="btn btn-primary" onClick={onDownload} style={{ width: '100%', justifyContent: 'center', marginTop: 10 }}>
                    💾 Descargar Archivo Optimizado
                  </button>
                </>
              )}
              <button className="btn btn-ghost" onClick={onClose} style={{ width: '100%', justifyContent: 'center' }}>
                Cerrar
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// ─── App ──────────────────────────────────────────────────────────────────────
export default function App() {
  const [files, setFiles] = useState([])
  const [selectedFile, setSelectedFile] = useState(null)
  const [textures, setTextures] = useState([])
  const [analyzing, setAnalyzing] = useState(false)

  const [globalResolution, setGlobalResolution] = useState(1024)
  const [format, setFormat] = useState('uastc')
  const [compressionQuality, setCompressionQuality] = useState(5)
  const [textureSettings, setTextureSettings] = useState({})

  const [logs, setLogs] = useState([])
  const [isRunning, setIsRunning] = useState(false)
  const [toast, setToast] = useState(null)

  const [verification, setVerification] = useState(null)
  const [isVerifying, setIsVerifying] = useState(false)

  // ── Cargar lista de archivos ──────────────────────────────────────────────
  useEffect(() => {
    fetch('/api/files').then(r => r.json()).then(d => setFiles(d.files || [])).catch(() => setFiles([]))
  }, [])

  // ── Analizar GLB ──────────────────────────────────────────────────────────
  const analyzeFile = useCallback(async (filename) => {
    setAnalyzing(true)
    setTextures([])
    setTextureSettings({})
    setVerification(null)
    try {
      const res = await fetch(`/api/analyze/${encodeURIComponent(filename)}`)
      const data = await res.json()
      if (data.error) throw new Error(data.error)
      setTextures(data.textures || [])
    } catch (e) {
      setToast({ msg: `Error: ${e.message}`, type: 'error' })
    }
    setAnalyzing(false)
  }, [])

  const handleFileSelect = (file) => {
    setSelectedFile(file.name)
    analyzeFile(file.name)
  }

  const handleTextureResChange = (texName, resolution) => {
    setTextureSettings(prev => ({ ...prev, [texName]: { resolution } }))
  }

  const handleResetAll = () => setTextureSettings({})

  const customCount = Object.entries(textureSettings).filter(
    ([, s]) => s.resolution !== globalResolution
  ).length

  // ── Verificar GLB optimizado ──────────────────────────────────────────────
  const handleVerify = async (filename, settings, globalRes) => {
    setIsVerifying(true)
    setVerification(null)
    try {
      const res = await fetch('/api/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename, globalResolution: globalRes, textureSettings: settings })
      })
      const data = await res.json()
      if (data.error) throw new Error(data.error)
      setVerification(data)
    } catch (e) {
      setToast({ msg: `Error al verificar: ${e.message}`, type: 'error' })
    }
    setIsVerifying(false)
  }

  // ── Optimizar (SSE stream) ────────────────────────────────────────────────
  const handleOptimize = async () => {
    if (!selectedFile) return
    setIsRunning(true)
    setLogs([])
    setVerification(null)

    let currentFile = selectedFile

    try {
      const res = await fetch('/api/optimize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: selectedFile, format, globalResolution, textureSettings, compressionQuality })
      })

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n\n')
        buffer = lines.pop()
        for (const line of lines) {
          if (line.startsWith('data: ')) {
            try {
              const parsed = JSON.parse(line.slice(6))
              if (parsed.type === 'done') continue

              if (parsed.type === 'filename_update') {
                const payload = JSON.parse(parsed.msg)
                currentFile = payload.filename
                setSelectedFile(currentFile)
                fetch('/api/files').then(r => r.json()).then(d => setFiles(d.files || []))
                continue
              }

              setLogs(prev => [...prev, { msg: parsed.msg, type: parsed.type }])
              if (parsed.type === 'success') {
                setToast({ msg: '¡Optimización completada!', type: 'success' })
              }
            } catch { /* */ }
          }
        }
      }
    } catch (e) {
      setLogs(prev => [...prev, { msg: `Error: ${e.message}`, type: 'error' }])
      setToast({ msg: 'Error al conectar con el servidor', type: 'error' })
    }

    setIsRunning(false)

    // ── Verificar automáticamente tras optimizar ──────────────────────────
    await handleVerify(currentFile, textureSettings, globalResolution)
  }

  const handleDownload = () => {
    if (!selectedFile) return
    window.location.href = `/api/download/${encodeURIComponent(selectedFile)}`
  }

  // ── Subir archivo GLB nuevo ───────────────────────────────────────────────
  const [uploading, setUploading] = useState(false)
  const handleFileUpload = async (e) => {
    const filesList = e.target.files
    if (!filesList || filesList.length === 0) return

    setUploading(true)
    const formData = new FormData()
    for (let i = 0; i < filesList.length; i++) {
      formData.append('files', filesList[i])
    }

    try {
      const res = await fetch('/api/upload', {
        method: 'POST',
        body: formData
      })
      const data = await res.json()
      if (data.error) throw new Error(data.error)

      setToast({ msg: 'Archivo subido correctamente', type: 'success' })

      // Actualizamos listado (por si el backend sigue enviándolo) y armamos selección
      fetch('/api/files').then(r => r.json()).then(d => setFiles(d.files || []))

      handleFileSelect({ name: data.filename })

    } catch (err) {
      setToast({ msg: `Error al subir: ${err.message}`, type: 'error' })
    }
    setUploading(false)
    e.target.value = '' // reset input
  }

  // ─── JSX ──────────────────────────────────────────────────────────────────

  return (
    <div className="app">
      {/* HEADER */}
      <header className="header">
        <div className="header-logo">⚡</div>
        <h1>GLB KTX2 Optimizer</h1>
        <span className="header-sub">Yeberson Orta | GLB KTX2 Converter</span>
      </header>

      <div className="main">
        {/* ── SIDEBAR ── */}
        <aside className="sidebar">
          {/* Zona de subida */}
          <div>
            <div className="sidebar-title">📁 Archivo GLB</div>
            <div className="upload-zone" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <label
                className="btn btn-primary"
                style={{ cursor: uploading ? 'wait' : 'pointer', width: '100%', justifyContent: 'center' }}
              >
                {uploading ? (
                  <><span className="spinner" /> Subiendo...</>
                ) : (
                  <>📤 Seleccionar desde PC</>
                )}
                <input
                  type="file"
                  accept=".glb,.gltf,.bin,.png,.jpg,.jpeg,.webp"
                  multiple
                  style={{ display: 'none' }}
                  onChange={handleFileUpload}
                  disabled={uploading}
                />
              </label>

              {selectedFile && (
                <div className="file-item active" style={{ cursor: 'default' }}>
                  <span className="file-icon">📦</span>
                  <div className="file-info">
                    <div className="file-name" title={selectedFile}>{selectedFile}</div>
                    <div className="file-size">Seleccionado</div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Configuración global */}
          <div>
            <div className="sidebar-title">⚙️ Configuración Global</div>
            <div className="settings-box">
              <div className="setting-row">
                <label className="setting-label">
                  Resolución Global <span>({customCount > 0 ? `${customCount} custom` : 'todas'})</span>
                </label>
                <select className="select-control" value={globalResolution} onChange={e => setGlobalResolution(parseInt(e.target.value))}>
                  {RESOLUTIONS.map(r => <option key={r} value={r}>{r}×{r}px</option>)}
                </select>
              </div>

              <div className="setting-row">
                <label className="setting-label">Formato KTX2</label>
                <select className="select-control" value={format} onChange={e => setFormat(e.target.value)}>
                  {Object.entries(FORMATS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                </select>
                <div className="format-info">{FORMATS[format].desc}</div>
              </div>

              <div className="setting-row">
                <label className="setting-label">Calidad de compresión: <span>{compressionQuality}</span></label>
                <input
                  type="range"
                  className="range-slider"
                  min="1" max="10"
                  value={compressionQuality}
                  onChange={e => setCompressionQuality(parseInt(e.target.value))}
                />
                <div className="range-value">
                  <span>Rápido/Ligero</span>
                  <span>Alta Calidad</span>
                </div>
              </div>

              {customCount > 0 && (
                <button className="btn btn-ghost" style={{ width: '100%', justifyContent: 'center' }} onClick={handleResetAll}>
                  🔄 Resetear custom
                </button>
              )}

              <button
                className="btn btn-primary"
                style={{ width: '100%', justifyContent: 'center' }}
                disabled={!selectedFile || isRunning}
                onClick={handleOptimize}
              >
                {isRunning ? <><span className="spinner" /> Optimizando...</> : '🚀 Optimizar GLB'}
              </button>

              {/* Botón manual de verificación */}
              {selectedFile && !isRunning && (
                <button
                  className="btn btn-ghost"
                  style={{ width: '100%', justifyContent: 'center', fontSize: 12 }}
                  disabled={isVerifying}
                  onClick={() => handleVerify(selectedFile, textureSettings, globalResolution)}
                >
                  {isVerifying ? <><span className="spinner" /> Verificando...</> : '🔬 Verificar resultado'}
                </button>
              )}
            </div>
          </div>
        </aside>

        {/* ── CONTENT ── */}
        <div className="content">
          {/* Sub-header */}
          {selectedFile && (
            <div className="content-header">
              <span>🖼️</span>
              <h2>{selectedFile}</h2>
              {!analyzing && textures.length > 0 && <span className="badge">{textures.length} texturas</span>}
              {analyzing && <span className="spinner" />}
              <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
                {customCount > 0 && (
                  <span className="badge" style={{ background: 'rgba(99,179,237,0.1)', borderColor: 'rgba(99,179,237,0.3)' }}>
                    ⚡ {customCount} con res. custom
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Toolbar rápida */}
          {textures.length > 0 && (
            <div className="texture-toolbar">
              <span className="texture-toolbar-label">Aplicar a todas:</span>
              {RESOLUTIONS.map(r => (
                <button key={r} className="btn btn-ghost" style={{ padding: '4px 10px', fontSize: 11 }}
                  onClick={() => {
                    const all = {}
                    textures.forEach(t => { all[t.name] = { resolution: r } })
                    setTextureSettings(all)
                  }}
                >{r}px</button>
              ))}
              {customCount > 0 && (
                <button className="btn btn-danger" style={{ padding: '4px 10px', fontSize: 11, marginLeft: 'auto' }} onClick={handleResetAll}>
                  ↩ Reset
                </button>
              )}
            </div>
          )}

          {/* Estados vacíos */}
          {!selectedFile && !analyzing && (
            <div className="empty-state" style={{ flex: 1 }}>
              <div className="empty-state-icon">📦</div>
              <h3>Selecciona un archivo GLB</h3>
              <p>Elige un archivo de la barra lateral para analizar sus texturas.</p>
            </div>
          )}
          {selectedFile && analyzing && (
            <div className="empty-state" style={{ flex: 1 }}>
              <div className="empty-state-icon">🔍</div>
              <h3>Analizando texturas...</h3>
              <p>{selectedFile}</p>
              <span className="spinner" style={{ width: 32, height: 32, borderWidth: 3 }} />
            </div>
          )}

          {/* Grid de texturas */}
          {textures.length > 0 && (
            <div className="texture-grid">
              {textures.map(tex => (
                <TextureCard
                  key={tex.index}
                  tex={tex}
                  globalResolution={globalResolution}
                  textureSettings={textureSettings}
                  onResChange={handleTextureResChange}
                  selectedFile={selectedFile}
                />
              ))}
            </div>
          )}

          {/* Panel de verificación (si existe) */}
          <VerificationPanel
            verification={verification}
            isVerifying={isVerifying}
            onClose={() => setVerification(null)}
          />
        </div>
      </div>

      {toast && <Toast msg={toast.msg} type={toast.type} onClose={() => setToast(null)} />}

      {/* Modal de optimización superseding log-panel */}
      {(isRunning || logs.length > 0) && (
        <OptimizationModal
          logs={logs}
          isRunning={isRunning}
          onClose={() => setLogs([])}
          onDownload={handleDownload}
        />
      )}
    </div>
  )
}
