module.exports = {
  apps: [
    {
      name: 'isavecloud-api',
      cwd: './apps/api',
      script: 'src/index.js',
      interpreter: 'node',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      restart_delay: 2000,
      max_memory_restart: '512M',
      kill_timeout: 10000,
      env: {
        NODE_ENV: 'development',
        PORT: 4111,
      },
      env_production: {
        NODE_ENV: 'production',
        PORT: 4111,
      },
    },
    {
      // Device management (NestJS). The Admin Center's "Device Management" health and every /api/mdm/* call depend on it.
      // The launcher reads DATABASE_URL and JWT_SECRET from apps/api/.env and listens on 3690 (MDM_SERVICE_URL in apps/web/.env.local).
      name: 'isavecloud-mdm',
      cwd: './isavecloud-mdm',
      script: 'scripts/start-local.js',
      interpreter: 'node',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      restart_delay: 5000,
      max_memory_restart: '768M',
      kill_timeout: 10000,
      env: {
        NODE_ENV: 'development',
        PORT: 3690,
      },
    },
    {
      name: 'isavecloud-mfa-cleanup',
      cwd: './apps/api',
      script: 'src/jobs/mfa-challenge-cleanup.js',
      interpreter: 'node',
      instances: 1,
      exec_mode: 'fork',
      // This is a scheduled one-shot job, not a long-running server: PM2
      // starts it on the cron schedule below, lets it exit, and leaves it
      // stopped until the next trigger rather than restarting it in a loop.
      autorestart: false,
      cron_restart: '0 * * * *',
      env: {
        NODE_ENV: 'development',
      },
      env_production: {
        NODE_ENV: 'production',
      },
    },
  ],
};
