import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { pool } from '../config/db.js';
import { authRequired, requireAdmin } from '../middleware/auth.js';
import { firebaseAuth, firebaseListo } from '../config/firebase.js';

const router = Router();
router.use(authRequired, requireAdmin);

// GET /api/admin/stats
router.get('/stats', async (_req, res) => {
  try {
    const [[conteoUsuarios]] = await pool.query(
      `SELECT
        COUNT(*) AS totalUsuarios,
        SUM(rol = 'dueno') AS totalDuenos,
        SUM(rol = 'cuidador') AS totalCuidadores
       FROM usuarios`
    );

    const [[finanzas]] = await pool.query(
      `SELECT
        COUNT(*) AS totalSolicitudes,
        SUM(estado = 'completado') AS solicitudesCompletadas,
        COALESCE(SUM(CASE WHEN estado = 'completado' THEN subtotal ELSE 0 END), 0) AS volumenBruto,
        COALESCE(SUM(CASE WHEN estado = 'completado' THEN comision_plataforma ELSE 0 END), 0) AS ingresosPlataforma
       FROM solicitudes`
    );

    res.json({
      totalUsuarios: Number(conteoUsuarios.totalUsuarios),
      totalDuenos: Number(conteoUsuarios.totalDuenos || 0),
      totalCuidadores: Number(conteoUsuarios.totalCuidadores || 0),
      totalSolicitudes: Number(finanzas.totalSolicitudes),
      solicitudesCompletadas: Number(finanzas.solicitudesCompletadas || 0),
      volumenBruto: Number(finanzas.volumenBruto),
      ingresosPlataforma: Number(finanzas.ingresosPlataforma)
    });
  } catch {
    res.status(500).json({ error: 'Error al obtener métricas de administrador' });
  }
});

// GET /api/admin/users
router.get('/users', async (_req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, nombre_completo AS nombreCompleto, correo, rol,
              distrito, IF(esta_activo = 1, TRUE, FALSE) AS estaActivo,
              fecha_creacion AS fechaCreacion
       FROM usuarios
       ORDER BY id DESC`
    );
    res.json(rows.map(u => ({ ...u, estaActivo: Boolean(u.estaActivo) })));
  } catch {
    res.status(500).json({ error: 'Error al listar usuarios' });
  }
});

// POST /api/admin/users (Crea nuevo administrador en Firebase Auth + MySQL)
router.post('/users', async (req, res) => {
  const { nombreCompleto, correo, contrasena, distrito } = req.body;
  if (!nombreCompleto || !correo || !contrasena || contrasena.length < 6) {
    return res.status(400).json({ error: 'Nombre, correo y contraseña (mínimo 6 caracteres) son obligatorios' });
  }

  if (!firebaseListo) {
    return res.status(500).json({ error: 'Firebase Admin no está configurado en el servidor' });
  }

  const correoLimpio = correo.toLowerCase().trim();
  const nombreLimpio = nombreCompleto.trim();
  const distritoLimpio = distrito || 'Miraflores';

  let firebaseUid = null;
  const conn = await pool.getConnection();

  try {
    // 1. Crear o recuperar el usuario en Firebase Authentication
        // 1. Crear o recuperar el usuario en Firebase Authentication
    try {
      const fbUser = await firebaseAuth.createUser({
        email: correoLimpio,
        password: contrasena,
        displayName: nombreLimpio
      });
      firebaseUid = fbUser.uid;
    } catch (fbErr) {
      if (fbErr.code === 'auth/email-already-exists') {
        const existente = await firebaseAuth.getUserByEmail(correoLimpio);
        firebaseUid = existente.uid;
      } else {
        throw fbErr;
      }
    }

    // 2. Guardar en MySQL dentro de transacción
    await conn.beginTransaction();
    const hash = await bcrypt.hash(contrasena, 10);

    const [insertRes] = await conn.query(
      `INSERT INTO usuarios (nombre_completo, correo, contrasena_hash, firebase_uid, rol, distrito)
       VALUES (?, ?, ?, ?, 'admin', ?)`,
      [nombreLimpio, correoLimpio, hash, firebaseUid, distritoLimpio]
    );

    const nuevoId = insertRes.insertId;

    // 3. Crear perfil de cuidador preventivo para que pueda alternar vistas en iOS
    await conn.query(
      `INSERT INTO perfiles_cuidador (usuario_id, biografia, anos_experiencia, tarifa_hora, distrito, servicios_ofrecidos, esta_disponible)
       VALUES (?, ?, 1, 25.00, ?, ?, FALSE)`,
      [nuevoId, 'Cuenta administrativa con acceso de prueba.', distritoLimpio, JSON.stringify(['paseo'])]
    );

    await conn.commit();

    res.status(201).json({
      id: nuevoId,
      nombreCompleto: nombreLimpio,
      correo: correoLimpio,
      firebaseUid,
      rol: 'admin',
      distrito: distritoLimpio,
      estaActivo: true
    });
  } catch (err) {
    await conn.rollback();
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'El correo ya existe en la base de datos' });
    }
    res.status(500).json({ error: 'Error al registrar nuevo administrador' });
  } finally {
    conn.release();
  }
});

// PATCH /api/admin/users/:id/toggle
router.patch('/users/:id/toggle', async (req, res) => {
  if (Number(req.params.id) === req.user.id) {
    return res.status(400).json({ error: 'No puedes desactivar tu propia cuenta administrativa' });
  }

  try {
    const [upd] = await pool.query(
      'UPDATE usuarios SET esta_activo = NOT esta_activo WHERE id = ?',
      [req.params.id]
    );
    if (upd.affectedRows === 0) return res.status(404).json({ error: 'Usuario no encontrado' });

    const [[usuario]] = await pool.query(
      'SELECT id, IF(esta_activo = 1, TRUE, FALSE) AS estaActivo FROM usuarios WHERE id = ?',
      [req.params.id]
    );
    res.json({ id: usuario.id, estaActivo: Boolean(usuario.estaActivo) });
  } catch {
    res.status(500).json({ error: 'Error al cambiar estado del usuario' });
  }
});

// GET /api/admin/requests
router.get('/requests', async (_req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT
        s.id, du.nombre_completo AS nombreDueno, cu.nombre_completo AS nombreCuidador,
        m.nombre AS nombreMascota, s.tipo_servicio AS tipoServicio, s.estado,
        DATE_FORMAT(s.fecha_programada, '%d/%m/%Y %H:%i') AS fechaProgramada,
        CAST(s.subtotal AS DOUBLE) AS subtotal,
        CAST(s.comision_plataforma AS DOUBLE) AS comisionPlataforma,
        IF(s.esta_pagado = 1, TRUE, FALSE) AS estaPagado
       FROM solicitudes s
       JOIN usuarios du ON du.id = s.dueno_id
       JOIN usuarios cu ON cu.id = s.cuidador_id
       JOIN mascotas m ON m.id = s.mascota_id
       ORDER BY s.id DESC`
    );
    res.json(rows.map(r => ({ ...r, estaPagado: Boolean(r.estaPagado) })));
  } catch {
    res.status(500).json({ error: 'Error al listar solicitudes globales' });
  }
});

export default router;
