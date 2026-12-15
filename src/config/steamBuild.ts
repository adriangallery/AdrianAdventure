/**
 * S1b (plan STEAM): `true` solo en `vite build --mode steam` (define `__IS_STEAM__` de vite.config.ts). Sin imports, para
 * poder usarlo en módulos de bajo nivel (save-api, telemetría, motor) sin arrastrar nada: el minificador quita las
 * ramas muertas. En tests/Node vale `false`.
 */
declare const __IS_STEAM__: boolean | undefined;
export const STEAM_BUILD: boolean = typeof __IS_STEAM__ !== 'undefined' && __IS_STEAM__ === true;
