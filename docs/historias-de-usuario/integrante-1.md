# Integrante 1 — Autenticación, Perfil y Legal

**Historias asignadas:** HU-001, HU-002, HU-003, HU-004 y HU-025
**Foco técnico:** manejo de sesiones entre pestañas, recuperación de contraseña por correo y vistas informativas.
**Pruebas:** `backend/tests/hu/integrante-1/` (Vitest + Supertest). Ejecutar con `cd backend && npx vitest run tests/hu/integrante-1`.

> Prioridad: 4 = Must have, 3 = Should have, 2 = Could have, 1 = Won't have. Puntos: escala Fibonacci (1, 2, 3, 5, 8).
> Las reglas RN-xx se refieren a la hoja «Reglas de negocio» del documento de requisitos.

---

## HU-001 — Registro de cliente

**Prioridad:** 4 (Must have) · **Puntos:** 3

**Descripción:** Como visitante quiero registrarme en el sistema para tener una cuenta de cliente y poder contratar una membresía.

**Criterios de aceptación**
1. El sistema muestra un formulario con nombres, apellidos, tipo de documento, número de documento, celular (opcional), fecha de nacimiento, correo electrónico, contraseña y confirmación de contraseña.
2. Son obligatorios: nombres, apellidos, tipo y número de documento, fecha de nacimiento, correo y contraseña. Si falta alguno, el sistema no envía el formulario y señala el campo.
3. El tipo de documento puede ser DNI, Carné de Extranjería o Pasaporte y el número debe cumplir el formato correspondiente (RN-03).
4. Si el correo no tiene un formato válido (por ejemplo, sin `@`), el sistema impide el registro y lo indica (RN-02).
5. Solo pueden registrarse personas que hayan cumplido 18 años; la fecha debe existir en el calendario y ser desde 1900 (RN-07).
6. La contraseña tiene al menos 8 caracteres y coincide con su confirmación (RN-04).
7. El celular, si se ingresa, tiene 9 dígitos y empieza con 9 (RN-05). Nombres y apellidos admiten solo letras, tildes, ñ, ü, espacios, guiones y apóstrofos, hasta 100 caracteres (RN-06).
8. Para registrarse hay que aceptar los Términos y Condiciones y la Política de Privacidad, con enlaces a ambos.
9. Si el correo o el documento ya están registrados, no se crea la cuenta y se avisa que ya existe una cuenta con esos datos (el correo se compara sin distinguir mayúsculas ni espacios exteriores).
10. Si el registro es correcto, la cuenta se crea siempre con rol de cliente, activa, y la persona puede iniciar sesión. No se puede elegir otro rol desde el formulario.

**Casos de prueba**

| Caso | Datos de prueba | Resultado esperado |
|---|---|---|
| CP-01: Registro con datos válidos | Luis; Rojas Díaz; DNI 70123456; cel. 987654321; nac. 12/05/1995; luis.rojas@example.com; Gimnasio2026 | Se crea la cuenta de cliente y puede iniciar sesión. |
| CP-02: Campos obligatorios vacíos | Todos los campos vacíos | No se envía el formulario y se señalan los campos obligatorios. |
| CP-03: Correo con formato incorrecto | luis.rojasexample.com | Se indica que el formato del correo no es válido. |
| CP-04: Persona menor de edad | Nacimiento 10/03/2014 | Se indica que el usuario debe ser mayor de edad. |
| CP-05: Correo ya registrado | Correo de una cuenta existente (también en mayúsculas o con espacios) | Se indica que ya existe una cuenta con ese correo (409). |
| CP-06: Documento ya registrado | DNI de una cuenta existente | Se indica que ya existe un usuario con ese documento (409). |
| CP-07: Contraseña corta | Gym2026 (7 caracteres) | Se indica que debe tener al menos 8 caracteres. |
| CP-08: Términos no aceptados | `acceptTerms` en falso o ausente | No se crea la cuenta. |
| CP-09: Otros tipos de documento válidos | Carné 11 dígitos con ceros iniciales; Pasaporte alfanumérico | Se crea la cuenta y se conserva el número tal cual. |
| CP-10: Rol forzado | Se envía `role: MANAGER` | La cuenta se crea con rol CLIENT. |
| CP-11: Reglas de formato | DNI 7 dígitos / 00000000; carné de 8 o 13 dígitos; pasaporte con símbolos; celular que no empieza con 9; nombres con dígitos; correos con `..`, doble `@` o sin dominio; fecha 30/02; límite exacto de 18 años | Cada caso es rechazado; los casos válidos (tildes, 29/02 bisiesto, sin celular) son aceptados. |

