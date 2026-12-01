import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { supabase } from '../../../src/lib/supabaseClient.js';
import { hasValidAuthSession } from '../../../src/lib/authSession.js';
import { api, closeDb, createTestClientUser, deleteTestUser, getManagerAuth } from '../../helpers.js';

const FRONTEND_SRC = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../../frontend/src');
const readFrontend = (relativePath) => readFileSync(resolve(FRONTEND_SRC, relativePath), 'utf8');

describe('HU-002 - Iniciar y cerrar sesión (API)', () => {
  let client;
  const extraUserIds = [];

  beforeAll(async () => {
    client = await createTestClientUser();
  });

  afterAll(async () => {
    for (const id of extraUserIds) await deleteTestUser(id);
    if (client?.user?.id) await deleteTestUser(client.user.id);
    await closeDb();
  });

  it('CP-01: Inicio de sesión con credenciales válidas devuelve sesión completa y perfil', async () => {
    const res = await api
      .post('/api/auth/login')
      .send({ email: client.email, password: client.password });

    expect(res.status).toBe(200);
    expect(res.body.access_token).toBeTruthy();
    expect(res.body.refresh_token).toBeTruthy();
    expect(Number(res.body.expires_at)).toBeGreaterThan(Math.floor(Date.now() / 1000));
    expect(res.body.user.id).toBe(client.user.id);
    expect(res.body.user.role).toBe('CLIENT');
    expect(res.body.user.supabase_user_id).toBeUndefined();

    // La respuesta cumple el contrato que el frontend exige para abrir sesión
    expect(
      hasValidAuthSession({
        user: { id: res.body.user.id },
        session: { access_token: res.body.access_token, refresh_token: res.body.refresh_token },
      })
    ).toBe(true);
  });

  it('CP-02: El correo no distingue mayúsculas ni espacios exteriores (RN-02)', async () => {
    const res = await api
      .post('/api/auth/login')
      .send({ email: `  ${client.email.toUpperCase()}  `, password: client.password });

    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe(client.user.id);
  });

  it('CP-03: Contraseña incorrecta y correo inexistente producen el mismo rechazo (401)', async () => {
    const wrongPassword = await api
      .post('/api/auth/login')
      .send({ email: client.email, password: 'ContraseñaIncorrecta99' });
    const unknownEmail = await api
      .post('/api/auth/login')
      .send({ email: `no_existe_${Date.now()}@example.com`, password: client.password });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body.error).toBeTruthy();
    // No se revela si el correo existe o no
    expect(unknownEmail.body.error).toBe(wrongPassword.body.error);
    expect(wrongPassword.body.access_token).toBeUndefined();
  });

  it('CP-04: Correo o contraseña vacíos o con formato inválido impiden el inicio de sesión (400)', async () => {
    const empty = await api.post('/api/auth/login').send({});
    expect(empty.status).toBe(400);

    const withoutPassword = await api.post('/api/auth/login').send({ email: client.email });
    expect(withoutPassword.status).toBe(400);

    const withoutEmail = await api.post('/api/auth/login').send({ password: client.password });
    expect(withoutEmail.status).toBe(400);

    const badEmail = await api
      .post('/api/auth/login')
      .send({ email: 'correo-sin-arroba', password: client.password });
    expect(badEmail.status).toBe(400);
  });

  it('CP-05: Una cuenta desactivada no puede iniciar sesión ni usar su token (403)', async () => {
    const manager = await getManagerAuth();
    const victim = await createTestClientUser();
    extraUserIds.push(victim.user.id);

    const deactivate = await api
      .patch(`/api/users/${victim.user.id}`)
      .set(manager.headers)
      .send({ is_active: false });
    expect(deactivate.status).toBe(200);

    const login = await api
      .post('/api/auth/login')
      .send({ email: victim.email, password: victim.password });
    expect(login.status).toBe(403);
    expect(login.body.access_token).toBeUndefined();

    // El token emitido antes de la desactivación deja de ser válido para la API
    const me = await api.get('/api/auth/me').set(victim.headers);
    expect(me.status).toBe(403);

    const reactivate = await api
      .patch(`/api/users/${victim.user.id}`)
      .set(manager.headers)
      .send({ is_active: true });
    expect(reactivate.status).toBe(200);

    const loginAgain = await api
      .post('/api/auth/login')
      .send({ email: victim.email, password: victim.password });
    expect(loginAgain.status).toBe(200);
  });

  it('CP-06: GET /auth/me devuelve el usuario de la sesión y exige un token válido', async () => {
    const ok = await api.get('/api/auth/me').set(client.headers);
    expect(ok.status).toBe(200);
    expect(ok.body.user.id).toBe(client.user.id);
    expect(ok.body.user.email).toBe(client.email.toLowerCase());

    const noToken = await api.get('/api/auth/me');
    expect(noToken.status).toBe(401);

    const fakeToken = await api.get('/api/auth/me').set('Authorization', 'Bearer token.falso.123');
    expect(fakeToken.status).toBe(401);

    const wrongScheme = await api.get('/api/auth/me').set('Authorization', client.token);
    expect(wrongScheme.status).toBe(401);
  });

  it('CP.13 - Rechaza una operación cuando Supabase informa que el token venció', async () => {
    const validateToken = vi.spyOn(supabase.auth, 'getUser').mockResolvedValueOnce({
      data: { user: null }, error: { code: 'bad_jwt', message: 'JWT expired' },
    });
    try {
      const result = await api.get('/api/auth/me').set('Authorization', 'Bearer ' + client.token);
      expect(validateToken).toHaveBeenCalledWith(client.token);
      expect(result.status).toBe(401);
      expect(result.body).toMatchObject({ code: 'AUTH_REQUIRED' });
    } finally {
      validateToken.mockRestore();
    }
  });

  it('CP-07: Rutas protegidas rechazan solicitudes sin sesión (401)', async () => {
    const protectedRoutes = [
      ['get', '/api/auth/me'],
      ['get', '/api/memberships/me'],
      ['get', '/api/payments/me'],
      ['get', '/api/access/my-history'],
      ['get', '/api/invoices/my'],
    ];

    for (const [method, url] of protectedRoutes) {
      const res = await api[method](url);
      expect(res.status, `${method.toUpperCase()} ${url}`).toBe(401);
    }
  });

  it('CP-08: El rol de la sesión limita el acceso a funciones de otro rol (403)', async () => {
    const asClient = await api.get('/api/users').set(client.headers);
    expect(asClient.status).toBe(403);

    const asManager = await api.get('/api/users').set((await getManagerAuth()).headers);
    expect(asManager.status).toBe(200);
  });

  it('CP-09: La misma sesión es válida en varias pestañas a la vez', async () => {
    // El token vive en una cookie compartida por el navegador: cada pestaña lo envía en sus peticiones
    const [tabA, tabB, tabC] = await Promise.all([
      api.get('/api/auth/me').set(client.headers),
      api.get('/api/memberships/me').set(client.headers),
      api.get(`/api/users/${client.user.id}`).set(client.headers),
    ]);

    expect(tabA.status).toBe(200);
    expect(tabB.status).toBe(200);
    expect(tabC.status).toBe(200);
  });

  it('CP-10: Iniciar sesión de nuevo (otra pestaña o dispositivo) no invalida la sesión anterior', async () => {
    const first = await api
      .post('/api/auth/login')
      .send({ email: client.email, password: client.password });
    const second = await api
      .post('/api/auth/login')
      .send({ email: client.email, password: client.password });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.body.access_token).not.toBe(second.body.access_token);

    const withFirst = await api
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${first.body.access_token}`);
    const withSecond = await api
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${second.body.access_token}`);

    expect(withFirst.status).toBe(200);
    expect(withSecond.status).toBe(200);
  });
});

