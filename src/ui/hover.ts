/**
 * F8.3b (plan FUNTICO_ADVENTURE): hover de escritorio en lo pulsable, centralizado. F10.4: común a los dos builds
 * (antes `src/funtico/hover.ts`): la regla de silencio se inyecta (`MuteRule`) y lo que se resalta también
 * (`onlyMarked`: el juego normal solo resalta lo marcado con `hoverable()`, nunca hotspots ni verbos, que ya suenan).
 * Funtico lo instala desde `src/funtico/hover.ts` con su clave y su comportamiento de siempre.
 *
 * Escucha `gameobjectover`/`gameobjectout` en el input de cada escena (onSceneCreate) y, si el puntero es de ratón en un
 * dispositivo con hover (`(hover: hover)` y `!pointer.wasTouch`), sobre lo pulsable (lo que lleva mano: Button,
 * IconButton, pestañas, deslizadores… o lo marcado con `hoverable()`):
 *   - resalte: un marco de la paleta encima del objeto (amarillo; lila si el objeto ya va con borde amarillo) y un
 *     tinte amarillo muy suave; no toca el estado del objeto (sus colores de pulsado/elegido siguen siendo suyos);
 *   - cursor de mano (el de Phaser `useHandCursor`);
 *   - un clic suave (assets/audio/sfx/ui_hover.mp3 del juego) con el volumen de SONIDO (maestro de efectos de Phaser,
 *     que ya fija Ajustes) y nada si la regla de silencio inyectada dice silencio.
 * En táctil, nada. QA: lo que publique `opts.publish` (Funtico: `window.__funtico.hover`; normal: `window.__hover`),
 * con `state()` = { count, last, active, cursor, enabled, sfxReady }.
 */
import type Phaser from 'phaser';

export const HOVER_SFX = 'f83-ui-hover';
export const HOVER_SFX_URL = 'assets/audio/sfx/ui_hover.mp3';
export const HOVER_SFX_VOLUME = 0.35;
/** = C.yellowN / C.lilac de ui.ts (copiados: este módulo no importa ui.ts para probarse en Node). */
export const HOVER_YELLOW = 0xf8e848;
export const HOVER_LILAC = 0xb8a8f0;

/** Regla de silencio: qué clave de localStorage se mira y qué valor guardado es silencio. */
export interface MuteRule {
  key: string;
  muted: (stored: string | null) => boolean;
}
// La regla del otro build vive en su carpeta (el build normal no puede llevar su nombre: check-no-funtico).
/**
 * Juego normal: = `MUTED_STORAGE_KEY`/`mutedFromStored` de AudioPolicy (copiado para probarse en Node sin alias; el test
 * lo compara): 'true' = silencio y, sin nada guardado (primera visita, antes de «Enable Sound»), silencio.
 */
export const GAME_MUTE: MuteRule = { key: 'adrian_adventure_muted', muted: (v) => (v === null ? true : v === 'true') };

/** ¿Suena el clic con esta regla? Pura, para el test. */
export function hoverSfxAllowed(rule: MuteRule, storage: Pick<Storage, 'getItem'> | null): boolean {
  let v: string | null = null;
  try { v = storage?.getItem(rule.key) ?? null; } catch { v = null; }
  return !rule.muted(v);
}

export interface HoverOptions {
  /** Regla de silencio del clic (obligatoria: cada build tiene la suya). */
  mute: MuteRule;
  /** ¿Hay hover de verdad? Por defecto `(hover: hover)`. */
  canHover?: boolean;
  /** true = solo lo marcado con `hoverable()` (juego normal); false = también todo lo que lleve mano (Funtico). */
  onlyMarked?: boolean;
  /** Dónde se publica el gancho de QA. */
  publish?: (api: { state: () => HoverState }) => void;
  /** Escena que llama desde su create() (aún no RUNNING): se engancha ya, no en su siguiente arranque. */
  current?: Phaser.Scene;
}

