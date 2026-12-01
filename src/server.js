import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';

import authRoutes from './routes/auth.routes.js';
import petsRoutes from './routes/pets.routes.js';
import sittersRoutes from './routes/sitters.routes.js';
import requestsRoutes from './routes/requests.routes.js';
import profileRoutes from './routes/profile.routes.js';

dotenv.config();
const app = express();

app.use(cors());
app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'CuidaPata API', currency: 'PEN' });
});

app.use('/api/auth', authRoutes);
app.use('/api/pets', petsRoutes);
app.use('/api/sitters', sittersRoutes);
app.use('/api/requests', requestsRoutes);
app.use('/api/profile', profileRoutes);

app.get('/', (_req, res) => {
  res.json({
    app: 'CuidaPata API',
    status: 'online',
    endpoints: ['/api/health', '/api/auth', '/api/pets', '/api/sitters', '/api/requests', '/api/profile']
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`CuidaPata API corriendo en http://0.0.0.0:${PORT}`);
});