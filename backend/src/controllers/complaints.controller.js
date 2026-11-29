import {
  createComplaint,
  getComplaintById,
  listComplaints,
  respondComplaint,
} from '../db/complaints.js';
import { sendComplaintReceiptEmail, sendComplaintResponseEmail } from '../lib/mailer.js';

export const create = async (req, res, next) => {
  try {
    const complaint = await createComplaint(req.body);

    let emailSent = false;
    try {
      const mailResult = await sendComplaintReceiptEmail(complaint);
      emailSent = Boolean(mailResult?.sent);
    } catch (mailError) {
      console.warn('No se pudo enviar correo de constancia de reclamo:', mailError.message);
    }

    res.status(201).json({
      complaint,
      emailSent,
    });
  } catch (error) {
    next(error);
  }
};

export const list = async (req, res, next) => {
  try {
    const { status, type } = req.query;
    const complaints = await listComplaints({
      status: status && ['PENDIENTE', 'RESPONDIDO'].includes(status) ? status : undefined,
      type: type && ['RECLAMO', 'QUEJA'].includes(type) ? type : undefined,
    });
    res.json({ complaints });
  } catch (error) {
    next(error);
  }
};

export const respond = async (req, res, next) => {
  try {
    const { id } = req.params;
    const existing = await getComplaintById(id);

    if (!existing) {
      return res.status(404).json({ error: 'Hoja de reclamación no encontrada' });
    }

    if (existing.status === 'RESPONDIDO') {
      return res.status(409).json({ error: 'Este reclamo ya fue respondido anteriormente' });
    }

    const updated = await respondComplaint({
      id,
      managerResponse: req.body.response,
      respondedBy: req.user.id,
    });

    let emailSent = false;
    try {
      const mailResult = await sendComplaintResponseEmail(updated);
      emailSent = Boolean(mailResult?.sent);
    } catch (mailError) {
      console.warn('No se pudo enviar correo de respuesta de reclamo:', mailError.message);
    }

    return res.json({
      complaint: updated,
      emailSent,
    });
  } catch (error) {
    return next(error);
  }
};
