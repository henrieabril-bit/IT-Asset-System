import { db } from "./firebase.js";
import {
  collection,
  addDoc,
  getDoc,
  getDocs,
  deleteDoc,
  updateDoc,
  doc,
  setDoc,
  query,
  where,
  onSnapshot,
  writeBatch,
  serverTimestamp,
  deleteField
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

import {
  escapeHtml,
  toMillis,
  formatDate,
  findValue,
  isValidSerial,
  groupDuplicateSerials
} from "./utils.js";

const assetsRef = collection(db, "assets");
const usersRef = collection(db, "users");

let allAssets = [];
let allUsers = [];
let pendingImportRows = [];
let analyticsChart = null;
let currentEditId = null;
let deleteTargetId = null;
let currentUser = null;
let editingUserId = null;

/* ================= HELPERS ================= */
function bytesToHex(bytes) {
  return Array.from(bytes).map(b => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  }
  return bytes;
}

async function hashPassword(password, saltHex) {
  const salt = saltHex
    ? hexToBytes(saltHex)
    : crypto.getRandomValues(new Uint8Array(16));

  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 210000, hash: "SHA-256" },
    keyMaterial,
    256
  );

  return { hash: bytesToHex(new Uint8Array(bits)), salt: bytesToHex(salt) };
}

function serialNumberExists(serial, excludeId = null) {
  if (!isValidSerial(serial)) return false;

  const key = String(serial).trim().toLowerCase();

  return allAssets.some(asset =>
    asset.id !== excludeId &&
    String(asset.serialNumber || "").trim().toLowerCase() === key
  );
}

/* Chart.js dark-theme defaults */
if (typeof Chart !== "undefined") {
  Chart.defaults.color = "#8b93a7";
  Chart.defaults.borderColor = "rgba(255,255,255,0.06)";
  Chart.defaults.font.family = "Inter, system-ui, sans-serif";
}

/* Surface unexpected errors instead of failing silently */
window.addEventListener("unhandledrejection", (event) => {
  console.error("UNHANDLED ERROR:", event.reason);
  showToast("Something went wrong. Please try again.", "error");
});

document.addEventListener("DOMContentLoaded", () => {
  const passInput = document.getElementById("loginPass");

  passInput.addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      login(); // triggers your existing login function
    }
  });

  const userInput = document.getElementById("loginUser");

  userInput.addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      login();
    }
  });
});

function getRole() {
  return (currentUser?.role || "").toLowerCase().trim();
}

function isAdmin() {
  return getRole() === "admin";
}

function isStaff() {
  return getRole() === "staff";
}

function canManageAssets() {
  return isAdmin() || isStaff();
}


function updateAddButtonUI() {
  const btn = document.getElementById("addAssetBtn");

  if (!btn) return;

  const allowed = currentUser?.role === "admin" || currentUser?.role === "staff";

  btn.style.display = allowed ? "block" : "none";
}

/* ================= ADD USER ================= */
window.openAddUser = function () {
  editingUserId = null;

  document.getElementById("userUsername").value = "";
  document.getElementById("userPassword").value = "";
  document.getElementById("userRole").value = "staff";

  document.getElementById("userModalTitle").innerText = "Add User";
  document.getElementById("userModal").style.display = "flex";
};

window.openLoginModal = function () {
  document.getElementById("loginModal").style.display = "flex";
  document.body.classList.add("modal-open");

  // CLEAR INPUTS EVERY TIME MODAL OPENS
  document.getElementById("loginUser").value = "";
  document.getElementById("loginPass").value = "";
  document.getElementById("loginError").innerText = "";

  document.getElementById("loginUser")?.focus();
};

window.closeLoginModal = function () {
  document.getElementById("loginModal").style.display = "none";
  document.body.classList.remove("modal-open");

  document.getElementById("loginUser").value = "";
  document.getElementById("loginPass").value = "";
  document.getElementById("loginError").innerText = "";
};

window.selectedFolder = null;

const menu = document.getElementById("folderMenu");

document.addEventListener("click", () => {
  menu.style.display = "none";
});

/* ================= LOGIN ================= */
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_MS = 60000;

function loginLockKey(username) {
  return `loginAttempts:${username.toLowerCase()}`;
}

function getLoginLockSeconds(username) {
  try {
    const raw = JSON.parse(localStorage.getItem(loginLockKey(username)) || "null");

    if (raw?.lockedUntil && raw.lockedUntil > Date.now()) {
      return Math.ceil((raw.lockedUntil - Date.now()) / 1000);
    }

    return 0;
  } catch (e) {
    return 0;
  }
}

function recordLoginFailure(username) {
  const key = loginLockKey(username);
  let raw = { count: 0, lockedUntil: 0 };

  try {
    raw = JSON.parse(localStorage.getItem(key) || "null") || raw;
  } catch (e) {}

  raw.count += 1;

  if (raw.count >= MAX_LOGIN_ATTEMPTS) {
    raw.lockedUntil = Date.now() + LOCKOUT_MS;
    raw.count = 0;
  }

  localStorage.setItem(key, JSON.stringify(raw));
}

function clearLoginFailures(username) {
  localStorage.removeItem(loginLockKey(username));
}

window.login = async function () {
  const u = document.getElementById("loginUser").value.trim();
  const p = document.getElementById("loginPass").value;
  const errorEl = document.getElementById("loginError");
  const loginBtn = document.getElementById("loginBtn");

  errorEl.innerText = "";

  if (!u || !p) {
    errorEl.innerText = "Enter username and password";
    return;
  }

  const lockSeconds = getLoginLockSeconds(u);

  if (lockSeconds) {
    errorEl.innerText = `Too many attempts. Try again in ${lockSeconds}s`;
    return;
  }

  try {
    const snapshot = await getDocs(query(usersRef, where("username", "==", u)));

    if (snapshot.empty) {
      recordLoginFailure(u);
      errorEl.innerText = "Invalid credentials";
      return;
    }

    const userDoc = snapshot.docs[0];
    const user = { id: userDoc.id, ...userDoc.data() };

    let valid = false;

    if (user.passwordHash && user.passwordSalt) {
      const { hash } = await hashPassword(p, user.passwordSalt);
      valid = hash === user.passwordHash;
    } else if (user.password) {
      valid = user.password === p;

      // Upgrade legacy plaintext password on first successful login
      if (valid) {
        const { hash, salt } = await hashPassword(p);

        await updateDoc(doc(db, "users", user.id), {
          passwordHash: hash,
          passwordSalt: salt,
          password: deleteField()
        });
      }
    }

    if (!valid) {
      recordLoginFailure(u);
      errorEl.innerText = "Invalid credentials";
      return;
    }

    clearLoginFailures(u);

    currentUser = {
      id: user.id,
      username: user.username,
      role: (user.role || "").toLowerCase().trim()
    };

    localStorage.setItem("user", JSON.stringify(currentUser));

    await logActivity("LOGIN", "User logged in");

    loginBtn.style.display = "none";

    closeLoginModal();
    showSection("dashboard");
    await loadAssets();
    applyUserToUI(currentUser);
  } catch (err) {
    console.error("LOGIN ERROR:", err);
    errorEl.innerText = "Login failed. Please try again.";
  }
};

