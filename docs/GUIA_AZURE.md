# Guía: activar Azure for Students y lo que usaremos

## Paso 1 — Activar la cuenta (hazlo hoy o mañana)
1. Entra a **azure.microsoft.com/free/students**.
2. Clic en **Start free / Comenzar gratis**.
3. Inicia sesión o crea una cuenta Microsoft. Puede ser tu correo personal.
4. Cuando pida verificar que eres estudiante, usa tu **correo de la UNAMAD**. Te llegará un código a ese correo.
5. Completa tus datos (país: Perú). **No te pedirá tarjeta.**
6. Al terminar entras a **portal.azure.com**. Arriba, en la búsqueda, escribe "Suscripciones" y verifica que aparezca **Azure for Students** con el crédito de $100.

Si te sale un error, por ejemplo "no pudimos verificar tu estado académico", mándame una captura. A veces el dominio de la universidad tarda en reconocerse y hay que verificar de otra forma.

## Paso 2 — Lo que crearemos en Azure (en la fase 10, no ahora)
| Recurso | Para qué |
|---|---|
| Grupo de recursos `rg-reservas-canchas` | Carpeta que agrupa todo. Al final se borra con un clic |
| Azure Database for PostgreSQL – Flexible Server | La base de datos |
| App Service (Linux, Node 22) | Donde corre la aplicación, con URL pública `https://<nombre>.azurewebsites.net` |

Configuraciones clave, que también se muestran en el video:
- PostgreSQL: en **Parámetros del servidor → azure.extensions**, agregar `BTREE_GIST`. Sin esto no funciona la protección contra la doble reserva.
- PostgreSQL: en **Redes**, permitir el acceso desde los servicios de Azure.
- App Service: en **Configuración → Variables de entorno**, agregar `DATABASE_URL`, `SESSION_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` y `NODE_ENV=production`.
- App Service: en **Configuración → General**, activar **Web sockets** y **Solo HTTPS**.
- App Service: en **Centro de implementación**, conectar GitHub (`joseantoniohg26/reservas-canchas`) para que cada push se despliegue solo.

## Paso 3 — Cuidar el crédito
- En **Administración de costos → Presupuestos**, crea una alerta en $20 para que te avise a tu correo.
- Elige los planes más pequeños que te proponga Claude Code.
- Después de que te pongan la nota, borra el grupo de recursos para que no se siga gastando el crédito.
