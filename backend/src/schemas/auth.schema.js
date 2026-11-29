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

export const loginSchema = z.object({
  email: z.string({ required_error: 'El correo electrónico es obligatorio' })
    .trim()
    .toLowerCase()
    .email('El formato del correo es inválido'),
  password: z.string({ required_error: 'La contraseña es obligatoria' })
    .min(1, 'La contraseña es obligatoria'),
});

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  first_name: nameSchema('El nombre'),
  last_name: nameSchema('El apellido'),
  tipo_documento: tipoDocumentoSchema,
  numero_documento: numeroDocumentoSchema,
  phone: phoneSchema.optional(),
  date_of_birth: dateOfBirthSchema,
  acceptTerms: z
    .boolean({ required_error: 'Debes aceptar los Términos y Condiciones y la Política de Privacidad para registrarte' })
    .refine((val) => val === true, {
      message: 'Debes aceptar los Términos y Condiciones y la Política de Privacidad para registrarte',
    }),
}).superRefine((data, ctx) => {
  validateDocumentPair(data.tipo_documento, data.numero_documento, ctx);
});

export const forgotPasswordSchema = z.object({
  email: emailSchema,
});

export const resetPasswordSchema = z.object({
  password: passwordSchema,
});