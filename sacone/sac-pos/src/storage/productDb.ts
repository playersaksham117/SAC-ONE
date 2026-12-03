import { openDatabaseAsync } from 'expo-sqlite';
import { sqlProductStore } from './productRepo';

/** Phones: the catalogue in SQLite (sacpos.db, in the app's own files). Web: productDb.web.ts. */
export const productStore = sqlProductStore(() => openDatabaseAsync('sacpos.db'));
