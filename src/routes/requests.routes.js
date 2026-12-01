import { Router } from 'express';
import { pool } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

// Transiciones válidas por estado actual y rol
const ALLOWED_TRANSITIONS = {
  pendiente: {
    aceptado: 'cuidador',
    rechazado: 'cuidador',
    cancelado: 'dueno'
  },
  aceptado: {
    en_curso: 'cuidador',
    cancelado: 'dueno'
  },
  en_curso: {
    completado: 'cuidador'
  }
};

// GET /api/requests (lista de solicitudes según rol)
router.get('/', requireAuth, async (req, res) => {
  const column = req.user.role === 'dueno' ? 's.owner_id' : 's.sitter_id';
  try {
    const result = await pool.query(
      `SELECT 
        s.id,
        s.owner_id AS "ownerId",
        owner_u.full_name AS "ownerName",
        s.sitter_id AS "sitterId",
        sitter_u.full_name AS "sitterName",
        s.pet_id AS "petId",
        m.name AS "petName",
        m.species AS "petSpecies",
        s.service_type AS "serviceType",
        s.status,
        to_char(s.scheduled_date AT TIME ZONE 'America/Lima', 'DD/MM/YYYY HH24:MI') AS "scheduledDate",
        s.scheduled_date AS "scheduledDateISO",
        s.hours,
        s.hourly_rate::float AS "hourlyRate",
        s.subtotal::float AS "subtotal",
        s.platform_fee::float AS "platformFee",
        s.sitter_earnings::float AS "sitterEarnings",
        s.is_paid AS "isPaid",
        s.notes,
        (SELECT message FROM actualizaciones a WHERE a.request_id = s.id ORDER BY a.id DESC LIMIT 1) AS "lastTextUpdate"
       FROM solicitudes s
       JOIN usuarios owner_u ON s.owner_id = owner_u.id
       JOIN usuarios sitter_u ON s.sitter_id = sitter_u.id
       JOIN mascotas m ON s.pet_id = m.id
       WHERE ${column} = $1
       ORDER BY s.id DESC`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch {
    res.status(500).json({ error: 'Error al listar solicitudes' });
  }
});

// GET /api/requests/:id/updates (historial de texto de una solicitud)
router.get('/:id/updates', requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, request_id AS "requestId", message, created_at AS "createdAt"
       FROM actualizaciones WHERE request_id = $1 ORDER BY id ASC`,
      [req.params.id]
    );
    res.json(result.rows);
  } catch {
    res.status(500).json({ error: 'Error al obtener actualizaciones' });
  }
});

// POST /api/requests (Dueño crea solicitud y calcula 15% comisión)
router.post('/', requireAuth, async (req, res) => {
  if (req.user.role !== 'dueno') {
    return res.status(403).json({ error: 'Solo los dueños pueden crear solicitudes' });
  }
  const { sitterId, petId, serviceType, scheduledDate, hours, notes } = req.body;
  const parsedHours = Number(hours);

  if (!sitterId || !petId || !['paseo', 'cuidado_domicilio', 'guarderia'].includes(serviceType) || parsedHours < 1) {
    return res.status(400).json({ error: 'Parámetros de solicitud inválidos' });
  }

  try {
    const sitterRes = await pool.query('SELECT hourly_rate FROM perfiles_cuidador WHERE user_id = $1', [sitterId]);
    if (sitterRes.rows.length === 0) {
      return res.status(404).json({ error: 'Cuidador no encontrado' });
    }

    const hourlyRate = Number(sitterRes.rows[0].hourly_rate);
    const subtotal = Number((hourlyRate * parsedHours).toFixed(2));
    const platformFee = Number((subtotal * 0.15).toFixed(2));
    const sitterEarnings = Number((subtotal - platformFee).toFixed(2));

    const validDate = scheduledDate && !isNaN(Date.parse(scheduledDate))
      ? new Date(scheduledDate).toISOString()
      : new Date().toISOString();

    const insert = await pool.query(
      `INSERT INTO solicitudes (
        owner_id, sitter_id, pet_id, service_type, status, scheduled_date,
        hours, hourly_rate, subtotal, platform_fee, sitter_earnings, notes
      ) VALUES ($1, $2, $3, $4, 'pendiente', $5, $6, $7, $8, $9, $10, $11)
      RETURNING id`,
      [req.user.id, sitterId, petId, serviceType, validDate, parsedHours, hourlyRate, subtotal, platformFee, sitterEarnings, notes || '']
    );

    res.status(201).json({
      id: insert.rows[0].id,
      status: 'pendiente',
      hourlyRate,
      hours: parsedHours,
      subtotal,
      platformFee,
      sitterEarnings
    });
  } catch (err) {
    console.error('Error POST /api/requests:', err.message);
    res.status(500).json({ error: 'Error al crear solicitud' });
  }
});

// PATCH /api/requests/:id/status (Máquina de estados)
router.patch('/:id/status', requireAuth, async (req, res) => {
  const { status: nextStatus } = req.body;
  try {
    const currentRes = await pool.query('SELECT * FROM solicitudes WHERE id = $1', [req.params.id]);
    const current = currentRes.rows[0];
    if (!current) return res.status(404).json({ error: 'Solicitud no encontrada' });

    if (current.owner_id !== req.user.id && current.sitter_id !== req.user.id) {
      return res.status(403).json({ error: 'No autorizado para esta solicitud' });
    }

    const validNext = ALLOWED_TRANSITIONS[current.status];
    if (!validNext || validNext[nextStatus] !== req.user.role) {
      return res.status(400).json({
        error: `Transición inválida: de '${current.status}' a '${nextStatus}' para rol '${req.user.role}'`
      });
    }

    await pool.query('UPDATE solicitudes SET status = $1 WHERE id = $2', [nextStatus, current.id]);
    res.json({ id: current.id, status: nextStatus });
  } catch {
    res.status(500).json({ error: 'Error al cambiar estado' });
  }
});

// POST /api/requests/:id/updates (Actualización solo texto cuando está 'en_curso')
router.post('/:id/updates', requireAuth, async (req, res) => {
  const { message } = req.body;
  if (!message || message.trim().length < 2) {
    return res.status(400).json({ error: 'El mensaje de actualización es obligatorio' });
  }

  try {
    const reqRes = await pool.query('SELECT * FROM solicitudes WHERE id = $1', [req.params.id]);
    const serviceReq = reqRes.rows[0];
    if (!serviceReq) return res.status(404).json({ error: 'Solicitud no encontrada' });
    if (serviceReq.sitter_id !== req.user.id) return res.status(403).json({ error: 'Solo el cuidador asignado envía actualizaciones' });
    if (serviceReq.status !== 'en_curso') {
      return res.status(400).json({ error: 'Solo se pueden enviar actualizaciones cuando el servicio está en curso' });
    }

    const inserted = await pool.query(
      `INSERT INTO actualizaciones (request_id, message)
       VALUES ($1, $2)
       RETURNING id, request_id AS "requestId", message, created_at AS "createdAt"`,
      [serviceReq.id, message.trim()]
    );
    res.status(201).json(inserted.rows[0]);
  } catch {
    res.status(500).json({ error: 'Error al guardar actualización' });
  }
});

// POST /api/requests/:id/pay (Liquidación de pago simulado al estar 'completado')
router.post('/:id/pay', requireAuth, async (req, res) => {
  try {
    const reqRes = await pool.query('SELECT * FROM solicitudes WHERE id = $1', [req.params.id]);
    const serviceReq = reqRes.rows[0];
    if (!serviceReq) return res.status(404).json({ error: 'Solicitud no encontrada' });
    if (serviceReq.owner_id !== req.user.id) return res.status(403).json({ error: 'Solo el dueño liquida el pago' });
    if (serviceReq.status !== 'completado') {
      return res.status(400).json({ error: 'El servicio debe estar completado antes de pagar' });
    }

    await pool.query('UPDATE solicitudes SET is_paid = TRUE WHERE id = $1', [serviceReq.id]);
    res.json({ id: serviceReq.id, isPaid: true });
  } catch {
    res.status(500).json({ error: 'Error al procesar pago simulado' });
  }
});

// POST /api/requests/:id/rate (Calificación mutua 1 a 5 estrellas)
router.post('/:id/rate', requireAuth, async (req, res) => {
  const { stars, comment } = req.body;
  const parsedStars = Number(stars);
  if (parsedStars < 1 || parsedStars > 5) {
    return res.status(400).json({ error: 'La calificación debe ser entre 1 y 5 estrellas' });
  }

  try {
    const reqRes = await pool.query('SELECT * FROM solicitudes WHERE id = $1', [req.params.id]);
    const serviceReq = reqRes.rows[0];
    if (!serviceReq) return res.status(404).json({ error: 'Solicitud no encontrada' });
    if (serviceReq.status !== 'completado') {
      return res.status(400).json({ error: 'Solo se califica un servicio completado' });
    }

    const rateeId = req.user.id === serviceReq.owner_id ? serviceReq.sitter_id : serviceReq.owner_id;
    await pool.query(
      `INSERT INTO calificaciones (request_id, rater_id, ratee_id, stars, comment)
       VALUES ($1, $2, $3, $4, $5)`,
      [serviceReq.id, req.user.id, rateeId, parsedStars, comment || '']
    );
    res.status(201).json({ rated: true, stars: parsedStars });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Ya calificaste este servicio' });
    }
    res.status(500).json({ error: 'Error al registrar calificación' });
  }
});

export default router;