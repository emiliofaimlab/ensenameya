/**
 * Comprobación de las dos funciones puras que deciden a dónde entra alguien:
 * `safeNext` (filtra el `?next=`) y `pickHome` (reparte por rol).
 *
 * Nace de la matriz de casos del flujo de Google (11-sep-2026): el `?next=`
 * viaja a Google y vuelve, así que es superficie de entrada, y el reparto por
 * rol es lo que decidía mal el destino de los tutores.
 *
 *   npm run check:rutas
 */
import assert from "node:assert/strict";
import {
  safeNext,
  pickHome,
  ACADEMIA_HOME,
  destinoDeAsistente,
  ROLE_HOME,
  type AppRole,
} from "./roles.ts";

/* ── safeNext: lo que NO debe dejar salir del sitio ───────────────────── */

// Rutas internas: pasan tal cual, query incluida (M-10).
assert.equal(safeNext("/app", "/x"), "/app");
assert.equal(safeNext("/reservar/7?slot=abc", "/x"), "/reservar/7?slot=abc");

// Ausencia o vacío: al fallback.
assert.equal(safeNext(null, "/x"), "/x");
assert.equal(safeNext(undefined, "/x"), "/x");
assert.equal(safeNext("", "/x"), "/x");

// Absolutas y protocol-relative: fuera.
assert.equal(safeNext("https://evil.com", "/x"), "/x");
assert.equal(safeNext("//evil.com", "/x"), "/x");
assert.equal(safeNext("javascript:alert(1)", "/x"), "/x");

/*
 * ⚠️ LA REDIRECCIÓN ABIERTA, tapada el 11-sep-2026.
 *
 * `\` no es `/`, así que `"/\\evil.com".startsWith("//")` era false y el filtro
 * viejo lo dejaba pasar. Pero el navegador normaliza `\` a `/` al resolver, así
 * que eso es `//evil.com`: protocol-relative, fuera del sitio.
 *
 * Comprobado EN VIVO antes del arreglo: `/login?entrar=1&next=/\\example.com`
 * + entrar con Google terminaba en `http://example.com/`, ejecutado por el
 * `router.replace()` del callback y sin un clic de más.
 */
assert.equal(safeNext("/\\evil.com", "/x"), "/x");
assert.equal(safeNext("/\\/evil.com", "/x"), "/x");
assert.equal(safeNext("//evil.com", "/x"), "/x");
// Los tabuladores y saltos de línea se borran antes de decidir, porque el
// navegador también los ignora al resolver la URL.
assert.equal(safeNext("/\t/evil.com", "/x"), "/x");
assert.equal(safeNext("/\n\\evil.com", "/x"), "/x");
// Y una ruta interna con un `\` más adentro sigue siendo interna: no se tapa
// de más.
assert.equal(safeNext("/buscar?q=a\\b", "/x"), "/buscar?q=a\\b");

/* ── pickHome: el reparto por rol ─────────────────────────────────────── */

const R = (...r: AppRole[]) => r;

// Sin pistas: manda el rango.
assert.equal(pickHome(R("alumno")), ROLE_HOME.alumno);
assert.equal(pickHome(R("alumno", "tutor")), ROLE_HOME.tutor);
assert.equal(pickHome(R("alumno", "admin")), ROLE_HOME.admin);
assert.equal(pickHome(R("alumno", "tutor", "admin")), ROLE_HOME.admin);

// Tutor EN REVISIÓN: no tiene el rol todavía (solo se concede al aprobar),
// así que sin `esTutor` cae al panel de alumno. Ése era el bug.
assert.equal(pickHome(R("alumno")), ROLE_HOME.alumno);
assert.equal(pickHome(R("alumno"), { esTutor: true }), ROLE_HOME.tutor);
// D-1 (PLAN-CIERRE-ACADEMIAS): el dueño de una academia entra a su portal, pero
// no le quita el destino a nadie más: admin y tutor siguen ganando, y la cookie
// del último panel también.
assert.equal(pickHome(R("alumno"), { academia: true }), ACADEMIA_HOME);
assert.equal(pickHome(R("alumno", "admin"), { academia: true }), ROLE_HOME.admin);
assert.equal(pickHome(R("alumno"), { academia: true, esTutor: true }), ROLE_HOME.tutor);
assert.equal(pickHome(R("alumno"), { academia: true, panel: "alumno" }), ROLE_HOME.alumno);

// La cookie del último panel manda sobre el rango, pero solo si el rol lo
// permite: una cookie manipulada no abre nada.
assert.equal(pickHome(R("alumno", "admin"), { panel: "alumno" }), ROLE_HOME.alumno);
assert.equal(pickHome(R("alumno", "tutor", "admin"), { panel: "tutor" }), ROLE_HOME.tutor);
assert.equal(pickHome(R("alumno"), { panel: "admin" }), ROLE_HOME.alumno);
assert.equal(pickHome(R("alumno"), { panel: "tutor" }), ROLE_HOME.alumno);
assert.equal(pickHome(R("alumno"), { panel: "tutor", esTutor: true }), ROLE_HOME.tutor);

/*
 * ⚠️ Lo que hace `requireGuest()`: llama a `pickHome(ctx.roles)` a secas, sin
 * `esTutor` ni `panel`. Estas dos líneas son el precio exacto de esa omisión.
 */
assert.equal(pickHome(R("alumno")), ROLE_HOME.alumno); // tutor pendiente → panel de alumno
assert.equal(pickHome(R("alumno", "admin")), ROLE_HOME.admin); // venías de /tutor y te saca a /admin

/* ── destinoDeAsistente: el asistente pendiente manda sobre el panel ───── */

/*
 * ⚠️ Esto no es aseo: pintar «Panel → /app» para quien tiene el onboarding a
 * medias manda al usuario a un `redirect()` de SERVIDOR, y desde una ruta
 * pública eso deja la pantalla EN BLANCO (medido contra un build de producción
 * el 11-sep-2026: 102 peticiones al RSC en 5 s y cero caracteres en pantalla).
 */
assert.equal(destinoDeAsistente(true, undefined), null);
assert.equal(destinoDeAsistente(true, "tutor"), null); // con el onboarding hecho, nada pendiente
assert.equal(destinoDeAsistente(false, undefined), "/onboarding");
assert.equal(destinoDeAsistente(false, "alumno"), "/onboarding");
assert.equal(destinoDeAsistente(false, "tutor"), "/tutor/onboarding?start=1");
// Basura en el metadata no convierte a nadie en aspirante a tutor.
assert.equal(destinoDeAsistente(false, "TUTOR"), "/onboarding");
assert.equal(destinoDeAsistente(false, 42), "/onboarding");
assert.equal(destinoDeAsistente(false, null), "/onboarding");

console.log(
  "✓ roles: safeNext, pickHome y destinoDeAsistente se comportan como dice la matriz",
);
