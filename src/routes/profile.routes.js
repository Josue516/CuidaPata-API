import { Router } from 'express';
import { pool } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

// GET /api/profile/summary
router.get('/summary', requireAuth, async (req, res) => {
  try {
    const userRes = await pool.query(
      'SELECT id, full_name AS "fullName", email, role, district FROM usuarios WHERE id = $1',
      [req.user.id]
    );
    const user = userRes.rows[0];

    const ratingRes = await pool.query(
      'SELECT COALESCE(ROUND(AVG(stars), 1)::float, 5.0) AS "averageRating", COUNT(*)::int AS "totalReviews" FROM calificaciones WHERE ratee_id = $1',
      [req.user.id]
    );

    if (user.role === 'dueno') {
      const financeRes = await pool.query(
        `SELECT COALESCE(SUM(subtotal), 0)::float AS "totalAmount", COUNT(*)::int AS "completedCount"
         FROM solicitudes WHERE owner_id = $1 AND status = 'completado'`,
        [req.user.id]
      );
      return res.json({
        user,
        ...ratingRes.rows[0],
        ...financeRes.rows[0],
        sitterProfile: null
      });
    } else {
      const financeRes = await pool.query(
        `SELECT COALESCE(SUM(sitter_earnings), 0)::float AS "totalAmount", COUNT(*)::int AS "completedCount"
         FROM solicitudes WHERE sitter_id = $1 AND status = 'completado'`,
        [req.user.id]
      );
      const sitterRes = await pool.query(
        `SELECT user_id AS "userId", bio, years_experience AS "yearsExperience",
                hourly_rate::float AS "hourlyRate", district, latitude, longitude,
                services_offered AS "servicesOffered"
         FROM perfiles_cuidador WHERE user_id = $1`,
        [req.user.id]
      );
      return res.json({
        user,
        ...ratingRes.rows[0],
        ...financeRes.rows[0],
        sitterProfile: sitterRes.rows[0] || null
      });
    }
  } catch {
    res.status(500).json({ error: 'Error al cargar resumen de perfil' });
  }
});

export default router;