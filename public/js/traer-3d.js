// La cancha en 3D se trae al final, cuando la página ya se puede usar. Con ahorro de datos queda la imagen fija.
(() => {
  const lienzo = document.getElementById('cancha-3d');
  if (!lienzo || !document.getElementById('grilla') || navigator.connection?.saveData) return;
  const libre = window.requestIdleCallback ?? ((f) => setTimeout(f, 200)); // Safari no lo tiene
  const traer = () => libre(() => { import(lienzo.dataset.modulo).catch(() => {}); }, { timeout: 1500 });
  if (document.readyState === 'complete') traer();
  else window.addEventListener('load', traer);
})();
