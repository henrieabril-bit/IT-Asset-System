import { initializeApp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

// Firebase config (FIXED)
const firebaseConfig = {
  apiKey: "AIzaSyBNt9IAlNSYNQrsf-BbSZk3sYPnG-APZUE",
  authDomain: "it-asset-system-6f639.firebaseapp.com",
  projectId: "it-asset-system-6f639",
  storageBucket: "it-asset-system-6f639.appspot.com", // ✅ FIXED
  messagingSenderId: "291256798438",
  appId: "1:291256798438:web:13135e6e77b73f55acbf27",
  measurementId: "G-418K67G0WP"
};

// Init Firebase
const app = initializeApp(firebaseConfig);

// Firestore DB
export const db = getFirestore(app);