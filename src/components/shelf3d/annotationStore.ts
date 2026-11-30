// Позначки читача в IndexedDB (таблиця annotations, ключ — id, пошук — за книжкою).
import { db } from '../../db';
import type { Annotation } from './annotations';

export function loadAnnotations(bookUuid: string): Promise<Annotation[]> {
  return db.annotations.where('bookUuid').equals(bookUuid).toArray();
}

export async function putAnnotations(list: Annotation[]): Promise<void> {
  if (list.length > 0) await db.annotations.bulkPut(list);
}

export async function deleteAnnotations(ids: string[]): Promise<void> {
  if (ids.length > 0) await db.annotations.bulkDelete(ids);
}
