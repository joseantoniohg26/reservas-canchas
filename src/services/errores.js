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
