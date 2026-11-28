/**
 * F1.5 + F1.4 (plan FUNTICO_ADVENTURE): los ajustes (settings.ts) mandan sobre el audio. Si ya existe el audio de
 * Triage (TriageAudio, registry `triageAudio`), los volúmenes de MÚSICA y SONIDO van a `setMusicVolume` /
 * `setSfxVolume`; si aún no existe (nada ha sonado: el lobby no tiene música), solo el volumen de efectos de Phaser
 * (`fallback`). TriageAudio lee los ajustes guardados al crearse, así que nada se pierde entre medias.
 * Sin imports (las dependencias llegan inyectadas): se prueba en Node (tests/funtico-audio-settings.test.mjs).
 */

export interface VolumeSettings { music: number; sfx: number }
export interface AudioSink { setMusicVolume(v: number): void; setSfxVolume(v: number): void }

export interface AudioSettingsBinding {
  /** Aplica los ajustes de ahora (p. ej. al crear el audio). */
  apply(): void;
  off(): void;
}

export function applyVolumes(sink: AudioSink, s: VolumeSettings): void {
  sink.setMusicVolume(s.music);
  sink.setSfxVolume(s.sfx);
}

export function bindAudioSettings(o: {
  get: () => VolumeSettings;
  subscribe: (fn: (s: VolumeSettings) => void) => () => void;
  sink: () => AudioSink | null;
  fallback: (s: VolumeSettings) => void;
}): AudioSettingsBinding {
  const apply = (s: VolumeSettings): void => {
    const k = o.sink();
    if (k) applyVolumes(k, s);
    else o.fallback(s);
  };
  apply(o.get());
  const off = o.subscribe(apply);
  return { apply: () => apply(o.get()), off };
}
