// «Dex v2» (por defecto desde el 7-dic; ?dex=v1 = el de siempre): cuerpo PixelLab + cabeza original
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { parseV2Mode, v2WalkFrame, v2TalkKey, v2Mouth, v2Files, v2PickKey, v2IdleKey, v2TicKey, v2TicMs, V2_WALK_FRAME_MS, V2_TALK_BODY_MS, V2_PICK_MS, V2_IDLE_FRAME_MS } from "../src/systems/DexV2.ts";

test("v2 por defecto; ?dex=v1 (o pl, papel) vuelve atrás", () => {
  assert.equal(parseV2Mode(""), true);
  assert.equal(parseV2Mode("?qa=1"), true);
  assert.equal(parseV2Mode("?dex=v2"), true);
  assert.equal(parseV2Mode("?qa=1&dex=V2"), true);
  assert.equal(parseV2Mode("?dex=v1"), false);
  assert.equal(parseV2Mode("?dex=pl"), false);
  assert.equal(parseV2Mode("?dex=papel"), false);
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

test("hablar: 8 cuerpos de frente y de perfil; de espaldas respira", () => {
  assert.equal(v2TalkKey("front", V2_TALK_BODY_MS * 9, 0), "dexv2_talk_front_1_closed");
  assert.equal(v2TalkKey("right", V2_TALK_BODY_MS * 7, 0.2), "dexv2_talk_right_7_open");
  assert.equal(v2TalkKey("right", V2_TALK_BODY_MS * 9, 0.2), "dexv2_talk_right_1_open");
  assert.equal(v2TalkKey("left", 0, 0), "dexv2_talk_left_0_closed");
  assert.equal(v2TalkKey("back", 0, 0), "dexv2_idle_back_0");
  assert.equal(v2TalkKey("back", V2_TALK_BODY_MS * 2, 0.9), "dexv2_idle_back_1");
});

test("coger: solo de perfil, una vez y en orden", () => {
  assert.equal(v2PickKey("right", 0), "dexv2_pick_right_0");
  assert.equal(v2PickKey("left", V2_PICK_MS / 2), "dexv2_pick_left_4");
  assert.equal(v2PickKey("right", V2_PICK_MS - 1), "dexv2_pick_right_7");
  assert.equal(v2PickKey("right", V2_PICK_MS), null);
  assert.equal(v2PickKey("front", 0), null);
  assert.equal(v2PickKey("back", 0), null);
});

test("reposo: respira en 4 fotogramas en las cuatro orientaciones", () => {
  assert.equal(v2IdleKey("front", 0), "dexv2_idle_front_0");
  assert.equal(v2IdleKey("right", V2_IDLE_FRAME_MS), "dexv2_idle_right_1");
  assert.equal(v2IdleKey("left", V2_IDLE_FRAME_MS * 2), "dexv2_idle_left_2");
  assert.equal(v2IdleKey("back", V2_IDLE_FRAME_MS * 4), "dexv2_idle_back_0");
});

test("manías v2: mirar a un lado, pie, móvil y estirarse", () => {
  assert.equal(v2TicKey("lookSide", "left", 500), "dexv2_tic_look_left_0");
  assert.equal(v2TicKey("tapFoot", "right", 0), "dexv2_tic_tap_0");
  assert.equal(v2TicKey("tapFoot", "right", 112 * 5), "dexv2_tic_tap_1");
  assert.equal(v2TicKey("phone", "right", v2TicMs("phone") + 500), "dexv2_tic_phone_7", "al final se queda en el último");
  assert.equal(v2TicKey("stretch", "right", 280 * 2), "dexv2_tic_stretch_1");
  assert.equal(v2TicKey("scratch", "right", 0), null);
  assert.ok(v2TicMs("phone") > v2TicMs("lookSide"));
});

test("todos los ficheros que se cargan existen", () => {
  const files = v2Files();
  assert.equal(files.length, 32 + (8 + 8 + 8) * 4 + 16 + 16 + (4 + 8 + 3 + 1 + 1));
  for (const f of files) assert.ok(existsSync(new URL(`../${f.url}`, import.meta.url)), f.url);
});
