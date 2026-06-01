export type AppEnv = {
  apiPort: number;
  webPort: number;
};

export function loadEnv(): AppEnv {
  const apiPort = Number(process.env.PORT || 3800);
  const webPort = Number(process.env.WEB_PORT || 3802);

  return {
    apiPort,
    webPort,
  };
}
