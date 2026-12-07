// Vídeo de la prueba «Dex v2» (?dex=v2): gameplay real con sonido, 1280x720, para enseñar el andar y el hablar nuevos.
// Graba el canvas del juego + la salida de audio de Phaser (MediaRecorder) mientras Dex:
//   1) outside: anda por la acera a la izquierda y a la derecha, mira el cielo y el buzón (habla con su voz);
//   2) lobby: anda de perfil, hacia el fondo y hacia la cámara, mira el póster y habla con Penny.
// Salida: demo-out/dexv2-video/dexv2-video.mp4 (H.264 + AAC) y unos fotogramas para el GIF del runner.
// Uso: BASE_URL=http://127.0.0.1:4173 node scripts/lib/demo.mjs run dexv2-video
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startDemo, sleep } from './lib/demo.mjs';

const demo = await startDemo(import.meta.url, { fps: 4, width: 640, viewport: { width: 1280, height: 720, isMobile: false, hasTouch: true } });
const { page } = demo;
const log = (m) => console.log(`[dexv2-video] ${m}`);

async function qa(fn, ...args) {
  const err = await page.evaluate((src, a) => new Function('a', `return (${src})(...a)`)(a).then(() => null, (e) => String(e?.message || e)), fn.toString(), args);
  if (err) log(`aviso: ${err}`);
}

async function startRec() {
  return page.evaluate(() => {
    const game = window.__game;
    const v = game.canvas.captureStream(30);
    const tracks = [...v.getVideoTracks()];
    const snd = game.sound;
    if (snd?.context && snd.masterVolumeNode) {
      const dest = snd.context.createMediaStreamDestination();
      snd.masterVolumeNode.connect(dest);
      tracks.push(...dest.stream.getAudioTracks());
    }
    const type = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(new MediaStream(tracks), { mimeType: type, videoBitsPerSecond: 6_000_000, audioBitsPerSecond: 160_000 });
    window.__vid = { rec, chunks: [], type };
    rec.ondataavailable = (e) => { if (e.data.size) window.__vid.chunks.push(e.data); };
    rec.start(1000);
    return { type, audio: tracks.length > 1 };
  });
}

async function stopRec(file) {
  const size = await page.evaluate(() => new Promise((res) => {
    const v = window.__vid;
    v.rec.onstop = async () => { v.buf = new Uint8Array(await new Blob(v.chunks, { type: v.type }).arrayBuffer()); res(v.buf.length); };
    v.rec.stop();
  }));
  const parts = [];
  for (let o = 0; o < size; o += 1 << 20) {
    const b64 = await page.evaluate((from, n) => {
      const sub = window.__vid.buf.subarray(from, from + n);
      let bin = '';
      for (let i = 0; i < sub.length; i += 0x8000) bin += String.fromCharCode(...sub.subarray(i, i + 0x8000));
      return btoa(bin);
    }, o, 1 << 20);
    parts.push(Buffer.from(b64, 'base64'));
  }
  writeFileSync(file, Buffer.concat(parts));
  return size;
}

async function scene(id) {
  await demo.openScene(id, '&dex=v2');
  await page.waitForFunction(() => !!window.__qa, { timeout: 30000, polling: 250 });
  if (!(await demo.settle({ tap: [640, 40] }))) log(`${id}: la escena no quedó libre del todo`);
}

const parts = [];
async function segment(id, steps) {
  await scene(id);
  // un toque de jugador desbloquea el audio (política de autoplay) antes de enganchar la grabación
  await page.touchscreen.tap(640, 40);
  await page.evaluate(() => window.__game.sound?.context?.resume?.());
  await sleep(400);
  const r = await startRec();
  log(`${id}: grabando (${r.type}, audio ${r.audio ? 'sí' : 'NO'})`);
  await sleep(800);
  for (const s of steps) { await s(); await demo.shot(); await sleep(350); }
  await sleep(700);
  const f = join(demo.dir, `${id}.webm`);
  log(`${id}: ${(await stopRec(f)) >> 10} KB`);
  parts.push(f);
}

await segment('outside', [
  () => qa((x, y) => window.__qa.walk(x, y), 30, 94),
  () => qa((x, y) => window.__qa.walk(x, y), 62, 94),
  () => qa((v, t, h) => window.__qa.act(v, t, [], h), 'LOOK', 'hs_sunset_sky', 3200),
  () => qa((x, y) => window.__qa.walk(x, y), 45, 95),
  () => qa((v, t, h) => window.__qa.act(v, t, [], h), 'LOOK', 'hs_mailbox', 3200),
]);
await segment('lobby', [
  () => qa((x, y) => window.__qa.walk(x, y), 40, 92),
  () => qa((x, y) => window.__qa.walk(x, y), 55.5, 85),
  () => qa((x, y) => window.__qa.walk(x, y), 55.5, 98),
  () => qa((v, t, h) => window.__qa.act(v, t, [], h), 'LOOK', 'hs_poster', 3200),
  () => qa((n, c) => window.__qa.talk(n, c), 'npc_receptionist', ['come back later']),
]);

const list = join(demo.dir, 'parts.txt');
writeFileSync(list, parts.map((p) => `file '${p}'`).join('\n'));
const mp4 = join(demo.dir, 'dexv2-video.mp4');
const ff = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list,
  '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', '30',
  '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', mp4], { stdio: 'inherit' });
log(ff.status === 0 ? `vídeo: ${mp4}` : `ffmpeg falló (${ff.status})`);
await demo.end();
if (ff.status !== 0) process.exit(1);
