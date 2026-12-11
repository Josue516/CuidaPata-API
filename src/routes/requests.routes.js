import { Router } from 'express';
import { pool } from '../config/db.js';
import { authRequired } from '../middleware/auth.js';

const router = Router();
router.use(authRequired);

// GET /api/requests
router.get('/', async (req, res) => {
  const modo = String(req.query.verComo || '').trim().toLowerCase();
  const esAdminViendoTodas = req.user.rol === 'admin' && modo === 'todas';

  let whereClause = '';
  let params = [];

  if (!esAdminViendoTodas) {
    let columna = req.user.rol === 'dueno' ? 's.dueno_id' : 's.cuidador_id';
    if (req.user.rol === 'admin') {
      columna = modo === 'cuidador' ? 's.cuidador_id' : 's.dueno_id';
    }
    whereClause = `WHERE ${columna} = ?`;
    params = [req.user.id];
  }

  try {
    const [rows] = await pool.query(
      `SELECT
        s.id,
        s.dueno_id AS duenoId,
        du.nombre_completo AS nombreDueno,
        s.cuidador_id AS cuidadorId,
        cu.nombre_completo AS nombreCuidador,
        s.mascota_id AS mascotaId,
        m.nombre AS nombreMascota,
        m.especie AS especieMascota,
        s.tipo_servicio AS tipoServicio,
        s.estado,
        DATE_FORMAT(s.fecha_programada, '%d/%m/%Y %H:%i') AS fechaProgramada,
        DATE_FORMAT(s.fecha_programada, '%Y-%m-%dT%H:%i:%sZ') AS fechaProgramadaISO,
        s.horas,
        CAST(s.tarifa_hora AS DOUBLE) AS tarifaHora,
        CAST(s.subtotal AS DOUBLE) AS subtotal,
        CAST(s.comision_plataforma AS DOUBLE) AS comisionPlataforma,
        CAST(s.ganancia_cuidador AS DOUBLE) AS gananciaCuidador,
        IF(s.esta_pagado = 1, TRUE, FALSE) AS estaPagado,
        s.estado_pago AS estadoPago,
        s.notas,
        (
          SELECT a.mensaje FROM actualizaciones a
          WHERE a.solicitud_id = s.id
          ORDER BY a.id DESC LIMIT 1
        ) AS ultimaActualizacionTexto
      FROM solicitudes s
      JOIN usuarios du ON du.id = s.dueno_id
      JOIN usuarios cu ON cu.id = s.cuidador_id
      JOIN mascotas m ON m.id = s.mascota_id
      ${whereClause}
      ORDER BY s.id DESC`,
      params
    );

    res.json(rows.map(r => ({ ...r, estaPagado: Boolean(r.estaPagado) })));
  } catch (err) {
    console.error('Error GET /api/requests:', err);
    res.status(500).json({ error: 'Error al obtener solicitudes' });
  }
});


