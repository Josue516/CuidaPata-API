import { Router } from 'express';
import { pool } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

// GET /api/sitters?district=Miraflores&service=paseo
router.get('/', requireAuth, async (req, res) => {
  const { district, service } = req.query;
  const conditions = [`u.role = 'cuidador'`, `p.is_available = TRUE`];
  const values = [];

  if (district && district.trim() !== '') {
    values.push(`%${district.trim()}%`);
    conditions.push(`p.district ILIKE $${values.length}`);
  }
  if (service && service.trim() !== '') {
    values.push(service.trim());
    conditions.push(`$${values.length} = ANY(p.services_offered)`);
  }

  try {
    const query = `
      SELECT 
        u.id AS "userId",
        u.full_name AS "fullName",
        p.bio,
        p.years_experience AS "yearsExperience",
        p.hourly_rate::float AS "hourlyRate",
        p.district,
        p.latitude,
        p.longitude,
        p.services_offered AS "servicesOffered",
        COALESCE(ROUND(AVG(c.stars), 1)::float, 5.0) AS "averageRating",
        COUNT(c.id)::int AS "totalReviews"
      FROM usuarios u
      JOIN perfiles_cuidador p ON u.id = p.user_id
      LEFT JOIN calificaciones c ON u.id = c.ratee_id
      WHERE ${conditions.join(' AND ')}
      GROUP BY u.id, p.user_id
      ORDER BY "averageRating" DESC, p.hourly_rate ASC
    `;
    const result = await pool.query(query, values);
    res.json(result.rows);
  } catch {
    res.status(500).json({ error: 'Error al buscar cuidadores' });
  }
});

// PUT /api/sitters/me (editar perfil profesional del cuidador)
router.put('/me', requireAuth, async (req, res) => {
  if (req.user.role !== 'cuidador') {
    return res.status(403).json({ error: 'Solo cuidadores pueden editar este perfil' });
  }
  const { bio, yearsExperience, hourlyRate, district, servicesOffered, latitude, longitude } = req.body;

  try {
    const result = await pool.query(
      `UPDATE perfiles_cuidador
       SET bio = COALESCE($1, bio),
           years_experience = COALESCE($2, years_experience),
           hourly_rate = COALESCE($3, hourly_rate),
           district = COALESCE($4, district),
           services_offered = COALESCE($5, services_offered),
           latitude = COALESCE($6, latitude),
           longitude = COALESCE($7, longitude)
       WHERE user_id = $8
       RETURNING user_id AS "userId", bio, years_experience AS "yearsExperience",
                 hourly_rate::float AS "hourlyRate", district, latitude, longitude,
                 services_offered AS "servicesOffered"`,
      [bio, yearsExperience, hourlyRate, district, servicesOffered, latitude, longitude, req.user.id]
    );
    res.json(result.rows[0]);
  } catch {
    res.status(500).json({ error: 'Error al actualizar perfil de cuidador' });
  }
});

export default router;