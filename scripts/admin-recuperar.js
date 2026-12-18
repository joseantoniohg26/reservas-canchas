// Comando de emergencia: el único Dueño olvidó su contraseña (sección 3).
// Se ejecuta en el servidor (EC2 Instance Connect), nunca desde la web:
//
//   sudo reservas admin:recuperar -- --email=dueno@ejemplo.com
//
// Genera una contraseña temporal, la muestra UNA sola vez en la consola, obliga a cambiarla
// al ingresar, desbloquea la cuenta y deja el evento en la bitácora.
import { pool, enTransaccion } from '../src/db/pool.js';
import { correo as correoEsquema } from '../src/validators/usuarios.js';
import { cifrarPassword, generarPasswordTemporal } from '../src/services/contrasenas.js';
import { registrarEnBitacora } from '../src/services/bitacora.js';

async function principal() {
  const argumento = process.argv.slice(2).find((a) => a.startsWith('--email='));
  const validado = correoEsquema.safeParse(argumento?.slice('--email='.length));
  if (!validado.success) {
    console.error('Uso: npm run admin:recuperar -- --email=correo@ejemplo.com');
    return 1;
  }
  const correo = validado.data;

  const temporal = generarPasswordTemporal();
  const hash = await cifrarPassword(temporal);
  const usuario = await enTransaccion(async (cliente) => {
    const { rows } = await cliente.query(
      `UPDATE usuarios SET password_hash = $2, debe_cambiar_password = true, intentos_fallidos = 0, bloqueado_hasta = NULL
       WHERE correo = $1 AND rol = 'DUENO' AND estado = 'ACTIVO'
       RETURNING id, nombres, apellidos`,
      [correo, hash],
    );
    if (!rows[0]) return null;
    await registrarEnBitacora({
      usuarioId: null, accion: 'RECUPERACION_EMERGENCIA', entidad: 'usuarios', entidadId: rows[0].id,
      detalle: { correo, origen: 'consola del servidor' },
    }, cliente);
    return rows[0];
  });

  if (!usuario) {
    console.error(`No hay un Dueño activo con el correo ${correo}. No se cambió nada.`);
    return 1;
  }
  console.log(`Contraseña temporal para ${usuario.nombres} ${usuario.apellidos} (${correo}):`);
  console.log('');
  console.log(`    ${temporal}`);
  console.log('');
  console.log('Se muestra solo esta vez. Al ingresar, el sistema pedirá crear una nueva.');
  return 0;
}

const codigo = await principal().finally(() => pool.end());
process.exit(codigo);
