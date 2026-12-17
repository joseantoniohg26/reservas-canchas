-- 002: valores iniciales editables desde el panel del Dueño.
-- El Dueño se crea aparte con `npm run seed:admin` (Fase 2).

INSERT INTO configuracion (
  id, nombre_complejo, direccion, telefono,
  exige_adelanto, porcentaje_adelanto, yape_numero, yape_titular,
  minutos_pago, horas_devolucion, horas_cancelacion, dias_ventana, hora_nocturna
) VALUES (
  1, 'Complejo Deportivo', 'Dirección por configurar', '900000000',
  true, 50, '900000000', 'Titular Por Configurar',
  20, 24, 3, 14, 18
)
ON CONFLICT (id) DO NOTHING;

-- 1 = lunes … 7 = domingo. Todos los días de 08:00 a 23:00.
INSERT INTO horarios_atencion (dia_semana, abierto, apertura, cierre)
SELECT dia, true, 8, 23
FROM generate_series(1, 7) AS dia
ON CONFLICT (dia_semana) DO NOTHING;
