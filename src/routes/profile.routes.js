import { Router } from 'express';
import { pool } from '../config/db.js';
import { authRequired } from '../middleware/auth.js';

const router = Router();
router.use(authRequired);

// GET /api/profile/summary
router.get('/summary', async (req, res) => {
  try {
    const [userRes] = await pool.query(
      'SELECT id, nombre_completo AS nombreCompleto, correo, rol, distrito FROM usuarios WHERE id = ?',
      [req.user.id]
    );
    const usuario = userRes[0];
    if (!usuario) return res.status(404).json({ error: 'Usuario no encontrado' });

    const [ratingRes] = await pool.query(
      'SELECT COALESCE(ROUND(AVG(estrellas), 1), 5.0) AS calificacionPromedio, COUNT(*) AS totalResenas FROM calificaciones WHERE calificado_id = ?',
      [req.user.id]
    );

    const rolEfectivo = usuario.rol === 'admin' && req.query.verComo === 'cuidador' ? 'cuidador' : usuario.rol;

    const consultaDinero = rolEfectivo === 'cuidador'
      ? `SELECT COALESCE(SUM(ganancia_cuidador), 0) AS montoTotal, COUNT(*) AS cantidadCompletados
         FROM solicitudes WHERE cuidador_id = ? AND estado = 'completado'`
      : `SELECT COALESCE(SUM(subtotal), 0) AS montoTotal, COUNT(*) AS cantidadCompletados
         FROM solicitudes WHERE dueno_id = ? AND estado = 'completado'`;

    const [moneyRes] = await pool.query(consultaDinero, [req.user.id]);

    let perfilCuidador = null;
    if (['cuidador', 'admin'].includes(usuario.rol)) {
      const [sp] = await pool.query(
        `SELECT usuario_id AS usuarioId, biografia, anos_experiencia AS anosExperiencia,
                CAST(tarifa_hora AS DOUBLE) AS tarifaHora, distrito,
                servicios_ofrecidos AS serviciosOfrecidos
         FROM perfiles_cuidador WHERE usuario_id = ?`,
        [req.user.id]
      );
      perfilCuidador = sp[0] || null;
    }

    res.json({
      usuario,
      calificacionPromedio: Number(ratingRes[0].calificacionPromedio),
      totalResenas: Number(ratingRes[0].totalResenas),
      montoTotal: Number(moneyRes[0].montoTotal),
      cantidadCompletados: Number(moneyRes[0].cantidadCompletados),
      perfilCuidador
    });
  } catch {
    res.status(500).json({ error: 'Error al cargar resumen de perfil' });
  }
});

export default router;
