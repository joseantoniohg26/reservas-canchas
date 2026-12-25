// Cuenta regresiva del plazo para pagar. La hora límite la pone el servidor (data-expira);
// aquí solo se muestra. Al llegar a cero, vuelve a pedir la reserva para ver el estado real.
for (const elemento of document.querySelectorAll('[data-expira]')) {
  const limite = new Date(elemento.dataset.expira).getTime();
  const salida = elemento.querySelector('.cuenta__tiempo');
  const actualizar = () => {
    const restante = Math.max(0, limite - Date.now());
    const minutos = Math.floor(restante / 60000);
    const segundos = Math.floor((restante % 60000) / 1000);
    salida.textContent = `${String(minutos).padStart(2, '0')}:${String(segundos).padStart(2, '0')}`;
    if (restante === 0) {
      clearInterval(temporizador);
      // No es un reload(): tras un número mal escrito (/pago), eso reenviaría el formulario.
      setTimeout(() => window.location.assign(window.location.pathname.replace(/\/pago$/, '')), 1500);
    }
  };
  const temporizador = setInterval(actualizar, 1000);
  actualizar();
}
