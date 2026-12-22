/** F12.10: monta los archivos secretos (reglas en secrets.ts). null = apagado (lo normal): no cambia nada. */
import type { FunticoBridge } from '../FunticoBridge';
import { campaignHook } from '../campaign/context';
import { SecretFiles, qaSecretsConfig, secretsConfig } from './secrets';

export function installSecrets(bridge: FunticoBridge, o: { guest: boolean; userId: number | string | null; search: string }): SecretFiles | null {
  const qa = bridge.mode === 'live' ? null : qaSecretsConfig(o.search);
  // Cada variable por su nombre: Vite las sustituye al compilar
  const env = {
    VITE_FUNTICO_SECRETS: import.meta.env.VITE_FUNTICO_SECRETS,
    VITE_FUNTICO_SECRETS_ITEM: import.meta.env.VITE_FUNTICO_SECRETS_ITEM,
    VITE_FUNTICO_SECRETS_ITEM_COUNT: import.meta.env.VITE_FUNTICO_SECRETS_ITEM_COUNT,
  };
  const config = qa ?? secretsConfig(env, (m) => console.warn(m));
  if (!config) return null;
  const files = new SecretFiles({
    config, store: localStorage, userId: o.userId, guest: o.guest,
    read: () => bridge.getInventory(),
    timeoutMs: qa ? 1500 : undefined,
    log: (m, e) => console.warn(m, e ?? ''),
  });
  campaignHook().secrets = files;
  return files;
}
