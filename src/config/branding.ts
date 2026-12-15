// A9.4 (plan SCUMM): nombre del juego y web, en UN solo sitio. Lo usan la portada (MenuScene), los créditos
// (CinematicOverlay), el resumen del final y `index.html` (título, pantalla de carga y metas: vite.config.ts cambia los
// marcadores `%GAME_NAME%`, `%GAME_WEB%`, `%GAME_URL%` y `%GAME_TAGLINE%` con `brandHtml`; tests/branding.test.mjs
// comprueba que index.html no lleva el nombre escrito a mano).
//
// Nombre y web ELEGIDOS por Adrián (Mando, item orq-adventure-nombre-14nov, 14-nov 08:53): «ZEROadventure II: Patient
// Zero» y adventure.adrianzero.com. El arte de la portada (assets/ui/intro.png) es una imagen y todavía dice «ZERO
// ADVENTURES» + «PATIENT ZERO»: queda apuntado en «Arte pendiente». Cambiar el nombre o la web es cambiar UNA línea aquí.
// Lógica pura, sin imports (se prueba con `node --experimental-strip-types`).

declare const __IS_STEAM__: boolean | undefined;
export interface Branding { name: string; web: string; tagline: string }
const GAME_NAME = 'ZEROadventure II: Patient Zero';
const GAME_TAGLINE = 'A Point & Click Web3 Adventure on Base';
// S1b: el literal de la web va SOLO dentro de la rama web (la función se descarta entera en el build de Steam).
function webBranding(): Branding {
  return {
    /** Nombre del juego, tal cual en títulos y créditos */
    name: GAME_NAME,
    /** Web del juego, sin protocolo (lo que se lee en pantalla) */
    web: 'adventure.adrianzero.com',
    /** Subtítulo de la portada y de los créditos */
    tagline: GAME_TAGLINE,
  };
}
/** S1b (plan STEAM): en Steam no hay web que anunciar (sin enlaces a webs cripto): `web` vacía. */
export const STEAM_BRANDING: Branding = { name: GAME_NAME, web: '', tagline: 'A Point & Click Adventure' };
export const BRANDING: Branding = typeof __IS_STEAM__ !== 'undefined' && __IS_STEAM__ === true ? STEAM_BRANDING : webBranding();

/** URL completa de la web. */
export function brandUrl(web: string = BRANDING.web): string {
  return web ? `https://${web}` : '';
}

/** Escapa un texto para meterlo en HTML (contenido o atributo). */
function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

/** Marcadores de `index.html` → valor (ya escapado para HTML). */
export function brandPlaceholders(b: { name: string; web: string; tagline: string } = BRANDING): Record<string, string> {
  return {
    '%GAME_NAME%': escapeHtml(b.name),
    '%GAME_WEB%': escapeHtml(b.web),
    '%GAME_URL%': escapeHtml(brandUrl(b.web)),
    '%GAME_TAGLINE%': escapeHtml(b.tagline),
  };
}

/** Cambia en `html` todos los marcadores de marca (vite.config.ts lo usa en `transformIndexHtml`). */
export function brandHtml(html: string, b: { name: string; web: string; tagline: string } = BRANDING): string {
  let out = html;
  for (const [k, v] of Object.entries(brandPlaceholders(b))) out = out.split(k).join(v);
  return out;
}