Archivo de pruebas: `HU-001-registro-cliente.test.js`

---

## HU-002 — Iniciar y cerrar sesión

**Prioridad:** 4 (Must have) · **Puntos:** 3

**Descripción:** Como usuario quiero iniciar y cerrar mi sesión en el sistema para acceder de forma segura a las funciones de mi rol y proteger mi cuenta al finalizar.

**Criterios de aceptación**
1. Se inicia sesión con correo y contraseña; el correo no distingue mayúsculas ni espacios exteriores (RN-02).
2. Si faltan datos o el correo tiene formato inválido, el sistema no intenta autenticar y lo indica.
3. Con credenciales incorrectas el sistema rechaza el acceso con un mensaje genérico, igual para «correo inexistente» y «contraseña incorrecta», para no revelar qué cuentas existen.
4. Una cuenta desactivada no puede iniciar sesión y su sesión previa deja de ser válida en el servidor. Al reactivarla puede volver a ingresar.
5. Al iniciar sesión el sistema entrega la sesión (token de acceso, token de renovación y vigencia) y el perfil del usuario con su rol.
6. La sesión se conserva en una cookie compartida por todas las pestañas del navegador (vigencia de 7 días): una pestaña nueva reconoce la sesión sin volver a pedir credenciales. Cada petición usa el token vigente de la cookie.
7. Se puede iniciar sesión varias veces (otra pestaña o dispositivo) sin cerrar las sesiones anteriores.
8. Al abrir la aplicación se valida la sesión guardada; si ya no es válida, se limpia y se pide iniciar sesión.
9. Las pantallas y servicios protegidos exigen sesión: sin ella se abre Iniciar sesión (pantalla) o se responde 401 (servicio). Con una sesión de otro rol se muestra «Acceso restringido» (pantalla) o 403 (servicio).
10. Cerrar sesión elimina el token y los datos del usuario guardados en el navegador y lleva a la persona fuera de las pantallas protegidas.

**Casos de prueba**

| Caso | Datos de prueba | Resultado esperado |
|---|---|---|
| CP-01: Credenciales válidas | Correo y contraseña de un cliente | Entrega token de acceso, token de renovación, vigencia y perfil con rol CLIENT. |
| CP-02: Correo con otra capitalización | Correo en mayúsculas con espacios | Inicia sesión con la misma cuenta. |
| CP-03: Credenciales incorrectas | Contraseña errónea; correo inexistente | Ambos devuelven 401 con el mismo mensaje. |
| CP-04: Datos vacíos o inválidos | `{}`; sin contraseña; sin correo; correo sin `@` | 400 en todos los casos. |
| CP-05: Cuenta desactivada | Gerente desactiva la cuenta | Login 403; el token anterior también recibe 403; al reactivar vuelve a funcionar. |
| CP-06: Validar la sesión | `/auth/me` con token válido, sin token, falso y sin prefijo `Bearer` | 200 con el usuario; 401 en los demás. |
| CP-07: Servicios protegidos sin sesión | Membresías, pagos, historial de asistencias y comprobantes sin token | 401 en todos. |
| CP-08: Restricción por rol | Cliente consulta el listado de usuarios | 403; el gerente recibe 200. |
| CP-09: Varias pestañas | Tres consultas simultáneas con el mismo token | Las tres responden 200. |
| CP-10: Doble inicio de sesión | Dos inicios de sesión seguidos con la misma cuenta | Tokens distintos y ambos válidos. |
| CP-11: Cerrar sesión (frontend) | Revisión del contexto de autenticación, cookies y cliente HTTP | Limpia cookie y usuario; el token se lee de la cookie en cada petición; la sesión guardada se valida al abrir. |
| CP-12: Protección de pantallas (frontend) | Revisión de `ProtectedRoute` y rutas | Sin sesión → Iniciar sesión; rol no permitido → «Acceso restringido»; login, registro y recuperación son públicas. |

Archivo de pruebas: `HU-002-iniciar-cerrar-sesion.test.js`

---

## HU-003 — Consultar y actualizar datos personales

**Prioridad:** 3 (Should have) · **Puntos:** 3

**Descripción:** Como usuario autenticado quiero consultar y actualizar mis datos personales y de contacto para mantener mi perfil al día.

