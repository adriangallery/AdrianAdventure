#!/usr/bin/env node
// Comprueba los graficos de tienda de Steam (docs/steam/tienda/graficos) y, salvo --sin-capturas, >=6 capturas 1920x1080.
// Sin dependencias: usa `magick identify`. rc 0 verde, rc 1 con la lista de fallos.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const GRAF = join(RAIZ, 'docs/steam/tienda/graficos');
const CAPT = join(RAIZ, 'docs/steam/tienda/capturas');
const MAX = 1024 * 1024; // 1 MB por archivo
const sinCapturas = process.argv.includes('--sin-capturas');

// nombre -> [ancho, alto, formatos admitidos, necesita alfa]
const ESPERADOS = {
  'library_capsule_600x900': [600, 900, ['JPEG', 'PNG']],
  'vertical_748x896': [748, 896, ['JPEG', 'PNG']],
  'header_capsule_920x430': [920, 430, ['JPEG', 'PNG']],
  'small_capsule_462x174': [462, 174, ['JPEG', 'PNG']],
  'main_capsule_1232x706': [1232, 706, ['JPEG', 'PNG']],
  'page_background_1438x810': [1438, 810, ['JPEG', 'PNG']],
  'library_hero_3840x1240': [3840, 1240, ['JPEG', 'PNG']],
  'library_logo_1280x720': [1280, 720, ['PNG'], true],
  'icon_184x184': [184, 184, ['JPEG', 'PNG']],
  'client_icon_32x32': [32, 32, ['ICO']],
};

const fallos = [];
const info = (ruta) => {
  const [fmt, w, h, alfa, cs] = execFileSync('magick', ['identify', '-format', '%m %w %h %A %[colorspace]\n', ruta + '[0]'], { encoding: 'utf8' }).trim().split('\n')[0].split(' ');
  return { fmt, w: +w, h: +h, alfa: alfa !== 'False' && alfa !== 'Undefined', cs };
};
const tieneTransparencia = (ruta) =>
  execFileSync('magick', [ruta, '-alpha', 'extract', '-format', '%[fx:minima<0.99?1:0]', 'info:'], { encoding: 'utf8' }).trim() === '1';

const archivos = existsSync(GRAF) ? readdirSync(GRAF) : [];
for (const [base, [w, h, formatos, alfa]] of Object.entries(ESPERADOS)) {
  const f = archivos.find((a) => a.replace(/\.[^.]+$/, '') === base);
  if (!f) { fallos.push(`${base}: falta el archivo`); continue; }
  const ruta = join(GRAF, f);
  let i;
  try { i = info(ruta); } catch (e) { fallos.push(`${f}: ilegible (${e.message.split('\n')[0]})`); continue; }
  const kb = Math.round(statSync(ruta).size / 1024);
  const errs = [];
  if (i.w !== w || i.h !== h) errs.push(`tamano ${i.w}x${i.h}, esperado ${w}x${h}`);
  if (!formatos.includes(i.fmt)) errs.push(`formato ${i.fmt}, esperado ${formatos.join('/')}`);
  if (statSync(ruta).size > MAX) errs.push(`pesa ${kb} KB (> 1024 KB)`);
  if (alfa && !(i.alfa && tieneTransparencia(ruta))) errs.push('sin canal alfa con transparencia real');
  if (errs.length) fallos.push(`${f}: ${errs.join('; ')}`); else console.log(`ok  ${f}  ${i.w}x${i.h} ${i.fmt} ${kb} KB`);
}

if (!sinCapturas) {
  const caps = existsSync(CAPT) ? readdirSync(CAPT).filter((a) => /\.(png|jpe?g)$/i.test(a)) : [];
  let buenas = 0;
  for (const c of caps) {
    try { const i = info(join(CAPT, c)); if (i.w === 1920 && i.h === 1080) buenas++; else fallos.push(`capturas/${c}: ${i.w}x${i.h}, esperado 1920x1080`); }
    catch { fallos.push(`capturas/${c}: ilegible`); }
  }
  if (buenas < 6) fallos.push(`capturas: ${buenas} de 1920x1080, hacen falta >= 6 en docs/steam/tienda/capturas/`);
  else console.log(`ok  capturas: ${buenas} de 1920x1080`);
} else console.log('--sin-capturas: capturas no comprobadas');

if (fallos.length) { console.error('\nFALLOS:\n' + fallos.map((f) => ' - ' + f).join('\n')); process.exit(1); }
console.log('check-tienda: verde');
