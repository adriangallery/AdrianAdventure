/** S1a (plan STEAM): stub de src/web3/dashboard.ts. Sin cartera no hay dashboard; las cifras salen como no disponibles. */
import { simulatedFounderStats, type DashboardData, type FounderStats } from '@/web3/dashboardData';
import { getWeb3Mock } from '@/web3/web3Mock';

export async function loadDashboard(): Promise<DashboardData | null> { return null; }
export function loadFounderStats(): Promise<FounderStats> {
  const mock = getWeb3Mock();
  if (mock !== undefined) return Promise.resolve(simulatedFounderStats(!!mock && mock.fail));
  // Sin red: como una lectura fallida (todo «—»).
  return Promise.resolve({ zeroSupplyWei: null, zeroMaxSupplyWei: null, zeroBurnedWei: null, zeroStakedWei: null, adrianZeroSupply: null, simulated: false });
}
