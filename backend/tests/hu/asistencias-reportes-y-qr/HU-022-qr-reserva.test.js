import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import jsQR from 'jsqr';
import { chromium } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const title = 'Mi QR para Entrenador';
const frontendRoot = fileURLToPath(new URL('../../../../frontend/', import.meta.url));
const accounts = {
  juan: { id: 'USR-demo-juan', email: 'juan@example.test', first_name: 'Juan', last_name: 'Pérez', role: 'CLIENT' },
  ana: { id: 'USR-demo-ana', email: 'ana@example.test', first_name: 'Ana', last_name: 'Torres', role: 'CLIENT' },
  luis: { id: 'USR-demo-luis', email: 'luis@example.test', first_name: 'Luis', last_name: 'Rojas', role: 'CLIENT' },
};
const reservedClasses = [
  { id: 'CLS-yoga', nombre_clase: 'Yoga', dia_semana: 1, hora_inicio: '18:00', hora_fin: '18:45' },
  { id: 'CLS-movilidad', nombre_clase: 'Movilidad', dia_semana: 2, hora_inicio: '19:00', hora_fin: '19:45' },
].map(classInfo => ({
  ...classInfo,
  sala: 'Sala 1',
  categoria: 'basica',
  estado: 'activa',
  cupo_maximo: 12,
  inscritos_actuales: 1,
  ya_inscrito: true,
}));

