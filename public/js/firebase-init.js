// Shared Firebase app initialization. This config is safe to expose publicly —
// access control is enforced by Firestore/Storage security rules, not by
// hiding these values.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getFirestore,
  collection,
  doc,
  getDocs,
  getDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getStorage,
  ref,
  uploadBytes,
  getDownloadURL,
  deleteObject,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-storage.js";

const firebaseConfig = {
  projectId: "livsbakeshop",
  appId: "1:1008309797192:web:78cde25b32912578ecf37d",
  storageBucket: "livsbakeshop.firebasestorage.app",
  apiKey: "AIzaSyBCAa3USiLIXhUAq-hFjR3OZoP8_oMbKkk",
  authDomain: "livsbakeshop.firebaseapp.com",
  messagingSenderId: "1008309797192",
  measurementId: "G-BEFCKE2P6K",
};

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const auth = getAuth(app);
export const storage = getStorage(app);

export {
  collection,
  doc,
  getDocs,
  getDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  serverTimestamp,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  ref,
  uploadBytes,
  getDownloadURL,
  deleteObject,
};
