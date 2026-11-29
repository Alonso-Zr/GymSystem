import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { complaintsApi } from '../../api';
import Loader from '../../components/common/Loader';
import DashboardLayout from '../../components/layout/DashboardLayout';
import '../../styles/users.css';

const formatDate = (value) => {
  if (!value) return '-';
  return new Date(value).toLocaleDateString('es-PE', {
    timeZone: 'America/Lima',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
};

export default function Reclamos() {
  const [complaints, setComplaints] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('');
  const [selected, setSelected] = useState(null);
  const [responseText, setResponseText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadComplaints = useCallback(async () => {
    setLoading(true);
    try {
      const res = await complaintsApi.list(statusFilter ? { status: statusFilter } : {});
      setComplaints(res.complaints || []);
    } catch (err) {
      toast.error(err.message || 'No se pudieron cargar los reclamos.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    loadComplaints();
  }, [loadComplaints]);

  const openModal = (item) => {
    setSelected(item);
    setResponseText(item.manager_response || '');
  };

  const handleRespond = async (e) => {
    e.preventDefault();
    if (!selected) return;
    if (responseText.trim().length < 5) {
      toast.error('La respuesta debe tener al menos 5 caracteres.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await complaintsApi.respond(selected.id, responseText.trim());
      toast.success(
        res.emailSent
          ? 'Respuesta registrada y enviada al correo del reclamante.'
          : 'Respuesta registrada correctamente.'
      );
      setSelected(null);
      setResponseText('');
      await loadComplaints();
    } catch (err) {
      toast.error(err.message || 'No se pudo registrar la respuesta.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <DashboardLayout title="Libro de Reclamaciones">
      <div className="users-card">
        <div className="users-toolbar" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '12px' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '1.1rem', color: '#0f172a' }}>Hojas de Reclamación y Quejas</h2>
            <p style={{ margin: '4px 0 0', fontSize: '0.85rem', color: '#64748b' }}>
              Plazo legal de atención: 15 días hábiles desde la fecha de registro.
            </p>
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            {[
              { value: '', label: 'Todos' },
              { value: 'PENDIENTE', label: 'Pendientes' },
              { value: 'RESPONDIDO', label: 'Respondidos' },
            ].map((opt) => (
              <button
                key={opt.label}
                type="button"
                className={statusFilter === opt.value ? 'btn-primary' : 'btn-secondary'}
                onClick={() => setStatusFilter(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div style={{ padding: '40px 0' }}>
            <Loader text="Cargando reclamos..." />
          </div>
        ) : (
          <div className="table-responsive">
            <table className="users-table">
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Fecha / Límite</th>
                  <th>Consumidor</th>
                  <th>Tipo</th>
                  <th>Detalle</th>
                  <th>Estado</th>
                  <th style={{ textAlign: 'right' }}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {complaints.length === 0 ? (
                  <tr>
                    <td colSpan="7" style={{ textAlign: 'center', padding: '24px', color: '#64748b' }}>
                      No hay reclamos ni quejas registrados.
                    </td>
                  </tr>
                ) : (
                  complaints.map((item) => (
                    <tr key={item.id}>
                      <td><strong>{item.code}</strong></td>
                      <td>
                        <div>{formatDate(item.created_at)}</div>
                        <div style={{ fontSize: '0.78rem', color: '#64748b' }}>
                          Límite: {formatDate(item.due_date)}
                        </div>
                      </td>
                      <td>
                        <div><strong>{item.name}</strong></div>
                        <div style={{ fontSize: '0.78rem', color: '#64748b' }}>
                          Doc: {item.dni} · {item.email}
                        </div>
                      </td>
                      <td>
                        <span className={`badge ${item.type === 'RECLAMO' ? 'badge-warning' : 'badge-info'}`}>
                          {item.type}
                        </span>
                      </td>
                      <td style={{ maxWidth: '280px' }}>
                        <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {item.detail}
                        </div>
                      </td>
                      <td>
                        <span className={`badge ${item.status === 'RESPONDIDO' ? 'badge-success' : 'badge-danger'}`}>
                          {item.status}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className={item.status === 'PENDIENTE' ? 'btn-primary' : 'btn-secondary'}
                          onClick={() => openModal(item)}
                        >
                          {item.status === 'PENDIENTE' ? 'Responder' : 'Ver detalle'}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selected && (
        <div
          onClick={() => !submitting && setSelected(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
            zIndex: 1000,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#ffffff',
              borderRadius: '14px',
              width: '100%',
              maxWidth: '580px',
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: '24px',
              boxShadow: '0 20px 40px rgba(15, 23, 42, 0.25)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', borderBottom: '1px solid #e2e8f0', paddingBottom: '12px' }}>
              <h3 style={{ margin: 0, fontSize: '1.1rem', color: '#0f172a' }}>{selected.type} · {selected.code}</h3>
              <button
                type="button"
                onClick={() => !submitting && setSelected(null)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  fontSize: '1.5rem',
                  lineHeight: 1,
                  color: '#64748b',
                  cursor: 'pointer',
                  padding: '4px',
                }}
              >
                ×
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ fontSize: '0.9rem', color: '#334155', lineHeight: 1.5 }}>
                <p style={{ margin: '0 0 4px' }}><strong>Consumidor:</strong> {selected.name} (Doc: {selected.dni})</p>
                <p style={{ margin: '0 0 4px' }}><strong>Correo:</strong> {selected.email}{selected.phone ? ` · Tel: ${selected.phone}` : ''}</p>
                <p style={{ margin: '0 0 4px' }}><strong>Registro:</strong> {formatDate(selected.created_at)} · <strong>Límite:</strong> {formatDate(selected.due_date)}</p>
                {selected.amount !== null && selected.amount !== undefined && (
                  <p style={{ margin: '0 0 4px' }}><strong>Monto reclamado:</strong> S/ {Number(selected.amount).toFixed(2)}</p>
                )}
              </div>

              <div style={{ background: '#f8fafc', padding: '12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                <p style={{ margin: '0 0 6px', fontWeight: 600, fontSize: '0.85rem', color: '#475569' }}>Detalle de lo ocurrido:</p>
                <p style={{ margin: 0, fontSize: '0.92rem', color: '#0f172a', whiteSpace: 'pre-wrap' }}>{selected.detail}</p>
                {selected.description && (
                  <>
                    <p style={{ margin: '10px 0 4px', fontWeight: 600, fontSize: '0.85rem', color: '#475569' }}>Pedido del consumidor:</p>
                    <p style={{ margin: 0, fontSize: '0.92rem', color: '#0f172a', whiteSpace: 'pre-wrap' }}>{selected.description}</p>
                  </>
                )}
              </div>

              {selected.status === 'RESPONDIDO' ? (
                <div style={{ background: '#f0fdf4', padding: '12px', borderRadius: '8px', border: '1px solid #bbf7d0' }}>
                  <p style={{ margin: '0 0 6px', fontWeight: 600, fontSize: '0.85rem', color: '#166534' }}>
                    Respuesta registrada el {formatDate(selected.responded_at)}
                    {selected.responded_by_name ? ` por ${selected.responded_by_name}` : ''}:
                  </p>
                  <p style={{ margin: 0, fontSize: '0.92rem', color: '#14532d', whiteSpace: 'pre-wrap' }}>
                    {selected.manager_response}
                  </p>
                </div>
              ) : (
                <form onSubmit={handleRespond} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <label style={{ fontWeight: 600, fontSize: '0.9rem', color: '#0f172a' }}>
                    Respuesta oficial (se enviará al correo del consumidor) *
                  </label>
                  <textarea
                    rows="4"
                    value={responseText}
                    onChange={(e) => setResponseText(e.target.value)}
                    placeholder="Escriba la respuesta formal al reclamo o queja..."
                    required
                    style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontFamily: 'inherit' }}
                  />
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
                    <button type="button" className="btn-secondary" onClick={() => setSelected(null)} disabled={submitting}>
                      Cancelar
                    </button>
                    <button type="submit" className="btn-primary" disabled={submitting}>
                      {submitting ? 'Enviando...' : 'Enviar respuesta'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