// POST /api/requests (Crea la solicitud con pago retenido en custodia)
router.post('/', async (req, res) => {
  if (!['dueno', 'admin'].includes(req.user.rol)) {
    return res.status(403).json({ error: 'Solo los dueños pueden crear solicitudes' });
  }

  const { cuidadorId, mascotaId, tipoServicio, fechaProgramada, horas, notas } = req.body;
  const horasNum = Number(horas);
  if (!cuidadorId || !mascotaId || !['paseo', 'cuidado_domicilio', 'guarderia'].includes(tipoServicio) || horasNum < 1 || horasNum > 24) {
    return res.status(400).json({ error: 'Datos de solicitud inválidos' });
  }

  try {
    const [cuidadorRes] = await pool.query(
      'SELECT tarifa_hora FROM perfiles_cuidador WHERE usuario_id = ? AND esta_disponible = TRUE',
      [cuidadorId]
    );
    if (cuidadorRes.length === 0) {
      return res.status(404).json({ error: 'Cuidador no disponible' });
    }

    const tarifaHora = Number(cuidadorRes[0].tarifa_hora);
    const subtotal = Number((tarifaHora * horasNum).toFixed(2));
    const comisionPlataforma = Number((subtotal * 0.15).toFixed(2));
    const gananciaCuidador = Number((subtotal - comisionPlataforma).toFixed(2));

    const fechaObj = new Date(fechaProgramada);
    if (isNaN(fechaObj.getTime())) {
      return res.status(400).json({ error: 'Formato de fecha inválido' });
    }
    const fechaMysql = fechaObj.toISOString().slice(0, 19).replace('T', ' ');

    const [insertRes] = await pool.query(
      `INSERT INTO solicitudes (
        dueno_id, cuidador_id, mascota_id, tipo_servicio, fecha_programada,
        horas, tarifa_hora, subtotal, comision_plataforma, ganancia_cuidador,
        esta_pagado, estado_pago, notas
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE, 'retenido', ?)`,
      [req.user.id, cuidadorId, mascotaId, tipoServicio, fechaMysql, horasNum, tarifaHora, subtotal, comisionPlataforma, gananciaCuidador, notas || '']
    );

    res.status(201).json({
      id: insertRes.insertId,
      estado: 'pendiente',
      estaPagado: true,
      estadoPago: 'retenido',
      tarifaHora,
      horas: horasNum,
      subtotal,
      comisionPlataforma,
      gananciaCuidador
    });
  } catch (err) {
    if (err.code === 'ER_NO_REFERENCED_ROW_2') {
      return res.status(400).json({ error: 'La mascota no existe o no pertenece al dueño autenticado' });
    }
    console.error('Error POST /api/requests:', err);
    res.status(500).json({ error: 'Error al crear solicitud' });
  }
});

// PATCH /api/requests/:id/status (Gestiona transición y libera/reembolsa el pago retenido)
router.patch('/:id/status', async (req, res) => {
  const { estado } = req.body;
  try {
    const [currentRes] = await pool.query('SELECT * FROM solicitudes WHERE id = ?', [req.params.id]);
    const actual = currentRes[0];
    if (!actual) return res.status(404).json({ error: 'Solicitud no encontrada' });

    const esDueno = actual.dueno_id === req.user.id;
    const esCuidador = actual.cuidador_id === req.user.id;
    const esAdmin = req.user.rol === 'admin';

    let permitido = false;
    if (esCuidador && actual.estado === 'pendiente' && ['aceptado', 'rechazado'].includes(estado)) permitido = true;
    if (esCuidador && actual.estado === 'aceptado' && estado === 'en_curso') permitido = true;
    if (esCuidador && actual.estado === 'en_curso' && estado === 'completado') permitido = true;
    if ((esDueno || esAdmin) && ['pendiente', 'aceptado'].includes(actual.estado) && estado === 'cancelado') permitido = true;


    if (!permitido) {
      return res.status(400).json({ error: `Transición no permitida de ${actual.estado} a ${estado}` });
    }

    // Calcular nuevo estado financiero según el resultado del servicio
    let nuevoEstadoPago = actual.estado_pago || 'retenido';
    let nuevoEstaPagado = Boolean(actual.esta_pagado);

    if (estado === 'rechazado' || estado === 'cancelado') {
      nuevoEstadoPago = 'reembolsado';
      nuevoEstaPagado = false;
    } else if (estado === 'completado') {
      nuevoEstadoPago = 'liberado';
      nuevoEstaPagado = true;
    }

    await pool.query(
      'UPDATE solicitudes SET estado = ?, estado_pago = ?, esta_pagado = ? WHERE id = ?',
      [estado, nuevoEstadoPago, nuevoEstaPagado, req.params.id]
    );

    res.json({
      id: Number(req.params.id),
      estado,
      estaPagado: nuevoEstaPagado,
      estadoPago: nuevoEstadoPago
    });
  } catch (err) {
    console.error('Error PATCH /api/requests/:id/status:', err);
    res.status(500).json({ error: 'Error al actualizar estado' });
  }
});

