import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { pool } from '../config/db.js';

const router = Router();

function signUserToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: '7d' }
  );
}

// POST /api/auth/register
router.post('/register', async (req, res) => {
  const { fullName, email, password, role, district } = req.body;
  if (!fullName || !email || !password || !['dueno', 'cuidador'].includes(role)) {
    return res.status(400).json({ error: 'Datos de registro incompletos o rol inválido' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const hash = await bcrypt.hash(password, 10);
    const userRes = await client.query(
      `INSERT INTO usuarios (full_name, email, password_hash, role, district)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, full_name, email, role, district`,
      [fullName.trim(), email.toLowerCase().trim(), hash, role, district || 'Miraflores']
    );
    const user = userRes.rows[0];

    if (role === 'cuidador') {
      await client.query(
        `INSERT INTO perfiles_cuidador (user_id, bio, years_experience, hourly_rate, district, services_offered)
         VALUES ($1, $2, 1, 25.00, $3, ARRAY['paseo'])`,
        [user.id, `Hola, soy ${user.full_name} y me encanta cuidar mascotas.`, user.district]
      );
    }

    await client.query('COMMIT');
    const token = signUserToken(user);

    res.status(201).json({
      token,
      user: {
        id: user.id,
        fullName: user.full_name,
        email: user.email,
        role: user.role,
        district: user.district
      }
    });
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') {
      return res.status(409).json({ error: 'El correo ya está registrado' });
    }
    res.status(500).json({ error: 'Error al registrar usuario' });
  } finally {
    client.release();
  }
});

// POST /api/auth/login
router.post('/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'Correo y contraseña requeridos' });
  }
  try {
    const result = await pool.query('SELECT * FROM usuarios WHERE email = $1', [email.toLowerCase().trim()]);
    const user = result.rows[0];
    if (!user || !user.password_hash) {
      return res.status(401).json({ error: 'Credenciales inválidas' });
    }
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Credenciales inválidas' });
    }
    const token = signUserToken(user);
    res.json({
      token,
      user: {
        id: user.id,
        fullName: user.full_name,
        email: user.email,
        role: user.role,
        district: user.district
      }
    });
  } catch {
    res.status(500).json({ error: 'Error interno al iniciar sesión' });
  }
});

// POST /api/auth/firebase
router.post('/firebase', async (req, res) => {
  const { firebaseUid, fullName, email, role, district } = req.body;
  if (!firebaseUid || !email) {
    return res.status(400).json({ error: 'Datos de Firebase incompletos' });
  }

  const safeEmail = email.toLowerCase().trim();
  const safeName = (fullName && fullName.trim()) ? fullName.trim() : safeEmail.split('@')[0];
  const chosenRole = ['dueno', 'cuidador'].includes(role) ? role : 'dueno';

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let existing = await client.query(
      'SELECT * FROM usuarios WHERE firebase_uid = $1 OR email = $2',
      [firebaseUid, safeEmail]
    );

    let user = existing.rows[0];
    if (!user) {
      const inserted = await client.query(
        `INSERT INTO usuarios (full_name, email, firebase_uid, role, district)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [safeName, safeEmail, firebaseUid, chosenRole, district || 'Miraflores']
      );
      user = inserted.rows[0];

      if (chosenRole === 'cuidador') {
        await client.query(
          `INSERT INTO perfiles_cuidador (user_id, bio, years_experience, hourly_rate, district, services_offered)
           VALUES ($1, $2, 1, 25.00, $3, ARRAY['paseo'])`,
          [user.id, `Hola, soy ${user.full_name} y me encanta cuidar mascotas.`, user.district]
        );
      }
    } else if (!user.firebase_uid) {
      await client.query('UPDATE usuarios SET firebase_uid = $1 WHERE id = $2', [firebaseUid, user.id]);
    }

    await client.query('COMMIT');
    const token = signUserToken(user);
    res.json({
      token,
      user: {
        id: user.id,
        fullName: user.full_name,
        email: user.email,
        role: user.role,
        district: user.district
      }
    });
  } catch {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'Error en autenticación con Firebase' });
  } finally {
    client.release();
  }
});

export default router;