/* ================= LOGOUT ================= */
window.logout = async function () {
  try {
    await logActivity("LOGOUT", "User logged out");
  } catch (e) {}

  localStorage.removeItem("user");
  currentUser = null;

  resetUI();
  setGuestMode();

  showSection("dashboard");
};

function resetUI() {
  document.getElementById("usernameLabel").innerText = "Guest";
  document.getElementById("roleLabel").innerText = "Not logged in";
  document.getElementById("avatar").innerText = "U";

  const topUser = document.getElementById("topUser");
  if (topUser) topUser.innerText = "Guest";

  document.getElementById("loginBtn").style.display = "flex";

  const adminLink = document.getElementById("adminLink");
  const usersLink = document.getElementById("usersLink");
  const changePassLink = document.getElementById("changePassLink");

  if (adminLink) adminLink.style.display = "none";
  if (usersLink) usersLink.style.display = "none";
  if (changePassLink) changePassLink.style.display = "none";
}

function closeAllModals() {
  document.querySelectorAll(".modal").forEach((modal) => {
    modal.style.display = "none";
  });

  document.body.classList.remove("modal-open");

  if (!currentUser) {
    document.getElementById("loginBtn").style.display = "flex";
  }
}

/* ================= MOBILE SIDEBAR ================= */
window.toggleSidebar = function (force) {
  const sidebar = document.getElementById("sidebar");
  const overlay = document.getElementById("sidebarOverlay");
  const toggle = document.getElementById("menuToggle");

  if (!sidebar) return;

  const open = typeof force === "boolean"
    ? force
    : !sidebar.classList.contains("open");

  sidebar.classList.toggle("open", open);
  overlay?.classList.toggle("show", open);
  toggle?.setAttribute("aria-expanded", String(open));
};

document.getElementById("menuToggle")?.addEventListener("click", () => {
  toggleSidebar();
});

window.loadLogs = async function () {

  const snap = await getDocs(collection(db, "logs"));

  const logs = snap.docs
  .map(d => d.data())
  .sort((a, b) => toMillis(b.time) - toMillis(a.time))
  .slice(0, 10); // ONLY LAST 10

  const container = document.getElementById("activityLog");

  if (!container) return;

  container.innerHTML = logs.map(log => `
  <div class="log-card ${escapeHtml((log.type || "").toLowerCase().replace(/\s+/g, "-"))}">

    <div class="log-top">
      ${escapeHtml(log.user)} • ${escapeHtml(log.role)}
    </div>

    <div class="log-type">
      ${escapeHtml(log.type)}
    </div>

    <div class="log-action">
      ${escapeHtml(log.action)}
    </div>

    <div class="log-time">
      ${formatDate(log.time)}
    </div>

  </div>
`).join("");
};

function setGuestMode() {
  resetUI();
  currentUser = null;
}


async function logActivity(type, action, details = "") {

  if (!currentUser) return;

  await addDoc(collection(db, "logs"), {
    type: type,
    action: action,
    details: details,
    user: currentUser.username,
    role: currentUser.role,
    time: Date.now()
  });
}

window.showSection = function (id) {

  const user = JSON.parse(localStorage.getItem("user"));
  const role = user?.role?.toLowerCase().trim();

  // 🔥 UI: active sidebar highlight (SAFE)
  document.querySelectorAll(".sidebar a")
    .forEach(a => a.classList.remove("active"));

  document.querySelector(`[onclick="showSection('${id}')"]`)
    ?.classList.add("active");

  // 🔥 UI: page title (SAFE, optional)
  const titles = {
    dashboard: "Dashboard",
    assets: "Assets",
    add: "Add Asset",
    reports: "Reports",
    admin: "Activity Log",
    users: "Manage Users"
  };

  const title = document.getElementById("pageTitle");
  if (title) {
    title.innerText = titles[id] || id;
  }

  toggleSidebar(false);

  // 🔐 ACCESS CONTROL (KEEP ORIGINAL LOGIC)
  if (id === "admin" || id === "users") {
    if (!requireRole(["admin"])) return;
  }

  if (id === "add") {
    if (!requireRole(["admin", "staff"])) return;
  }

  // SECTION SWITCHING (KEEP ORIGINAL LOGIC)
  document.querySelectorAll(".section").forEach(sec => {
    sec.classList.remove("active");
    sec.style.display = "none";
  });

  const target = document.getElementById(id);
  if (!target) return;

  target.classList.add("active");
  target.style.display = "block";

  // DATA LOADERS (KEEP ORIGINAL LOGIC)
  if (id === "admin") loadLogs();
  if (id === "users") loadUsers();
  if (id === "reports") loadReports();
};

/* ================= INIT ================= */
function initAuth() {
  const savedUser = localStorage.getItem("user");

  resetUI(); // IMPORTANT FIX (always start clean)

  if (!savedUser) {
    setGuestMode();
    return;
  }

  const user = JSON.parse(savedUser);
  user.role = (user.role || "").toLowerCase().trim();

  // Never keep credentials in the stored session
  delete user.password;
  delete user.passwordHash;
  delete user.passwordSalt;

  currentUser = user;

  applyUserToUI(user);
}

async function initApp() {
  await loadAssets();
  updateDashboard(allAssets);
  updateCharts(allAssets, "status");
  renderAssets(allAssets);
  renderRecent(allAssets);
}

