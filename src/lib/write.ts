import * as fs from 'firebase/firestore'
import { preview, PREVIEW_BLOCKED } from './preview'
import { toast } from './data'

/** The only place pages may get Firestore write functions from: a preview must never change real records. */
function live() {
  if (!preview.get()) return true
  toast(PREVIEW_BLOCKED)
  return false
}
const skipped = () => Promise.resolve()
export const setDoc = ((...a: Parameters<typeof fs.setDoc>) => (live() ? fs.setDoc(...a) : skipped())) as typeof fs.setDoc
export const updateDoc = ((...a: Parameters<typeof fs.updateDoc>) => (live() ? fs.updateDoc(...a) : skipped())) as typeof fs.updateDoc
export const deleteDoc = ((ref: fs.DocumentReference) => (live() ? fs.deleteDoc(ref) : skipped())) as typeof fs.deleteDoc
export const addDoc = ((ref: fs.CollectionReference, data: fs.DocumentData) => (live() ? fs.addDoc(ref, data) : Promise.resolve(fs.doc(ref)))) as typeof fs.addDoc
export const writeBatch = ((db: fs.Firestore) => {
  const batch = fs.writeBatch(db), commit = batch.commit.bind(batch)
  batch.commit = () => (live() ? commit() : skipped())
  return batch
}) as typeof fs.writeBatch
