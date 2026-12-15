/** S1a (plan STEAM): stub de src/web3/ens.ts. Sin red: nunca hay nombre. */
export async function resolveEns(_address: string): Promise<string | null> { return null; }
export async function resolveEnsMany(addresses: string[]): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  for (const a of addresses) out[a] = null;
  return out;
}
