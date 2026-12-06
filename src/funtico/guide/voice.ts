/**
 * F10.5a: la voz de la guía vive en src/ui/guide/voice.ts (común). Se importa ./Guide para que quede configurada con el
 * silencio de Funtico (`playerChoseSilence`) aunque alguien use solo la voz.
 */
import './Guide';
export * from '@/ui/guide/voice';
