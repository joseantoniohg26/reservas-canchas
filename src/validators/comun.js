// Utilidad para validar con zod y devolver errores por campo, listos para la vista.

/**
 * Valida `datos` con `esquema`.
 * Devuelve { datos } si todo está bien, o { errores: { campo: 'mensaje' } } si no.
 */
export function validar(esquema, datos) {
  const resultado = esquema.safeParse(datos ?? {});
  if (resultado.success) {
    return { datos: resultado.data, errores: null };
  }
  const errores = {};
  for (const problema of resultado.error.issues) {
    const campo = problema.path[0] ?? 'general';
    // Se muestra solo el primer error de cada campo.
    if (!errores[campo]) {
      errores[campo] = problema.message;
    }
  }
  return { datos: null, errores };
}
