import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, closeDb, createTestClientUser, deleteTestUser } from '../../helpers.js';

describe('HU-022 - Perfil que identifica al cliente en el QR (API)', () => {
  const clients = [];

  beforeAll(async () => {
    for (let index = 0; index < 2; index += 1) {
      clients.push(await createTestClientUser());
    }
  });

  afterAll(async () => {
    try {
      for (const client of clients) await deleteTestUser(client.user.id);
    } finally {
      await closeDb();
    }
  });

  // El QR se genera en el frontend; la API aporta el identificador de la cuenta activa.
  it('Devuelve un identificador estable en consultas sucesivas del perfil', async () => {
    const [client] = clients;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const result = await api.get('/api/auth/me').set(client.headers).expect(200);
      expect(result.body.user).toMatchObject({ id: client.user.id, role: 'CLIENT' });
    }
  });

  it('Devuelve el perfil de la cuenta autenticada al cambiar de cliente', async () => {
    const [first, second] = clients;
    const firstProfile = await api.get('/api/auth/me').set(first.headers).expect(200);
    const secondProfile = await api.get('/api/auth/me').set(second.headers).expect(200);
    expect(firstProfile.body.user.id).toBe(first.user.id);
    expect(secondProfile.body.user.id).toBe(second.user.id);
    expect(firstProfile.body.user.id).not.toBe(secondProfile.body.user.id);
  });

  it('Rechaza la consulta del perfil sin sesión', async () => {
    await api.get('/api/auth/me').expect(401);
  });
});
