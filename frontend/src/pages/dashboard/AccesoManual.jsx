import { Html5Qrcode } from 'html5-qrcode';
import { useCallback, useEffect, useRef, useState } from 'react';
import { accessApi } from '../../api';
import DashboardLayout from '../../components/layout/DashboardLayout';
import '../../styles/accessControl.css';
import { sanitizeDigitsOnly } from '../../utils/validators';

// Audio sintético para feedback auditivo inmediato en recepción
const playAudioFeedback = (type = 'success') => {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.connect(gain);
    gain.connect(ctx.destination);

    if (type === 'success') {
      osc.frequency.setValueAtTime(880, ctx.currentTime); // Tono agudo A5
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.22);
    } else {
      osc.frequency.setValueAtTime(220, ctx.currentTime); // Tono grave A3
      gain.gain.setValueAtTime(0.18, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.38);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.38);
    }
  } catch {
    // Si la política de autoplay del navegador lo bloquea, se ignora silenciosamente
  }
};

export default function AccesoManual() {
  const [operationMode, setOperationMode] = useState('entry'); // 'entry' | 'exit'
  const [activeTab, setActiveTab] = useState('camera'); // 'camera' | 'document'
  const [tipoDocumento, setTipoDocumento] = useState('dni');
  const [docInput, setDocInput] = useState('');
  const [validating, setValidating] = useState(false);
  const [result, setResult] = useState(null); // { success, status, isReentry, client, membership, error, timestamp, entryMethod }
  const [stats, setStats] = useState({ totalVisits: 0, uniqueClients: 0 });

  // Cámara / Escáner
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState(null);
  const scannerRef = useRef(null);
  const transitionRef = useRef(Promise.resolve());
  const isScanningBlockedRef = useRef(false);
  const autoClearTimerRef = useRef(null);

  // Cargar estadísticas del día
  const loadStats = useCallback(async () => {
    try {
      const data = await accessApi.getTodayStats();
      setStats({
        totalVisits: data.totalVisits ?? data.total_visits ?? 0,
        uniqueClients: data.uniqueClients ?? data.unique_clients ?? 0,
      });
    } catch {
      // Ignorar error si no está disponible
    }
  }, []);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  // Manejar el resultado de la validación
  const handleValidationResult = useCallback((res) => {
    setResult(res);
    loadStats();

    if (res.success) {
      playAudioFeedback('success');
    } else {
      playAudioFeedback('error');
    }

    // Auto-limpiar resultado después de 9 segundos si no hay otra acción
    if (autoClearTimerRef.current) clearTimeout(autoClearTimerRef.current);
    autoClearTimerRef.current = setTimeout(() => {
      setResult(null);
    }, 9000);
  }, [loadStats]);

  // Validadores específicos según el tipo de documento seleccionado
  const isInputValid = useCallback(() => {
    const val = docInput.trim();
    if (tipoDocumento === 'dni') {
      return /^\d{8}$/.test(val);
    } else if (tipoDocumento === 'carnet_extranjeria') {
      return /^\d{9,12}$/.test(val);
    } else if (tipoDocumento === 'pasaporte') {
      return /^[a-zA-Z0-9]{6,12}$/.test(val);
    }
    return val.length > 0;
  }, [tipoDocumento, docInput]);

  // Sanitizar entrada según el tipo de documento
  const handleDocInputChange = (e) => {
    const rawVal = e.target.value;
    if (tipoDocumento === 'dni') {
      setDocInput(sanitizeDigitsOnly(rawVal, 8));
    } else if (tipoDocumento === 'carnet_extranjeria') {
      setDocInput(sanitizeDigitsOnly(rawVal, 12));
    } else {
      // Pasaporte: alfanumérico limpio
      setDocInput(rawVal.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12));
    }
  };

  // Validar por Documento Manual
  const handleDocSubmit = async (e) => {
    if (e) e.preventDefault();
    const cleanDoc = docInput.trim();
    if (!isInputValid()) return;

    const isExitMode = operationMode === 'exit';
    setValidating(true);
    try {
      const res = isExitMode
        ? await accessApi.confirmExit({
            tipo_documento: tipoDocumento,
            numero_documento: cleanDoc,
          })
        : await accessApi.validateAccess({
            tipo_documento: tipoDocumento,
            numero_documento: cleanDoc,
          });
      handleValidationResult({ ...res, isExit: isExitMode });
      setDocInput('');
    } catch (err) {
      handleValidationResult({
        success: false,
        status: 'DENIED',
        isExit: isExitMode,
        error:
          err.message ||
          (isExitMode
            ? 'Error al registrar salida por documento'
            : 'Error al validar acceso por documento'),
        entryMethod: 'acceso_manual',
        docAttempt: cleanDoc,
      });
    } finally {
      setValidating(false);
    }
  };

  // Validar por QR (escaneado)
  const handleQrDetected = useCallback(async (token) => {
    if (isScanningBlockedRef.current) return;
    isScanningBlockedRef.current = true;
    const isExitMode = operationMode === 'exit';
    setValidating(true);

    try {
      const res = isExitMode
        ? await accessApi.confirmExit({ qrToken: token })
        : await accessApi.validateAccess({ qrToken: token });
      handleValidationResult({ ...res, isExit: isExitMode });
    } catch (err) {
      handleValidationResult({
        success: false,
        status: 'DENIED',
        isExit: isExitMode,
        error: err.message || 'Código QR no válido o expirado',
        entryMethod: 'qr',
      });
    } finally {
      setValidating(false);
      // Cooldown de 3.5 segundos para no volver a leer el mismo código instantáneamente
      setTimeout(() => {
        isScanningBlockedRef.current = false;
      }, 3500);
    }
  }, [handleValidationResult, operationMode]);

  // Iniciar cámara con cola de transición segura
  const startCamera = useCallback(() => {
    transitionRef.current = transitionRef.current.then(async () => {
      setCameraError(null);
      const viewportEl = document.getElementById('qr-reader-viewport');
      if (!viewportEl) return;

      try {
        if (!scannerRef.current) {
          scannerRef.current = new Html5Qrcode('qr-reader-viewport');
        }

        const scanner = scannerRef.current;
        if (!scanner.isScanning) {
          await scanner.start(
            { facingMode: 'environment' },
            {
              fps: 10,
              qrbox: { width: 260, height: 260 },
              aspectRatio: 1.0,
            },
            (decodedText) => {
              handleQrDetected(decodedText);
            },
            () => {
              // Ignorar errores de escaneo de cuadros individuales
            }
          );
        }
        setCameraActive(true);
      } catch (err) {
        console.warn('Error al iniciar cámara:', err);
        setCameraError('No se pudo acceder a la cámara. Verifica los permisos del navegador.');
        setCameraActive(false);
      }
    });
    return transitionRef.current;
  }, [handleQrDetected]);

  // Detener cámara de forma segura
  const stopCamera = useCallback(() => {
    transitionRef.current = transitionRef.current.then(async () => {
      const scanner = scannerRef.current;
      if (scanner && scanner.isScanning) {
        try {
          await scanner.stop();
        } catch (err) {
          console.warn('Error al pausar la cámara:', err);
        }
      }
      setCameraActive(false);
    });
    return transitionRef.current;
  }, []);

  // Ciclo de vida de la cámara con pestaña
  useEffect(() => {
    if (activeTab === 'camera') {
      startCamera();
    } else {
      stopCamera();
    }
  }, [activeTab, startCamera, stopCamera]);

  // Limpieza al desmontar el componente por completo
  useEffect(() => {
    return () => {
      if (autoClearTimerRef.current) clearTimeout(autoClearTimerRef.current);
      transitionRef.current = transitionRef.current.then(async () => {
        const scanner = scannerRef.current;
        if (scanner) {
          try {
            if (scanner.isScanning) {
              await scanner.stop();
            }
            scanner.clear();
          } catch {
            // Ignorar en unmount
          }
          scannerRef.current = null;
        }
      });
    };
  }, []);

  const formatDate = (dateString) => {
    if (!dateString) return '-';
    const parts = dateString.split('T')[0].split('-');
    if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
    return dateString;
  };

  const formatTime = (dateString) => {
    if (!dateString) return new Date().toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', hour12: true });
    return new Date(dateString).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', hour12: true });
  };

  const getMethodDisplayName = (method) => {
    switch (method) {
      case 'acceso_manual':
        return 'Acceso Manual';
      case 'facial':
        return 'Reconocimiento Facial';
      case 'qr':
      default:
        return 'QR Dinámico';
    }
  };

  return (
    <DashboardLayout title="Control de Acceso al Gimnasio">
      <div className="access-terminal-container">
        {/* Barra superior de afluencia */}
        <div className="access-stats-bar">
          <div className="access-stat-box">
            <div className="access-stat-icon-wrap visits">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="22" height="22">
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path>
                <circle cx="9" cy="7" r="4"></circle>
                <path d="M23 21v-2a4 4 0 0 0-3-3.87"></path>
                <path d="M16 3.13a4 4 0 0 1 0 7.75"></path>
              </svg>
            </div>
            <div className="access-stat-info">
              <span className="access-stat-title">Visitas de Hoy</span>
              <span className="access-stat-number">{stats.totalVisits}</span>
            </div>
          </div>

          <div className="access-stat-box">
            <div className="access-stat-icon-wrap clients">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="22" height="22">
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
                <circle cx="12" cy="7" r="4"></circle>
              </svg>
            </div>
            <div className="access-stat-info">
              <span className="access-stat-title">Clientes Únicos</span>
              <span className="access-stat-number">{stats.uniqueClients}</span>
            </div>
          </div>
        </div>

        {/* Terminal Principal */}
        <div className="terminal-main-card">
          {/* Selector de Operación: Entrada vs Salida */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'center',
              gap: '8px',
              padding: '12px 16px',
              borderBottom: '1px solid #e2e8f0',
              backgroundColor: '#f8fafc',
            }}
          >
            <button
              type="button"
              onClick={() => {
                setOperationMode('entry');
                setResult(null);
              }}
              style={{
                padding: '7px 16px',
                borderRadius: '8px',
                fontSize: '0.85rem',
                fontWeight: 600,
                cursor: 'pointer',
                border: operationMode === 'entry' ? '1px solid #2563eb' : '1px solid #cbd5e1',
                backgroundColor: operationMode === 'entry' ? '#2563eb' : '#ffffff',
                color: operationMode === 'entry' ? '#ffffff' : '#475569',
              }}
            >
              Registrar Entrada
            </button>
            <button
              type="button"
              onClick={() => {
                setOperationMode('exit');
                setResult(null);
              }}
              style={{
                padding: '7px 16px',
                borderRadius: '8px',
                fontSize: '0.85rem',
                fontWeight: 600,
                cursor: 'pointer',
                border: operationMode === 'exit' ? '1px solid #0f766e' : '1px solid #cbd5e1',
                backgroundColor: operationMode === 'exit' ? '#0f766e' : '#ffffff',
                color: operationMode === 'exit' ? '#ffffff' : '#475569',
              }}
            >
              Registrar Salida
            </button>
          </div>

          {/* Pestañas de Modo */}
          <div className="terminal-tabs-header">
            <button
              type="button"
              className={`terminal-tab-btn ${activeTab === 'camera' ? 'active' : ''}`}
              onClick={() => setActiveTab('camera')}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="3" width="7" height="7"></rect>
                <rect x="14" y="3" width="7" height="7"></rect>
                <rect x="14" y="14" width="7" height="7"></rect>
                <rect x="3" y="14" width="7" height="7"></rect>
              </svg>
              <span>Escáner QR (Cámara)</span>
            </button>
            <button
              type="button"
              className={`terminal-tab-btn ${activeTab === 'dni' ? 'active' : ''}`}
              onClick={() => setActiveTab('dni')}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="4" width="18" height="16" rx="2" ry="2"></rect>
                <line x1="7" y1="8" x2="17" y2="8"></line>
                <line x1="7" y1="12" x2="13" y2="12"></line>
              </svg>
              <span>Validación Manual</span>
            </button>
          </div>

          {/* Cuerpo */}
          <div className="terminal-body">
            {/* Contenedor Cámara */}
            <div
              className="scanner-container"
              style={{ display: activeTab === 'camera' ? 'flex' : 'none' }}
            >
              <div className="scanner-viewport-box">
                <div id="qr-reader-viewport"></div>
                {cameraActive && (
                  <>
                    <div className="scanner-reticle"></div>
                    <div className="scanner-laser"></div>
                  </>
                )}
                {cameraError && (
                  <div style={{ color: '#f87171', padding: '20px', textAlign: 'center', fontSize: '0.9rem' }}>
                    {cameraError}
                  </div>
                )}
              </div>

              <div className="scanner-controls-row">
                {cameraActive ? (
                  <button type="button" className="scanner-toggle-btn stop" onClick={stopCamera}>
                    Pausar cámara
                  </button>
                ) : (
                  <button type="button" className="scanner-toggle-btn start" onClick={startCamera}>
                    Activar cámara
                  </button>
                )}
              </div>
              <p className="scanner-hint">
                Apunta la cámara al código QR dinámico que el cliente muestra en su teléfono.
              </p>
            </div>

            {/* Contenedor Validación Manual por Documento */}
            <form
              onSubmit={handleDocSubmit}
              className="manual-dni-container"
              style={{ display: activeTab === 'dni' ? 'flex' : 'none' }}
            >
              <div className="dni-input-group">
                <label htmlFor="docInput" className="dni-input-label">
                  Documento de Identidad
                </label>
                <div style={{ display: 'flex', gap: '6px', marginBottom: '8px', flexWrap: 'wrap' }}>
                  {[
                    { value: 'dni', label: 'DNI' },
                    { value: 'carnet_extranjeria', label: 'C.E.' },
                    { value: 'pasaporte', label: 'Pasaporte' },
                  ].map((docOpt) => (
                    <button
                      key={docOpt.value}
                      type="button"
                      onClick={() => {
                        setTipoDocumento(docOpt.value);
                        setDocInput('');
                      }}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '8px',
                        fontSize: '0.82rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                        border: tipoDocumento === docOpt.value ? '1px solid #2563eb' : '1px solid #cbd5e1',
                        backgroundColor: tipoDocumento === docOpt.value ? '#2563eb' : '#ffffff',
                        color: tipoDocumento === docOpt.value ? '#ffffff' : '#475569',
                      }}
                    >
                      {docOpt.label}
                    </button>
                  ))}
                </div>
                <div className="dni-input-row inline-fields">
                  <input
                    id="docInput"
                    type="text"
                    className="dni-input-field doc-num-input"
                    placeholder={
                      tipoDocumento === 'dni'
                        ? '00000000'
                        : tipoDocumento === 'carnet_extranjeria'
                        ? 'Ej. 000123456'
                        : 'Ej. AB123456'
                    }
                    maxLength={12}
                    value={docInput}
                    onChange={handleDocInputChange}
                    autoFocus={activeTab === 'dni'}
                  />

                  <button
                    type="submit"
                    className="dni-submit-btn"
                    disabled={validating || !isInputValid()}
                  >
                    {validating ? 'Validando...' : 'Validar'}
                  </button>
                </div>
              </div>

              <p className="scanner-hint">
                {tipoDocumento === 'dni' && 'Ingrese exactamente 8 dígitos numéricos.'}
                {tipoDocumento === 'carnet_extranjeria' && 'Ingrese entre 9 y 12 dígitos numéricos.'}
                {tipoDocumento === 'pasaporte' && 'Ingrese entre 6 y 12 caracteres alfanuméricos.'}
              </p>
            </form>

            {/* TARJETAS DE RESULTADO (VERDE / AZUL / ROJA) */}
            {result && (
              <div
                className={`result-card-container ${
                  result.success
                    ? result.isReentry
                      ? 'reentry'
                      : 'granted'
                    : 'denied'
                }`}
                role="alert"
              >
                <div className="result-card-header">
                  <div className="result-icon-badge">
                    {result.success ? (
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" width="28" height="28">
                        <polyline points="20 6 9 17 4 12"></polyline>
                      </svg>
                    ) : (
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" width="28" height="28">
                        <line x1="18" y1="6" x2="6" y2="18"></line>
                        <line x1="6" y1="6" x2="18" y2="18"></line>
                      </svg>
                    )}
                  </div>
                  <div className="result-header-text">
                    <h2 className="result-main-title">
                      {result.isExit
                        ? result.success
                          ? 'SALIDA REGISTRADA'
                          : 'SALIDA DENEGADA'
                        : result.success
                          ? result.isReentry
                            ? 'REINGRESO PERMITIDO'
                            : 'ACCESO CONCEDIDO'
                          : 'ACCESO DENEGADO'}
                    </h2>
                    <p className="result-sub-title">
                      {result.isExit
                        ? result.success
                          ? 'Salida registrada con éxito'
                          : result.error || 'No se pudo registrar la salida'
                        : result.success
                          ? result.isReentry
                            ? 'Visita adicional registrada en el día de hoy'
                            : 'Primera visita del día registrada con éxito'
                          : result.error || 'No cumple las condiciones de acceso'}
                    </p>
                  </div>
                </div>

                {/* Detalles si el cliente fue identificado */}
                {(result.client || result.membership) && (
                  <div className="result-details-box">
                    {result.client?.fullName && (
                      <div className="result-detail-item">
                        <span className="result-detail-key">Cliente</span>
                        <span className="result-detail-val">{result.client.fullName}</span>
                      </div>
                    )}
                    {result.client?.numero_documento && (
                      <div className="result-detail-item">
                        <span className="result-detail-key">Documento</span>
                        <span className="result-detail-val">
                          {result.client.tipo_documento?.toUpperCase() || 'DOC'}: {result.client.numero_documento}
                        </span>
                      </div>
                    )}
                    {result.membership?.planName && (
                      <div className="result-detail-item">
                        <span className="result-detail-key">Plan</span>
                        <span className="result-detail-val">{result.membership.planName}</span>
                      </div>
                    )}
                    {result.membership?.endDate && (
                      <div className="result-detail-item">
                        <span className="result-detail-key">Vence</span>
                        <span className="result-detail-val">{formatDate(result.membership.endDate)}</span>
                      </div>
                    )}
                    <div className="result-detail-item">
                      <span className="result-detail-key">
                        {result.isExit ? 'Hora de Salida' : 'Hora de Ingreso'}
                      </span>
                      <span className="result-detail-val">
                        {formatTime(result.isExit ? result.attendance?.exitedAt : result.attendance?.createdAt)}
                      </span>
                    </div>
                    <div className="result-detail-item">
                      <span className="result-detail-key">Método</span>
                      <span className="result-detail-val">
                        {getMethodDisplayName(
                          result.attendance?.exitMethod || result.attendance?.entryMethod || result.entryMethod
                        )}
                      </span>
                    </div>
                  </div>
                )}

                <div className="result-footer-actions">
                  <button
                    type="button"
                    className="result-next-btn"
                    onClick={() => setResult(null)}
                  >
                    Siguiente Cliente
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}