window.addEventListener("DOMContentLoaded", async () => {
  initAuth();
  lockSidebarByRole();

  document.getElementById("chartType")?.addEventListener("change", (e) => {
    updateCharts(allAssets, e.target.value);
  });

  document.getElementById("searchInput")?.addEventListener("input", filterAssets);
  document.getElementById("globalSearch")?.addEventListener("input", filterAssets);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeAllModals();
  });

  document.querySelectorAll(".modal").forEach((modal) => {
    modal.addEventListener("click", (e) => {
      if (e.target === modal) closeAllModals();
    });
  });

  startAssetListener();
  protectInitialRoute();
});

function canEdit() {
  return canManageAssets();
}

/* ================= ROUTE PROTECTION ================= */
function requireLogin() {
  showToast("🔒 You must log in first", "warning");

  setTimeout(() => {
    openLoginModal();
  }, 500);
}

function requireRole(allowedRoles = []) {
  const user = JSON.parse(localStorage.getItem("user"));

  if (!user) {
    showSection("dashboard");
    requireLogin();
    return false;
  }

  const role = (user.role || "").toLowerCase().trim();

  if (!allowedRoles.includes(role)) {
    showToast("Access denied: insufficient permissions", "error");
    showSection("dashboard");
    return false;
  }

  return true;
}

function protectInitialRoute() {
  const user = JSON.parse(localStorage.getItem("user"));
  const role = user?.role?.toLowerCase().trim();

  const currentSection =
    document.querySelector(".section.active")?.id;

  if (!user) return;

  if ((currentSection === "admin" || currentSection === "users") && role !== "admin") {
    showToast("Access denied", "error");
    showSection("dashboard");
  }
}

function lockSidebarByRole() {
  const user = JSON.parse(localStorage.getItem("user"));
  const role = user?.role?.toLowerCase().trim();

  const adminLink = document.getElementById("adminLink");
  const usersLink = document.getElementById("usersLink");

  if (!adminLink || !usersLink) return;

  const isAdmin = role === "admin";

  adminLink.style.display = isAdmin ? "block" : "none";
  usersLink.style.display = isAdmin ? "block" : "none";
}


/* ================= LOAD ================= */
function applyUserToUI(user) {
  currentUser = user;

  document.getElementById("usernameLabel").innerText = user.username;
  document.getElementById("roleLabel").innerText = user.role;
  document.getElementById("avatar").innerText =
    user.username.charAt(0).toUpperCase();

  const topUser = document.getElementById("topUser");
  if (topUser) topUser.innerText = user.username;

  document.getElementById("loginBtn").style.display = "none";

  const changePassLink = document.getElementById("changePassLink");
  if (changePassLink) changePassLink.style.display = "flex";

  updateAdminSidebar(user.role);
  updateAddButtonUI();
}

function updateAdminSidebar(role) {
  const isAdmin = role === "admin";

  const adminLink = document.getElementById("adminLink");
  const usersLink = document.getElementById("usersLink");

  if (!adminLink || !usersLink) return;

  if (isAdmin) {
    adminLink.style.display = "block";
    usersLink.style.display = "block";
  } else {
    adminLink.style.display = "none";
    usersLink.style.display = "none";
  }
}

async function loadAssets() {
  try {
    const snapshot = await getDocs(assetsRef);

    allAssets = snapshot.docs.map(d => ({
      id: d.id,
      ...d.data()
    }));
  } catch (err) {
    console.error("FIRESTORE ERROR:", err);
    showToast("Failed to load assets", "error");
  }

  renderAll();
}

/* Real-time updates: the UI refreshes whenever Firestore changes */
function startAssetListener() {
  onSnapshot(assetsRef, (snapshot) => {
    allAssets = snapshot.docs.map(d => ({
      id: d.id,
      ...d.data()
    }));

    renderAll();
  }, (err) => {
    console.error("ASSET LISTENER ERROR:", err);
    loadAssets();
  });
}

function renderAll() {
  updateDashboard(allAssets);
  updateCharts(
    allAssets,
    document.getElementById("chartType")?.value || "status"
  );
  renderAssets(allAssets);
  renderRecent(allAssets);
  populateCategoryFilter();
  populateAssetOptions();
  renderDataHealth();
}

/* ================= DATA HEALTH ================= */
function getDuplicateSerialGroups() {
  return groupDuplicateSerials(allAssets);
}

function renderDataHealth() {
  const badge = document.getElementById("healthBadge");
  const text = document.getElementById("healthText");

  if (!badge || !text) return;

  const duplicates = getDuplicateSerialGroups();

  if (duplicates.length === 0) {
    badge.innerText = "OK";
    badge.className = "health-badge ok";
    text.innerText = "No duplicate serial numbers detected.";
    return;
  }

  const extra = duplicates.reduce((sum, [, items]) => sum + (items.length - 1), 0);

  badge.innerText = `${duplicates.length} issue${duplicates.length > 1 ? "s" : ""}`;
  badge.className = "health-badge warn";
  text.innerText = `${duplicates.length} duplicated serial number${duplicates.length > 1 ? "s" : ""} (${extra} extra record${extra > 1 ? "s" : ""}). Review them to keep your inventory accurate.`;
}

window.showDuplicateSerials = function () {
  const duplicates = getDuplicateSerialGroups();

  const modal = document.getElementById("breakdownModal");
  const title = document.getElementById("breakdownTitle");
  const content = document.getElementById("breakdownContent");

  if (!modal || !title || !content) return;

  title.innerText = "Duplicate Serial Numbers";

  if (duplicates.length === 0) {
    content.innerHTML = `<p class="text-muted">No duplicate serial numbers found.</p>`;
  } else {
    content.innerHTML = `
      <div class="table-scroll">
        <table>
          <tr>
            <th scope="col">Serial</th>
            <th scope="col">Count</th>
            <th scope="col">Assets</th>
          </tr>

          ${duplicates.map(([sn, items]) => `
            <tr>
              <td>${escapeHtml(sn)}</td>
              <td>${items.length}</td>
              <td>
                ${items.map(a =>
                  escapeHtml(a.assetName || "Unnamed") +
                  (a.department ? ` (${escapeHtml(a.department)})` : "")
                ).join("<br>")}
              </td>
            </tr>
          `).join("")}
        </table>
      </div>
    `;
  }

  modal.style.display = "flex";
};

/* ================= Dashboard ================= */
function updateDashboard(data){

  document.getElementById("totalAssets").innerText =
    data.length;

  const status = (s) =>
    data.filter(a => a.status === s).length;

  document.getElementById("activeCount").innerText = status("Active");
  document.getElementById("repairCount").innerText = status("Repair");
  document.getElementById("retiredCount").innerText = status("Retired");
}

