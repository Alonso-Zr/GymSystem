import { useState, useEffect } from 'react';
import { toast } from 'sonner';
import { plansApi } from '../../api/plansApi';
import '../../styles/userModal.css';
import '../../styles/planModal.css';

export default function PlanModal({
  isOpen,
  onClose,
  plan = null, // null = crear, object = editar
  onPlanSaved,
  onPlanDeleted,
}) {
  const isEditing = Boolean(plan);
  const hasActiveEnrollments = isEditing && Number(plan?.active_enrollments_count || 0) > 0;

  const [formData, setFormData] = useState({
    name: '',
    description: '',
    price: '',
    duration_days: '',
    nivel_clases: 'ninguna',
    is_active: true,
  });

  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [confirmAction, setConfirmAction] = useState(null); // 'delete' | null

  useEffect(() => {
    if (plan) {
      setFormData({
        name: plan.name || '',
        description: plan.description || '',
        price: plan.price !== undefined ? String(Math.trunc(Number(plan.price))) : '',
        duration_days: plan.duration_days !== undefined ? String(plan.duration_days) : '',
        nivel_clases: plan.nivel_clases || 'ninguna',
        is_active: plan.is_active !== undefined ? plan.is_active : true,
      });
    } else {
      setFormData({
        name: '',
        description: '',
        price: '',
        duration_days: '',
        nivel_clases: 'ninguna',
        is_active: true,
      });
    }
    setErrors({});
    setApiError('');
    setDeleteError('');
    setConfirmAction(null);
  }, [plan, isOpen]);

  if (!isOpen) return null;

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;

    // Restricciones en tiempo real onChange
    if (name === 'price') {
      // Solo permite números enteros positivos (sin decimales)
      if (value !== '' && !/^\d*$/.test(value)) return;
    } else if (name === 'duration_days') {
      // Solo números enteros
      if (value !== '' && !/^\d*$/.test(value)) return;
    }

    setFormData((prev) => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : value,
    }));

    if (errors[name]) {
      setErrors((prev) => ({ ...prev, [name]: '' }));
    }
    if (apiError) setApiError('');
  };

  const validateForm = () => {
    const newErrors = {};

    const trimmedName = formData.name.trim();
    if (!trimmedName) {
      newErrors.name = 'El nombre del plan es obligatorio';
    } else if (trimmedName.length < 10) {
      newErrors.name = 'El nombre debe tener al menos 10 caracteres';
    } else if (trimmedName.length > 70) {
      newErrors.name = 'El nombre no puede exceder los 70 caracteres';
    }

    const trimmedDesc = formData.description.trim();
    if (!trimmedDesc) {
      newErrors.description = 'La descripción del plan es obligatoria';
    } else if (trimmedDesc.length < 10) {
      newErrors.description = 'La descripción debe tener al menos 10 caracteres';
    } else if (trimmedDesc.length > 250) {
      newErrors.description = 'La descripción no puede exceder los 250 caracteres';
    }

    if (formData.price === '' || isNaN(Number(formData.price))) {
      newErrors.price = 'Ingrese un precio válido';
    } else if (!Number.isInteger(Number(formData.price))) {
      newErrors.price = 'El precio debe ser un número entero (sin decimales)';
    } else if (Number(formData.price) < 10) {
      newErrors.price = 'El precio mínimo es de S/ 10';
    } else if (Number(formData.price) > 2000) {
      newErrors.price = 'El precio máximo permitido es de S/ 2000';
    }

    if (formData.duration_days === '' || isNaN(Number(formData.duration_days))) {
      newErrors.duration_days = 'Ingrese una duración en días';
    } else if (!Number.isInteger(Number(formData.duration_days)) || Number(formData.duration_days) < 7) {
      newErrors.duration_days = 'La duración mínima es de 7 días';
    } else if (Number(formData.duration_days) > 365) {
      newErrors.duration_days = 'La duración no puede superar los 365 días';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setApiError('');

    if (!hasActiveEnrollments && !validateForm()) return;

    setLoading(true);
    try {
      const payload = hasActiveEnrollments
        ? { is_active: formData.is_active }
        : {
            name: formData.name.trim(),
            description: formData.description.trim(),
            price: Number(formData.price),
            duration_days: Number(formData.duration_days),
            nivel_clases: formData.nivel_clases,
            is_active: formData.is_active,
          };

      if (isEditing) {
        const res = await plansApi.updatePlan(plan.id, payload);
        toast.success('Plan actualizado con éxito');
        if (onPlanSaved) onPlanSaved(res.plan);
      } else {
        const res = await plansApi.createPlan(payload);
        toast.success('Plan creado con éxito');
        if (onPlanSaved) onPlanSaved(res.plan);
      }
      onClose();
    } catch (err) {
      const msg = err.message || 'Error al guardar el plan';
      setApiError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  // Manejo de eliminación permanente
  const handleDeleteConfirm = async () => {
    setLoading(true);
    setApiError('');
    setDeleteError('');

    try {
      await plansApi.deletePlan(plan.id);
      toast.success('Plan eliminado con éxito');
      if (onPlanDeleted) onPlanDeleted(plan.id);
      onClose();
    } catch (err) {
      const msg = err.message || 'Error al eliminar el plan';
      setDeleteError(msg);
      toast.error(msg);
      setConfirmAction(null);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-container plan-modal-container" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{isEditing ? 'Editar Plan' : 'Nuevo Plan'}</h2>
          <button className="close-btn" onClick={onClose} disabled={loading}>
            &times;
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal-form" noValidate>
          {apiError && (
            <div className="form-alert error" style={{ color: '#dc2626' }}>
              {apiError}
            </div>
          )}

          {hasActiveEnrollments && (
            <div
              className="form-alert"
              style={{
                backgroundColor: '#fef3c7',
                border: '1px solid #f59e0b',
                color: '#92400e',
                padding: '10px 12px',
                borderRadius: '8px',
                fontSize: '0.84rem',
              }}
            >
              Este plan tiene {plan.active_enrollments_count} cliente(s) con membresía activa. No se pueden modificar sus condiciones, solo activarlo o desactivarlo.
            </div>
          )}

          {/* Nombre */}
          <div className="form-group">
            <label htmlFor="name">Nombre del Plan *</label>
            <input
              id="name"
              name="name"
              type="text"
              maxLength={70}
              placeholder="Ej. Plan Mensual VIP"
              value={formData.name}
              onChange={handleChange}
              disabled={loading || hasActiveEnrollments}
              className={errors.name ? 'input-error' : ''}
            />
            {errors.name && <span className="error-text">{errors.name}</span>}
          </div>

          {/* Descripción */}
          <div className="form-group">
            <label htmlFor="description">Descripción del Plan *</label>
            <textarea
              id="description"
              name="description"
              rows="3"
              maxLength={250}
              placeholder="Detalle de beneficios incluidos en el plan..."
              value={formData.description}
              onChange={handleChange}
              disabled={loading || hasActiveEnrollments}
              className={errors.description ? 'input-error' : ''}
            />
            {errors.description && <span className="error-text">{errors.description}</span>}
          </div>

          <div className="form-row">
            {/* Precio */}
            <div className="form-group">
              <label htmlFor="price">Precio (S/) *</label>
              <input
                id="price"
                name="price"
                type="number"
                step="1"
                min="10"
                max="2000"
                placeholder="Ej. 90"
                value={formData.price}
                onChange={handleChange}
                disabled={loading || hasActiveEnrollments}
                className={errors.price ? 'input-error' : ''}
              />
              {errors.price && <span className="error-text">{errors.price}</span>}
            </div>

            {/* Duración en días */}
            <div className="form-group">
              <label htmlFor="duration_days">Duración (Días) *</label>
              <input
                id="duration_days"
                name="duration_days"
                type="number"
                min="7"
                max="365"
                placeholder="Ej. 30"
                value={formData.duration_days}
                onChange={handleChange}
                disabled={loading || hasActiveEnrollments}
                className={errors.duration_days ? 'input-error' : ''}
              />
              {errors.duration_days && <span className="error-text">{errors.duration_days}</span>}
            </div>
          </div>

          {/* Nivel de acceso a clases grupales */}
          <div className="form-group" style={{ marginBottom: '0.85rem' }}>
            <label>Acceso a Clases Grupales</label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px', marginTop: '4px' }}>
              {[
                { value: 'ninguna', title: 'Sin clases', desc: 'Solo máquinas' },
                { value: 'basicas', title: 'Clases Fitness', desc: 'Zumba, baile, etc.' },
                { value: 'todas', title: 'Todas las clases', desc: 'Fitness + Especializadas' },
              ].map((opt) => {
                const isSelected = formData.nivel_clases === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={loading || hasActiveEnrollments}
                    onClick={() => setFormData((prev) => ({ ...prev, nivel_clases: opt.value }))}
                    style={{
                      textAlign: 'left',
                      padding: '8px 10px',
                      borderRadius: '8px',
                      border: isSelected ? '1.5px solid #2563eb' : '1px solid #cbd5e1',
                      backgroundColor: isSelected ? '#eff6ff' : '#ffffff',
                      color: isSelected ? '#1d4ed8' : '#334155',
                      cursor: loading || hasActiveEnrollments ? 'not-allowed' : 'pointer',
                      opacity: hasActiveEnrollments && !isSelected ? 0.6 : 1,
                    }}
                  >
                    <div style={{ fontSize: '0.82rem', fontWeight: 700 }}>{opt.title}</div>
                    <div style={{ fontSize: '0.72rem', color: isSelected ? '#3b82f6' : '#64748b', marginTop: '2px' }}>
                      {opt.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Estado activo */}
          <div className="form-group-checkbox">
            <label className="checkbox-label">
              <input
                type="checkbox"
                name="is_active"
                checked={formData.is_active}
                onChange={handleChange}
                disabled={loading}
              />
              <span>Plan activo (visible para clientes en la landing page)</span>
            </label>
          </div>

          {/* Acciones principales del formulario */}
          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={onClose} disabled={loading}>
              Cancelar
            </button>
            <button type="submit" className="btn-primary" disabled={loading}>
              {loading ? 'Guardando...' : isEditing ? 'Guardar Cambios' : 'Crear Plan'}
            </button>
          </div>

          {/* Zona de peligro al editar: Eliminar permanentemente */}
          {isEditing && (
            <div className="danger-zone-section">
              {deleteError && (
                <div
                  className="danger-error-banner"
                  style={{
                    backgroundColor: '#fee2e2',
                    border: '1px solid #fca5a5',
                    color: '#991b1b',
                    padding: '0.625rem 0.875rem',
                    borderRadius: '6px',
                    fontSize: '0.84rem',
                    marginBottom: '0.75rem',
                    lineHeight: '1.4',
                  }}
                >
                  {deleteError}
                </div>
              )}
              {confirmAction === 'delete' ? (
                <div className="confirm-box">
                  <p>¿Estás seguro de eliminar permanentemente este plan? Esta acción no se puede deshacer.</p>
                  <div className="confirm-buttons">
                    <button
                      type="button"
                      className="btn-danger-confirm"
                      onClick={handleDeleteConfirm}
                      disabled={loading}
                    >
                      {loading ? 'Eliminando...' : 'Sí, eliminar'}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary-sm"
                      onClick={() => setConfirmAction(null)}
                      disabled={loading}
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              ) : (
                <div className="danger-actions-row">
                  <button
                    type="button"
                    className="btn-danger-solid"
                    onClick={() => {
                      setDeleteError('');
                      setConfirmAction('delete');
                    }}
                    disabled={loading}
                  >
                    Eliminar plan
                  </button>
                </div>
              )}
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
