// Errores de reglas de negocio: las rutas los muestran como mensajes, no como "error 500".

/** Un dato no cumple una regla; `campo` indica dónde mostrar el mensaje. */
export class ErrorValidacion extends Error {
  constructor(campo, mensaje) {
    super(mensaje);
    this.campo = campo;
  }
}

/** La operación chocaría con reservas existentes; `reservas` es la lista de afectadas. */
export class ErrorConflicto extends Error {
  constructor(mensaje, reservas) {
    super(mensaje);
    this.reservas = reservas;
  }
}

/**
 * Una reserva no se puede hacer o cambiar. `estado` es el código HTTP que se responde
 * (409 = choca con otra reserva, 422 = no cumple una regla).
 */
export class ErrorReserva extends Error {
  constructor(mensaje, estado = 422) {
    super(mensaje);
    this.estado = estado;
  }
}

/** El precio cambió desde que el cliente vio el resumen: hay que mostrarle el nuevo y reconfirmar. */
export class ErrorPrecioCambiado extends ErrorReserva {
  constructor(precioNuevo) {
    super('El precio cambió desde que viste el resumen. Revisa el nuevo total y confirma de nuevo.', 409);
    this.precioNuevo = precioNuevo;
  }
}
