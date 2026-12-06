// Prueba «Dex v2» (?dex=v2): cuerpo PixelLab + cabeza original
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { parseV2Mode, v2WalkFrame, v2TalkKey, v2Mouth, v2Files, v2PickKey, v2IdleKey, V2_WALK_FRAME_MS, V2_TALK_BODY_MS, V2_PICK_MS, V2_IDLE_FRAME_MS } from "../src/systems/DexV2.ts";

test("solo ?dex=v2 activa la prueba", () => {
  assert.equal(parseV2Mode("?dex=v2"), true);
  assert.equal(parseV2Mode("?qa=1&dex=V2"), true);
  assert.equal(parseV2Mode(""), false);
  assert.equal(parseV2Mode("?dex=pl"), false);
});

test("andar: fotograma según el reloj y la dirección, en bucle de 8", () => {
  assert.equal(v2WalkFrame("right", 0), "dexv2_walk_right_0");
  assert.equal(v2WalkFrame("left", V2_WALK_FRAME_MS * 3 + 1), "dexv2_walk_left_3");
  assert.equal(v2WalkFrame("down", V2_WALK_FRAME_MS * 9), "dexv2_walk_down_1");
  assert.equal(v2WalkFrame("up", -50), "dexv2_walk_up_0");
});

test("boca: con voz sigue el volumen; sin voz, secuencia", () => {
  assert.equal(v2Mouth(0, 0), "closed");
  assert.equal(v2Mouth(0.2, 0), "open");
  assert.equal(v2Mouth(0.9, 0), "wide");
  assert.equal(v2Mouth(0.9, 130 * 3), "oo");
  assert.notEqual(v2Mouth(null, 0), v2Mouth(null, 90 * 3));
});

test("hablar: 8 cuerpos de frente y de perfil; de espaldas no hay v2", () => {
  assert.equal(v2TalkKey("front", V2_TALK_BODY_MS * 9, 0), "dexv2_talk_front_1_closed");
  assert.equal(v2TalkKey("right", V2_TALK_BODY_MS * 7, 0.2), "dexv2_talk_right_7_open");
  assert.equal(v2TalkKey("right", V2_TALK_BODY_MS * 9, 0.2), "dexv2_talk_right_1_open");
  assert.equal(v2TalkKey("left", 0, 0), "dexv2_talk_left_0_closed");
  assert.equal(v2TalkKey("back", 0, 0), null);
});

test("coger: solo de perfil, una vez y en orden", () => {
  assert.equal(v2PickKey("right", 0), "dexv2_pick_right_0");
  assert.equal(v2PickKey("left", V2_PICK_MS / 2), "dexv2_pick_left_4");
  assert.equal(v2PickKey("right", V2_PICK_MS - 1), "dexv2_pick_right_7");
  assert.equal(v2PickKey("right", V2_PICK_MS), null);
  assert.equal(v2PickKey("front", 0), null);
  assert.equal(v2PickKey("back", 0), null);
});

test("reposo: respira de frente y de perfil; de espaldas no", () => {
  assert.equal(v2IdleKey("front", 0), "dexv2_idle_front_0");
  assert.equal(v2IdleKey("right", V2_IDLE_FRAME_MS), "dexv2_idle_right_1");
  assert.equal(v2IdleKey("left", V2_IDLE_FRAME_MS * 2), "dexv2_idle_left_0");
  assert.equal(v2IdleKey("back", 0), null);
});

test("todos los ficheros que se cargan existen", () => {
  const files = v2Files();
  assert.equal(files.length, 32 + (8 + 8 + 8) * 4 + 16 + 6);
  for (const f of files) assert.ok(existsSync(new URL(`../${f.url}`, import.meta.url)), f.url);
});
