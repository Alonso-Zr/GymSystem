import { Router } from 'express';
import { create, list, respond } from '../controllers/complaints.controller.js';
import { requireAuth, requireRole, ROLES } from '../middleware/auth.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import { createComplaintSchema, respondComplaintSchema } from '../schemas/complaint.schema.js';

const router = Router();

// Público: registrar hoja de reclamación o queja
router.post('/', validate(createComplaintSchema), create);

// Gerente: listar hojas de reclamación
router.get('/', requireAuth, requireRole(ROLES.MANAGER), list);

// Gerente: responder una hoja de reclamación y notificar por correo
router.patch(
  '/:id/respond',
  requireAuth,
  requireRole(ROLES.MANAGER),
  validate(respondComplaintSchema),
  respond
);

export default router;
