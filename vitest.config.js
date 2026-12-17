import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

export default defineConfig({
  test: {
    // Las pruebas usan SIEMPRE la base de pruebas, nunca la de desarrollo.
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: process.env.DATABASE_URL_TEST ?? '',
    },
    // Todos los archivos comparten la misma base: se ejecutan uno tras otro.
    fileParallelism: false,
    // bcrypt con costo 12 es lento a propósito: algunas pruebas hacen varios intentos de login.
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
