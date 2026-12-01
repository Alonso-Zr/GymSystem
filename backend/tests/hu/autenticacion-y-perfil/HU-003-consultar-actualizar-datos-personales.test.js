import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { updateUserSchema, changeEmailSchema, changePasswordSchema } from '../../../src/schemas/user.schema.js';
import { api, closeDb, createTestClientUser, deleteTestUser, getManagerAuth } from '../../helpers.js';

// La columna DATE llega como Date: se compara por día calendario local para no depender de la zona horaria
const calendarDay = (value) => {
  const d = new Date(value);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};

describe('HU-003 - Consultar y actualizar datos personales (CP-01 a CP-13)', () => {
  let me;
  let other;
  let manager;

  beforeAll(async () => {
    manager = await getManagerAuth();
    me = await createTestClientUser();
    other = await createTestClientUser();
  });

  afterAll(async () => {
    await deleteTestUser(me?.user?.id);
    await deleteTestUser(other?.user?.id);
    await closeDb();
  });

  it('CP-01: El usuario consulta sus propios datos personales y de contacto', async () => {
    const res = await api.get(`/api/users/${me.user.id}`).set(me.headers);

    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({
      id: me.user.id,
      email: me.email.toLowerCase(),
      first_name: 'Test',
      last_name: 'Client',
      tipo_documento: 'dni',
      numero_documento: me.numero_documento,
      phone: '987654321',
      role: 'CLIENT',
    });
    expect(calendarDay(res.body.user.date_of_birth)).toBe('1998-04-12');
    expect(res.body.user.supabase_user_id).toBeUndefined();

    const viaMe = await api.get('/api/auth/me').set(me.headers);
    expect(viaMe.status).toBe(200);
    expect(viaMe.body.user.id).toBe(me.user.id);
  });

  it('CP-02: Actualiza nombres, apellidos, celular y fecha de nacimiento y los cambios persisten', async () => {
    const res = await api.patch(`/api/users/${me.user.id}`).set(me.headers).send({
      first_name: 'María José',
      last_name: "O'Brien Peña",
      phone: '912345678',
      date_of_birth: '1990-02-28',
    });

    expect(res.status).toBe(200);
    expect(res.body.user.first_name).toBe('María José');
    expect(res.body.user.last_name).toBe("O'Brien Peña");
    expect(res.body.user.phone).toBe('912345678');

    const reread = await api.get(`/api/users/${me.user.id}`).set(me.headers);
    expect(reread.body.user.first_name).toBe('María José');
    expect(reread.body.user.phone).toBe('912345678');
    expect(calendarDay(reread.body.user.date_of_birth)).toBe('1990-02-28');
    expect(new Date(reread.body.user.updated_at).getTime()).toBeGreaterThanOrEqual(
      new Date(me.user.updated_at).getTime()
    );
  });

  it('CP-03: Se puede actualizar un solo campo sin alterar los demás', async () => {
    const before = (await api.get(`/api/users/${me.user.id}`).set(me.headers)).body.user;

    const res = await api.patch(`/api/users/${me.user.id}`).set(me.headers).send({ phone: '955443322' });
    expect(res.status).toBe(200);
    expect(res.body.user.phone).toBe('955443322');
    expect(res.body.user.first_name).toBe(before.first_name);
    expect(res.body.user.last_name).toBe(before.last_name);
    expect(res.body.user.email).toBe(before.email);
  });

  it('CP-04: El celular es opcional: se puede eliminar enviándolo vacío (null)', async () => {
    const res = await api.patch(`/api/users/${me.user.id}`).set(me.headers).send({ phone: null });

    expect(res.status).toBe(200);
    expect(res.body.user.phone).toBeNull();
  });

  it('CP-05: Datos con formato inválido son rechazados y no se guardan (400)', async () => {
    const before = (await api.get(`/api/users/${me.user.id}`).set(me.headers)).body.user;

    const invalids = [
      { phone: '812345678' },
      { phone: '91234' },
      { first_name: 'Luis123' },
      { first_name: '' },
      { last_name: 'A'.repeat(101) },
      { date_of_birth: '2014-03-10' },
      { date_of_birth: '1995-02-30' },
      { date_of_birth: '10/03/1995' },
    ];

    for (const body of invalids) {
      const res = await api.patch(`/api/users/${me.user.id}`).set(me.headers).send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error).toBeTruthy();
    }

    const after = (await api.get(`/api/users/${me.user.id}`).set(me.headers)).body.user;
    expect(after.first_name).toBe(before.first_name);
    expect(after.phone).toBe(before.phone);
    expect(calendarDay(after.date_of_birth)).toBe(calendarDay(before.date_of_birth));
  });

  it('CP-06: Enviar la solicitud sin ningún campo es rechazado (400)', async () => {
    const res = await api.patch(`/api/users/${me.user.id}`).set(me.headers).send({});
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/al menos un campo/i);
  });

  it('CP-07: El cliente no puede cambiar su documento, rol ni estado (403)', async () => {
    const forbiddenChanges = [
      { numero_documento: '71234567' },
      { tipo_documento: 'pasaporte' },
      { role: 'MANAGER' },
      { is_active: false },
    ];

    for (const body of forbiddenChanges) {
      const res = await api.patch(`/api/users/${me.user.id}`).set(me.headers).send(body);
      expect(res.status, JSON.stringify(body)).toBe(403);
      expect(res.body.error).toMatch(/No tienes permisos/i);
    }

    const after = (await api.get(`/api/users/${me.user.id}`).set(me.headers)).body.user;
    expect(after.role).toBe('CLIENT');
    expect(after.is_active).toBe(true);
    expect(after.numero_documento).toBe(me.numero_documento);
  });

  it('CP-08: Un cliente no puede consultar ni modificar los datos de otro cliente (403)', async () => {
    const read = await api.get(`/api/users/${other.user.id}`).set(me.headers);
    expect(read.status).toBe(403);

    const write = await api
      .patch(`/api/users/${other.user.id}`)
      .set(me.headers)
      .send({ first_name: 'Intruso' });
    expect(write.status).toBe(403);

    const otherAfter = await api.get(`/api/users/${other.user.id}`).set(other.headers);
    expect(otherAfter.body.user.first_name).toBe('Test');
  });

  it('CP-09: Consultar o actualizar sin sesión es rechazado (401)', async () => {
    const read = await api.get(`/api/users/${me.user.id}`);
    expect(read.status).toBe(401);

    const write = await api.patch(`/api/users/${me.user.id}`).send({ first_name: 'Anónimo' });
    expect(write.status).toBe(401);
  });

  it('CP-10: Consultar un usuario inexistente devuelve 404', async () => {
    const res = await api.get('/api/users/USR-noexiste-hu003').set(me.headers);
    expect(res.status).toBe(404);
  });

  describe('Cambio de contraseña desde el perfil', () => {
    it('CP-11: Cambia la contraseña con la contraseña actual correcta y la nueva rige de inmediato', async () => {
      const user = await createTestClientUser();
      try {
        const newPassword = 'NuevaClave2026!';
        const res = await api
          .patch(`/api/users/${user.user.id}/password`)
          .set(user.headers)
          .send({ current_password: user.password, new_password: newPassword });

        expect(res.status).toBe(200);

        const withNew = await api.post('/api/auth/login').send({ email: user.email, password: newPassword });
        expect(withNew.status).toBe(200);

        const withOld = await api.post('/api/auth/login').send({ email: user.email, password: user.password });
        expect(withOld.status).toBe(401);
      } finally {
        await deleteTestUser(user.user.id);
      }
    });

    it('CP-12: Rechaza el cambio si falta o es incorrecta la contraseña actual, o la nueva es corta (400)', async () => {
      const missing = await api
        .patch(`/api/users/${me.user.id}/password`)
        .set(me.headers)
        .send({ new_password: 'OtraClave2026!' });
      expect(missing.status).toBe(400);
      expect(missing.body.error).toMatch(/contraseña actual/i);

      const wrong = await api
        .patch(`/api/users/${me.user.id}/password`)
        .set(me.headers)
        .send({ current_password: 'ClaveIncorrecta1', new_password: 'OtraClave2026!' });
      expect(wrong.status).toBe(400);
      // 400 y no 401, para que el frontend no interprete que la sesión expiró
      expect(wrong.body.error).toMatch(/incorrecta/i);

      const tooShort = await api
        .patch(`/api/users/${me.user.id}/password`)
        .set(me.headers)
        .send({ current_password: me.password, new_password: 'corta1' });
      expect(tooShort.status).toBe(400);

      // La contraseña original sigue funcionando
      const stillWorks = await api.post('/api/auth/login').send({ email: me.email, password: me.password });
      expect(stillWorks.status).toBe(200);
    });
  });

  describe('Cambio de correo desde el perfil', () => {
    it('CP-13: Cambia el correo con la contraseña actual y el nuevo correo sirve para iniciar sesión', async () => {
      const user = await createTestClientUser();
      try {
        const newEmail = `nuevo_${Date.now()}@gymtest.com`;
        const res = await api
          .patch(`/api/users/${user.user.id}/email`)
          .set(user.headers)
          .send({ email: newEmail, current_password: user.password });

        expect(res.status).toBe(200);
        expect(res.body.user.email).toBe(newEmail);

        const withNew = await api.post('/api/auth/login').send({ email: newEmail, password: user.password });
        expect(withNew.status).toBe(200);

        const withOld = await api.post('/api/auth/login').send({ email: user.email, password: user.password });
        expect(withOld.status).toBe(401);
      } finally {
        await deleteTestUser(user.user.id);
      }
    });

    it('CP-14: Rechaza correos repetidos, iguales al actual, inválidos o sin contraseña actual', async () => {
      const duplicate = await api
        .patch(`/api/users/${me.user.id}/email`)
        .set(me.headers)
        .send({ email: other.email, current_password: me.password });
      expect(duplicate.status).toBe(409);

      const same = await api
        .patch(`/api/users/${me.user.id}/email`)
        .set(me.headers)
        .send({ email: me.email.toUpperCase(), current_password: me.password });
      expect(same.status).toBe(400);

      const invalid = await api
        .patch(`/api/users/${me.user.id}/email`)
        .set(me.headers)
        .send({ email: 'sin-arroba.com', current_password: me.password });
      expect(invalid.status).toBe(400);

      const noPassword = await api
        .patch(`/api/users/${me.user.id}/email`)
        .set(me.headers)
        .send({ email: `otro_${Date.now()}@gymtest.com` });
      expect(noPassword.status).toBe(400);
      expect(noPassword.body.error).toMatch(/contraseña actual/i);

      const wrongPassword = await api
        .patch(`/api/users/${me.user.id}/email`)
        .set(me.headers)
        .send({ email: `otro_${Date.now()}@gymtest.com`, current_password: 'ClaveIncorrecta1' });
      expect(wrongPassword.status).toBe(400);
    });
  });

  describe('El gerente puede ver el perfil de un cliente pero el cliente no el de personal', () => {
    it('Un cliente no puede consultar el perfil del gerente (403)', async () => {
      const res = await api.get(`/api/users/${manager.user.id}`).set(me.headers);
      expect(res.status).toBe(403);
    });
  });
});

describe('HU-003 - Reglas de validación del perfil (esquemas, sin base de datos)', () => {
  it('updateUserSchema acepta actualizaciones parciales y descarta campos desconocidos', () => {
    const result = updateUserSchema.safeParse({ first_name: 'Ana', campo_inventado: 'x' });
    expect(result.success).toBe(true);
    expect(result.data).toEqual({ first_name: 'Ana' });
  });

  it('updateUserSchema rechaza un cuerpo vacío', () => {
    expect(updateUserSchema.safeParse({}).success).toBe(false);
  });

  it('changePasswordSchema exige mínimo 8 caracteres en la contraseña nueva (RN-04)', () => {
    expect(changePasswordSchema.safeParse({ new_password: '1234567' }).success).toBe(false);
    expect(changePasswordSchema.safeParse({ new_password: '12345678' }).success).toBe(true);
  });

  it('changeEmailSchema normaliza el correo nuevo (RN-02)', () => {
    const result = changeEmailSchema.safeParse({ email: '  Nuevo.Correo@Example.COM ' });
    expect(result.success).toBe(true);
    expect(result.data.email).toBe('nuevo.correo@example.com');
  });
});
