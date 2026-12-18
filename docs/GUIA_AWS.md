# Guía: desplegar en AWS paso a paso

La cuenta ya está creada en el **plan gratuito** (US$ 100 de crédito, vence el 17/06/2027). Mientras no hagas clic en **"Actualizar"** en Facturación, AWS **no puede cobrarte nada**.

Lo que vamos a armar:

| Recurso | Para qué |
|---|---|
| **EC2** `reservas-servidor` (t3.micro, Ubuntu 24.04) | El servidor donde corre la aplicación |
| **Elastic IP** | Una IP pública fija para el servidor |
| **RDS for PostgreSQL** `reservas-bd` (db.t4g.micro) | La base de datos, en red privada |
| **DuckDNS** `<nombre>.duckdns.org` | Dominio gratuito para tener una URL bonita con HTTPS |
| **Caddy** (dentro del EC2) | Obtiene el certificado HTTPS solo y reenvía el tráfico (incluido WebSocket) a Node |
| **GitHub Actions** | Cada push a `main` corre las pruebas y despliega al EC2 |

**Región:** usamos **EE. UU. Este (Ohio) `us-east-2`**, la que la consola abre por defecto en esta cuenta (mismos precios que Norte de Virginia). Todos los recursos (EC2, Elastic IP y RDS) deben quedar en **la misma región**; en EC2 y RDS se ve en el texto "en la región Estados Unidos (Ohio)".

---

## Paso 1 — Proteger la cuenta (hazlo hoy, 10 min)

**Verificación en dos pasos (MFA)**
1. Arriba a la derecha, clic en el nombre de tu cuenta → **Credenciales de seguridad**.
2. **Autenticación multifactor (MFA)** → **Asignar dispositivo MFA**.
3. Nombre: `celular`. Tipo: **Aplicación de autenticación**.
4. Escanea el QR con Google Authenticator o Microsoft Authenticator y escribe dos códigos seguidos.

**Presupuesto de gasto cero (alerta)**
1. Busca **"Presupuestos"** (Budgets) en la barra de arriba.
2. **Crear un presupuesto** → **Usar una plantilla** → **Presupuesto de gasto cero**.
3. Escribe tu correo y crea. Te avisa si alguna vez aparece un gasto fuera del crédito.

---

## Paso 2 — Par de claves para entrar al servidor (2 min)

1. Busca **EC2** → menú izquierdo **Red y seguridad → Pares de claves** → **Crear par de claves**.
2. Nombre: `reservas-clave` · Tipo: **ED25519** · Formato: **.pem** → **Crear**.
3. Se descarga `reservas-clave.pem`. **Guárdalo bien y nunca lo subas a GitHub**: es la llave del servidor. Lo usaremos en el Paso 8.

---

## Paso 3 — Crear el servidor EC2 (5 min)

EC2 → **Lanzar instancia**:

| Campo | Valor |
|---|---|
| Nombre | `reservas-servidor` |
| Imagen (AMI) | **Ubuntu Server 24.04 LTS**, arquitectura 64 bits (x86) |
| Tipo de instancia | **t3.micro** |
| Par de claves | `reservas-clave` |
| Configuración de red → Editar | Crear grupo de seguridad `reservas-web-sg` |
| Reglas de entrada | **SSH (22)** desde *Cualquier lugar* · **HTTP (80)** desde *Cualquier lugar* · **HTTPS (443)** desde *Cualquier lugar* |
| Almacenamiento | **20 GiB gp3** |

Luego **Lanzar instancia**.

> SSH queda abierto porque GitHub Actions entra desde IPs que cambian. Está protegido por la llave `.pem`: sin ella nadie puede entrar (Ubuntu en AWS no acepta contraseñas).

---

## Paso 4 — IP fija (Elastic IP) (2 min)

1. EC2 → **Red y seguridad → Direcciones IP elásticas** → **Asignar dirección IP elástica** → **Asignar**.
2. Selecciónala → **Acciones → Asociar dirección IP elástica** → Instancia: `reservas-servidor` → **Asociar**.
3. **Anota esa IP** (por ejemplo `54.x.x.x`).

---

## Paso 5 — Base de datos RDS for PostgreSQL (5 min + ~10 min de espera)

Busca **RDS** → **Crear base de datos**:

| Campo | Valor |
|---|---|
| Método | **Creación estándar** |
| Motor | **PostgreSQL**, versión **16.x** |
| Plantilla | **Plan gratuito** (Free tier) |
| Identificador | `reservas-bd` |
| Usuario maestro | `reservas_admin` |
| Contraseña | **Autoadministrada**. Usa **solo letras y números**, 20 caracteres o más (los símbolos complican la URL de conexión). **Anótala** |
| Clase | **db.t4g.micro** |
| Almacenamiento | **20 GiB gp3** · desmarcar **escalado automático** |
| Conectividad | **Conectarse a un recurso informático EC2** → elegir `reservas-servidor` |
| Acceso público | **No** |
| Configuración adicional → Nombre de base de datos inicial | `reservas` |
| Copias de seguridad | 1 día |

**Crear base de datos** y espera a que el estado diga **Disponible** (unos 10 minutos).

Al elegir "Conectarse a un recurso informático EC2", AWS crea solo los grupos de seguridad para que **únicamente el servidor** pueda hablar con la base. Desde Internet nadie puede conectarse a ella.

