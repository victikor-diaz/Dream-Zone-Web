// Conexión a MongoDB compartida por todas las funciones.
import { MongoClient } from 'mongodb';
import { attachDatabasePool } from '@vercel/functions';
import type { CodedError } from './http.ts';
import type { StoreDb } from './documents.ts';

interface MongoCache {
  client: MongoClient | null;
  db: StoreDb | null;
  connecting: Promise<StoreDb> | null;
}
declare global {
  var __dzMongo: MongoCache | undefined;
}

const DEFAULT_DB = 'dreamzone';

// Un solo cliente por instancia: en Vercel varias invocaciones comparten instancia y lo reutilizan.
const cache: MongoCache = globalThis.__dzMongo ?? (globalThis.__dzMongo = { client: null, db: null, connecting: null });

// Devuelve la base de datos, conectando la primera vez.
export async function getDb(): Promise<StoreDb> {
  if (cache.db) return cache.db;
  if (cache.connecting) return cache.connecting;

  const uri = process.env.MONGODB_URI;
  if (!uri) {
    const err: CodedError = new Error('MONGODB_URI no está configurada');
    err.code = 'DZ_CONFIG';
    throw err;
  }

  const client = new MongoClient(uri, {
    appName: 'dream-zone-web',
    maxPoolSize: 10,
    maxIdleTimeMS: 5000,
    serverSelectionTimeoutMS: 8000,
  });
  attachDatabasePool(client);

  cache.connecting = client
    .connect()
    .then(() => {
      cache.client = client;
      cache.db = client.db(process.env.MONGODB_DB || DEFAULT_DB) as StoreDb;
      return cache.db;
    })
    .catch((err) => {
      cache.connecting = null;
      throw err;
    });

  return cache.connecting;
}

// Cierra la conexión; solo lo usan los scripts de consola.
export async function closeDb() {
  if (cache.client) await cache.client.close();
  cache.client = null;
  cache.db = null;
  cache.connecting = null;
}
