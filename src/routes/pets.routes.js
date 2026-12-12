import { Router } from 'express';
import { pool } from '../config/db.js';
import { authRequired } from '../middleware/auth.js';

const router = Router();
router.use(authRequired);

// GET /api/pets (Soporta ?incluirInactivas=true para ver papelera)
router.get('/', async (req, res) => {
  const incluirInactivas = String(req.query.incluirInactivas || '').toLowerCase() === 'true';

  try {
    const filtroActivo = incluirInactivas ? '' : 'AND esta_activo = TRUE';
    const [rows] = await pool.query(
      `SELECT id, dueno_id AS duenoId, nombre, especie,
              raza, edad, tamano, necesidades_especiales AS necesidadesEspeciales,
              IF(esta_activo = 1, TRUE, FALSE) AS estaActivo
       FROM mascotas
       WHERE dueno_id = ? ${filtroActivo}
       ORDER BY esta_activo DESC, id DESC`,
      [req.user.id]
    );

    res.json(rows.map(m => ({ ...m, estaActivo: Boolean(m.estaActivo) })));
  } catch (err) {
    console.error('Error GET /api/pets:', err);
    res.status(500).json({ error: 'Error al obtener mascotas' });
  }
});

// POST /api/pets
router.post('/', async (req, res) => {
  if (!['dueno', 'admin'].includes(req.user.rol)) {
    return res.status(403).json({ error: 'Solo los dueños pueden registrar mascotas' });
  }

  const { nombre, especie, raza, edad, tamano, necesidadesEspeciales } = req.body;
  if (!nombre || !nombre.trim()) {
    return res.status(400).json({ error: 'El nombre de la mascota es obligatorio' });
  }

  const especieSegura = (especie || 'Perro').trim();
  const razaSegura = (raza || 'Mestizo').trim();
  const edadSegura = Math.max(0, Math.min(25, Number(edad) || 1));
  const tamanoSeguro = ['pequeno', 'mediano', 'grande'].includes(tamano) ? tamano : 'mediano';
  const necesidadesSeguras = (necesidadesEspeciales || '').trim() || 'Ninguna';

  try {
    const [insertRes] = await pool.query(
      `INSERT INTO mascotas (dueno_id, nombre, especie, raza, edad, tamano, necesidades_especiales, esta_activo)
       VALUES (?, ?, ?, ?, ?, ?, ?, TRUE)`,
      [req.user.id, nombre.trim(), especieSegura, razaSegura, edadSegura, tamanoSeguro, necesidadesSeguras]
    );

    const [rows] = await pool.query(
      `SELECT id, dueno_id AS duenoId, nombre, especie,
              raza, edad, tamano, necesidades_especiales AS necesidadesEspeciales,
              IF(esta_activo = 1, TRUE, FALSE) AS estaActivo
       FROM mascotas WHERE id = ?`,
      [insertRes.insertId]
    );

    const creada = rows[0];
    res.status(201).json({ ...creada, estaActivo: Boolean(creada.estaActivo) });
  } catch (err) {
    console.error('Error POST /api/pets:', err);
    res.status(500).json({ error: 'Error al registrar mascota' });
  }
});

// PUT /api/pets/:id (Editar edad, tamaño y necesidades especiales)
// PUT /api/pets/:id (Actualizar todos los datos de la mascota)
router.put('/:id', async (req, res) => {
  if (!['dueno', 'admin'].includes(req.user.rol)) {
    return res.status(403).json({ error: 'Solo los dueños pueden editar mascotas' });
  }

  const { nombre, raza, edad, tamano, necesidadesEspeciales } = req.body;

  if (!nombre || !nombre.trim()) {
    return res.status(400).json({ error: 'El nombre de la mascota es obligatorio' });
  }

  if (!['pequeno', 'mediano', 'grande'].includes(tamano)) {
    return res.status(400).json({ error: 'Tamaño inválido' });
  }

  const edadSegura = Number(edad);
  if (isNaN(edadSegura) || edadSegura < 0 || edadSegura > 25) {
    return res.status(400).json({ error: 'La edad debe estar entre 0 y 25 años' });
  }

  try {
    const razaSegura = (raza || 'Mestizo').trim() || 'Mestizo';
    const necesidadesSeguras = (necesidadesEspeciales || '').trim() || 'Ninguna';

    const [updRes] = await pool.query(
      `UPDATE mascotas
       SET nombre = ?, raza = ?, edad = ?, tamano = ?, necesidades_especiales = ?
       WHERE id = ? AND dueno_id = ?`,
      [nombre.trim(), razaSegura, edadSegura, tamano, necesidadesSeguras, req.params.id, req.user.id]
    );

    if (updRes.affectedRows === 0) {
      return res.status(404).json({ error: 'Mascota no encontrada' });
    }

    const [rows] = await pool.query(
      `SELECT id, dueno_id AS duenoId, nombre, especie,
              raza, edad, tamano, necesidades_especiales AS necesidadesEspeciales,
              IF(esta_activo = 1, TRUE, FALSE) AS estaActivo
       FROM mascotas WHERE id = ?`,
      [req.params.id]
    );

    const actualizada = rows[0];
    res.json({ ...actualizada, estaActivo: Boolean(actualizada.estaActivo) });
  } catch (err) {
    console.error('Error PUT /api/pets/:id:', err);
    res.status(500).json({ error: 'Error al actualizar mascota' });
  }
});


// DELETE /api/pets/:id (Soft Delete: envía la mascota a papelera / inactiva)
router.delete('/:id', async (req, res) => {
  try {
    const [updRes] = await pool.query(
      'UPDATE mascotas SET esta_activo = FALSE WHERE id = ? AND dueno_id = ?',
      [req.params.id, req.user.id]
    );

    if (updRes.affectedRows === 0) {
      return res.status(404).json({ error: 'Mascota no encontrada' });
    }

    res.json({ id: Number(req.params.id), estaActivo: false });
  } catch (err) {
    console.error('Error Soft Delete /api/pets/:id:', err);
    res.status(500).json({ error: 'Error al enviar mascota a la papelera' });
  }
});

// PATCH /api/pets/:id/restore (Restaurar mascota desde papelera)
router.patch('/:id/restore', async (req, res) => {
  try {
    const [updRes] = await pool.query(
      'UPDATE mascotas SET esta_activo = TRUE WHERE id = ? AND dueno_id = ?',
      [req.params.id, req.user.id]
    );

    if (updRes.affectedRows === 0) {
      return res.status(404).json({ error: 'Mascota no encontrada' });
    }

    res.json({ id: Number(req.params.id), estaActivo: true });
  } catch (err) {
    console.error('Error PATCH /api/pets/:id/restore:', err);
    res.status(500).json({ error: 'Error al restaurar mascota' });
  }
});

// DELETE /api/pets/:id/permanent (Eliminación física definitiva)
router.delete('/:id/permanent', async (req, res) => {
  try {
    const [delRes] = await pool.query(
      'DELETE FROM mascotas WHERE id = ? AND dueno_id = ?',
      [req.params.id, req.user.id]
    );

    if (delRes.affectedRows === 0) {
      return res.status(404).json({ error: 'Mascota no encontrada' });
    }

    res.json({ id: Number(req.params.id), eliminadoDefinitivo: true });
  } catch (err) {
    if (err.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(409).json({
        error: 'No se puede eliminar definitivamente porque tiene historial de servicios registrados. Déjala en la papelera.'
      });
    }
    console.error('Error DELETE /api/pets/:id/permanent:', err);
    res.status(500).json({ error: 'Error al eliminar definitivamente la mascota' });
  }
});

export default router;
