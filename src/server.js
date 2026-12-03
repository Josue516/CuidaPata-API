import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';

import authRoutes from './routes/auth.routes.js';
import petsRoutes from './routes/pets.routes.js';
import sittersRoutes from './routes/sitters.routes.js';
import requestsRoutes from './routes/requests.routes.js';
import profileRoutes from './routes/profile.routes.js';
import adminRoutes from './routes/admin.routes.js';

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

// Panel web estático para administradores
app.use('/admin', express.static('public/admin'));

app.get('/', (_req, res) => {
  res.json({
    app: 'CuidaPata API',
    status: 'online',
    database: 'MySQL',
    endpoints: ['/api/health', '/api/auth', '/api/pets', '/api/sitters', '/api/requests', '/api/profile', '/api/admin']
  });
});

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'CuidaPata API', currency: 'PEN' });
});

app.use('/api/auth', authRoutes);
app.use('/api/pets', petsRoutes);
app.use('/api/sitters', sittersRoutes);
app.use('/api/requests', requestsRoutes);
app.use('/api/profile', profileRoutes);
app.use('/api/admin', adminRoutes);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`CuidaPata API corriendo en http://localhost:${PORT}`);
});
