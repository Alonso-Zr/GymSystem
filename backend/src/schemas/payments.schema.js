import { z } from 'zod';

export const createOrderSchema = z.object({
  plan_id: z.string({
    required_error: 'El ID del plan es obligatorio',
  }).min(1, 'El ID del plan no puede estar vacío'),
});

const billingDetailsSchema = z.object({
  tipo_doc: z.enum(['01', '03']).optional(),
  client_tipo_documento: z.enum(['dni', 'carnet_extranjeria', 'pasaporte']).optional(),
  num_doc: z.string().optional(),
  rzn_social: z.string().optional(),
  razon_social: z.string().optional(),
  ruc: z.string().optional(),
  address: z.string().optional(),
  direccion: z.string().optional(),
}).superRefine((bd, ctx) => {
  if (bd.tipo_doc === '01') {
    const ruc = String(bd.num_doc || bd.ruc || '').trim();
    if (!/^(10|15|17|20)\d{9}$/.test(ruc)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['num_doc'],
        message: 'Para emitir Factura debes ingresar un RUC válido de 11 dígitos (iniciado en 10, 15, 17 o 20)',
      });
    }
    const rzn = String(bd.rzn_social || bd.razon_social || '').trim();
    if (rzn.length < 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['rzn_social'],
        message: 'La Razón Social es obligatoria para emitir Factura',
      });
    }
  }
});

export const processChargeSchema = z.object({
  plan_id: z.string({
    required_error: 'El ID del plan es obligatorio',
  }).min(1, 'El ID del plan no puede estar vacío'),
  token_id: z.string({
    required_error: 'El token de tarjeta es obligatorio',
  }).min(1, 'El token de tarjeta no puede estar vacío'),
  order_id: z.string().optional(),
  billing_details: billingDetailsSchema.optional(),
});

export const processCashChargeSchema = z.object({
  client_id: z.string({
    required_error: 'El ID del cliente es obligatorio',
  }).min(1, 'El ID del cliente no puede estar vacío'),
  plan_id: z.string({
    required_error: 'El ID del plan es obligatorio',
  }).min(1, 'El ID del plan no puede estar vacío'),
  billing_details: billingDetailsSchema.optional(),
});

// Alias para compatibilidad con código existente
export const createPreferenceSchema = createOrderSchema;
