/* ================================================================
   Firebase web config — AUTHENTICATION ONLY (admin panel login)
   ================================================================
   এই ফাইল শুধু admin panel-এর "Continue with Google" লগইনের জন্য।
   এখানে কোনো database বা secret নেই:
   - Web API key হলো পাবলিক identifier (কাউকে ডেটা দেয় না)
   - Firestore rules সম্পূর্ণ বন্ধ (allow read, write: if false),
     তাই এই key দিয়ে কেউ কোনো ডেটা দেখতে/বদলাতে পারবে না।
   - সব ডেটা শুধু Cloudflare Worker পড়ে/লেখে (service account দিয়ে)।

   👇 Firebase Console → Project settings (⚙️) → General →
      "Your apps" → Web app → Config — সেখান থেকে apiKey ও appId
      কপি করে নিচের দুটি লাইনে পেস্ট করুন।
   ================================================================ */
window.CAT_AJIL_FIREBASE_CONFIG = {
  apiKey: "AIzaSyDVarpk546vEny0r5Jt9s7GnlC-havhsCc",        // 👈 এখানে পেস্ট করুন (AIza... দিয়ে শুরু)
  authDomain: "cat-ajil.firebaseapp.com",
  projectId: "cat-ajil",
  storageBucket: "cat-ajil.firebasestorage.app",
  messagingSenderId: "307366337355",
  appId: "1:307366337355:web:8ef09cb90cf1806cda26ce"           // 👈 এখানে পেস্ট করুন (1:1047608...:web:...)
};