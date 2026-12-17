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

**Antes de cada paso:** arriba a la derecha de la consola, la región debe decir **"Norte de Virginia" (us-east-1)**. Si creas algo en otra región, no lo verás después.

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

## Paso 7 — Preparar el servidor (en la fase de despliegue)

Se hace desde el navegador, sin instalar nada:
1. EC2 → selecciona `reservas-servidor` → **Conectar** → pestaña **EC2 Instance Connect** → **Conectar**.
2. Se abre una terminal. Ahí pegarás **un solo comando** que dejaré preparado en el repositorio: instala Node 22 y Caddy, descarga el código y crea el servicio.
3. Luego escribirás las variables de entorno (conexión a la base, secreto de sesión y datos del primer Dueño) en un archivo del servidor, nunca en GitHub.

## Paso 8 — Despliegue automático con GitHub Actions (en la fase de despliegue)

En GitHub → repositorio → **Settings → Secrets and variables → Actions** → **New repository secret**:

| Nombre | Valor |
|---|---|
| `EC2_HOST` | La Elastic IP |
| `EC2_SSH_KEY` | Todo el contenido del archivo `reservas-clave.pem` (ábrelo con el Bloc de notas y copia todo) |

Desde ahí, cada push a `main` corre las pruebas y, si pasan, actualiza el servidor solo.

---

## Al terminar el curso (después de la nota)

Para no gastar el crédito:
1. EC2 → Instancias → `reservas-servidor` → **Estado de la instancia → Terminar**.
2. EC2 → Direcciones IP elásticas → seleccionarla → **Acciones → Liberar**.
3. RDS → `reservas-bd` → **Acciones → Eliminar** (sin instantánea final).
4. Opcional: en DuckDNS, borrar el subdominio.
