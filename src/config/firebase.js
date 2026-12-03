import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import fs from 'fs';
import path from 'path';

let serviceAccount = null;

if (process.env.FIREBASE_SERVICE_ACCOUNT) {
  serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  if (serviceAccount.private_key) {
    serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, '\n');
  }
}
 else {
  const localPath = path.resolve('firebase-service-account.json');
  if (fs.existsSync(localPath)) {
    serviceAccount = JSON.parse(fs.readFileSync(localPath, 'utf8'));
  }
}

let firebaseListo = false;

if (serviceAccount) {
  if (!getApps().length) {
    initializeApp({
      credential: cert(serviceAccount)
    });
  }
  firebaseListo = true;
}

export const firebaseAuth = firebaseListo ? getAuth() : null;
export { firebaseListo };