**Criterios de aceptación**
1. El usuario autenticado consulta su perfil: nombres, apellidos, correo, tipo y número de documento, celular, fecha de nacimiento y rol. La respuesta nunca incluye identificadores internos de autenticación.
2. El usuario puede actualizar nombres, apellidos, celular y fecha de nacimiento, juntos o por separado; los demás datos no cambian y los cambios persisten al volver a consultar.
3. El celular es opcional y puede eliminarse.
4. Los datos se validan con las mismas reglas que el registro (RN-05, RN-06, RN-07); si alguno es inválido no se guarda nada.
5. Enviar una actualización sin ningún campo es rechazado.
6. Un cliente no puede modificar su tipo/número de documento, su rol ni su estado; el sistema lo rechaza de forma explícita en lugar de ignorarlo.
7. Un usuario solo ve y edita su propio perfil; no puede acceder al de otras personas. Sin sesión no hay acceso.
8. Para cambiar el correo el usuario ingresa su contraseña actual; el correo nuevo no puede ser igual al actual ni estar registrado, y desde ese momento sirve para iniciar sesión (el anterior deja de servir).
9. Para cambiar la contraseña el usuario ingresa su contraseña actual y una nueva de al menos 8 caracteres (RN-04); si la actual es incorrecta se informa sin cerrar la sesión (error 400, no 401). La nueva rige de inmediato.

**Casos de prueba**

| Caso | Datos de prueba | Resultado esperado |
|---|---|---|
| CP-01: Consultar mis datos | Cliente autenticado | Ve todos sus datos; no se expone `supabase_user_id`. |
| CP-02: Actualizar datos | María José; O'Brien Peña; 912345678; 28/02/1990 | 200 y los cambios persisten. |
| CP-03: Actualizar un solo campo | Solo celular 955443322 | Solo cambia el celular. |
| CP-04: Quitar el celular | `phone: null` | 200 y celular vacío. |
| CP-05: Datos inválidos | Celular 812345678 o corto; nombre con dígitos o vacío; apellido de 101 caracteres; menor de edad; fecha 30/02 o `10/03/1995` | 400 y no se guarda nada. |
| CP-06: Sin campos | `{}` | 400 «al menos un campo». |
| CP-07: Campos protegidos | Documento, tipo de documento, rol, estado | 403 y los datos no cambian. |
| CP-08: Perfil de otra persona | Cliente A lee y edita a cliente B | 403 en ambos. |
| CP-09: Sin sesión | Consultar y actualizar sin token | 401. |
| CP-10: Usuario inexistente | ID que no existe | 404. |
| CP-11: Cambiar contraseña | Contraseña actual correcta y nueva válida | 200; la nueva funciona y la anterior da 401. |
| CP-12: Cambio de contraseña inválido | Sin contraseña actual; actual incorrecta; nueva de 6 caracteres | 400 en todos; la contraseña original sigue funcionando. |
| CP-13: Cambiar correo | Contraseña actual correcta y correo nuevo | 200; el correo nuevo inicia sesión y el anterior no. |
| CP-14: Cambio de correo inválido | Correo de otro usuario; el mismo correo en mayúsculas; sin `@`; sin contraseña actual; contraseña incorrecta | 409 el repetido; 400 en el resto. |

Archivo de pruebas: `HU-003-consultar-actualizar-datos-personales.test.js`

---

## HU-004 — Recuperar contraseña

**Prioridad:** 3 (Should have) · **Puntos:** 5

**Descripción:** Como usuario registrado quiero restablecer mi contraseña mediante un enlace de recuperación para volver a acceder a mi cuenta en caso de olvidarla.

**Criterios de aceptación**
1. Iniciar sesión ofrece el enlace «¿Olvidaste tu contraseña?», que lleva a una pantalla donde se ingresa el correo.
2. Si el correo está vacío o no tiene formato válido, no se envía la solicitud y se indica (RN-02). El correo no distingue mayúsculas ni espacios exteriores.
3. Para un correo registrado se envía un enlace de recuperación y se muestra un mensaje de confirmación.
4. Para un correo no registrado se muestra exactamente el mismo mensaje, sin generar enlace, para no revelar qué cuentas existen.
5. Al abrir el enlace, el sistema toma el token del enlace; si el enlace es inválido o expiró, lo informa.
6. En la pantalla de restablecimiento se ingresa la contraseña nueva y su confirmación: mínimo 8 caracteres y coincidencia exacta (RN-04).
7. Con un enlace válido, la contraseña se actualiza; la nueva rige de inmediato y la anterior deja de funcionar.
8. El enlace es de un solo uso. Sin enlace válido (sin token o con token falso) no se puede restablecer.
9. El restablecimiento solo afecta a la cuenta dueña del enlace.

