import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const FRONTEND_SRC = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../../frontend/src');
const readFrontend = (relativePath) => readFileSync(resolve(FRONTEND_SRC, relativePath), 'utf8');

const headings = (source, tag) =>
  [...source.matchAll(new RegExp(`<${tag}>([^<]+)</${tag}>`, 'g'))].map((m) => m[1].trim());

describe('HU-025 - Consultar secciones legales y normativas (CP-01 a CP-08)', () => {
  const router = readFrontend('routes/AppRouter.jsx');
  const paths = readFrontend('routes/paths.js');
  const terms = readFrontend('pages/legal/TerminosYCondiciones.jsx');
  const privacy = readFrontend('pages/legal/PoliticaPrivacidad.jsx');
  const complaints = readFrontend('pages/legal/LibroReclamaciones.jsx');
  const footer = readFrontend('components/layout/LegalFooter.jsx');
  const landing = readFrontend('pages/Landing.jsx');
  const register = readFrontend('pages/Register.jsx');

  // Todo lo que está antes del primer <ProtectedRoute> son rutas públicas
  const publicRoutes = router.slice(router.indexOf('<Routes>'), router.indexOf('<ProtectedRoute'));

  it('CP-01: Los términos y condiciones y la política de privacidad tienen su propia dirección pública', () => {
    expect(paths).toContain("TERMS: '/terminos-y-condiciones'");
    expect(paths).toContain("PRIVACY: '/politica-de-privacidad'");
    expect(paths).toContain("COMPLAINTS: '/libro-de-reclamaciones'");

    expect(publicRoutes).toContain('path={PATHS.TERMS}');
    expect(publicRoutes).toContain('path={PATHS.PRIVACY}');
    expect(publicRoutes).toContain('path={PATHS.COMPLAINTS}');
  });

  it('CP-02: Un visitante sin sesión puede consultar las secciones legales (no están protegidas por rol)', () => {
    for (const component of ['TerminosYCondiciones', 'PoliticaPrivacidad', 'LibroReclamaciones']) {
      expect(publicRoutes, component).toContain(`<${component} />`);
    }
  });

  it('CP-03: Los términos y condiciones muestran todas sus cláusulas numeradas', () => {
    expect(headings(terms, 'h1')).toEqual(['Términos y Condiciones del Servicio']);
    expect(headings(terms, 'h2')).toEqual([
      '1. Identificación del Proveedor',
      '2. Naturaleza del Servicio y Membresías',
      '3. Pasarela de Pagos Segura (Culqi)',
      '4. Precios y Facturación Electrónica SUNAT (UBL 2.1)',
      '5. Política Estricta de NO Reembolsos y Cancelaciones',
      '6. Control de Acceso y Verificación de Identidad',
      '7. Libro de Reclamaciones Virtual',
      '8. Jurisdicción y Solución de Controversias',
    ]);
  });

  it('CP-04: Los términos explican la política de no reembolso y de cancelación de la membresía', () => {
    const policy = terms.slice(
      terms.indexOf('5. Política Estricta de NO Reembolsos y Cancelaciones'),
      terms.indexOf('6. Control de Acceso')
    );

    expect(policy).toContain('no se realizarán devoluciones ni reembolsos');
    expect(policy).toContain('Cancelación Voluntaria por el Usuario');
    expect(policy).toContain('Cancelación Administrativa');
    expect(policy).toContain('Excepciones Legales');
    expect(policy).toContain('Ley N° 29571');
  });

  it('CP-05: La política de privacidad muestra sus secciones y el ejercicio de derechos ARCO', () => {
    expect(headings(privacy, 'h1')).toEqual(['Política de Privacidad y Protección de Datos Personales']);
    expect(headings(privacy, 'h2')).toEqual([
      '1. Titular del Banco de Datos Personales',
      '2. Datos Recopilados y Finalidades del Tratamiento',
      '3. Seguridad de la Información y Pasarela Culqi',
      '4. Ejercicio de Derechos ARCO',
      '5. Modificaciones a la Presente Política',
    ]);
    expect(privacy).toContain('Ley N° 29733');
    expect(privacy).toContain('Acceso, Rectificación, Cancelación y Oposición (ARCO)');
  });

  it('CP-06: Las páginas legales identifican al proveedor (razón social y RUC configurables)', () => {
    for (const [name, page] of [['términos', terms], ['privacidad', privacy], ['footer', footer]]) {
      expect(page, name).toContain('import.meta.env.VITE_COMPANY_NAME');
      expect(page, name).toContain('import.meta.env.VITE_COMPANY_RUC');
    }
    // La dirección del proveedor figura en los términos y en el pie de página
    expect(terms).toContain('import.meta.env.VITE_COMPANY_ADDRESS');
    expect(footer).toContain('import.meta.env.VITE_COMPANY_ADDRESS');

    expect(terms).toContain('{companyName}');
    expect(terms).toContain('{ruc}');
    expect(privacy).toContain('{companyName}');
    expect(privacy).toContain('RUC {ruc}');
  });

  it('CP-07: Se puede llegar a las secciones legales desde el pie de página, el registro y el libro de reclamaciones', () => {
    // Pie de página reutilizado en inicio y en las propias páginas legales
    expect(footer).toContain('<Link to={PATHS.TERMS}>Términos y Condiciones</Link>');
    expect(footer).toContain('<Link to={PATHS.PRIVACY}>Política de Privacidad</Link>');
    expect(footer).toContain('<Link to={PATHS.COMPLAINTS}>Libro de Reclamaciones</Link>');
    for (const [name, page] of [['inicio', landing], ['términos', terms], ['privacidad', privacy], ['reclamaciones', complaints]]) {
      expect(page, name).toContain('<LegalFooter />');
    }

    // Registro: enlaces que abren en pestaña nueva para no perder lo digitado, con rel seguro
    expect(register).toMatch(/to="\/terminos-y-condiciones"\s+target="_blank"\s+rel="noopener noreferrer"/);
    expect(register).toMatch(/to="\/politica-de-privacidad"\s+target="_blank"\s+rel="noopener noreferrer"/);

    // Los términos remiten al Libro de Reclamaciones
    expect(terms).toContain('to={PATHS.COMPLAINTS}');
  });

  it('CP-08: Desde cada página legal el usuario puede volver al inicio', () => {
    for (const [name, page] of [['términos', terms], ['privacidad', privacy], ['reclamaciones', complaints]]) {
      expect(page, name).toContain("onClick={() => navigate('/')}");
      expect(page, name).toContain('Volver');
    }
  });
});
