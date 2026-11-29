import { z } from 'zod';
import {
  dateOfBirthSchema,
  emailSchema,
  nameSchema,
  numeroDocumentoSchema,
  passwordSchema,
  phoneSchema,
  tipoDocumentoSchema,
  validateDocumentPair,
} from './common.schema.js';

const role = z.enum(['CLIENT', 'RECEPTIONIST', 'MANAGER', 'TRAINER'], {
  message: 'El rol debe ser CLIENT, RECEPTIONIST, MANAGER o TRAINER',
});

export const createUserSchema = z
  .object({
    email: emailSchema,
    password: passwordSchema,
    first_name: nameSchema('El nombre'),
    last_name: nameSchema('El apellido'),
    tipo_documento: tipoDocumentoSchema.default('dni'),
    numero_documento: numeroDocumentoSchema,
    phone: phoneSchema.optional(),
    date_of_birth: dateOfBirthSchema,
    role: role.optional(),
    specialty: z.string().trim().min(2, 'La especialidad debe tener al menos 2 caracteres').max(100).optional(),
  })
  .superRefine((data, ctx) => {
    validateDocumentPair(data.tipo_documento, data.numero_documento, ctx);
    if (data.role === 'TRAINER' && !data.specialty) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['specialty'],
        message: 'La especialidad es obligatoria para el rol TRAINER',
      });
    }
  });

export const updateUserSchema = z
  .object({
    first_name: nameSchema('El nombre'),
    last_name: nameSchema('El apellido'),
    tipo_documento: tipoDocumentoSchema,
    numero_documento: numeroDocumentoSchema,
    phone: phoneSchema.nullable(),
    date_of_birth: dateOfBirthSchema.nullable(),
    role,
    specialty: z
      .string()
      .trim()
      .min(2, 'La especialidad debe tener al menos 2 caracteres')
      .max(100, 'La especialidad no puede superar los 100 caracteres'),
    is_active: z.boolean({ invalid_type_error: 'El estado debe ser verdadero o falso' }),
  })
  .partial()
  .superRefine((data, ctx) => {
    if (data.numero_documento !== undefined) {
      validateDocumentPair(data.tipo_documento || 'dni', data.numero_documento, ctx);
    }
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Se debe proporcionar al menos un campo para actualizar',
  });

export const changeEmailSchema = z.object({
  email: emailSchema,
  current_password: z.string().min(1, 'La contraseña actual es obligatoria').optional(),
});

export const changePasswordSchema = z.object({
  new_password: passwordSchema,
  current_password: z.string().min(1, 'La contraseña actual es obligatoria').optional(),
});