window.showBreakdown = function(type) {

  const modal = document.getElementById("breakdownModal");
  const title = document.getElementById("breakdownTitle");
  const content = document.getElementById("breakdownContent");

  let filtered = allAssets;

  if(type !== "all"){
    filtered = allAssets.filter(a => a.status === type);
  }

  // group by category
  const grouped = {};

  filtered.forEach(a => {
    const cat = a.category || "Unknown";
    if(!grouped[cat]) grouped[cat] = [];
    grouped[cat].push(a);
  });

  title.innerText =
    type === "all"
      ? "Total Assets Breakdown"
      : `${type} Assets Breakdown`;

  content.innerHTML = `
    <table>
      <tr>
        <th>Category</th>
        <th>Count</th>
      </tr>

      ${Object.keys(grouped).map(cat => `
        <tr>
          <td>${escapeHtml(cat)}</td>
          <td>${grouped[cat].length}</td>
        </tr>
      `).join("")}
    </table>
  `;

  modal.style.display = "flex";
};

window.closeBreakdown = function(){
  document.getElementById("breakdownModal").style.display = "none";
};

/* ================= RECENTLY ADDED ================= */
function renderRecent(data){

  const container =
    document.getElementById("recentAssets");

  if(!container) return;

  const recent = data
    .filter(a => a.createdAt)
    .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))
    .slice(0, 5);

  if(recent.length === 0){
    container.innerHTML = "No recently added assets.";
    return;
  }

  container.innerHTML = `
    <table class="recent-table">
      <tr>
        <th>Name</th>
        <th>SN</th>
        <th>Brand</th>
        <th>Dept</th>
        <th>Date</th>
      </tr>

      ${recent.map(a => `
        <tr>
          <td>${escapeHtml(a.assetName)}</td>
          <td>${escapeHtml(a.serialNumber)}</td>
          <td>${escapeHtml(a.brandModel)}</td>
          <td>${escapeHtml(a.department)}</td>
          <td>${formatDate(a.createdAt)}</td>
        </tr>
      `).join("")}
    </table>
  `;
}
/* ================= SEARCH ================= */
function filterAssets(e) {
  const q = e.target.value.toLowerCase().trim();

  const filtered = allAssets.filter(a =>
    [a.assetName, a.serialNumber, a.brandModel, a.department, a.category, a.status]
      .some(value => String(value || "").toLowerCase().includes(q))
  );

  renderAssets(filtered);
}

/* ================= SUGGESTION ================= */
function showToast(message, type = "success") {
  const toast = document.getElementById("toast");
  if (!toast) return;

  toast.innerText = message;

  // reset classes
  toast.className = "toast";

  // add type + show
  toast.classList.add(type);
  toast.classList.add("show");

  setTimeout(() => {
    toast.classList.remove("show");
  }, 2500);
}

function showAccessDenied(action = "perform this action") {

  showToast(
    `🔒 You do not have permission to ${action}`,
    "error"
  );

}

/* ================= ADD ================= */
window.addAsset = async function () {

  const name = document.getElementById("assetName").value.trim();
  const sn = document.getElementById("serialNumber").value.trim();
  const brand = document.getElementById("brandModel").value.trim();
  const dept = document.getElementById("department").value;
  const cat = document.getElementById("category").value.trim();
  const stat = document.getElementById("status").value;

  if (!cat) {
    showToast("Please select a category", "warning");
    return;
  }

  if (!name || !sn) {
    showToast("Please fill required fields", "warning");
    return;
  }

  if (serialNumberExists(sn)) {
    showToast("Serial number already exists", "error");
    return;
  }

  try {
    await addDoc(assetsRef, {
      assetName: name,
      serialNumber: sn,
      brandModel: brand || "N/A",
      department: dept || "N/A",
      category: cat,
      status: stat || "Active",

      createdAt: serverTimestamp()
    });

    await logActivity(
      "ADD",
      "Added asset",
      `${name} (SN: ${sn})`
    );

    // clear inputs
    document.getElementById("assetName").value = "";
    document.getElementById("serialNumber").value = "";
    document.getElementById("brandModel").value = "";

    showToast("Asset added successfully", "success");
  } catch (err) {
    console.error(err);
    showToast("Error adding asset", "error");
  }
};

/* ================= EDIT ================= */
window.openEdit = function (id) {
  if (!canEdit()) {
    showToast("You do not have permission to edit assets", "error");
    return;
  }

  const asset = allAssets.find(a => a.id === id);
  if (!asset) return;

  currentEditId = id;

  document.getElementById("editName").value = asset.assetName || "";
  document.getElementById("editSN").value = asset.serialNumber || "";
  document.getElementById("editBrandModel").value = asset.brandModel || "";
  document.getElementById("editDepartment").value = asset.department || "";
  document.getElementById("editCategory").value = asset.category || "";
  document.getElementById("editStatus").value = asset.status || "Active";

  document.getElementById("editModal").style.display = "flex";
};

window.saveEdit = async function () {
  if (!currentEditId) return;

  if (!canEdit()) {
    showToast("You do not have permission to edit assets", "error");
    return;
  }

  const name = document.getElementById("editName").value.trim();
  const sn = document.getElementById("editSN").value.trim();

  if (!name || !sn) {
    showToast("Asset name and serial number are required", "warning");
    return;
  }

  if (serialNumberExists(sn, currentEditId)) {
    showToast("Serial number already exists", "error");
    return;
  }

  try {
    await updateDoc(doc(db, "assets", currentEditId), {
      assetName: name,
      serialNumber: sn,
      brandModel: document.getElementById("editBrandModel").value.trim(),
      department: document.getElementById("editDepartment").value || "N/A",
      category: document.getElementById("editCategory").value || "Uncategorized",
      status: document.getElementById("editStatus").value
    });

    await logActivity("EDIT", "Updated asset", name);

    closeModal();
    showToast("Asset updated", "success");
  } catch (err) {
    console.error(err);
    showToast("Failed to update asset", "error");
  }
};


