import { db } from "./firebase.js";
import {
  collection,
  addDoc,
  getDocs,
  deleteDoc,
  doc
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

const assetsRef = collection(db, "assets");

export async function addAsset(data) {
  return await addDoc(assetsRef, data);
}

export async function getAssets() {
  return await getDocs(assetsRef);
}

export async function deleteAsset(id) {
  return await deleteDoc(doc(db, "assets", id));
}
