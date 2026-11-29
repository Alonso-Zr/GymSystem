import { z } from 'zod';
import { emailSchema } from './common.schema.js';

export const createComplaintSchema = z.object({
  name: z.string().trim().min(2, 'Ingrese nombres y apellidos').max(150),
  dni: z
    .string()
    .trim()
    .regex(/^\d{8,12}$/, 'El documento debe tener entre 8 y 12 dígitos'),
  email: emailSchema,
  phone: z
    .string()
    .trim()
    .regex(/^9\d{8}$/, 'El celular debe tener 9 dígitos e iniciar con 9')
    .optional()
    .or(z.literal('')),
  address: z.string().trim().max(250).optional().or(z.literal('')),
  type: z.enum(['RECLAMO', 'QUEJA'], {
    errorMap: () => ({ message: 'El tipo debe ser RECLAMO o QUEJA' }),
  }),
  amount: z
    .union([z.number(), z.string(), z.null()])
    .optional()
    .transform((val) => {
      if (val === undefined || val === null || val === '') return null;
      const num = Number(val);
      return Number.isFinite(num) ? num : NaN;
    })
    .refine((val) => val === null || (!Number.isNaN(val) && val >= 0), {
      message: 'El monto debe ser un número válido mayor o igual a 0',
    }),
  description: z.string().trim().max(1500).optional().or(z.literal('')),
  detail: z.string().trim().min(5, 'El detalle debe tener al menos 5 caracteres').max(3000),
});

export const respondComplaintSchema = z.object({
  response: z
    .string()
    .trim()
    .min(5, 'La respuesta debe tener al menos 5 caracteres')
    .max(3000),
});
