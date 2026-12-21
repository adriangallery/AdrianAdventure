/**
 * F12.3 (plan FUNTICO_ADVENTURE): las recompensas de plataforma por estrellas (1★/2★/3★) de un nivel de la Campaign.
 * Salen SIEMPRE del nivel de Funtico (`CampaignLevelViewModel.Rewards` de GetCampaignLevels; §9 de agents.md): el build
 * no trae cantidades ni pone ninguna por defecto. Sin recompensas (lista vacía o ausente, como hoy en staging) no hay
 * nada que pintar. Sin Phaser ni DOM: se prueba en Node (tests/funtico-campaign-rewards.test.mjs).
 *
 * Reglas de §9: una recompensa se gana cuando las MEJORES estrellas del nivel llegan a su `RequiredStars` (se comparan
 * estrellas, nunca cantidades); nueva en esta partida = las que pasan del mejor de antes al de ahora. Se enseña por su
 * `Name` si lo trae y si no por `Amount` y `Type`. El juego nunca paga nada.
 */

export interface RewardEntry {
  /** Lo que se pinta: «50 PLAYR», «Gift Box», «2 Gift Box». */
  label: string;
  amount: number;
  type: string;
}

export interface RewardTier {
  /** 1, 2 o 3. */
  stars: number;
  entries: RewardEntry[];
}

const clampStars = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.min(3, Math.floor(n))) : 0);

const fmtAmount = (n: number): string => (Number.isInteger(n) ? n.toLocaleString('en-US') : String(Number(n.toFixed(4))));

/**
 * `Rewards` del nivel → escalones 1..3 ordenados, solo los que traen algo. Descarta lo que no se pueda enseñar bien
 * (sin `RequiredStars` 1..3, sin `Amount` positivo, o sin `Name` ni `Type`). Nunca lanza; `[]` si no hay nada.
 */
export function parseRewards(raw: unknown): RewardTier[] {
  if (!Array.isArray(raw)) return [];
  const byStars = new Map<number, RewardEntry[]>();
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const req = o.RequiredStars;
    if (typeof req !== 'number' || !Number.isInteger(req) || req < 1 || req > 3) continue;
    const amount = o.Amount;
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) continue;
    const type = typeof o.Type === 'string' ? o.Type.trim() : '';
    const name = typeof o.Name === 'string' ? o.Name.trim() : '';
    if (!name && !type) continue;
    const label = name ? (amount === 1 ? name : `${fmtAmount(amount)} ${name}`) : `${fmtAmount(amount)} ${type}`;
    const list = byStars.get(req) ?? [];
    list.push({ label, amount, type });
    byStars.set(req, list);
  }
  return [...byStars.entries()].sort((a, b) => a[0] - b[0]).map(([stars, entries]) => ({ stars, entries }));
}

/** «1★ 50 PLAYR · 2★ Gift Box · 3★ 200 PLAYR» (vacío si no hay escalones). */
export function rewardsLine(tiers: readonly RewardTier[]): string {
  return tiers.map((tr) => `${tr.stars}★ ${tr.entries.map((e) => e.label).join(' + ')}`).join('  ·  ');
}

/**
 * Los escalones en las menos líneas posibles sin partir ninguno (el mapa). `fits` mide una línea con la fuente real;
 * `prefix` («REWARDS: ») solo va si cabe delante del primero. Un escalón que no cabe solo se deja entero (lo parte el
 * ajuste de línea) o, con `cut`, se acorta con «...» (el nombre completo sale en el resultado).
 */
export function packRewards(tiers: readonly RewardTier[], fits: (line: string) => boolean, opts: { prefix?: string; cut?: boolean } = {}): string {
  const lines: string[] = [];
  for (const tr of tiers) {
    let part = rewardsLine([tr]);
    if (opts.cut && !fits(part)) {
      const chars = [...part];
      while (chars.length > 4 && !fits(`${chars.join('').trimEnd()}...`)) chars.pop();
      part = `${chars.join('').trimEnd()}...`;
    }
    const last = lines.length - 1;
    if (last >= 0 && fits(`${lines[last]} · ${part}`)) lines[last] += ` · ${part}`;
    else lines.push(part);
  }
  if (lines.length && opts.prefix && fits(opts.prefix + lines[0])) lines[0] = opts.prefix + lines[0];
  return lines.join('\n');
}

export interface RewardStatus extends RewardTier {
  /** Las mejores estrellas del nivel (después de la partida) llegan a este escalón. */
  earned: boolean;
  /** Lo ha alcanzado ESTA partida (no lo tenía el mejor de antes). */
  isNew: boolean;
}

/** Escalones con su marca para el resultado: ganado con `bestAfter`, nuevo si `bestBefore` no llegaba. */
export function rewardStatus(tiers: readonly RewardTier[], bestBefore: number, bestAfter: number): RewardStatus[] {
  const before = clampStars(bestBefore);
  const after = Math.max(before, clampStars(bestAfter));
  return tiers.map((tr) => ({ ...tr, earned: tr.stars <= after, isNew: tr.stars <= after && tr.stars > before }));
}
