// Lee y valida las variables de entorno una sola vez, al arrancar.
// Si falta algo obligatorio, la aplicación se detiene con un mensaje claro
// en vez de fallar más tarde con un error difícil de entender.
import { existsSync } from 'node:fs';
import { z } from 'zod';

// En desarrollo las variables vienen del archivo .env; en el servidor de AWS,
// del archivo de entorno del servicio systemd (allí no existe .env).
if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

const esquema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL es obligatoria'),
  // Solo para las pruebas automáticas: una base distinta para no borrar datos reales.
  DATABASE_URL_TEST: z.string().optional(),
  // Certificado de la autoridad de Amazon RDS, para verificar que hablamos con la base real.
  DATABASE_CA_FILE: z.string().optional(),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET debe tener al menos 32 caracteres'),
});

const resultado = esquema.safeParse(process.env);

if (!resultado.success) {
  console.error('Configuración inválida en las variables de entorno:');
  for (const problema of resultado.error.issues) {
    console.error(`  - ${problema.path.join('.')}: ${problema.message}`);
  }
  process.exit(1);
}

export const env = resultado.data;
export const esProduccion = env.NODE_ENV === 'production';
