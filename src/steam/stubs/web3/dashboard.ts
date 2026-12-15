/**
 * S1a/S1b (plan STEAM): stub de src/web3/dashboard.ts. Sin cartera ni red: el Mining Rig enseña cifras FICTICIAS
 * locales (de broma, las de la «cartera» de Dex). Con `__qa.mockWeb3` (?qa=1) responde lo simulado, como el real.
 */
import { simulatedFounderStats, type DashboardData, type FounderStats } from '@/web3/dashboardData';
import { getWeb3Mock } from '@/web3/web3Mock';

const E18 = 10n ** 18n;

/** Cartera inventada de Dex: compró en máximos, vendió en mínimos. Nada sale de la cadena. */
export function steamFakeDashboard(): DashboardData {
  return {
    address: '0xDE0000000000000000000000000000000000D301',
    zeroWei: 1_337n * E18,
    adrianZeroCount: 1,
    punksCount: 0,
    tokens: { adrianZero: ['Patient #0'], lab: ['Sticky Note (Gerald)', 'Bent Paperclip'], labCount: 2 },
    errors: [],
    simulated: true,
  };
}

/** Cifras «globales» inventadas del Founder Mode (sin red). */
export function steamFakeFounderStats(): FounderStats {
  return {
    zeroSupplyWei: 42_000_000n * E18,
    zeroMaxSupplyWei: 100_000_000n * E18,
    zeroBurnedWei: 13_370_000n * E18,
    zeroStakedWei: 3_010_000n * E18,
    adrianZeroSupply: 301,
    simulated: false,
  };
}

export async function loadDashboard(): Promise<DashboardData | null> { return steamFakeDashboard(); }
export function loadFounderStats(): Promise<FounderStats> {
  const mock = getWeb3Mock();
  if (mock !== undefined) return Promise.resolve(simulatedFounderStats(!!mock && mock.fail));
  return Promise.resolve(steamFakeFounderStats());
}