describe('HU-002 - CP-11: Cerrar sesión (comportamiento del frontend)', () => {
  const authContext = readFrontend('context/AuthContext.jsx');
  const cookies = readFrontend('utils/cookies.js');
  const apiClient = readFrontend('api/client.js');

  it('logout elimina el token compartido (cookie) y el usuario guardado en el navegador', () => {
    const logoutBody = authContext.match(/const logout = useCallback\(\(\) => \{([\s\S]*?)\n  \}, \[\]\);/)?.[1] ?? '';

    expect(logoutBody).toContain('removeTokenCookie()');
    expect(logoutBody).toContain("localStorage.removeItem('user')");
    expect(logoutBody).toContain('setUser(null)');
    expect(logoutBody).toContain('setToken(null)');
  });

  it('el token se guarda en una cookie (compartida entre pestañas) con vigencia limitada', () => {
    expect(cookies).toMatch(/Cookies\.set\(TOKEN_KEY, token, \{[^}]*expires: 7[^}]*\}/);
    expect(cookies).toContain("sameSite: 'lax'");
    expect(cookies).toContain('Cookies.remove(TOKEN_KEY)');
  });

  it('cada petición lee el token vigente de la cookie, no una copia en memoria', () => {
    expect(apiClient).toContain('const token = getTokenCookie();');
    expect(apiClient).toContain('Authorization: `Bearer ${token}`');
  });

  it('al cargar la aplicación se valida la sesión con /auth/me y se limpia si es inválida', () => {
    expect(authContext).toContain('authApi.getMe()');
    const catchBlock = authContext.match(/\} catch \{([\s\S]*?)\} finally/)?.[1] ?? '';
    expect(catchBlock).toContain('removeTokenCookie()');
    expect(catchBlock).toContain("localStorage.removeItem('user')");
  });
});

describe('HU-002 - CP-12: Protección de pantallas por sesión y rol (frontend)', () => {
  const protectedRoute = readFrontend('routes/ProtectedRoute.jsx');
  const router = readFrontend('routes/AppRouter.jsx');

  it('sin sesión se redirige a Iniciar sesión', () => {
    expect(protectedRoute).toMatch(/if \(!token \|\| !user\)[\s\S]*Navigate to=\{PATHS\.LOGIN\}/);
  });

  it('con un rol no permitido se muestra "Acceso restringido"', () => {
    expect(protectedRoute).toContain('allowedRoles.includes(user.role)');
    expect(protectedRoute).toContain('Acceso restringido');
  });

  it('las pantallas de login, registro y recuperación son públicas', () => {
    const publicBlock = router.split('{/* Perfil de usuario')[0];
    for (const route of ['LOGIN', 'REGISTER', 'FORGOT_PASSWORD', 'RESET_PASSWORD']) {
      expect(publicBlock).toContain(`PATHS.${route}`);
    }
  });
});
