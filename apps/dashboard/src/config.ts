const env = Bun.env;

export const config = {
  get port() {
    return Number(env.DASHBOARD_PORT ?? 3001);
  },
};