export interface HoverState {
  count: number;
  last: string | null;
  active: string | null;
  enabled: boolean;
  cursor: string;
  sfxReady: boolean;
}

/** ¿El dispositivo tiene hover de verdad (ratón/trackpad)? */
export function deviceCanHover(mm: ((q: string) => { matches: boolean }) | undefined = typeof matchMedia === 'function' ? matchMedia : undefined): boolean {
  try { return !!mm && mm('(hover: hover)').matches; } catch { return false; }
}

/** ¿Se resalta este puntero? Solo ratón en dispositivo con hover; nunca un toque. Pura, para el test. */
export function hoverApplies(pointer: { wasTouch?: boolean; pointerType?: string } | null | undefined, canHover: boolean): boolean {
  if (!canHover || !pointer) return false;
  if (pointer.wasTouch) return false;
  if (pointer.pointerType && pointer.pointerType !== 'mouse') return false;
  return true;
}

/** Color del marco: amarillo, o lila si el objeto ya lleva borde amarillo (PLAY, pestaña elegida). */
export function hoverColor(strokeColor: number | undefined, isStroked: boolean | undefined): number {
  return isStroked && strokeColor === HOVER_YELLOW ? HOVER_LILAC : HOVER_YELLOW;
}

interface Target extends Phaser.GameObjects.GameObject {
  input: Phaser.Types.Input.InteractiveObject | null;
  getBounds?: () => Phaser.Geom.Rectangle;
  strokeColor?: number;
  isStroked?: boolean;
  visible?: boolean;
}

/** ¿Es pulsable a efectos de hover? Lo que lleva mano, o lo marcado con `hoverable()`. */
export function isHoverTarget(o: { input?: { cursor?: unknown; enabled?: boolean } | null; getData?: (k: string) => unknown }, onlyMarked = false): boolean {
  if (!o.input || o.input.enabled === false) return false;
  if (onlyMarked) return o.getData?.('hover') === true;
  return o.input.cursor === 'pointer' || o.getData?.('hover') === true;
}

/** Marca un objeto como pulsable para el hover (y le pone mano). Sirve para tarjetas o zonas sin `useHandCursor`. */
export function hoverable<T extends Phaser.GameObjects.GameObject>(o: T): T {
  o.setData('hover', true);
  if (!o.input) o.setInteractive({ useHandCursor: true });
  else o.input.cursor = 'pointer';
  return o;
}

function safeStorage(): Storage | null {
  try { return localStorage; } catch { return null; }
}

/** Juegos con el hover ya instalado (una vez por juego aunque se llame en cada create de una escena). */
const installed = new WeakSet<object>();

