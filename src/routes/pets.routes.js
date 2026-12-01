import { Router } from 'express';
import { pool } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

// GET /api/pets (mascotas del dueño autenticado)
router.get('/', requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, owner_id AS "ownerId", name, species, breed, age, size, special_needs AS "specialNeeds"
       FROM mascotas WHERE owner_id = $1 ORDER BY id DESC`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch {
    res.status(500).json({ error: 'Error al obtener mascotas' });
  }
});

// POST /api/pets
router.post('/', requireAuth, async (req, res) => {
  const { name, species, breed, age, size, specialNeeds } = req.body;
  if (!name || !species || !['pequeno', 'mediano', 'grande'].includes(size)) {
    return res.status(400).json({ error: 'Datos de mascota inválidos' });
  }

  try {
    const result = await pool.query(
      `INSERT INTO mascotas (owner_id, name, species, breed, age, size, special_needs)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, owner_id AS "ownerId", name, species, breed, age, size, special_needs AS "specialNeeds"`,
      [req.user.id, name.trim(), species.trim(), breed || 'Mestizo', Number(age) || 1, size, specialNeeds || 'Ninguna']
    );
    res.status(201).json(result.rows[0]);
  } catch {
    res.status(500).json({ error: 'Error al registrar mascota' });
  }
});

// DELETE /api/pets/:id
router.delete('/:id', requireAuth, async (req, res) => {
  try {
    await pool.query('DELETE FROM mascotas WHERE id = $1 AND owner_id = $2', [req.params.id, req.user.id]);
    res.json({ deleted: true });
  } catch {
    res.status(500).json({ error: 'Error al eliminar mascota' });
  }
});

export default router;