// La suite usa Chromium y Vite. El comando de integración del backend puede ejecutarse sin ellos.
describe.skipIf(process.env.RUN_HU022_BROWSER !== '1')('HU-022 - Mostrar mi QR para verificar mis reservas', () => {
  let browser;
  let server;
  let origin;
  let context;
  let page;
  let account;
  let reservationRequests;

  beforeAll(async () => {
    const requireFrontend = createRequire(new URL('../../../../frontend/package.json', import.meta.url));
    const { createServer } = await import(pathToFileURL(requireFrontend.resolve('vite')).href);
    const previousApiUrl = process.env.VITE_API_URL;
    try {
      process.env.VITE_API_URL = '/api';
      server = await createServer({ root: frontendRoot, server: { host: '127.0.0.1', port: 0, hmr: false } });
      await server.listen();
      origin = `http://127.0.0.1:${server.httpServer.address().port}`;
      const channel = process.env.HU022_BROWSER_CHANNEL;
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
    account = null;
    reservationRequests = 0;
    context = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: [] });
    await context.route(origin + '/api/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/auth/login') {
        const email = route.request().postDataJSON().email;
        account = Object.values(accounts).find(user => user.email === email);
        if (!account) return route.fulfill({ status: 401, json: { error: 'Cuenta desconocida' } });
        return route.fulfill({ json: { access_token: 'qr-demo-token', user: account } });
      }
      if (path === '/api/auth/me') return route.fulfill({ json: { user: account } });
      if (path === '/api/memberships/me') {
        return route.fulfill({
          json: {
            memberships: account?.role === 'CLIENT'
              ? [{ id: 'MEM-demo', status: 'ACTIVE', plan_name: 'Plan Total', nivel_clases: 'todas', start_date: '2026-11-01', end_date: '2026-12-31' }]
              : [],
          },
        });
      }
      if (path === '/api/classes') {
        reservationRequests += 1;
        return route.fulfill({ json: { classes: account === accounts.juan ? reservedClasses : [] } });
      }
      if (path.startsWith('/api/classes/')) reservationRequests += 1;
      return route.fulfill({ json: { plans: [], memberships: [], invoices: [], attendances: [], classes: [] } });
    });
    page = await context.newPage();
  });

  afterEach(async () => {
    await context?.close();
  });

  async function openAs(user, path = '/inicio') {
    account = user;
    if (user) await context.addCookies([{ name: 'token', value: 'qr-demo-token', url: origin }]);
    else await context.clearCookies();
    await page.goto(origin + path);
  }

  async function openQr() {
    await page.getByRole('button', { name: title }).click();
    const dialog = page.getByRole('dialog', { name: title });
    await dialog.waitFor();
    return dialog;
  }

  async function readQr(dialog) {
    const codes = dialog.locator('.qr-canvas-box svg');
    expect(await codes.count()).toBe(1);
    const { pixels, width, height } = await codes.evaluate(async svg => {
      const image = new Image();
      image.src = 'data:image/svg+xml,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
      await image.decode();
      const { width, height } = image;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0);
      return { pixels: Array.from(ctx.getImageData(0, 0, width, height).data), width, height };
    });
    return jsQR(Uint8ClampedArray.from(pixels), width, height)?.data;
  }

  it('CP.01 - Muestra un solo QR aunque el cliente tenga dos reservas', async () => {
    await openAs(accounts.juan, '/clases');
    await page.getByRole('button', { name: 'Mis Reservas' }).click();
    await page.getByText('Yoga', { exact: true }).first().waitFor();
    await page.getByText('Movilidad', { exact: true }).first().waitFor();
    const dialog = await openQr();
    expect(await readQr(dialog)).toBe(`GYMSTARK_CLIENT:${accounts.juan.id}`);
    expect(await dialog.getByText('Muestra este código', { exact: false }).isVisible()).toBe(true);
  });

  it('CP.02 - Cambia el QR al cambiar de cuenta en el mismo navegador', async () => {
    await openAs(accounts.juan);
    const first = await openQr();
    const original = await readQr(first);
    await first.getByRole('button', { name: 'Cerrar modal' }).click();
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await page.goto(origin + '/login');
    await page.getByLabel('Correo electrónico').fill(accounts.ana.email);
    await page.getByLabel('Contraseña', { exact: true }).fill('ClaveDemo123');
    await page.getByRole('button', { name: 'Ingresar' }).click();
    const second = await openQr();
    expect(original).toBe(`GYMSTARK_CLIENT:${accounts.juan.id}`);
    expect(await readQr(second)).toBe(`GYMSTARK_CLIENT:${accounts.ana.id}`);
  });

  it('CP.03 - Permite mostrar el QR al cliente sin reservas de hoy o sin historial', async () => {
    for (const user of [accounts.ana, accounts.luis]) {
      await openAs(user);
      const countBefore = reservationRequests;
      expect(await readQr(await openQr())).toBe(`GYMSTARK_CLIENT:${user.id}`);
      expect(reservationRequests).toBe(countBefore);
    }
  });

  it('CP.04 - Conserva el mismo código al cerrar y volver a abrir', async () => {
    await openAs(accounts.juan);
    const first = await openQr();
    const value = await readQr(first);
    await first.getByRole('button', { name: 'Cerrar modal' }).click();
    await first.waitFor({ state: 'hidden' });
    expect(await readQr(await openQr())).toBe(value);
  });

  it('CP.05 - Oculta el acceso para visitante, Gerente, Recepcionista y Entrenador', async () => {
    for (const role of ['visitante', 'MANAGER', 'RECEPTIONIST', 'TRAINER']) {
      const user = role === 'visitante' ? null : { ...accounts.juan, role };
      await openAs(user);
      if (user) await page.getByRole('button', { name: 'Cerrar sesión' }).waitFor();
      else await page.waitForURL(origin + '/login');
      expect(await page.getByRole('button', { name: title }).count()).toBe(0);
    }
  });

  it('CP.06 - Cierra el diálogo desde el botón o el fondo y conserva la pantalla', async () => {
    for (const method of ['botón', 'fondo']) {
      await openAs(accounts.juan, '/mis-asistencias');
      const dialog = await openQr();
      if (method === 'botón') await dialog.getByRole('button', { name: 'Cerrar modal' }).click();
      else await page.locator('.trainer-qr-overlay').click({ position: { x: 3, y: 3 } });
      await dialog.waitFor({ state: 'hidden' });
      expect(page.url()).toBe(origin + '/mis-asistencias');
    }
  });

  it('CP.07 - Muestra el QR con permiso de cámara denegado', async () => {
    await page.addInitScript(() => {
      window.cameraRequests = 0;
      navigator.mediaDevices.getUserMedia = async () => {
        window.cameraRequests += 1;
        throw new DOMException('Cámara denegada', 'NotAllowedError');
      };
    });
    await openAs(accounts.juan);
    expect(await readQr(await openQr())).toBe(`GYMSTARK_CLIENT:${accounts.juan.id}`);
    expect(await page.evaluate(() => window.cameraRequests)).toBe(0);
  });

  it('CP.08 - Centra el QR en distintas pantallas y resoluciones', async () => {
    const viewports = [
      ['/membresias', 1280, 800], ['/inicio', 1280, 800], ['/mis-asistencias', 1280, 800],
      ['/membresias', 390, 844], ['/inicio', 390, 844], ['/mis-asistencias', 390, 844],
    ];
    for (const [path, width, height] of viewports) {
      await page.setViewportSize({ width, height });
      await openAs(accounts.juan, path);
      await page.reload();
      const dialog = await openQr();
      const { x, y, width: dialogWidth, height: dialogHeight } = await dialog.boundingBox();
      expect(Math.abs(x + dialogWidth / 2 - width / 2)).toBeLessThan(3);
      expect(Math.abs(y + dialogHeight / 2 - height / 2)).toBeLessThan(3);
      expect(await readQr(dialog)).toBe(`GYMSTARK_CLIENT:${accounts.juan.id}`);
      await dialog.getByRole('button', { name: 'Cerrar modal' }).click();
    }
  }, 45_000);
});