**Casos de prueba**

| Caso | Datos de prueba | Resultado esperado |
|---|---|---|
| CP-01: Correo registrado | Correo de un cliente | 200 con mensaje «recibirás un enlace…». |
| CP-02: Correo no registrado | Correo inexistente | 200 con el mismo mensaje y sin enlace. |
| CP-03: Correo con otra capitalización | Mayúsculas y espacios | 200. |
| CP-04: Correo inválido | `{}`, vacío, `no-es-correo`, `a@b`, `a b@c.com` | 400 en todos. |
| CP-05: Restablecer con el enlace | Enlace válido y contraseña nueva de 8+ caracteres | 200; la nueva sirve y la anterior da 401. |
| CP-06: Enlace de un solo uso | Abrir dos veces el mismo enlace | El segundo intento es rechazado. |
| CP-07: Contraseña nueva corta | 7 caracteres | 400 y la contraseña no cambia. |
| CP-08: Sin enlace válido | Sin token; token falso | 401. |
| CP-09: Alcance del cambio | Restablecer la cuenta A | La cuenta B conserva su contraseña. |
| CP-10 (pendiente): No exponer el enlace | Falla el envío del correo | La respuesta no debe incluir `action_link`. *Marcada como `it.todo` por ser un defecto conocido.* |
| Frontend | Revisión de Login, ForgotPassword y ResetPassword | Enlace desde Iniciar sesión; validación previa del correo; lectura del token del enlace; validación de longitud y coincidencia antes de enviar. |

Archivo de pruebas: `HU-004-recuperar-contrasena.test.js`

---

## HU-025 — Consultar secciones legales y normativas

**Prioridad:** 3 (Should have) · **Puntos:** 2

**Descripción:** Como visitante o usuario registrado quiero consultar los términos y condiciones (incluyendo las políticas de no cancelación anticipada) y la política de privacidad para conocer las reglas del servicio.

**Criterios de aceptación**
1. Los Términos y Condiciones, la Política de Privacidad y el Libro de Reclamaciones tienen su propia dirección y son públicos: se pueden consultar con o sin sesión y con cualquier rol.
2. Los Términos y Condiciones muestran sus ocho cláusulas numeradas, desde la identificación del proveedor hasta la jurisdicción.
3. La cláusula 5 explica la política de no reembolsos y cancelaciones: pagos no reembolsables, cancelación voluntaria, cancelación administrativa y excepciones legales.
4. La Política de Privacidad muestra sus cinco secciones, incluido el ejercicio de derechos ARCO, y cita la normativa de protección de datos personales aplicable.
5. Las páginas identifican al proveedor (razón social, RUC y dirección) con datos configurables por entorno.
6. Se llega a estas secciones desde el pie de página de inicio y de las propias páginas legales, y desde el formulario de registro, donde los enlaces abren en una pestaña nueva para no perder los datos digitados.
7. Desde cada página legal se puede volver al inicio.

**Casos de prueba**

| Caso | Datos de prueba | Resultado esperado |
|---|---|---|
| CP-01: Direcciones propias | Rutas de términos, privacidad y reclamaciones | Cada sección tiene su ruta pública. |
| CP-02: Consulta sin sesión | Visitante sin sesión | Puede abrir las tres secciones. |
| CP-03: Cláusulas de los términos | Abrir Términos y Condiciones | Se muestran las 8 cláusulas numeradas. |
| CP-04: Política de no cancelación | Cláusula 5 | Detalla no reembolsos, cancelación voluntaria y administrativa y excepciones. |
| CP-05: Política de privacidad | Abrir la política | Se muestran las 5 secciones, incluida ARCO. |
| CP-06: Identificación del proveedor | Páginas y pie de página | Muestran razón social, RUC y dirección configurables. |
| CP-07: Accesos a las secciones | Pie de página, registro, reclamaciones | Enlaces disponibles; en el registro abren en pestaña nueva con `rel="noopener noreferrer"`. |
| CP-08: Volver al inicio | Cada página legal | Botón «Volver» que lleva al inicio. |

Archivo de pruebas: `HU-025-consultar-secciones-legales.test.js`
