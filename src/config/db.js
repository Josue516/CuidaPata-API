import mysql from 'mysql2/promise';
import dotenv from 'dotenv';

dotenv.config();

const rawUrl = process.env.DATABASE_URL || '';
const cleanUri = rawUrl.split('?')[0];
const isLocal = cleanUri.includes('localhost') || cleanUri.includes('127.0.0.1');

export const pool = mysql.createPool({
  uri: cleanUri,
  ssl: isLocal ? undefined : { rejectUnauthorized: false },
  allowPublicKeyRetrieval: isLocal ? true : undefined,
  waitForConnections: true,
  connectionLimit: 10
});