Cuando esté disponible, entra a `reservas-bd` → pestaña **Conectividad y seguridad** → **anota el Punto de enlace** (algo como `reservas-bd.xxxx.us-east-1.rds.amazonaws.com`).

---

## Paso 6 — Dominio gratuito en DuckDNS (3 min)

1. Entra a **duckdns.org** e inicia sesión con tu cuenta de **GitHub**.
2. En **sub domain** escribe un nombre, por ejemplo `canchas-unamad`, y clic en **add domain**.
3. En **current ip** pon la **Elastic IP** del Paso 4 y clic en **update ip**.
4. Tu URL será `https://canchas-unamad.duckdns.org` (con el nombre que elegiste).

---

## Paso 7 — Preparar el servidor (15 min)

Todo desde el navegador, sin instalar nada:

1. EC2 → **Instancias** → marca `reservas-servidor` → botón **Conectar** → pestaña **EC2 Instance Connect** → **Conectar**. Se abre una terminal negra.
2. Pega este comando **cambiando el dominio por el tuyo** del Paso 6 y presiona Enter (tarda unos 3 minutos):
   ```bash
   curl -fsSL https://raw.githubusercontent.com/joseantoniohg26/reservas-canchas/main/scripts/aws/preparar-servidor.sh | sudo bash -s -- canchas-unamad.duckdns.org
   ```
   Instala Node.js 22 y Caddy, descarga el código, crea el servicio y deja listo un archivo de variables. Al final muestra "Servidor preparado".
3. Abre el archivo de variables:
   ```bash
   sudo nano /etc/reservas-canchas/entorno
   ```
   Completa tres líneas (muévete con las flechas del teclado):
   ```
   DATABASE_URL=postgres://reservas_admin:TU_CONTRASEÑA_RDS@TU_PUNTO_DE_ENLACE:5432/reservas
   ADMIN_EMAIL=tu-correo@gmail.com
   ADMIN_PASSWORD=UnaClaveInicial2026
   ```
   - `TU_CONTRASEÑA_RDS` y `TU_PUNTO_DE_ENLACE` son los que anotaste en el Paso 5.
   - `ADMIN_PASSWORD` es temporal: el sistema te pedirá cambiarla al primer ingreso.
   - **No** toques `SESSION_SECRET`: ya se generó al azar.
   - Guarda con **Ctrl + O** y Enter; sal con **Ctrl + X**.
4. Arranca la aplicación y revisa que diga **active (running)** en verde:
   ```bash
   sudo systemctl restart reservas-canchas
   sudo systemctl status reservas-canchas --no-pager
   ```
5. Crea el primer Dueño:
   ```bash
   sudo reservas seed:admin
   ```
6. Abre en el navegador `https://TU-DOMINIO.duckdns.org/salud`. Debe responder `{"ok":true,"bd":"conectada",...}`. Luego entra a `https://TU-DOMINIO.duckdns.org` desde tu celular **con datos móviles**.

Si algo falla, mira los registros con `sudo journalctl -u reservas-canchas -n 50 --no-pager` y mándame una captura.

| Comando útil (en el servidor) | Qué hace |
|---|---|
| `sudo systemctl status reservas-canchas --no-pager` | ¿Está corriendo la app? |
| `sudo journalctl -u reservas-canchas -f` | Ver los registros en vivo (salir con Ctrl + C) |
| `sudo systemctl restart reservas-canchas` | Reiniciar la app |
| `sudo systemctl status caddy --no-pager` | ¿Está corriendo Caddy (HTTPS)? |
| `sudo reservas seed:admin` | Crear el primer Dueño |
| `sudo reservas admin:recuperar -- --email=correo@ejemplo.com` | Emergencia: el único Dueño olvidó su contraseña. Muestra una temporal una sola vez |

## Paso 8 — Despliegue automático con GitHub Actions (5 min)

1. En GitHub abre el repositorio → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**. Crea dos secretos:

   | Name | Secret |
   |---|---|
   | `EC2_HOST` | La Elastic IP del Paso 4 (solo los números, por ejemplo `54.12.34.56`) |
   | `EC2_SSH_KEY` | Todo el contenido del archivo `reservas-clave.pem` del Paso 2. Ábrelo con el Bloc de notas y copia **todo**, incluidas las líneas `-----BEGIN…` y `-----END…` |

2. Pruébalo: pestaña **Actions** → **Pruebas y despliegue** → **Run workflow**. En unos 2 minutos deben quedar en verde los dos pasos: **pruebas** y **desplegar**.

Desde ahí, cada vez que se sube código a `main`, GitHub corre las 100+ pruebas con un PostgreSQL real y, **solo si todas pasan**, actualiza el servidor solo. Si una prueba falla, el servidor no se toca.

---

## Al terminar el curso (después de la nota)

Para no gastar el crédito:
1. EC2 → Instancias → `reservas-servidor` → **Estado de la instancia → Terminar**.
2. EC2 → Direcciones IP elásticas → seleccionarla → **Acciones → Liberar**.
3. RDS → `reservas-bd` → **Acciones → Eliminar** (sin instantánea final).
4. Opcional: en DuckDNS, borrar el subdominio.