/* ================= MANAGE USERS ================= */
window.saveUser = async function () {
  const username = document.getElementById("userUsername").value.trim();
  const password = document.getElementById("userPassword").value;
  const role = document.getElementById("userRole").value;

  if (!username) {
    showToast("Username is required", "warning");
    return;
  }

  if (!editingUserId && !password) {
    showToast("Password is required for new users", "warning");
    return;
  }

  try {
    const duplicate = allUsers.some(u =>
      u.username.toLowerCase() === username.toLowerCase() &&
      u.id !== editingUserId
    );

    if (duplicate) {
      showToast("Username already exists", "error");
      return;
    }

    const data = { username, role };

    if (password) {
      const { hash, salt } = await hashPassword(password);

      data.passwordHash = hash;
      data.passwordSalt = salt;

      if (editingUserId) {
        data.password = deleteField();
      }
    }

    if (editingUserId) {
      await setDoc(doc(db, "users", editingUserId), data, { merge: true });
      await logActivity("EDIT USER", "Updated user", username);
    } else {
      await addDoc(usersRef, data);
      await logActivity("ADD USER", "Added user", username);
    }

    closeUserModal();
    await loadUsers();
  } catch (err) {
    console.error(err);
    showToast("Failed to save user", "error");
  }
};

window.loadUsers = async function () {
  try {
    const snap = await getDocs(usersRef);

    allUsers = snap.docs.map(d => ({
      id: d.id,
      ...d.data()
    }));

    const container = document.getElementById("userList");
    if (!container) return;

    container.innerHTML = `
      <table class="asset-table">
        <tr>
          <th scope="col">Username</th>
          <th scope="col">Role</th>
          <th scope="col">Action</th>
        </tr>

        ${allUsers.map(u => `
          <tr>
            <td>${escapeHtml(u.username)}</td>
            <td>${escapeHtml(u.role)}</td>
            <td>
              <button class="btn small secondary" onclick="editUser('${u.id}')">Edit</button>
              <button class="btn small danger" onclick="deleteUser('${u.id}')">Delete</button>
            </td>
          </tr>
        `).join("")}
      </table>
    `;
  } catch (err) {
    console.error(err);
    showToast("Failed to load users", "error");
  }
};

window.editUser = function (id) {
  const user = allUsers.find(u => u.id === id);
  if (!user) return;

  editingUserId = id;

  document.getElementById("userUsername").value = user.username || "";
  document.getElementById("userPassword").value = "";
  document.getElementById("userRole").value = user.role || "staff";

  document.getElementById("userModalTitle").innerText = "Edit User";
  document.getElementById("userModal").style.display = "flex";
};

window.deleteUser = async function (id) {
  const user = allUsers.find(u => u.id === id);
  if (!user) return;

  if (currentUser && user.id === currentUser.id) {
    showToast("You cannot delete your own account", "error");
    return;
  }

  const adminCount = allUsers.filter(
    u => (u.role || "").toLowerCase() === "admin"
  ).length;

  if ((user.role || "").toLowerCase() === "admin" && adminCount <= 1) {
    showToast("Cannot delete the last admin", "error");
    return;
  }

  if (!confirm(`Delete user "${user.username}"?`)) return;

  try {
    await deleteDoc(doc(db, "users", id));
    await logActivity("DELETE USER", "Deleted user", user.username);
    await loadUsers();
  } catch (err) {
    console.error(err);
    showToast("Failed to delete user", "error");
  }
};

/* ================= CHANGE OWN PASSWORD ================= */
window.openChangePassword = function () {
  if (!currentUser?.id) {
    showToast("Please log in again to change your password", "warning");
    return;
  }

  ["currentPassword", "newPassword", "confirmPassword"].forEach(id => {
    document.getElementById(id).value = "";
  });

  document.getElementById("passwordModal").style.display = "flex";
};

window.closePasswordModal = function () {
  document.getElementById("passwordModal").style.display = "none";
};

window.changePassword = async function () {
  if (!currentUser?.id) return;

  const current = document.getElementById("currentPassword").value;
  const next = document.getElementById("newPassword").value;
  const confirmation = document.getElementById("confirmPassword").value;

  if (!current || !next || !confirmation) {
    showToast("Fill in all password fields", "warning");
    return;
  }

  if (next.length < 6) {
    showToast("New password must be at least 6 characters", "warning");
    return;
  }

  if (next !== confirmation) {
    showToast("New passwords do not match", "error");
    return;
  }

  try {
    const snap = await getDoc(doc(db, "users", currentUser.id));

    if (!snap.exists()) {
      showToast("User not found", "error");
      return;
    }

    const data = snap.data();
    let valid = false;

    if (data.passwordHash && data.passwordSalt) {
      const { hash } = await hashPassword(current, data.passwordSalt);
      valid = hash === data.passwordHash;
    } else if (data.password) {
      valid = data.password === current;
    }

    if (!valid) {
      showToast("Current password is incorrect", "error");
      return;
    }

    const { hash, salt } = await hashPassword(next);

    await updateDoc(doc(db, "users", currentUser.id), {
      passwordHash: hash,
      passwordSalt: salt,
      password: deleteField()
    });

    await logActivity("EDIT USER", "Changed own password", currentUser.username);

    closePasswordModal();
    showToast("Password updated", "success");
  } catch (err) {
    console.error(err);
    showToast("Failed to update password", "error");
  }
};

window.closeModal = function () {
  document.getElementById("editModal").style.display = "none";
};


window.closeUserModal = function () {
  document.getElementById("userModal").style.display = "none";
};

/* ================= DELETE ================= */
window.deleteAsset = function (id) {
  if (!canEdit()) {
    showToast("You do not have permission to delete assets", "error");
    return;
  }

  deleteTargetId = id;
  document.getElementById("confirmModal").style.display = "flex";
};

document.getElementById("confirmYes")?.addEventListener("click", async () => {
  if (!deleteTargetId) return;

  try {
    await deleteDoc(doc(db, "assets", deleteTargetId));

    await logActivity(
      "DELETE",
      "Deleted asset",
      `ID: ${deleteTargetId}`
    );

    showToast("Asset deleted", "success");
  } catch (err) {
    console.error(err);
    showToast("Failed to delete asset", "error");
  } finally {
    deleteTargetId = null;
    document.getElementById("confirmModal").style.display = "none";
  }
});

window.closeConfirm = function () {
  document.getElementById("confirmModal").style.display = "none";
};

/* ================= TOGGLE ================= */
window.toggleCategory = function (headerOrCat) {
  if (typeof headerOrCat === "string") {
    const header = Array.from(document.querySelectorAll(".category-header"))
      .find(h => h.dataset.category === headerOrCat);

    if (header) toggleCategory(header);
    return;
  }

  const body = headerOrCat.nextElementSibling;
  if (!body || !body.classList.contains("category-body")) return;

  body.classList.toggle("open");
};

