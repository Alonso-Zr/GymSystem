import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { forgotPasswordSchema, resetPasswordSchema } from '../../../src/schemas/auth.schema.js';
import { supabase, supabaseAdmin } from '../../../src/lib/supabaseClient.js';
import { api, closeDb, createTestClientUser, deleteTestUser } from '../../helpers.js';

const FRONTEND_SRC = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../../frontend/src');
const readFrontend = (relativePath) => readFileSync(resolve(FRONTEND_SRC, relativePath), 'utf8');

/**
 * Simula el clic en el enlace del correo de recuperación: genera el enlace con la API de administración
 * y lo canjea para obtener la sesión temporal que Supabase entrega al abrirlo.
 */
const openRecoveryLink = async (email) => {
  const { data, error } = await supabaseAdmin.auth.admin.generateLink({ type: 'recovery', email });
  if (error) throw error;

  const tokenHash = data.properties.hashed_token;
  const { data: verified, error: verifyError } = await supabase.auth.verifyOtp({
    token_hash: tokenHash,
    type: 'recovery',
  });

  return { tokenHash, session: verified?.session ?? null, verifyError };
};

describe('HU-004 - Recuperar contraseña (CP-01 a CP-10)', () => {
  let user;
  let bystander;

  beforeAll(async () => {
    user = await createTestClientUser();
    bystander = await createTestClientUser();
  });

  afterAll(async () => {
    await deleteTestUser(user?.user?.id);
    await deleteTestUser(bystander?.user?.id);
    await closeDb();
  });

  it('CP-01: Correo registrado', async () => {
    const res = await api.post('/api/auth/forgot-password').send({ email: user.email });

    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/recibirás un enlace/i);

    const login = readFrontend('pages/Login.jsx');
    const forgot = readFrontend('pages/ForgotPassword.jsx');
    const authApi = readFrontend('api/authApi.js');
    const paths = readFrontend('routes/paths.js');
    expect(login).toContain('to={PATHS.FORGOT_PASSWORD}');
    expect(login).toContain('¿Olvidaste tu contraseña?');
    expect(paths).toContain("FORGOT_PASSWORD: '/forgot-password'");
    expect(paths).toContain("RESET_PASSWORD: '/reset-password'");

    const submit = forgot.slice(forgot.indexOf('const handleSubmit'));
    expect(submit.indexOf('validateEmail(cleanEmail)')).toBeGreaterThan(-1);
    expect(submit.indexOf('validateEmail(cleanEmail)')).toBeLessThan(submit.indexOf('authApi.forgotPassword'));
    expect(authApi).toMatch(/forgotPassword[\s\S]*\/auth\/forgot-password/);
  });

  it('CP-02: Correo no registrado', async () => {
    const spy = vi.spyOn(supabase.auth, 'resetPasswordForEmail').mockResolvedValue({ data: {}, error: null });
    try {
      const registered = await api.post('/api/auth/forgot-password').send({ email: user.email });
      const unknown = await api
        .post('/api/auth/forgot-password')
        .send({ email: `no_existe_${Date.now()}@example.com` });

      expect(unknown.status).toBe(200);
      expect(unknown.body.message).toBe(registered.body.message);
      // Para una cuenta inexistente jamás se genera ni se devuelve un enlace
      expect(unknown.body.action_link).toBeUndefined();
    } finally {
      spy.mockRestore();
    }
  });

  it('CP-03: Correo con otra capitalización', async () => {
    const spy = vi.spyOn(supabase.auth, 'resetPasswordForEmail').mockResolvedValue({ data: {}, error: null });
    try {
      const res = await api
        .post('/api/auth/forgot-password')
        .send({ email: `  ${user.email.toUpperCase()}  ` });

      expect(res.status).toBe(200);
      expect(res.body.message).toBeTruthy();
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0][0]).toBe(user.email);
    } finally {
      spy.mockRestore();
    }
  });

  it('CP-04: Correo inválido', async () => {
    for (const body of [{}, { email: '' }, { email: 'no-es-correo' }, { email: 'a@b' }, { email: 'a b@c.com' }]) {
      const res = await api.post('/api/auth/forgot-password').send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }

    const normalized = forgotPasswordSchema.safeParse({ email: '  Luis.Rojas@Example.COM ' });
    expect(normalized.success).toBe(true);
    expect(normalized.data.email).toBe('luis.rojas@example.com');
    expect(forgotPasswordSchema.safeParse({ email: 'luis.rojasexample.com' }).success).toBe(false);
    expect(forgotPasswordSchema.safeParse({}).success).toBe(false);
  });

  it('CP-05: Restablecer con el enlace', async () => {
    const newPassword = 'NuevaClaveSegura2026';
    const { session, verifyError } = await openRecoveryLink(user.email);

    expect(verifyError).toBeNull();
    expect(session?.access_token).toBeTruthy();

    const reset = await api
      .post('/api/auth/reset-password')
      .set('Authorization', `Bearer ${session.access_token}`)
      .send({ password: newPassword });

    expect(reset.status).toBe(200);
    expect(reset.body.message).toMatch(/actualizada/i);

    const withNew = await api.post('/api/auth/login').send({ email: user.email, password: newPassword });
    expect(withNew.status).toBe(200);
    expect(withNew.body.user.id).toBe(user.user.id);

    const withOld = await api.post('/api/auth/login').send({ email: user.email, password: user.password });
    expect(withOld.status).toBe(401);

    const resetPage = readFrontend('pages/ResetPassword.jsx');
    expect(resetPage).toContain("hashParams.get('access_token')");
    expect(resetPage).toContain("searchParams.get('access_token')");
    expect(resetPage).toContain("get('error_description')");
    expect(resetPage).toContain('No se encontró un token de recuperación válido');

    const submit = resetPage.slice(resetPage.indexOf('const handleSubmit'));
    expect(submit).toContain('validatePassword(password)');
    expect(submit).toContain('password !== confirmPassword');
    expect(submit).toContain('Las contraseñas no coinciden');
    expect(submit.indexOf('password !== confirmPassword')).toBeLessThan(submit.indexOf('authApi.resetPassword'));

    user.password = newPassword;
  });

  it('CP-06: Enlace de un solo uso', async () => {
    const { tokenHash, session } = await openRecoveryLink(user.email);
    expect(session?.access_token).toBeTruthy();

    const secondUse = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' });

    expect(secondUse.error).toBeTruthy();
    expect(secondUse.data?.session ?? null).toBeNull();
  });

  it('CP-07: Contraseña nueva corta', async () => {
    const { session } = await openRecoveryLink(user.email);

    const res = await api
      .post('/api/auth/reset-password')
      .set('Authorization', `Bearer ${session.access_token}`)
      .send({ password: 'corta12' });

    expect(res.status).toBe(400);
    expect(resetPasswordSchema.safeParse({ password: '1234567' }).success).toBe(false);
    expect(resetPasswordSchema.safeParse({ password: '12345678' }).success).toBe(true);
    expect(resetPasswordSchema.safeParse({}).success).toBe(false);

    const stillWorks = await api.post('/api/auth/login').send({ email: user.email, password: user.password });
    expect(stillWorks.status).toBe(200);
  });

  it('CP-08: Sin enlace válido', async () => {
    const noToken = await api.post('/api/auth/reset-password').send({ password: 'NuevaClaveSegura2026' });
    expect(noToken.status).toBe(401);

    const fake = await api
      .post('/api/auth/reset-password')
      .set('Authorization', 'Bearer enlace.expirado.o.falso')
      .send({ password: 'NuevaClaveSegura2026' });
    expect(fake.status).toBe(401);
  });

  it('CP-09: Alcance del cambio', async () => {
    const { session } = await openRecoveryLink(user.email);
    const newPassword = 'OtraClaveDistinta2026';

    const reset = await api
      .post('/api/auth/reset-password')
      .set('Authorization', `Bearer ${session.access_token}`)
      .send({ password: newPassword });
    expect(reset.status).toBe(200);
    user.password = newPassword;

    const otherStillWorks = await api
      .post('/api/auth/login')
      .send({ email: bystander.email, password: bystander.password });
    expect(otherStillWorks.status).toBe(200);
    expect(otherStillWorks.body.user.id).toBe(bystander.user.id);
  });

  it('CP-10 : No exponer el enlace', async () => {
    const spy = vi.spyOn(supabase.auth, 'resetPasswordForEmail').mockResolvedValueOnce({
      data: {},
      error: { message: 'Email rate limit exceeded' },
    });
    try {
      const res = await api.post('/api/auth/forgot-password').send({ email: user.email });
      expect(res.status).toBe(200);
      expect(res.body.message).toMatch(/recibirás un enlace/i);
      expect(res.body.action_link).toBeUndefined();
    } finally {
      spy.mockRestore();
    }
  });
});
