// Proceso en segundo plano: cada 60 s expira las reservas no pagadas y avisa en tiempo real.
import { enTransaccion } from '../db/pool.js';
import { expirarVencidas } from '../services/expiracion.js';
import { avisarCambioHorario, eventos } from '../services/eventos.js';

export const INTERVALO_MS = 60_000;

/** Una pasada: expira, aplica antiabuso y, después del COMMIT, avisa qué horarios se liberaron. */
export async function ejecutarExpiracion() {
  const { expiradas, bloqueados } = await enTransaccion(expirarVencidas);
  for (const r of expiradas) {
    avisarCambioHorario({ canchaId: r.cancha_id, inicio: r.inicio, fin: r.fin, motivo: 'reserva-expirada' });
    eventos.emit('reserva:actualizada', { reservaId: r.id, clienteId: r.cliente_id, estado: 'EXPIRADA' });
  }
  if (expiradas.length) {
    console.log(`Expiración: ${expiradas.length} reserva(s) expirada(s), ${bloqueados.length} cliente(s) bloqueado(s).`);
  }
  return { expiradas, bloqueados };
}

/** Arranca el proceso. Devuelve una función para detenerlo (al apagar el servidor). */
export function iniciarJobExpiracion(intervaloMs = INTERVALO_MS) {
  let ocupado = false;
  const temporizador = setInterval(async () => {
    if (ocupado) return; // si una pasada tarda más de lo normal, no se encima con la siguiente
    ocupado = true;
    try {
      await ejecutarExpiracion();
    } catch (error) {
      // Un fallo (por ejemplo, la base reiniciándose) no tumba el servidor: se reintenta en la próxima pasada.
      console.error('Error en el proceso de expiración:', error.message);
    } finally {
      ocupado = false;
    }
  }, intervaloMs);
  temporizador.unref();
  return () => clearInterval(temporizador);
}
