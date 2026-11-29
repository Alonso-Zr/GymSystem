import { useState } from 'react';
import { accessApi } from '../api';
import { sanitizeDigitsOnly } from '../utils/validators';

const DOC_TYPES = [
  { value: 'dni', label: 'DNI', placeholder: 'Ej: 70123456', maxLength: 8 },
  { value: 'carnet_extranjeria', label: 'Carné Extranjería', placeholder: '9 a 12 dígitos', maxLength: 12 },
  { value: 'pasaporte', label: 'Pasaporte', placeholder: '6 a 12 caracteres', maxLength: 12 },
];

export default function DocumentAccessForm({ mode = 'entry', onSuccess, onError }) {
  const [tipoDocumento, setTipoDocumento] = useState('dni');
  const [numeroDocumento, setNumeroDocumento] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const currentDoc = DOC_TYPES.find((d) => d.value === tipoDocumento) || DOC_TYPES[0];

  const isDocValid = () => {
    const val = numeroDocumento.trim();
    if (tipoDocumento === 'dni') return /^\d{8}$/.test(val);
    if (tipoDocumento === 'carnet_extranjeria') return /^\d{9,12}$/.test(val);
    if (tipoDocumento === 'pasaporte') return /^[a-zA-Z0-9]{6,12}$/.test(val);
    return false;
  };

  const handleInputChange = (e) => {
    const raw = e.target.value;
    if (tipoDocumento === 'pasaporte') {
      setNumeroDocumento(raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 12));
    } else {
      setNumeroDocumento(sanitizeDigitsOnly(raw, currentDoc.maxLength));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isDocValid() || submitting) return;

    setSubmitting(true);
    try {
      const payload = {
        tipo_documento: tipoDocumento,
        numero_documento: numeroDocumento.trim(),
      };
      const res =
        mode === 'exit'
          ? await accessApi.confirmExit(payload)
          : await accessApi.validateAccess(payload);

      if (res?.success) {
        setNumeroDocumento('');
        onSuccess?.(res);
      } else {
        onError?.(res?.error || res?.message || 'No se pudo procesar el documento.');
      }
    } catch (err) {
      onError?.(err?.message || 'Error al validar el documento.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      style={{
        maxWidth: '520px',
        margin: '0 auto',
        display: 'flex',
        flexDirection: 'column',
        gap: '16px',
      }}
    >
      <div>
        <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: '#334155', marginBottom: '8px' }}>
          Tipo de Documento
        </label>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {DOC_TYPES.map((doc) => (
            <button
              key={doc.value}
              type="button"
              onClick={() => {
                setTipoDocumento(doc.value);
                setNumeroDocumento('');
              }}
              className={`access-mode-btn ${tipoDocumento === doc.value ? 'active' : ''}`}
              style={{ flex: '1 1 auto', padding: '8px 12px', fontSize: '0.85rem' }}
            >
              {doc.label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: '#334155', marginBottom: '6px' }}>
          Número de Documento
        </label>
        <input
          type="text"
          value={numeroDocumento}
          onChange={handleInputChange}
          placeholder={currentDoc.placeholder}
          maxLength={currentDoc.maxLength}
          autoComplete="off"
          style={{
            width: '100%',
            padding: '12px 14px',
            fontSize: '1rem',
            borderRadius: '10px',
            border: '1px solid #cbd5e1',
            outline: 'none',
            boxSizing: 'border-box',
          }}
        />
      </div>

      <button
        type="submit"
        disabled={!isDocValid() || submitting}
        className="btn-primary"
        style={{ padding: '12px 20px', fontSize: '0.95rem', fontWeight: 600 }}
      >
        {submitting
          ? 'Validando...'
          : mode === 'exit'
            ? 'Registrar Salida por Documento'
            : 'Validar Ingreso por Documento'}
      </button>
    </form>
  );
}
