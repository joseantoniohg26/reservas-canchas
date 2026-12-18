#!/usr/bin/env bash
# Prepara un servidor Ubuntu 24.04 (Amazon EC2) para la aplicación. Se ejecuta UNA vez:
#
#   curl -fsSL https://raw.githubusercontent.com/joseantoniohg26/reservas-canchas/main/scripts/aws/preparar-servidor.sh | sudo bash -s -- TU-DOMINIO.duckdns.org
#
# Deja instalado: Node.js 22, Caddy (HTTPS automático), el código en /opt/reservas-canchas,
# el servicio systemd "reservas-canchas" y el comando "reservas" para tareas como seed:admin.
# Se puede volver a ejecutar sin romper nada (no pisa el archivo de variables ya completado).
set -euo pipefail

DOMINIO="${1:-}"
REPO="https://github.com/joseantoniohg26/reservas-canchas.git"
APP="/opt/reservas-canchas"
CONF="/etc/reservas-canchas"
USUARIO="reservas"

paso() { printf '\n==> %s\n' "$*"; }

if [[ $EUID -ne 0 ]]; then
  echo "Ejecuta este script con sudo." >&2
  exit 1
fi
if [[ ! $DOMINIO =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]]; then
  echo "Indica el dominio. Ejemplo: sudo bash preparar-servidor.sh canchas-unamad.duckdns.org" >&2
  exit 1
fi

paso "1/8 Memoria de intercambio de 1 GB (la t3.micro solo tiene 1 GB de RAM)"
if ! grep -q '/swapfile' < <(swapon --show); then
  fallocate -l 1G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

paso "2/8 Paquetes base y Caddy"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y -q
apt-get install -y -q ca-certificates curl git openssl caddy

paso "3/8 Node.js 22"
if [[ $(node --version 2>/dev/null || true) != v22.* ]]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y -q nodejs
fi
node --version

paso "4/8 Usuario del sistema \"$USUARIO\" (la app no corre como root)"
if ! id -u "$USUARIO" >/dev/null 2>&1; then
  useradd --system --create-home --home-dir /var/lib/$USUARIO --shell /usr/sbin/nologin "$USUARIO"
fi

paso "5/8 Código de la aplicación en $APP"
if [[ ! -d $APP/.git ]]; then
  git clone --quiet "$REPO" "$APP"
fi
chown -R "$USUARIO:$USUARIO" "$APP"
sudo -u "$USUARIO" bash -c "cd '$APP' && git pull --quiet --ff-only && npm ci --omit=dev --no-audit --no-fund"

paso "6/8 Certificado de Amazon RDS y archivo de variables de entorno"
mkdir -p "$CONF"
curl -fsSL https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem -o "$CONF/rds-ca.pem"
chmod 644 "$CONF/rds-ca.pem"
if [[ ! -f $CONF/entorno ]]; then
  cat > "$CONF/entorno" <<EOF
# Variables de la aplicación. Este archivo NUNCA se sube a GitHub.
NODE_ENV=production
PORT=3000

# Completar con los datos de RDS (contraseña solo con letras y números):
# postgres://reservas_admin:CONTRASEÑA@PUNTO-DE-ENLACE:5432/reservas
DATABASE_URL=
DATABASE_CA_FILE=$CONF/rds-ca.pem

# Generado al azar para este servidor
SESSION_SECRET=$(openssl rand -hex 32)

# Primer Dueño (para "sudo reservas seed:admin")
ADMIN_EMAIL=
ADMIN_PASSWORD=
EOF
fi
chown "root:$USUARIO" "$CONF/entorno"
chmod 640 "$CONF/entorno"

paso "7/8 Servicio systemd \"reservas-canchas\" y comando \"reservas\""
NODE_BIN="$(command -v node)"
cat > /etc/systemd/system/reservas-canchas.service <<EOF
[Unit]
Description=Reservas de canchas (Node.js)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$USUARIO
Group=$USUARIO
WorkingDirectory=$APP
EnvironmentFile=$CONF/entorno
# Antes de arrancar aplica las migraciones pendientes de la base de datos.
ExecStartPre=$NODE_BIN src/db/migrar.js
ExecStart=$NODE_BIN src/server.js
Restart=always
RestartSec=5
# La app solo necesita leer su carpeta: el resto del sistema queda protegido.
NoNewPrivileges=true
ProtectSystem=full
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable reservas-canchas >/dev/null

# "sudo reservas seed:admin" ejecuta un script de package.json con las variables de entorno.
cat > /usr/local/bin/reservas <<EOF
#!/usr/bin/env bash
# Uso: sudo reservas seed:admin   |   sudo reservas admin:recuperar -- --email=correo@ejemplo.com
set -euo pipefail
[[ \$EUID -eq 0 ]] || exec sudo "\$0" "\$@"
exec sudo -u $USUARIO bash -c 'export PATH=$(dirname "$NODE_BIN"):\$PATH; set -a; . $CONF/entorno; set +a; cd $APP; exec npm run --silent "\$@"' reservas "\$@"
EOF
chmod 755 /usr/local/bin/reservas

paso "8/8 Caddy: HTTPS para $DOMINIO"
cat > /etc/caddy/Caddyfile <<EOF
# Caddy obtiene y renueva solo el certificado HTTPS, redirige HTTP a HTTPS
# y reenvía todo (incluido WebSocket) a la app en el puerto 3000.
$DOMINIO {
	encode gzip
	reverse_proxy localhost:3000
}
EOF
systemctl enable caddy >/dev/null
systemctl reload caddy 2>/dev/null || systemctl restart caddy

cat <<EOF

==================================================================
Servidor preparado. Faltan 3 pasos:

1. Completa DATABASE_URL, ADMIN_EMAIL y ADMIN_PASSWORD:
     sudo nano $CONF/entorno
   (Guardar: Ctrl+O, Enter. Salir: Ctrl+X)

2. Arranca la aplicación y revisa que esté "active (running)":
     sudo systemctl restart reservas-canchas
     sudo systemctl status reservas-canchas --no-pager

3. Crea el primer Dueño:
     sudo reservas seed:admin

Luego abre https://$DOMINIO/salud
==================================================================
EOF
