import {
  listPlans,
  findPlanById,
  findPlanByNameInsensitive,
  insertPlan,
  updatePlan,
  deletePlan,
  countActiveMembershipsByPlan,
} from '../db/plans.js';
import { listCatalog } from '../db/classCatalog.js';
import { newId } from '../lib/id.js';

export const getAllPlans = async (req, res) => {
  const [plans, catalog] = await Promise.all([
    listPlans({ onlyActive: true }),
    listCatalog({ onlyActive: true }),
  ]);
  res.json({ plans, catalog });
};

export const getAllPlansAdmin = async (req, res) => {
  const plans = await listPlans({ onlyActive: false, includeEnrollmentCount: true });
  res.json({ plans });
};

export const getPlanById = async (req, res) => {
  const plan = await findPlanById(req.params.id);

  // Inactive plans don't exist as far as non-managers are concerned
  if (!plan || (!plan.is_active && req.user?.role !== 'MANAGER')) {
    return res.status(404).json({ error: 'Plan no encontrado o no disponible' });
  }
  res.json({ plan });
};

export const create = async (req, res) => {
  try {
    const duplicated = await findPlanByNameInsensitive(req.body.name);
    if (duplicated) {
      return res.status(409).json({ error: 'Ya existe un plan registrado con ese nombre' });
    }
    const plan = await insertPlan({ id: newId('PLN'), ...req.body });
    res.status(201).json({ plan });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Ya existe un plan registrado con ese nombre' });
    }
    throw err;
  }
};

export const update = async (req, res) => {
  try {
    const existing = await findPlanById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Plan no encontrado' });

    const activeCount = await countActiveMembershipsByPlan(existing.id);
    if (activeCount > 0) {
      const touchesConditions =
        (req.body.name !== undefined && String(req.body.name).trim() !== String(existing.name).trim()) ||
        (req.body.description !== undefined &&
          String(req.body.description ?? '').trim() !== String(existing.description ?? '').trim()) ||
        (req.body.price !== undefined && Number(req.body.price) !== Number(existing.price)) ||
        (req.body.duration_days !== undefined && Number(req.body.duration_days) !== Number(existing.duration_days)) ||
        (req.body.nivel_clases !== undefined && req.body.nivel_clases !== existing.nivel_clases);

      if (touchesConditions) {
        return res.status(409).json({
          error: 'No se puede editar un plan que ya tiene clientes inscritos. Solo puedes activarlo o desactivarlo.',
        });
      }
    }

    if (req.body.name !== undefined) {
      const duplicated = await findPlanByNameInsensitive(req.body.name, existing.id);
      if (duplicated) {
        return res.status(409).json({ error: 'Ya existe un plan registrado con ese nombre' });
      }
    }

    const plan = await updatePlan(req.params.id, req.body);
    if (!plan) return res.status(404).json({ error: 'Plan no encontrado' });
    res.json({ plan });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Ya existe un plan registrado con ese nombre' });
    }
    throw err;
  }
};

export const remove = async (req, res, next) => {
  try {
    const deleted = await deletePlan(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Plan no encontrado' });
    return res.status(204).send();
  } catch (err) {
    if (
      err.code === '23503' ||
      err.message?.toLowerCase().includes('foreign key') ||
      err.message?.toLowerCase().includes('violates foreign key')
    ) {
      return res.status(409).json({
        error: 'No se puede eliminar este plan porque cuenta con clientes o membresías asociadas. Te sugerimos desactivarlo en su lugar.',
      });
    }
    if (next) return next(err);
    throw err;
  }
};
