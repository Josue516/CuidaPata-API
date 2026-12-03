import { Router } from 'express';
import { pool } from '../config/db.js';
import { authRequired } from '../middleware/auth.js';

const router = Router();
router.use(authRequired);

// GET /api/pets
router.get('/', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, dueno_id AS duenoId, nombre, especie,
              raza, edad, tamano, necesidades_especiales AS necesidadesEspeciales
       FROM mascotas
       WHERE dueno_id = ?
       ORDER BY id DESC`,
      [req.user.id]
    );
    res.json(rows);
  } catch {
    res.status(500).json({ error: 'Error al listar mascotas' });
  }
});

// POST /api/pets
router.post('/', async (req, res) => {
  if (!['dueno', 'admin'].includes(req.user.rol)) {
    return res.status(403).json({ error: 'Solo los dueños pueden registrar mascotas' });
  }

  const { nombre, especie, raza, edad, tamano, necesidadesEspeciales } = req.body;
  if (!nombre || !especie || !['pequeno', 'mediano', 'grande'].includes(tamano)) {
    return res.status(400).json({ error: 'Datos de mascota incompletos o tamaño inválido' });
  }

  try {
    const razaSegura = raza || 'Mestizo';
    const edadSegura = Number(edad) || 1;
    const necesidadesSeguras = necesidadesEspeciales || 'Ninguna';

    const [insertRes] = await pool.query(
      `INSERT INTO mascotas (dueno_id, nombre, especie, raza, edad, tamano, necesidades_especiales)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [req.user.id, nombre.trim(), especie.trim(), razaSegura, edadSegura, tamano, necesidadesSeguras]
    );

    res.status(201).json({
      id: insertRes.insertId,
      duenoId: req.user.id,
      nombre: nombre.trim(),
      especie: especie.trim(),
      raza: razaSegura,
      edad: edadSegura,
      tamano,
      necesidadesEspeciales: necesidadesSeguras
    });
  } catch {
    res.status(500).json({ error: 'Error al registrar mascota' });
  }
});

// DELETE /api/pets/:id
router.delete('/:id', async (req, res) => {
  try {
    const [delRes] = await pool.query(
      'DELETE FROM mascotas WHERE id = ? AND dueno_id = ?',
      [req.params.id, req.user.id]
    );
    if (delRes.affectedRows === 0) {
      return res.status(404).json({ error: 'Mascota no encontrada' });
    }
    res.json({ eliminado: true });
  } catch {
    res.status(500).json({ error: 'Error al eliminar mascota' });
  }
});

export default router;
