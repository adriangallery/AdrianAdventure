/**
 * F12.10: monta la escena de un archivo secreto: el arte, el suelo, las pantallas y el ambiente de una escena que ya existe
 * con los hotspots, guiones y combos del archivo (JSON con los opcodes del juego). Nada de lo que la escena original
 * hace o dice pasa: ni salidas, ni disparadores, ni personajes. Puro (tests/funtico-secrets.test.mjs).
 */
import type { HotspotData, SceneData, ScriptOp } from '@/types/scene.types';
import en from '../i18n/locales/en.json';

export interface SecretFile {
  id: string;
  title: string;
  /** Escena del juego que pone el arte. */
  scene: string;
  spawn: { x: number; y: number };
  /** Flag que cierra el caso. */
  doneFlag: string;
  /** LOOK de los objetos del inventario, por id. */
  itemLooks?: Record<string, string>;
  onEnter: ScriptOp[];
  /** Con el id de uno de la escena hereda nombre y sitio; uno nuevo trae los suyos. */
  hotspots: Array<Partial<HotspotData> & Pick<HotspotData, 'id' | 'scripts'>>;
  combos: NonNullable<SceneData['combos']>;
  /** Un capítulo del diario (formato de assets/journal). */
  journal: unknown;
}

export function buildSecretScene(base: SceneData, file: SecretFile): SceneData {
  const own = structuredClone(file);
  const hotspots = own.hotspots.map((h): HotspotData => {
    const from = base.regions.hotspots.find((b) => b.id === h.id);
    const name = h.name ?? from?.name;
    const bounds = h.bounds ?? from?.bounds;
    if (!name || !bounds) throw new Error(`archivo secreto ${file.id}: «${h.id}» no está en ${file.scene} ni trae nombre y sitio`);
    return { ...(from?.walkTo ? { walkTo: { ...from.walkTo } } : {}), ...h, name, bounds: { ...bounds } };
  });
  const out = structuredClone(base);
  delete out.npcs;
  return {
    ...out,
    title: file.title,
    player: { ...out.player, spawn: own.spawn },
    regions: { hotspots, triggers: [] },
    dialogues: {},
    combos: own.combos,
    transitions: { goto: [] } as unknown as SceneData['transitions'],
    onEnter: own.onEnter,
  };
}

const KEYS = new Map(Object.entries(en).filter(([k]) => k.startsWith('sf.')).map(([k, v]) => [v, k]));

/** Clave de locales de un texto (en inglés) de los archivos secretos, o null si no es suyo. */
export const secretTextKey = (text: string): string | null => KEYS.get(text) ?? null;
