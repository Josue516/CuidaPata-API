import { Router } from 'express';
import { pool } from '../config/db.js';
import { authRequired } from '../middleware/auth.js';

const router = Router();
router.use(authRequired);

// GET /api/sitters?distrito=Miraflores&servicio=paseo
router.get('/', async (req, res) => {
  const { distrito, servicio } = req.query;
  const condiciones = ['p.esta_disponible = TRUE', 'u.esta_activo = TRUE'];
  const params = [];

  if (distrito && distrito.trim() !== '') {
    condiciones.push('LOWER(p.distrito) = LOWER(?)');
    params.push(distrito.trim());
  }

  if (servicio && ['paseo', 'cuidado_domicilio', 'guarderia'].includes(servicio)) {
    condiciones.push('JSON_CONTAINS(p.servicios_ofrecidos, ?)');
    params.push(JSON.stringify(servicio));
  }

  try {
    const [rows] = await pool.query(
      `SELECT
        u.id AS usuarioId,
        u.nombre_completo AS nombreCompleto,
        p.biografia,
        p.anos_experiencia AS anosExperiencia,
        CAST(p.tarifa_hora AS DOUBLE) AS tarifaHora,
        p.distrito,
        p.servicios_ofrecidos AS serviciosOfrecidos,
        COALESCE(ROUND(AVG(c.estrellas), 1), 5.0) AS calificacionPromedio,
        COUNT(c.id) AS totalResenas
      FROM perfiles_cuidador p
      JOIN usuarios u ON u.id = p.usuario_id
      LEFT JOIN calificaciones c ON c.calificado_id = u.id
      WHERE ${condiciones.join(' AND ')}
      GROUP BY u.id, u.nombre_completo, p.biografia, p.anos_experiencia,
               p.tarifa_hora, p.distrito, p.servicios_ofrecidos
      ORDER BY calificacionPromedio DESC, p.anos_experiencia DESC`,
      params
    );

    const formateado = rows.map(r => ({
      ...r,
      calificacionPromedio: Number(r.calificacionPromedio),
      totalResenas: Number(r.totalResenas)
    }));

    res.json(formateado);
  } catch {
    res.status(500).json({ error: 'Error al buscar cuidadores' });
  }
});

// PUT /api/sitters/me
router.put('/me', async (req, res) => {
  if (!['cuidador', 'admin'].includes(req.user.rol)) {
    return res.status(403).json({ error: 'Solo los cuidadores pueden editar este perfil' });
  }

  const { biografia, anosExperiencia, tarifaHora, distrito, serviciosOfrecidos } = req.body;
  if (!Array.isArray(serviciosOfrecidos) || serviciosOfrecidos.length === 0 || Number(tarifaHora) <= 0) {
    return res.status(400).json({ error: 'Tarifa inválida o servicios vacíos' });
  }

  try {
    await pool.query(
      `UPDATE perfiles_cuidador
       SET biografia = ?, anos_experiencia = ?, tarifa_hora = ?,
           distrito = ?, servicios_ofrecidos = ?
       WHERE usuario_id = ?`,
      [
        biografia || '',
        Number(anosExperiencia) || 0,
        Number(tarifaHora),
        distrito || 'Miraflores',
        JSON.stringify(serviciosOfrecidos),
        req.user.id
      ]
    );

    const [rows] = await pool.query(
      `SELECT usuario_id AS usuarioId, biografia, anos_experiencia AS anosExperiencia,
              CAST(tarifa_hora AS DOUBLE) AS tarifaHora, distrito,
              servicios_ofrecidos AS serviciosOfrecidos
       FROM perfiles_cuidador WHERE usuario_id = ?`,
      [req.user.id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Perfil de cuidador no encontrado' });
    }
    res.json(rows[0]);
  } catch {
    res.status(500).json({ error: 'Error al actualizar perfil de cuidador' });
  }
});

export default router;
