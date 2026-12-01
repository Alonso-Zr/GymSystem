import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const manager = { id: 'USR-demo', email: 'gerencia@example.test', first_name: 'Ana', role: 'MANAGER' };
const token = 'hu002-token';

describe('HU-002 - Sesión en el navegador', () => {
  let server;
  let browser;
  let context;
  let origin;
  let rejectSession;
  let operations;

  beforeAll(async () => {
    const frontend = new URL('../../../../frontend/', import.meta.url);
    const requireFrontend = createRequire(new URL('package.json', frontend));
    const { createServer } = await import(pathToFileURL(requireFrontend.resolve('vite')).href);
    const previousApiUrl = process.env.VITE_API_URL;
    try {
      process.env.VITE_API_URL = '/api';
      server = await createServer({
        root: fileURLToPath(frontend), server: { host: '127.0.0.1', port: 0, hmr: false },
      });
      await server.listen();
      origin = `http://127.0.0.1:${server.httpServer.address().port}`;
      const channel = process.env.HU002_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined);
      browser = await chromium.launch(channel ? { channel } : {});
    } finally {
      if (previousApiUrl === undefined) delete process.env.VITE_API_URL;
      else process.env.VITE_API_URL = previousApiUrl;
    }
  }, 45_000);

  afterAll(async () => {
    try {
      await browser?.close();
    } finally {
      await server?.close();
    }
  });

  beforeEach(async () => {
    rejectSession = false;
    operations = 0;
    context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await context.route(origin + '/api/**', async route => {
      const req = route.request();
      const { pathname } = new URL(req.url());
      if (pathname === '/api/auth/login') return route.fulfill({ json: { access_token: token, user: manager } });
      if (pathname === '/api/access/close-day') operations += 1;
      if (rejectSession || req.headers().authorization !== `Bearer ${token}`) {
        return route.fulfill({ status: 401, json: { code: 'AUTH_REQUIRED', error: 'Sesión inválida o expirada.' } });
      }
      if (pathname === '/api/auth/me') return route.fulfill({ json: { user: manager } });
      return route.fulfill({ json: { capacity: { currentOccupancy: 1, maxCapacity: 20 }, kpis: {}, charts: {}, users: [], memberships: [] } });
    });
  });

  afterEach(async () => {
    await context?.close();
  });

  async function openDashboard(page) {
    await page.goto(origin + '/estadisticas');
    await page.getByRole('heading', { name: 'Dashboard Gerencial' }).waitFor();
    await page.getByRole('button', { name: 'Cerrar jornada' }).waitFor();
  }

  async function login() {
    const page = await context.newPage();
    await page.goto(origin + '/login');
    await page.getByLabel('Correo electrónico').fill(manager.email);
    await page.getByLabel('Contraseña', { exact: true }).fill('ClaveDemo123');
    await page.getByRole('button', { name: 'Ingresar' }).click();
    await page.waitForURL(url => url.pathname !== '/login');
    return page;
  }

  it('CP.09 - Abre otra pestaña con la sesión vigente', async () => {
    await login();
    await openDashboard(await context.newPage());
  });

  it('CP.11 - Una operación en otra pestaña pide iniciar sesión después de cerrar sesión', async () => {
    const first = await login();
    const second = await context.newPage();
    await openDashboard(first);
    await openDashboard(second);
    await first.getByRole('button', { name: 'Cerrar sesión' }).click();
    await first.waitForURL(origin + '/login');
    await second.getByRole('link', { name: 'Usuarios', exact: true }).click();
    await second.waitForURL(origin + '/login');
  });

  it('CP.13 - Redirige al iniciar sesión si vence durante una operación protegida', async () => {
    const page = await login();
    await openDashboard(page);
    // Se simula el rechazo del servidor sin esperar el vencimiento real.
    rejectSession = true;
    await page.getByRole('button', { name: 'Cerrar jornada' }).click();
    await page.waitForURL(origin + '/login');
    expect(operations).toBe(1);
    expect((await context.cookies()).some(cookie => cookie.name === 'token')).toBe(false);
    expect(await page.evaluate(() => localStorage.getItem('user'))).toBeNull();
  });
});
