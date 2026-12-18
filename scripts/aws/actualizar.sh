#!/usr/bin/env bash
# Actualiza la app a la última versión de "main" y la reinicia.
# Lo ejecuta GitHub Actions por SSH en cada push; también se puede correr a mano:
#   sudo bash /opt/reservas-canchas/scripts/aws/actualizar.sh
set -euo pipefail

# Todo va dentro de una función: bash la lee completa antes de empezar, así que
# no le afecta que "git reset" reemplace este mismo archivo a mitad de camino.
principal() {
  local APP="/opt/reservas-canchas"
  if [[ $EUID -ne 0 ]]; then
    echo "Ejecuta este script con sudo." >&2
    exit 1
  fi
  cd "$APP"
  sudo -u reservas git fetch --quiet origin main
  sudo -u reservas git reset --hard --quiet origin/main
  sudo -u reservas npm ci --omit=dev --no-audit --no-fund --loglevel=error
  systemctl restart reservas-canchas

  # Espera hasta 60 s a que /salud responda (las migraciones corren al arrancar).
  for _ in $(seq 1 30); do
    if curl -fsS http://localhost:3000/salud >/dev/null 2>&1; then
      echo "Despliegue correcto: $(sudo -u reservas git log --oneline -1)"
      exit 0
    fi
    sleep 2
  done
  echo "La aplicación no respondió en 60 s. Últimos registros:" >&2
  journalctl -u reservas-canchas -n 40 --no-pager >&2
  exit 1
}

principal "$@"
