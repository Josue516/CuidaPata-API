import { Router } from 'express';
import { pool } from '../config/db.js';
import { authRequired } from '../middleware/auth.js';

const router = Router();
router.use(authRequired);

function parsearServicios(valor) {
  if (Array.isArray(valor)) return valor;
  if (!valor) return [];
  try {
    const parsed = JSON.parse(valor);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return String(valor).split(',').map(s => s.trim()).filter(Boolean);
  }
}

// GET /api/sitters (Listar cuidadores disponibles)
router.get('/', async (req, res) => {
  const { distrito, servicio } = req.query;

  try {
    let sql = `
      SELECT
        p.usuario_id AS usuarioId,
        u.nombre_completo AS nombreCompleto,
        u.correo,
        p.biografia,
        p.anos_experiencia AS anosExperiencia,
        CAST(p.tarifa_hora AS DOUBLE) AS tarifaHora,
        p.distrito,
        p.servicios_ofrecidos AS serviciosOfrecidos,
        IF(p.esta_disponible = 1, TRUE, FALSE) AS estaDisponible,
        COALESCE((SELECT ROUND(AVG(c.estrellas), 1) FROM calificaciones c WHERE c.calificado_id = u.id), 5.0) AS calificacionPromedio,
        (SELECT COUNT(*) FROM calificaciones c WHERE c.calificado_id = u.id) AS totalResenas
      FROM perfiles_cuidador p
      JOIN usuarios u ON u.id = p.usuario_id
      WHERE p.esta_disponible = TRUE AND u.esta_activo = TRUE
    `;
    const params = [];

    // Permitir que el admin se vea a sí mismo en pruebas
    if (req.user.rol !== 'admin') {
      sql += ' AND u.id != ?';
      params.push(req.user.id);
    }

    if (distrito && distrito.trim() !== '' && distrito.trim().toLowerCase() !== 'todos') {
      sql += ' AND LOWER(p.distrito) = LOWER(?)';
      params.push(distrito.trim());
    }

    if (servicio && servicio.trim() !== '' && servicio.trim().toLowerCase() !== 'todos') {
      sql += ' AND JSON_CONTAINS(p.servicios_ofrecidos, JSON_QUOTE(?))';
      params.push(servicio.trim());
    }

    sql += ' ORDER BY calificacionPromedio DESC, p.usuario_id DESC';

    const [rows] = await pool.query(sql, params);

    const formateados = rows.map(r => ({
      ...r,
      estaDisponible: Boolean(r.estaDisponible),
      calificacionPromedio: Number(r.calificacionPromedio),
      totalResenas: Number(r.totalResenas),
      serviciosOfrecidos: parsearServicios(r.serviciosOfrecidos)
    }));

    res.json(formateados);
  } catch (err) {
    console.error('Error GET /api/sitters:', err);
    res.status(500).json({ error: 'Error al listar cuidadores' });
  }
});

// PUT /api/sitters/me (Crear o actualizar perfil de cuidador)
router.put('/me', async (req, res) => {
  if (!['cuidador', 'admin'].includes(req.user.rol)) {
    return res.status(403).json({ error: 'No autorizado para editar perfil de cuidador' });
  }

  const { biografia, anosExperiencia, tarifaHora, distrito, serviciosOfrecidos } = req.body;
  const tarifaNum = Number(tarifaHora);
  const expNum = Number(anosExperiencia) || 0;

  if (isNaN(tarifaNum) || tarifaNum <= 0) {
    return res.status(400).json({ error: 'La tarifa por hora debe ser mayor a 0' });
  }

  if (!Array.isArray(serviciosOfrecidos) || serviciosOfrecidos.length === 0) {
    return res.status(400).json({ error: 'Debes seleccionar al menos un servicio' });
  }

  const serviciosJson = JSON.stringify(serviciosOfrecidos);
  const distritoLimpio = (distrito || 'Miraflores').trim();
  const bioLimpia = (biografia || '').trim();

  try {
    await pool.query(
      `INSERT INTO perfiles_cuidador (
        usuario_id, biografia, anos_experiencia, tarifa_hora, distrito, servicios_ofrecidos, esta_disponible
      ) VALUES (?, ?, ?, ?, ?, ?, TRUE)
      ON DUPLICATE KEY UPDATE
        biografia = VALUES(biografia),
        anos_experiencia = VALUES(anos_experiencia),
        tarifa_hora = VALUES(tarifa_hora),
        distrito = VALUES(distrito),
        servicios_ofrecidos = VALUES(servicios_ofrecidos),
        esta_disponible = TRUE`,
      [req.user.id, bioLimpia, expNum, tarifaNum, distritoLimpio, serviciosJson]
    );

    const [rows] = await pool.query(
      `SELECT
        p.usuario_id AS usuarioId,
        u.nombre_completo AS nombreCompleto,
        p.biografia,
        p.anos_experiencia AS anosExperiencia,
        CAST(p.tarifa_hora AS DOUBLE) AS tarifaHora,
        p.distrito,
        p.servicios_ofrecidos AS serviciosOfrecidos,
        IF(p.esta_disponible = 1, TRUE, FALSE) AS estaDisponible
      FROM perfiles_cuidador p
      JOIN usuarios u ON u.id = p.usuario_id
      WHERE p.usuario_id = ?`,
      [req.user.id]
    );

    const perfil = rows[0];
    res.json({
      ...perfil,
      estaDisponible: Boolean(perfil.estaDisponible),
      serviciosOfrecidos: parsearServicios(perfil.serviciosOfrecidos)
    });
  } catch (err) {
    console.error('Error PUT /api/sitters/me:', err);
    res.status(500).json({ error: 'Error al guardar perfil de cuidador' });
  }
});

export default router;