/* ================= CHART ================= */
function updateCharts(data, type) {
  const ctx = document.getElementById("analyticsChart");
  if (!ctx) return;

  if (analyticsChart) {
    analyticsChart.destroy();
    analyticsChart = null;
  }

  const map = {};

  data.forEach(a => {
    const key = a[type] || "Unknown";
    map[key] = (map[key] || 0) + 1;
  });

  if (Object.keys(map).length === 0) return;

  const palette = [
    "#5b8cff", "#22c55e", "#f59e0b", "#ef4444",
    "#a855f7", "#06b6d4", "#f472b6", "#eab308"
  ];

  analyticsChart = new Chart(ctx, {
    type: type === "status" ? "doughnut" : "bar",
    data: {
      labels: Object.keys(map),
      datasets: [{
        data: Object.values(map),
        backgroundColor: palette,
        borderWidth: 0,
        borderRadius: type === "status" ? 0 : 8
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: type === "status" ? "62%" : undefined,
      plugins: {
        legend: {
          position: type === "status" ? "right" : "top"
        }
      },
      scales: type === "status" ? {} : {
        y: {
          beginAtZero: true,
          ticks: { precision: 0 }
        }
      }
    }
  });
}

/* ================= REPORTS ================= */
function loadReports() {

  setText("reportTotalAssets", allAssets.length);

  setText(
    "reportActiveAssets",
    allAssets.filter(a => a.status === "Active").length
  );

  setText(
    "reportRepairAssets",
    allAssets.filter(a => a.status === "Repair").length
  );

  setText(
    "reportRetiredAssets",
    allAssets.filter(a => a.status === "Retired").length
  );

  /* ================= Department Report ================= */

  const deptMap = {};

  allAssets.forEach(a => {
    const dept = a.department || "Unknown";
    deptMap[dept] = (deptMap[dept] || 0) + 1;
  });

  const deptEl = document.getElementById("departmentReport");

  if (deptEl) {
    deptEl.innerHTML = `
      <table class="asset-table">
        <tr>
          <th>Department</th>
          <th>Total Assets</th>
        </tr>

        ${Object.entries(deptMap).map(([dept, count]) => `
          <tr>
            <td>${escapeHtml(dept)}</td>
            <td>${count}</td>
          </tr>
        `).join("")}
      </table>
    `;
  }
}

let reportChart = null;

function generateReportChart() {

  const ctx =
    document.getElementById("reportChart");

  if(reportChart)
    reportChart.destroy();

  const categories = {};

  allAssets.forEach(asset => {

    categories[asset.category] =
      (categories[asset.category] || 0) + 1;

  });

  reportChart = new Chart(ctx, {
    type: "bar",

    data: {
      labels: Object.keys(categories),

      datasets: [{
        label: "Assets",
        data: Object.values(categories)
      }]
    }
  });
}

function loadMonthlyReport() {

  const months = {};

  allAssets.forEach(asset => {

    if(!asset.createdAt) return;

    const date =
      new Date(asset.createdAt);

    const key =
      date.toLocaleString("default", {
        month: "long",
        year: "numeric"
      });

    months[key] =
      (months[key] || 0) + 1;
  });

  document.getElementById("monthlyReport").innerHTML = `
    <table class="asset-table">

      <tr>
        <th>Month</th>
        <th>Assets Added</th>
      </tr>

      ${Object.entries(months).map(([month,count]) => `

        <tr>
          <td>${month}</td>
          <td>${count}</td>
        </tr>

      `).join("")}

    </table>
  `;
}

function loadRepairHistory() {

  const repairs =
    allAssets.filter(
      a => a.status === "Repair"
    );

  document.getElementById("repairHistory").innerHTML = `

    <table class="asset-table">

      <tr>
        <th>Asset</th>
        <th>Serial Number</th>
        <th>Department</th>
      </tr>

      ${repairs.map(a => `

      <tr>
        <td>${a.assetName}</td>
        <td>${a.serialNumber}</td>
        <td>${a.department}</td>
      </tr>

      `).join("")}

    </table>

  `;
}

async function loadUserActivityReport() {

  const snap =
    await getDocs(collection(db,"logs"));

  const logs =
    snap.docs.map(d => d.data());

  document.getElementById("userActivity").innerHTML = `

    <table class="asset-table">

      <tr>
        <th>User</th>
        <th>Action</th>
        <th>Date</th>
      </tr>

      ${logs.slice(0,20).map(log => `

      <tr>
        <td>${log.user}</td>
        <td>${log.type}</td>
        <td>${new Date(log.time).toLocaleString()}</td>
      </tr>

      `).join("")}

    </table>

  `;
}

/* ================= EXPORT/IMPORT ================= */
/*window.importExcel = async function () {
  const fileInput = document.getElementById("excelFile");
  const file = fileInput.files[0];

  if (!file) {
    showToast("Please select an Excel file", "warning");
    return;
  }

  // ✅ MOVE HELPERS OUTSIDE LOOP
  function normalizeKey(key) {
    return key
      .toLowerCase()
      .replace(/\s+/g, "")
      .replace(/_/g, "");
  }

  function findValue(row, keys) {
    const map = {};

    Object.keys(row).forEach(k => {
      map[normalizeKey(k)] = row[k];
    });

    for (const key of keys) {
      const value = map[normalizeKey(key)];
      if (value !== undefined && value !== "") {
        return value;
      }
    }

    return "missing";
  }

  const reader = new FileReader();

   reader.onload = async function (e) {
    const data = new Uint8Array(e.target.result);
    const workbook = XLSX.read(data, { type: "array" });

    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(sheet);

    let added = 0;

    for (const row of rows) {

      // ✅ READ VALUES FIRST (IMPORTANT FIX)
      const assetName = findValue(row, ["Asset Name", "AssetName", "Name"]);
      const serialNumber = findValue(row, ["Serial number", "Serial Number", "SN"]);
      const brandModel = findValue(row, ["Brand", "Brand/Model", "Brand Model"]);
      const department = findValue(row, ["Department"]);
      const category = findValue(row, ["Category"]);
      const status = findValue(row, ["Status"]);

      // skip completely empty rows
      if (assetName === "missing" && serialNumber === "missing") {
        continue;
      }

      // ✅ NOW duplicate check works
      const exists = allAssets.some(a =>
        (a.serialNumber || "").toLowerCase() ===
        serialNumber.toLowerCase()
      );

      if (exists) {
        console.log("Skipped duplicate:", serialNumber);
        continue;
      }

      await addDoc(collection(db, "assets"), {
        assetName,
        serialNumber,
        brandModel,
        department,
        category,
        status,
        createdAt: Date.now()
      });

      added++;
    }

    showToast(`${added} assets imported successfully`, "success");

    console.log("FIRST ROW:", rows[0]);
    console.log("KEYS:", Object.keys(rows[0]));

    await loadAssets();
  };

  reader.readAsArrayBuffer(file);
}; */

window.importExcel = async function () {

  const fileInput =
    document.getElementById("excelFile");

  const file = fileInput.files[0];

  if (!file) {
    showToast("Please select an Excel file", "warning");
    return;
  }

  const reader = new FileReader();

  reader.onload = function (e) {

    const data =
      new Uint8Array(e.target.result);

    const workbook =
      XLSX.read(data, { type: "array" });

    const sheet =
      workbook.Sheets[workbook.SheetNames[0]];

    const rows =
      XLSX.utils.sheet_to_json(sheet);

    pendingImportRows = rows;

    showImportPreview(rows);

  };

  reader.readAsArrayBuffer(file);
};

function showImportPreview(rows) {

  const modal =
    document.getElementById("importPreviewModal");

  const preview =
    document.getElementById("importPreviewList");

  preview.innerHTML = rows
    .slice(0, 20)
    .map(r => `
      <div class="preview-row">
        ${escapeHtml(JSON.stringify(r))}
      </div>
    `)
    .join("");

  modal.style.display = "flex";
}

window.confirmImportAssets = async function () {
  const folderName =
    document.getElementById("importFolderName").value.trim();

  const department =
    document.getElementById("importDepartment").value;

  if (!folderName) {
    showToast("Folder name required", "warning");
    return;
  }

  const existingSerials = new Set(
    allAssets.map(a => (a.serialNumber || "").toLowerCase())
  );

  let added = 0;
  let skipped = 0;
  let batch = writeBatch(db);
  let inBatch = 0;
  const batches = [];

  pendingImportRows.forEach((row) => {
    const assetName =
      findValue(row, ["Asset Name", "AssetName", "Name"]);

    const serialNumber =
      findValue(row, ["Serial number", "Serial Number", "SN"]);

    const brandModel =
      findValue(row, ["Brand", "Brand/Model", "Brand Model"]);

    if (
      !assetName || assetName === "missing" ||
      !serialNumber || serialNumber === "missing"
    ) {
      skipped++;
      return;
    }

    const key = String(serialNumber).toLowerCase();

    if (existingSerials.has(key)) {
      skipped++;
      return;
    }

    existingSerials.add(key);

    batch.set(doc(assetsRef), {
      assetName: String(assetName),
      serialNumber: String(serialNumber),
      brandModel: brandModel === "missing" ? "N/A" : String(brandModel),
      department,
      category: folderName,
      status: "Active",
      createdAt: serverTimestamp()
    });

    added++;
    inBatch++;

    if (inBatch === 400) {
      batches.push(batch);
      batch = writeBatch(db);
      inBatch = 0;
    }
  });

  batches.push(batch);

  try {
    for (const b of batches) {
      await b.commit();
    }

    document.getElementById("importPreviewModal").style.display = "none";
    pendingImportRows = [];

    showToast(
      `${added} assets imported${skipped ? `, ${skipped} skipped` : ""}`,
      "success"
    );
  } catch (err) {
    console.error(err);
    showToast("Import failed", "error");
  }
};

window.closeImportPreview = function () {

  document.getElementById("importPreviewModal")
    .style.display = "none";

  pendingImportRows = [];
};

window.exportPDF = function () {

  const data = getCleanExportData();

  if (!Array.isArray(data)) {
    alert("Export failed: data is not valid");
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();

  doc.setFontSize(16);
  doc.text("IT Asset Report", 14, 15);

  doc.setFontSize(10);
  doc.text(`Generated: ${new Date().toLocaleString()}`, 14, 22);

  if (typeof doc.autoTable !== "function") {
    alert("AutoTable plugin not loaded");
    return;
  }

  doc.autoTable({
    startY: 30,
    head: [[
      "Asset Name",
      "Serial Number",
      "Brand / Model",
      "Department",
      "Category",
      "Status"
    ]],
    body: data.map(a => [
      a["Asset Name"],
      a["Serial Number"],
      a["Brand / Model"],
      a["Department"],
      a["Category"],
      a["Status"]
    ]),
    styles: {
      fontSize: 9
    },
    headStyles: {
      fillColor: [30, 30, 30]
    }
  });

  doc.save("IT_Asset_Report.pdf");
};

window.exportExcel = function () {

  const data = getCleanExportData();

  const worksheet = XLSX.utils.json_to_sheet(data);
  const workbook = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(workbook, worksheet, "Assets Report");

  XLSX.writeFile(workbook, "IT_Asset_Report.xlsx");
};

function setText(id, value) {
  const el = document.getElementById(id);
  if (el) el.innerText = value;
}

function populateCategoryFilter() {
  const select = document.getElementById("exportCategory");
  if (!select) return;

  const previous = select.value;

  const categories = allAssets
    .map(a => a.category?.trim())
    .filter(c => c && c !== "N/A");

  const uniqueCategories = [...new Set(categories)].sort();

  select.innerHTML = `
    <option value="all">All Categories</option>
    ${uniqueCategories
      .map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`)
      .join("")}
  `;

  if (previous && Array.from(select.options).some(o => o.value === previous)) {
    select.value = previous;
  }
}

/* ================= DYNAMIC FORM OPTIONS ================= */
const DEFAULT_CATEGORIES = [
  "Laptop", "Desktop", "Printer", "Monitor", "HHT", "AP",
  "POS", "POS Printer", "POS Scanner", "POS Monitor", "POS Keyboard"
];

const DEFAULT_DEPARTMENTS = ["IT", "HR", "Finance", "Operations"];

function populateAssetOptions() {
  const categories = [...new Set([
    ...DEFAULT_CATEGORIES,
    ...allAssets.map(a => (a.category || "").trim()).filter(Boolean)
  ])].sort((a, b) => a.localeCompare(b));

  const departments = [...new Set([
    ...DEFAULT_DEPARTMENTS,
    ...allAssets.map(a => (a.department || "").trim()).filter(Boolean)
  ])].sort((a, b) => a.localeCompare(b));

  [
    { id: "category", placeholder: "Select category" },
    { id: "editCategory", placeholder: "Select category" }
  ].forEach(({ id, placeholder }) => {
    const select = document.getElementById(id);
    if (!select) return;

    const previous = select.value;

    select.innerHTML = `
      <option value="">${placeholder}</option>
      ${categories.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("")}
    `;

    if (previous) select.value = previous;
  });

  [
    { id: "department", placeholder: "Select department" },
    { id: "editDepartment", placeholder: "Select department" }
  ].forEach(({ id, placeholder }) => {
    const select = document.getElementById(id);
    if (!select) return;

    const previous = select.value;

    select.innerHTML = `
      <option value="">${placeholder}</option>
      ${departments.map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join("")}
    `;

    if (previous) select.value = previous;
  });
}

function getFilteredAssets() {

  const status = document.getElementById("exportStatus")?.value || "all";
  const category = document.getElementById("exportCategory")?.value || "all";

  return allAssets.filter(a => {

    const matchStatus =
      status === "all" || a.status === status;

    const matchCategory =
      category === "all" || a.category === category;

    return matchStatus && matchCategory;
  });
}

function getCleanExportData() {
  return getFilteredAssets().map(a => ({
    "Asset Name": a.assetName || "",
    "Serial Number": a.serialNumber || "",
    "Brand / Model": a.brandModel || "",
    "Department": a.department || "",
    "Category": a.category || "",
    "Status": a.status || ""
  }));
}

window.renameFolder = async function (oldCategory) {
  if (!canManageAssets()) {
    showAccessDenied("edit assets");
    return;
  }

  const newCategory = prompt("Enter new folder name:", oldCategory);

  if (!newCategory || newCategory.trim() === "") return;

  const trimmedNew = newCategory.trim();

  if (trimmedNew === oldCategory) return;

  const updates = allAssets.filter(a => a.category === oldCategory);

  try {
    const batch = writeBatch(db);

    updates.forEach(asset => {
      batch.update(doc(db, "assets", asset.id), { category: trimmedNew });
    });

    await batch.commit();

    showToast("Folder renamed successfully", "success");
  } catch (err) {
    console.error(err);
    showToast("Failed to rename folder", "error");
  }
};

window.deleteFolder = async function (category) {
  if (!canManageAssets()) {
    showAccessDenied("edit assets");
    return;
  }

  const confirmDelete = confirm(
    `Are you sure you want to delete folder "${category}" and all its assets?`
  );

  if (!confirmDelete) return;

  const items = allAssets.filter(a => a.category === category);

  try {
    const batch = writeBatch(db);

    items.forEach(asset => {
      batch.delete(doc(db, "assets", asset.id));
    });

    await batch.commit();

    showToast("Folder deleted successfully", "success");
  } catch (err) {
    console.error(err);
    showToast("Failed to delete folder", "error");
  }
};

/* ================= RENDER ================= */
function renderAssets(data) {
  const canEditDelete = canManageAssets();
  const list = document.getElementById("assetList");
  const total = document.getElementById("totalAssets");

  if (!list) return;

  if (total) total.innerText = data.length;

  if (data.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <span class="empty-icon">📦</span>
        No assets found. Add your first asset or import an Excel file.
      </div>
    `;
    return;
  }

  const grouped = {};

  data.forEach(a => {
    const cat = a.category || "Uncategorized";
    if (!grouped[cat]) grouped[cat] = [];
    grouped[cat].push(a);
  });

  list.innerHTML = Object.keys(grouped).map((cat, idx) => `
    <div class="category-header" data-category="${escapeHtml(cat)}">
      <div class="folder-left">
        <span class="folder-icon">📁</span>
        <span class="folder-name">${escapeHtml(cat)}</span>
        <span class="folder-count">${grouped[cat].length}</span>
      </div>

      ${canEditDelete ? `
        <div class="folder-actions">
          <button class="btn-rename-folder" data-category="${escapeHtml(cat)}">Rename</button>
          <button class="btn-delete-folder" data-category="${escapeHtml(cat)}">Delete</button>
        </div>
      ` : ""}
    </div>

    <div class="category-body" id="cat-${idx}">
      <table class="asset-table">
        <tr>
          <th scope="col">Name</th>
          <th scope="col">SN</th>
          <th scope="col">Brand</th>
          <th scope="col">Department</th>
          <th scope="col">Status</th>
          <th scope="col">Action</th>
        </tr>

        ${grouped[cat].map(a => `
          <tr>
            <td>${escapeHtml(a.assetName)}</td>
            <td>${escapeHtml(a.serialNumber)}</td>
            <td>${escapeHtml(a.brandModel)}</td>
            <td>${escapeHtml(a.department)}</td>

            <td>
              <span class="status ${escapeHtml((a.status || "").toLowerCase())}">
                ${escapeHtml(a.status)}
              </span>
            </td>

            <td>
              ${canEditDelete ? `
                <button class="btn small secondary" onclick="openEdit('${a.id}')">Edit</button>
                <button class="btn small danger" onclick="deleteAsset('${a.id}')">Delete</button>
              ` : `
                <span class="view-only">View only</span>
              `}
            </td>
          </tr>
        `).join("")}
      </table>
    </div>
  `).join("");

  list.querySelectorAll(".category-header").forEach(header => {
    header.addEventListener("click", () => toggleCategory(header));

    header.addEventListener("contextmenu", (event) => {
      showFolderMenu(event, header.dataset.category);
    });
  });

  list.querySelectorAll(".btn-rename-folder").forEach(btn => {
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      renameFolder(btn.dataset.category);
    });
  });

  list.querySelectorAll(".btn-delete-folder").forEach(btn => {
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      deleteFolder(btn.dataset.category);
    });
  });
}

window.showFolderMenu = function (event, cat) {
  event.preventDefault();
  event.stopPropagation(); // 🔥 IMPORTANT FIX

  window.selectedFolder = cat;

  const menu = document.getElementById("folderMenu");
  menu.style.top = event.clientY + "px";
  menu.style.left = event.clientX + "px";
  menu.style.display = "block";
};