export function installHover(game: Phaser.Game, opts: HoverOptions): void {
  if (installed.has(game)) return;
  installed.add(game);
  const canHover = opts.canHover ?? deviceCanHover();
  const onlyMarked = opts.onlyMarked ?? false;
  const st = { count: 0, last: null as string | null, active: null as string | null, enabled: canHover };
  opts.publish?.({ state: () => ({ ...st, cursor: game.canvas?.style.cursor ?? '', sfxReady: game.cache.audio.exists(HOVER_SFX) }) });
  if (!canHover) return; // táctil: ni escuchadores
  let lastSfx = 0;
  let sfxAsked = false;

  const perScene = (scene: Phaser.Scene) => {
    if (!sfxAsked) { sfxAsked = true; loadSfx(game); }
    let frame: Phaser.GameObjects.Rectangle | null = null;
    let over: Target | null = null;
    const sync = () => {
      if (!frame || !over) return;
      if (!over.active || over.visible === false || !over.getBounds) { hide(); return; }
      const b = over.getBounds();
      frame.setPosition(b.x, b.y).setSize(b.width, b.height);
    };
    const hide = () => {
      over = null;
      st.active = null;
      frame?.setVisible(false);
    };
    const onOver = (p: Phaser.Input.Pointer, o: Target) => {
      const ev = p.event as PointerEvent | undefined;
      if (!hoverApplies({ wasTouch: p.wasTouch, pointerType: ev?.pointerType }, canHover) || !isHoverTarget(o, onlyMarked)) return;
      if (!frame || !frame.scene) {
        frame = scene.add.rectangle(0, 0, 10, 10, HOVER_YELLOW, 0.1).setOrigin(0, 0).setDepth(1e6);
      }
      over = o;
      frame.setStrokeStyle(3, hoverColor(o.strokeColor, o.isStroked)).setVisible(true);
      sync();
      st.count++;
      st.last = st.active = String(o.name || (o.getData?.('id') as string) || o.type);
      const now = performance.now();
      if (now - lastSfx > 60 && hoverSfxAllowed(opts.mute, safeStorage()) && scene.cache.audio.exists(HOVER_SFX)) {
        lastSfx = now;
        try {
          const sfx = scene.game?.registry?.get('sfx') as { gain?: () => number } | undefined;
          scene.sound.play(HOVER_SFX, { volume: HOVER_SFX_VOLUME * (sfx?.gain?.() ?? 1) });
        } catch { /* sin audio */ }
      }
    };
    const onOut = (_p: Phaser.Input.Pointer, o: Target) => { if (o === over) hide(); };
    scene.input.on('gameobjectover', onOver);
    scene.input.on('gameobjectout', onOut);
    scene.events.on('postupdate', sync);
    scene.events.once('shutdown', () => {
      scene.input.off('gameobjectover', onOver);
      scene.input.off('gameobjectout', onOut);
      scene.events.off('postupdate', sync);
      over = null;
      frame = null;
      st.active = null;
    });
  };
  onSceneCreate(game, perScene);
  const cur = opts.current;
  if (cur && cur.sys.settings.status !== 5 /* RUNNING: ya lo enganchó onSceneCreate */) perScene(cur);
}

/** El clic suave, una vez por juego, a la caché global de audio sin pasar por el cargador de ninguna escena. */
function loadSfx(game: Phaser.Game): void {
  const ctx = (game.sound as unknown as { context?: AudioContext }).context;
  if (!ctx || game.cache.audio.exists(HOVER_SFX)) return;
  fetch(HOVER_SFX_URL)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
    .then((b) => ctx.decodeAudioData(b))
    .then((buf) => { if (!game.cache.audio.exists(HOVER_SFX)) game.cache.audio.add(HOVER_SFX, buf); })
    .catch(() => { /* sin clic: el resalte y la mano siguen */ });
}

/**
 * F8.3: llama a `fn(scene)` cada vez que arranca (create) cualquier escena del juego, también las que ya estén activas
 * al instalarlo. Para los módulos centrales (LobbyMusic, hover) que no quieren tocar cada pantalla.
 * Los escuchadores van en `sys.events` de cada escena, que sobrevive a stop/start (solo se vacía al destruirla).
 */
export function onSceneCreate(game: Phaser.Game, fn: (scene: Phaser.Scene) => void): void {
  const hook = () => {
    for (const s of game.scene.scenes as Phaser.Scene[]) {
      s.sys.events.on('create', () => fn(s));
      if (s.sys.isActive() && s.sys.settings.status === 5 /* RUNNING: create ya pasó */) fn(s);
    }
  };
  // OJO: `game.isBooted` se pone a true en boot(), ANTES de que el SceneManager cree las escenas (bootQueue, en el
  // evento READY, tras cargar las texturas por defecto, que es asíncrono): con él, `game.scene.scenes` aún está vacío y
  // no se engancha nada. Lo que vale es que el SceneManager ya haya arrancado; si no, READY (su bootQueue va antes:
  // se registró en su constructor).
  if ((game.scene as unknown as { isBooted?: boolean }).isBooted) hook();
  else game.events.once('ready', hook);
}
