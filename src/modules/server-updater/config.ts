export interface ServerUpdaterConfig {
  enabled: boolean;
  /** Auch Alpha- und Beta-Builds von PaperMC berücksichtigen. */
  allowUnstable: boolean;
}

export const DEFAULT_UPDATER_CONFIG: ServerUpdaterConfig = { enabled: false, allowUnstable: false };
