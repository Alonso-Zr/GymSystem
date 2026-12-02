import { z } from 'zod';

const planFields = z.object({
  name: z.string({ error: 'El nombre del plan es obligatorio' })
    .trim()
    .min(1, 'El nombre del plan es obligatorio')
    .min(10, 'El nombre del plan debe tener al menos 10 caracteres')
    .max(70, 'El nombre no puede exceder 70 caracteres'),
  description: z.string({ error: 'La descripción del plan es obligatoria' })
    .trim()
    .min(1, 'La descripción del plan es obligatoria')
    .min(10, 'La descripción del plan debe tener al menos 10 caracteres')
    .max(250, 'La descripción no puede exceder 250 caracteres'),
  price: z.number({ error: 'El precio es obligatorio y debe ser un número' })
    .int('El precio debe ser un número entero sin decimales')
    .min(10, 'El precio mínimo del plan es S/ 10.00')
    .max(2000, 'El precio máximo del plan es S/ 2000.00'),
  duration_days: z.number({ error: 'La duración en días es obligatoria y debe ser un número entero' })
    .int('La duración en días debe ser un número entero')
    .min(7, 'La duración mínima es de 7 días')
    .max(365, 'La duración no puede exceder 365 días'),
  nivel_clases: z.enum(['ninguna', 'basicas', 'todas'], {
    error: 'El nivel de clases debe ser ninguna, basicas o todas',
  }).optional(),
  is_active: z.boolean({ error: 'El estado debe ser verdadero o falso' }).optional(),
});

export const createPlanSchema = planFields;

export const updatePlanSchema = planFields.partial().refine((data) => Object.keys(data).length > 0, {
  message: 'Se debe proporcionar al menos un campo para actualizar',
});
