import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { isAdult } from '../../../src/schemas/common.schema.js';
import { registerSchema } from '../../../src/schemas/auth.schema.js';
import { api, closeDb, createTestClientUser, deleteTestUser } from '../../helpers.js';

const uniqueSuffix = () => `${Date.now()}${Math.floor(Math.random() * 1000)}`;
const uniqueDni = () => String(Math.floor(10000000 + Math.random() * 89999999));
const uniqueEmail = (prefix = 'hu001') => `${prefix}_${uniqueSuffix()}@example.com`;

const buildPayload = (overrides = {}) => ({
  email: uniqueEmail(),
  password: 'Gimnasio2026',
  first_name: 'Luis',
  last_name: 'Rojas Díaz',
  tipo_documento: 'dni',
  numero_documento: uniqueDni(),
  phone: '987654321',
  date_of_birth: '1995-05-12',
  acceptTerms: true,
  ...overrides,
});

const errorFields = (res) => (res.body.details ?? []).map((d) => d.field);

describe('HU-001 - Registro de cliente (CP-01 a CP-11)', () => {
  const createdUserIds = [];

  const track = (res) => {
    if (res.body?.user?.id) createdUserIds.push(res.body.user.id);
    return res;
  };

  afterEach(async () => {
    vi.useRealTimers();
    while (createdUserIds.length > 0) {
      await deleteTestUser(createdUserIds.pop());
    }
  });

  afterAll(async () => {
    await closeDb();
  });

  it('CP-01: Registro con datos válidos', async () => {
    const payload = buildPayload({ email: `Luis.Rojas_${uniqueSuffix()}@Example.com` });

    const res = track(await api.post('/api/auth/register').send(payload));

    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('CLIENT');
    expect(res.body.user.is_active).toBe(true);
    expect(res.body.user.first_name).toBe('Luis');
    expect(res.body.user.last_name).toBe('Rojas Díaz');
    expect(res.body.user.numero_documento).toBe(payload.numero_documento);
    // El correo se normaliza (RN-02): sin mayúsculas
    expect(res.body.user.email).toBe(payload.email.toLowerCase());
    // La respuesta no debe filtrar el identificador interno de Supabase ni la contraseña
    expect(res.body.user.supabase_user_id).toBeUndefined();
    expect(res.body.user.password).toBeUndefined();

    const login = await api
      .post('/api/auth/login')
      .send({ email: payload.email, password: payload.password });

    expect(login.status).toBe(200);
    expect(login.body.access_token).toBeTruthy();
    expect(login.body.user.id).toBe(res.body.user.id);
  });

  it('CP-02: Campos obligatorios vacíos', async () => {
    const res = await api.post('/api/auth/register').send({});

    expect(res.status).toBe(400);
    expect(res.body.error).toBeTruthy();

    const fields = errorFields(res);
    for (const required of [
      'email',
      'password',
      'first_name',
      'last_name',
      'tipo_documento',
      'numero_documento',
      'date_of_birth',
      'acceptTerms',
    ]) {
      expect(fields).toContain(required);
    }
    // El celular es opcional
    expect(fields).not.toContain('phone');
  });

  it('CP-03: Correo con formato incorrecto', async () => {
    const res = await api
      .post('/api/auth/register')
      .send(buildPayload({ email: 'luis.rojasexample.com' }));

    expect(res.status).toBe(400);
    expect(errorFields(res)).toContain('email');
    expect(res.body.error).toMatch(/correo/i);
  });

  it('CP-04: Persona menor de edad', async () => {
    const res = await api
      .post('/api/auth/register')
      .send(buildPayload({ date_of_birth: '2014-03-10' }));

    expect(res.status).toBe(400);
    expect(errorFields(res)).toContain('date_of_birth');
    expect(res.body.error).toMatch(/mayor de edad/i);
  });

  it('CP-05: Correo ya registrado', async () => {
    const existing = await createTestClientUser();
    createdUserIds.push(existing.user.id);

    // Mismo correo con distinta capitalización y espacios exteriores (RN-02)
    const res = await api.post('/api/auth/register').send(
      buildPayload({ email: `  ${existing.email.toUpperCase()} ` })
    );

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/correo/i);
  });

  it('CP-06: Documento ya registrado', async () => {
    const existing = await createTestClientUser();
    createdUserIds.push(existing.user.id);

    const res = await api.post('/api/auth/register').send(
      buildPayload({ tipo_documento: 'dni', numero_documento: existing.numero_documento })
    );

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/documento/i);
  });

  it('CP-07: Contraseña corta', async () => {
    const res = await api
      .post('/api/auth/register')
      .send(buildPayload({ password: 'Gym2026' }));

    expect(res.status).toBe(400);
    expect(errorFields(res)).toContain('password');
    expect(res.body.error).toMatch(/8 caracteres/);
  });

  it('CP-08: Términos no aceptados', async () => {
    const withFalse = await api
      .post('/api/auth/register')
      .send(buildPayload({ acceptTerms: false }));
    expect(withFalse.status).toBe(400);
    expect(errorFields(withFalse)).toContain('acceptTerms');

    const { acceptTerms, ...withoutField } = buildPayload();
    expect(acceptTerms).toBe(true);
    const missing = await api.post('/api/auth/register').send(withoutField);
    expect(missing.status).toBe(400);
    expect(errorFields(missing)).toContain('acceptTerms');
  });

  it('CP-09: Otros tipos de documento válidos', async () => {
    const carnet = track(
      await api.post('/api/auth/register').send(
        buildPayload({
          tipo_documento: 'carnet_extranjeria',
          numero_documento: `00${Math.floor(1000000000 + Math.random() * 8999999999)}`.slice(0, 11),
        })
      )
    );
    expect(carnet.status).toBe(201);
    expect(carnet.body.user.tipo_documento).toBe('carnet_extranjeria');
    // Se conservan los ceros iniciales
    expect(carnet.body.user.numero_documento.startsWith('00')).toBe(true);

    const pasaporte = track(
      await api.post('/api/auth/register').send(
        buildPayload({
          tipo_documento: 'pasaporte',
          numero_documento: `PA${uniqueSuffix()}`.slice(0, 10),
        })
      )
    );
    expect(pasaporte.status).toBe(201);
    expect(pasaporte.body.user.tipo_documento).toBe('pasaporte');
  });

  it('CP-10: Rol forzado', async () => {
    const res = track(
      await api.post('/api/auth/register').send(buildPayload({ role: 'MANAGER', is_active: false }))
    );

    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('CLIENT');
    expect(res.body.user.is_active).toBe(true);
  });

  it('CP-11: Reglas de formato', () => {
    const base = buildPayload();
    const parse = (overrides) => registerSchema.safeParse({ ...base, ...overrides });
    const failsOn = (result, field) =>
      result.success === false && result.error.issues.some((i) => i.path.join('.') === field);

    for (const [label, overrides] of [
      ['DNI con menos de 8 dígitos', { tipo_documento: 'dni', numero_documento: '1234567' }],
      ['DNI con letras', { tipo_documento: 'dni', numero_documento: '1234567A' }],
      ['DNI 00000000', { tipo_documento: 'dni', numero_documento: '00000000' }],
      ['Carné con 8 dígitos', { tipo_documento: 'carnet_extranjeria', numero_documento: '12345678' }],
      ['Carné con 13 dígitos', { tipo_documento: 'carnet_extranjeria', numero_documento: '1234567890123' }],
      ['Pasaporte con símbolos', { tipo_documento: 'pasaporte', numero_documento: 'AB-12345' }],
      ['Tipo de documento inexistente', { tipo_documento: 'licencia', numero_documento: '12345678' }],
    ]) {
      const result = parse(overrides);
      expect(result.success, label).toBe(false);
      const invalidDocument =
        failsOn(result, 'numero_documento') || failsOn(result, 'tipo_documento');
      expect(invalidDocument, label).toBe(true);
    }

    for (const phone of ['87654321', '9876543210', '887654321', '98765432a']) {
      expect(failsOn(parse({ phone }), 'phone'), `Celular inválido: ${phone}`).toBe(true);
    }

    const { phone, ...withoutPhone } = base;
    expect(phone).toBeTruthy();
    expect(registerSchema.safeParse(withoutPhone).success).toBe(true);

    for (const name of ['Luis123', 'Luis_', '']) {
      expect(failsOn(parse({ first_name: name }), 'first_name'), `Nombre inválido: "${name}"`).toBe(true);
    }

    expect(parse({ first_name: "María-José", last_name: "O'Brien Peña Güemes" }).success).toBe(true);

    for (const [label, email] of [
      ['sin arroba', 'luis.rojasexample.com'],
      ['con dos arrobas', 'luis@@example.com'],
      ['con espacios internos', 'luis rojas@example.com'],
      ['con puntos consecutivos', 'luis..rojas@example.com'],
      ['con punto al inicio', '.luis@example.com'],
      ['sin dominio de nivel superior', 'luis@example'],
      ['dominio con un solo carácter final', 'luis@example.c'],
    ]) {
      expect(failsOn(parse({ email }), 'email'), `Correo inválido (${label})`).toBe(true);
    }

    const validEmail = parse({ email: "  Luis.O'Rojas+gym@Mail.Example.com " });
    expect(validEmail.success).toBe(true);
    expect(validEmail.data.email).toBe("luis.o'rojas+gym@mail.example.com");

    expect(failsOn(parse({ date_of_birth: '1995-02-30' }), 'date_of_birth')).toBe(true);
    expect(failsOn(parse({ date_of_birth: '1899-12-31' }), 'date_of_birth')).toBe(true);
    expect(failsOn(parse({ date_of_birth: '12/05/1995' }), 'date_of_birth')).toBe(true);

    expect(parse({ date_of_birth: '1996-02-29' }).success).toBe(true);

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 29, 12, 0, 0));
    expect(isAdult('2008-11-29')).toBe(true);
    expect(isAdult('2008-11-30')).toBe(false);
    expect(isAdult('2008-12-01')).toBe(false);
    expect(isAdult('2008-11-28')).toBe(true);
  });
});
