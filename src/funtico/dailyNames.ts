// F9.2 (plan FUNTICO_ADVENTURE): nombres del ranking diario. El save-server solo sabe `userId`; el nombre y el avatar
// (inicial en cuadro, como en el Hall of Fame de src/funtico/lobby) salen del propio jugador (getUser) y de las
// entradas del Hall of Fame de Funtico. El `userId` solo se enseña como último recurso, truncado. Puro (tests de Node).
import type { DailyRow } from './FunticoBridge';
import type { HallOfFamePlayerEntry } from './sdk/FunticoPhaserSDK';

export interface DailyNameRow { name: string; avatar: string; avatarUrl: string | null; points: number; rank: number; me: boolean }

/** `userId` truncado (últimas 4 cifras con «…» delante si es más largo). */
export function shortUserId(id: number): string {
  const s = String(id);
  return s.length > 4 ? `…${s.slice(-4)}` : s;
}

/**
 * Filas del ranking diario con nombre: el mío con mi nombre (o `you` si no lo hay), las demás con el `displayName` del
 * Hall of Fame y, si el jugador no sale en él, `fallback(<userId truncado>)`.
 */
export function dailyNameRows(
  rows: readonly DailyRow[],
  me: { id: number | null; name: string },
  hof: readonly HallOfFamePlayerEntry[],
  labels: { you: string; fallback: (shortId: string) => string },
): DailyNameRow[] {
  const known = new Map<number, HallOfFamePlayerEntry>();
  for (const e of hof) if (e && e.displayName?.trim() && !known.has(e.userId)) known.set(e.userId, e);
  return rows.map((r) => {
    const mine = me.id !== null && r.userId === me.id;
    const h = known.get(r.userId);
    const name = (mine && me.name.trim()) || h?.displayName.trim() || (mine ? labels.you : labels.fallback(shortUserId(r.userId)));
    return { name, avatar: (name.trim()[0] ?? '?').toUpperCase(), avatarUrl: h?.avatarUrl ?? null, points: r.score, rank: r.rank, me: mine };
  });
}