// GET /api/requests/:id/updates
router.get('/:id/updates', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, solicitud_id AS solicitudId, mensaje, fecha_creacion AS fechaCreacion
       FROM actualizaciones WHERE solicitud_id = ? ORDER BY id ASC`,
      [req.params.id]
    );
    res.json(rows);
  } catch {
    res.status(500).json({ error: 'Error al listar actualizaciones' });
  }
});

// POST /api/requests/:id/updates (SOLO TEXTO)
router.post('/:id/updates', async (req, res) => {
  const { mensaje } = req.body;
  if (!mensaje || !mensaje.trim()) {
    return res.status(400).json({ error: 'El mensaje de texto es obligatorio' });
  }

  try {
    const [reqCheck] = await pool.query(
      'SELECT cuidador_id, estado FROM solicitudes WHERE id = ?',
      [req.params.id]
    );
    if (reqCheck.length === 0) return res.status(404).json({ error: 'Solicitud no encontrada' });
    if (reqCheck[0].cuidador_id !== req.user.id || reqCheck[0].estado !== 'en_curso') {
      return res.status(403).json({ error: 'Solo el cuidador asignado puede enviar texto durante un servicio en curso' });
    }

    const [insertRes] = await pool.query(
      'INSERT INTO actualizaciones (solicitud_id, mensaje) VALUES (?, ?)',
      [req.params.id, mensaje.trim()]
    );

    const [inserted] = await pool.query(
      'SELECT id, solicitud_id AS solicitudId, mensaje, fecha_creacion AS fechaCreacion FROM actualizaciones WHERE id = ?',
      [insertRes.insertId]
    );
    res.status(201).json(inserted[0]);
  } catch {
    res.status(500).json({ error: 'Error al registrar actualización' });
  }
});

// POST /api/requests/:id/pay (Respaldo compatible con el nuevo flujo de pago retenido)
router.post('/:id/pay', async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT id, esta_pagado AS estaPagado, estado_pago AS estadoPago FROM solicitudes WHERE id = ? AND dueno_id = ?',
      [req.params.id, req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Solicitud no encontrada' });
    }
    res.json({
      id: Number(req.params.id),
      estaPagado: Boolean(rows[0].estaPagado),
      estadoPago: rows[0].estadoPago
    });
  } catch {
    res.status(500).json({ error: 'Error al consultar estado de pago' });
  }
});

// POST /api/requests/:id/rate
router.post('/:id/rate', async (req, res) => {
  const estrellas = Number(req.body.estrellas);
  const comentario = req.body.comentario || '';
  if (estrellas < 1 || estrellas > 5) {
    return res.status(400).json({ error: 'La calificación debe estar entre 1 y 5 estrellas' });
  }

  try {
    const [reqRows] = await pool.query('SELECT * FROM solicitudes WHERE id = ?', [req.params.id]);
    const item = reqRows[0];
    if (!item || item.estado !== 'completado') {
      return res.status(400).json({ error: 'Solo se califican servicios completados' });
    }

    let calificadoId = null;
    if (item.dueno_id === req.user.id) calificadoId = item.cuidador_id;
    else if (item.cuidador_id === req.user.id) calificadoId = item.dueno_id;
    else return res.status(403).json({ error: 'No perteneces a esta solicitud' });

    await pool.query(
      `INSERT INTO calificaciones (solicitud_id, calificador_id, calificado_id, estrellas, comentario)
       VALUES (?, ?, ?, ?, ?)`,
      [req.params.id, req.user.id, calificadoId, estrellas, comentario.trim()]
    );

    res.status(201).json({ calificado: true, estrellas });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Ya calificaste este servicio' });
    }
    res.status(500).json({ error: 'Error al registrar calificación' });
  }
});

export default router;
