import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { pool } from '../../../src/db/index.js';
import {
    api,
    closeDb,
    createTestClientUser,
    deleteTestUser,
    getManagerAuth,
} from '../../helpers.js';

function makeNormalizedEmbedding(seed = 1, dims = 128) {
  const vec = Array.from({ length: dims }, (_, i) =>
    Math.sin((i + 1) * 0.41 + seed * 1.73)
  );
  const norm = Math.hypot(...vec) || 1;
  return vec.map((v) => v / norm);
}

function makeEmbeddingWithSimilarity(baseEmbedding, targetSimilarity) {
  const orthogonal = baseEmbedding.map((_, i) => (i % 2 === 0 ? 1 : -1));
  const dot = orthogonal.reduce((sum, val, i) => sum + val * baseEmbedding[i], 0);
  const proj = orthogonal.map((val, i) => val - dot * baseEmbedding[i]);
  const projNorm = Math.hypot(...proj) || 1;
  const unitProj = proj.map((v) => v / projNorm);

  const sim = Math.max(-1, Math.min(1, targetSimilarity));
  const mixed = baseEmbedding.map(
    (v, i) => sim * v + Math.sqrt(1 - sim * sim) * unitProj[i]
  );
  const finalNorm = Math.hypot(...mixed) || 1;
  return mixed.map((v) => v / finalNorm);
}

