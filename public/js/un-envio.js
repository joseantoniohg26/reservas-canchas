// Evita el doble envío: al enviar un formulario marcado con data-un-envio,
// su botón se desactiva. (Aunque esto fallara, el servidor igual usa la clave de idempotencia.)
document.addEventListener('submit', (evento) => {
  const formulario = evento.target;
  if (!formulario.matches('[data-un-envio]')) return;
  if (formulario.dataset.enviado) {
    evento.preventDefault();
    return;
  }
  formulario.dataset.enviado = 'si';
  for (const boton of formulario.querySelectorAll('button[type="submit"]')) {
    boton.disabled = true;
    boton.textContent = boton.dataset.enviando ?? 'Enviando…';
  }
});
