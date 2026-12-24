import { readSetting, writeSetting } from "../lib/db";
import { DEFAULT_PR_CONFIG, type PrServerConfig } from "./pr-server/config";
import { DEFAULT_UPDATER_CONFIG, type ServerUpdaterConfig } from "./server-updater/config";

/**
 * Einstellungen der Module. Beide sind ab Werk aus.
 * Hier stehen nur harmlose Werte, Schlüssel und Tokens kommen ausschließlich aus der Umgebung.
 */
export interface ModuleConfigs {
  "pr-server": PrServerConfig;
  "server-updater": ServerUpdaterConfig;
}

const DEFAULTS: ModuleConfigs = { "pr-server": DEFAULT_PR_CONFIG, "server-updater": DEFAULT_UPDATER_CONFIG };

export async function getModuleConfig<K extends keyof ModuleConfigs>(name: K): Promise<ModuleConfigs[K]> {
  const saved = (await readSetting(`module:${name}`)) as Partial<ModuleConfigs[K]> | null;
  return { ...DEFAULTS[name], ...saved };
}

export function saveModuleConfig<K extends keyof ModuleConfigs>(name: K, config: ModuleConfigs[K]): Promise<void> {
  return writeSetting(`module:${name}`, config);
}

export async function enabledModules(): Promise<string[]> {
  const names = Object.keys(DEFAULTS) as (keyof ModuleConfigs)[];
  const configs = await Promise.all(names.map((name) => getModuleConfig(name)));
  return names.filter((_, index) => configs[index].enabled);
}
