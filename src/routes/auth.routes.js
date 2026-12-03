import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { pool } from '../config/db.js';

const router = Router();

function firmarTokenUsuario(usuario) {
  return jwt.sign(
    { id: usuario.id, correo: usuario.correo, rol: usuario.rol },
    process.env.JWT_SECRET,
    { expiresIn: '7d' }
  );
}

// POST /api/auth/register
router.post('/register', async (req, res) => {
  const { nombreCompleto, correo, contrasena, rol, distrito } = req.body;
  if (!nombreCompleto || !correo || !contrasena || !['dueno', 'cuidador'].includes(rol)) {
    return res.status(400).json({ error: 'Datos de registro incompletos o rol inválido' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const hash = await bcrypt.hash(contrasena, 10);
    const correoLimpio = correo.toLowerCase().trim();
    const nombreLimpio = nombreCompleto.trim();
    const distritoLimpio = distrito || 'Miraflores';

    const [insertRes] = await conn.query(
      `INSERT INTO usuarios (nombre_completo, correo, contrasena_hash, rol, distrito)
       VALUES (?, ?, ?, ?, ?)`,
      [nombreLimpio, correoLimpio, hash, rol, distritoLimpio]
    );

    const usuarioId = insertRes.insertId;

    if (rol === 'cuidador') {
      await conn.query(
        `INSERT INTO perfiles_cuidador (usuario_id, biografia, anos_experiencia, tarifa_hora, distrito, servicios_ofrecidos)
         VALUES (?, ?, 1, 25.00, ?, ?)`,
        [usuarioId, `Hola, soy ${nombreLimpio} y me encanta cuidar mascotas.`, distritoLimpio, JSON.stringify(['paseo'])]
      );
    }

    await conn.commit();
    const token = firmarTokenUsuario({ id: usuarioId, correo: correoLimpio, rol });

    res.status(201).json({
      token,
      usuario: {
        id: usuarioId,
        nombreCompleto: nombreLimpio,
        correo: correoLimpio,
        rol,
        distrito: distritoLimpio
      }
    });
  } catch (err) {
    await conn.rollback();
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'El correo ya está registrado' });
    }
    res.status(500).json({ error: 'Error al registrar usuario' });
  } finally {
    conn.release();
  }
});

// POST /api/auth/login
router.post('/login', async (req, res) => {
  const { correo, contrasena } = req.body;
  if (!correo || !contrasena) {
    return res.status(400).json({ error: 'Correo y contraseña requeridos' });
  }

  try {
    const [rows] = await pool.query('SELECT * FROM usuarios WHERE correo = ?', [correo.toLowerCase().trim()]);
    const usuario = rows[0];
    if (!usuario || !usuario.contrasena_hash) {
      return res.status(401).json({ error: 'Credenciales inválidas' });
    }
    if (!usuario.esta_activo) {
      return res.status(403).json({ error: 'Tu cuenta se encuentra suspendida' });
    }

    const valida = await bcrypt.compare(contrasena, usuario.contrasena_hash);
    if (!valida) {
      return res.status(401).json({ error: 'Credenciales inválidas' });
    }

    const token = firmarTokenUsuario(usuario);
    res.json({
      token,
      usuario: {
        id: usuario.id,
        nombreCompleto: usuario.nombre_completo,
        correo: usuario.correo,
        rol: usuario.rol,
        distrito: usuario.distrito
      }
    });
    } catch (error) {
    console.error('Error en /login:', error);
    res.status(500).json({ error: 'Error interno al iniciar sesión', detalle: error.message });
  }

});

// POST /api/auth/firebase
router.post('/firebase', async (req, res) => {
  const { firebaseUid, nombreCompleto, correo, rol, distrito } = req.body;
  if (!firebaseUid || !correo) {
    return res.status(400).json({ error: 'Datos de Firebase incompletos' });
  }

  const correoLimpio = correo.toLowerCase().trim();
  const nombreLimpio = (nombreCompleto && nombreCompleto.trim()) ? nombreCompleto.trim() : correoLimpio.split('@')[0];
  const rolElegido = ['dueno', 'cuidador'].includes(rol) ? rol : 'dueno';
  const distritoLimpio = distrito || 'Miraflores';

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [existentes] = await conn.query(
      'SELECT * FROM usuarios WHERE firebase_uid = ? OR correo = ?',
      [firebaseUid, correoLimpio]
    );

    let usuario = existentes[0];
    if (!usuario) {
      const [insertRes] = await conn.query(
        `INSERT INTO usuarios (nombre_completo, correo, firebase_uid, rol, distrito)
         VALUES (?, ?, ?, ?, ?)`,
        [nombreLimpio, correoLimpio, firebaseUid, rolElegido, distritoLimpio]
      );
      const nuevoId = insertRes.insertId;

      if (rolElegido === 'cuidador') {
        await conn.query(
          `INSERT INTO perfiles_cuidador (usuario_id, biografia, anos_experiencia, tarifa_hora, distrito, servicios_ofrecidos)
           VALUES (?, ?, 1, 25.00, ?, ?)`,
          [nuevoId, `Hola, soy ${nombreLimpio} y me encanta cuidar mascotas.`, distritoLimpio, JSON.stringify(['paseo'])]
        );
      }

      usuario = {
        id: nuevoId,
        nombre_completo: nombreLimpio,
        correo: correoLimpio,
        rol: rolElegido,
        distrito: distritoLimpio,
        esta_activo: 1
      };
    } else {
      if (!usuario.esta_activo) {
        await conn.rollback();
        return res.status(403).json({ error: 'Tu cuenta se encuentra suspendida' });
      }
      if (!usuario.firebase_uid) {
        await conn.query('UPDATE usuarios SET firebase_uid = ? WHERE id = ?', [firebaseUid, usuario.id]);
      }
    }

    await conn.commit();
    const token = firmarTokenUsuario(usuario);
    res.json({
      token,
      usuario: {
        id: usuario.id,
        nombreCompleto: usuario.nombre_completo,
        correo: usuario.correo,
        rol: usuario.rol,
        distrito: usuario.distrito
      }
    });
  } catch {
    await conn.rollback();
    res.status(500).json({ error: 'Error en autenticación con Firebase' });
  } finally {
    conn.release();
  }
});

export default router;
