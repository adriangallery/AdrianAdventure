/**
 * S1a (plan STEAM): stub de src/web3/gating.ts. Sin cartera: ningún gate se cumple («no holder»). Solo con
 * `__qa.mockWeb3` (?qa=1) responde lo simulado, igual que el módulo real, para que la QA siga pudiendo probarlo.
 */
import type { GatingRule } from '@/web3/gating';
import { getWeb3Mock, mockGateResult } from '@/web3/web3Mock';

export type { GatingRule };

export async function checkGatingRule(_address: string, rule: GatingRule): Promise<boolean> {
  const mock = getWeb3Mock();
  return mock !== undefined ? mockGateResult(rule, mock) : false;
}
export async function checkAllRules(address: string, rules: GatingRule[]): Promise<boolean> {
  for (const r of rules) if (!(await checkGatingRule(address, r))) return false;
  return true;
}
export async function checkAnyRule(address: string, rules: GatingRule[]): Promise<boolean> {
  for (const r of rules) if (await checkGatingRule(address, r)) return true;
  return false;
}
export function checkGatingRuleCached(_address: string, rule: GatingRule): boolean | null {
  const mock = getWeb3Mock();
  return mock !== undefined ? mockGateResult(rule, mock) : false;
}
export function clearGatingCache(): void {}
export function gateAddress(): string | null {
  const mock = getWeb3Mock();
  return mock ? mock.address : null;
}