describe('HU-015 - Gestionar registro facial de clientes (CP-01 a CP-08)', () => {
  const createdUsers = [];

  afterEach(async () => {
    for (const user of createdUsers) {
      await pool.query('DELETE FROM client_facials WHERE user_id = $1', [user.id]).catch(() => {});
    }
    while (createdUsers.length > 0) {
      await deleteTestUser(createdUsers.pop());
    }
  });

  afterAll(async () => {
    await closeDb();
  });

  it('CP-01: Registro facial inicial válido guarda el rostro y mueve al cliente de pendientes a registrados', async () => {
    const manager = await getManagerAuth();
    const client = await createTestClientUser();
    createdUsers.push(client.user);

    // 1. Verificar que el cliente inicia en la lista de pendientes y no en registrados
    const pendingBefore = await api
      .get('/api/users/pending-face')
      .set(manager.headers);
    expect(pendingBefore.status).toBe(200);
    expect(pendingBefore.body.some((u) => u.id === client.user.id)).toBe(true);

    // 2. Registrar rostro inicial válido
    const initialEmbedding = makeNormalizedEmbedding(101);
    const registerRes = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({
        userId: client.user.id,
        embedding: initialEmbedding,
      });

    expect(registerRes.status).toBe(200);
    expect(registerRes.body.success).toBe(true);

    // 3. Verificar persistencia en BD y cambio de pestaña (de pending-face a registered-face)
    const { rows } = await pool.query(
      'SELECT user_id, embedding FROM client_facials WHERE user_id = $1',
      [client.user.id]
    );
    expect(rows).toHaveLength(1);

    const pendingAfter = await api
      .get('/api/users/pending-face')
      .set(manager.headers);
    expect(pendingAfter.body.some((u) => u.id === client.user.id)).toBe(false);

    const registeredAfter = await api
      .get('/api/users/registered-face')
      .set(manager.headers);
    expect(registeredAfter.status).toBe(200);
    expect(registeredAfter.body.some((u) => u.id === client.user.id)).toBe(true);
  });

  it('CP-02: Actualización de rostro válida reemplaza el descriptor del mismo cliente sin auto-bloquearse', async () => {
    const manager = await getManagerAuth();
    const client = await createTestClientUser();
    createdUsers.push(client.user);

    const firstEmbedding = makeNormalizedEmbedding(202);
    const firstRes = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({
        userId: client.user.id,
        embedding: firstEmbedding,
      });
    expect(firstRes.status).toBe(200);

    // Nuevo rostro del mismo cliente (incluso con alta similitud respecto a su propio rostro previo)
    const updatedEmbedding = makeEmbeddingWithSimilarity(firstEmbedding, 0.88);
    const updateRes = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({
        userId: client.user.id,
        embedding: updatedEmbedding,
      });

    expect(updateRes.status).toBe(200);
    expect(updateRes.body.success).toBe(true);

    const { rows } = await pool.query(
      'SELECT embedding FROM client_facials WHERE user_id = $1',
      [client.user.id]
    );
    expect(rows).toHaveLength(1);
    const saved = typeof rows[0].embedding === 'string'
      ? JSON.parse(rows[0].embedding)
      : rows[0].embedding;
    expect(saved[0]).toBeCloseTo(updatedEmbedding[0], 5);
  });

  it('CP-03: Registro sin rostros en la cámara (embedding vacío o nulo) impide el guardado', async () => {
    const manager = await getManagerAuth();
    const client = await createTestClientUser();
    createdUsers.push(client.user);

    const emptyRes = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({
        userId: client.user.id,
        embedding: [],
      });

    expect(emptyRes.status).toBe(400);
    expect(emptyRes.body.success).toBe(false);

    const nullRes = await api
      .post('/api/users/register-face')
      .set(manager.headers)
      .send({
        userId: client.user.id,
        embedding: null,
      });

    expect(nullRes.status).toBe(400);
    expect(nullRes.body.success).toBe(false);

    const { rows } = await pool.query(
      'SELECT user_id FROM client_facials WHERE user_id = $1',
      [client.user.id]
    );
    expect(rows).toHaveLength(0);
  });

  it('CP-04: Actualización sin rostros en la cámara impide sobrescribir el rostro existente', async () => {
    const manager = await getManagerAuth();
    const client = await createTestClientUser();
    createdUsers.push(client.user);

    const originalEmbedding = makeNormalizedEmbedding(303);
    const setupRes = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({
        userId: client.user.id,
        embedding: originalEmbedding,
      });
    expect(setupRes.status).toBe(200);

    const failedUpdateRes = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({
        userId: client.user.id,
        embedding: [],
      });

    expect(failedUpdateRes.status).toBe(400);
    expect(failedUpdateRes.body.success).toBe(false);

    const { rows } = await pool.query(
      'SELECT embedding FROM client_facials WHERE user_id = $1',
      [client.user.id]
    );
    expect(rows).toHaveLength(1);
    const saved = typeof rows[0].embedding === 'string'
      ? JSON.parse(rows[0].embedding)
      : rows[0].embedding;
    expect(saved[0]).toBeCloseTo(originalEmbedding[0], 5);
  });

  it('CP-05: Registro inicial con rostro ya asociado a otro cliente muestra error y no registra', async () => {
    const manager = await getManagerAuth();
    const clientA = await createTestClientUser();
    const clientB = await createTestClientUser();
    createdUsers.push(clientA.user, clientB.user);

    const faceA = makeNormalizedEmbedding(404);
    const regARes = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({
        userId: clientA.user.id,
        embedding: faceA,
      });
    expect(regARes.status).toBe(200);

    // Similitud >= 0.75 (umbral de duplicidad)
    const duplicateFaceForB = makeEmbeddingWithSimilarity(faceA, 0.85);
    const regBRes = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({
        userId: clientB.user.id,
        embedding: duplicateFaceForB,
      });

    expect(regBRes.status).toBe(400);
    expect(regBRes.body.success).toBe(false);
    expect(regBRes.body.message).toMatch(/ya se encuentra registrado|otra cuenta/i);

    const { rows } = await pool.query(
      'SELECT user_id FROM client_facials WHERE user_id = $1',
      [clientB.user.id]
    );
    expect(rows).toHaveLength(0);
  });

  it('CP-06: Actualización con rostro que coincide con otro cliente distinto rechaza la actualización', async () => {
    const manager = await getManagerAuth();
    const clientA = await createTestClientUser();
    const clientB = await createTestClientUser();
    createdUsers.push(clientA.user, clientB.user);

    const faceA = makeNormalizedEmbedding(505);
    const faceB = makeNormalizedEmbedding(606);

    expect(
      (
        await api
          .post('/api/access/register-face')
          .set(manager.headers)
          .send({ userId: clientA.user.id, embedding: faceA })
      ).status
    ).toBe(200);

    expect(
      (
        await api
          .post('/api/access/register-face')
          .set(manager.headers)
          .send({ userId: clientB.user.id, embedding: faceB })
      ).status
    ).toBe(200);

    // Intentar actualizar cliente B con el rostro de cliente A
    const collidingUpdateRes = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({
        userId: clientB.user.id,
        embedding: makeEmbeddingWithSimilarity(faceA, 0.85),
      });

    expect(collidingUpdateRes.status).toBe(400);
    expect(collidingUpdateRes.body.success).toBe(false);
    expect(collidingUpdateRes.body.message).toMatch(/ya se encuentra registrado|otra cuenta/i);

    // Verificar que el rostro original de B se mantiene intacto
    const { rows } = await pool.query(
      'SELECT embedding FROM client_facials WHERE user_id = $1',
      [clientB.user.id]
    );
    const savedB = typeof rows[0].embedding === 'string'
      ? JSON.parse(rows[0].embedding)
      : rows[0].embedding;
    expect(savedB[0]).toBeCloseTo(faceB[0], 5);
  });

  it('CP-07: Múltiples rostros detectados simultáneamente en registro inicial no permiten guardar', async () => {
    const manager = await getManagerAuth();
    const client = await createTestClientUser();
    createdUsers.push(client.user);

    const multipleFacesPayload = [
      makeNormalizedEmbedding(701),
      makeNormalizedEmbedding(702),
    ];

    const res = await api
      .post('/api/users/register-face')
      .set(manager.headers)
      .send({
        userId: client.user.id,
        embedding: multipleFacesPayload,
      });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);

    const { rows } = await pool.query(
      'SELECT user_id FROM client_facials WHERE user_id = $1',
      [client.user.id]
    );
    expect(rows).toHaveLength(0);
  });

  it('CP-08: Múltiples rostros detectados simultáneamente en actualización no permiten sobrescribir', async () => {
    const manager = await getManagerAuth();
    const client = await createTestClientUser();
    createdUsers.push(client.user);

    const originalEmbedding = makeNormalizedEmbedding(801);
    const setupRes = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({
        userId: client.user.id,
        embedding: originalEmbedding,
      });
    expect(setupRes.status).toBe(200);

    const multipleFacesPayload = [
      makeNormalizedEmbedding(802),
      makeNormalizedEmbedding(803),
    ];

    const updateRes = await api
      .post('/api/users/register-face')
      .set(manager.headers)
      .send({
        userId: client.user.id,
        embedding: multipleFacesPayload,
      });

    expect(updateRes.status).toBe(400);
    expect(updateRes.body.success).toBe(false);

    const { rows } = await pool.query(
      'SELECT embedding FROM client_facials WHERE user_id = $1',
      [client.user.id]
    );
    expect(rows).toHaveLength(1);
    const saved = typeof rows[0].embedding === 'string'
      ? JSON.parse(rows[0].embedding)
      : rows[0].embedding;
    expect(saved[0]).toBeCloseTo(originalEmbedding[0], 5);
  });
});