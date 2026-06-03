import { db } from "./firebase.js";
import {
  collection,
  addDoc,
  getDocs,
  deleteDoc,
  updateDoc,
  doc,
  setDoc
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

import {
  writeBatch
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

// data/assetsRepository.js
export async function getAssets() {}
export async function createAsset(data) {}
export async function updateAsset(id, data) {}
export async function deleteAsset(id) {}

const assetsRef = collection(db, "assets");

let allAssets = [];
let pendingImportRows = [];
let analyticsChart = null;
let currentEditId = null;
let deleteTargetId = null;
let currentUser = null;
let editingUserId = null;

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

window.closeUserModal = function () {
  document.getElementById("userModal").style.display = "none";
};

window.openLoginModal = function () {
  document.getElementById("loginModal").style.display = "flex";
  document.body.classList.add("modal-open");

  // CLEAR INPUTS EVERY TIME MODAL OPENS
  document.getElementById("loginUser").value = "";
  document.getElementById("loginPass").value = "";
  document.getElementById("loginError").innerText = "";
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

window.showFolderMenu = function (event, cat) {
  event.preventDefault();

  window.selectedFolder = cat;

  menu.style.top = event.pageY + "px";
  menu.style.left = event.pageX + "px";
  menu.style.display = "block";
};

window.renameFolder = async function (oldCategory) {
  const newCategory = prompt("Rename folder:", oldCategory);
  if (!newCategory || newCategory.trim() === "") return;

  const trimmed = newCategory.trim();

  if (trimmed === oldCategory) return;

  const batch = writeBatch(db);

  allAssets
    .filter(a => a.category === oldCategory)
    .forEach(asset => {
      const ref = doc(db, "assets", asset.id);
      batch.update(ref, { category: trimmed });
    });

  await batch.commit();

  showToast("Folder renamed (batch)", "success");
  await loadAssets();
};

window.deleteFolder = async function (category) {
  if (!confirm(`Delete folder "${category}" and all assets?`)) return;

  const batch = writeBatch(db);

  allAssets
    .filter(a => a.category === category)
    .forEach(asset => {
      const ref = doc(db, "assets", asset.id);
      batch.delete(ref);
    });

  await batch.commit();

  showToast("Folder deleted (batch)", "success");
  await loadAssets();
};

/* ================= LOGIN ================= */
window.login = async function () {
  document.getElementById("loginBtn").style.display = "none";

  const u = document.getElementById("loginUser").value;
  const p = document.getElementById("loginPass").value;

  const snapshot = await getDocs(collection(db, "users"));
  const users = snapshot.docs.map(d => d.data());

  const user = users.find(x =>
    x.username === u && x.password === p
  );

  if (!user) {
    document.getElementById("loginError").innerText =
      "Invalid credentials";
    return;
  }

  currentUser = {
  ...user,
  role: (user.role || "").toLowerCase().trim()
};

localStorage.setItem("user", JSON.stringify(currentUser));

  await logActivity("LOGIN", "User logged in");

  // CLOSE MODAL
  closeLoginModal();

  // role control
  //applyRoleUI();
  // enable app
  showSection("dashboard");
  await loadAssets();
  updateDashboard(allAssets);
  updateCharts(allAssets, "status");
  renderAssets(allAssets);
  renderRecent(allAssets);
  populateCategoryFilter();
  applyUserToUI(currentUser);
  
    /*window.addEventListener("load", async () => {
        if (currentUser) {
          await loadAssets();
          updateDashboard(allAssets);
        }
      });*/
  

    console.log("ROLE CHECK:", currentUser.role);
    console.log("CAN MANAGE:", canManageAssets());
  

 

  document.getElementById("usernameLabel").innerText = user.username;
  document.getElementById("roleLabel").innerText = user.role;

  document.getElementById("avatar").innerText =
  user.username.charAt(0).toUpperCase();

  updateAddButtonUI();
  //updateSidebarUI();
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

  document.getElementById("loginBtn").style.display = "block";

  const adminLink = document.getElementById("adminLink");
  const usersLink = document.getElementById("usersLink");

  if (adminLink) adminLink.style.display = "none";
  if (usersLink) usersLink.style.display = "none";
}

function updateUI() {

  const isAdmin =
    currentUser?.role === "admin";

  document.getElementById("adminLink").style.display =
    isAdmin ? "block" : "none";

  document.getElementById("usersLink").style.display =
    isAdmin ? "block" : "none";
}

window.loadLogs = async function () {

  const snap = await getDocs(collection(db, "logs"));

  const logs = snap.docs
  .map(d => d.data())
  .sort((a, b) => b.time - a.time)
  .slice(0, 10); // ONLY LAST 10

  const container = document.getElementById("activityLog");

  if (!container) return;

  container.innerHTML = logs.map(log => `
  <div class="log-card ${log.type?.toLowerCase()}">

    <div class="log-top">
      ${log.user} • ${log.role}
    </div>

    <div class="log-type">
      ${log.type}
    </div>

    <div class="log-action">
      ${log.action}
    </div>

    <div class="log-time">
      ${new Date(log.time).toLocaleString()}
    </div>

  </div>
`).join("");
};

function setGuestMode() {
  resetUI();
  currentUser = null;
}


window.openEdit = function (id) {
  if (!canManageAssets()) {
    alert("You do not have permission to edit assets.");
    return;
  }

  const asset = allAssets.find(a => a.id === id);
  if (!asset) return;

  currentEditId = id;

  document.getElementById("editName").value = asset.assetName || "";
  document.getElementById("editSN").value = asset.serialNumber || "";
  document.getElementById("editBrandModel").value = asset.brandModel || "";
  document.getElementById("editStatus").value = asset.status || "Active";

  document.getElementById("editModal").style.display = "flex";
};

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

window.deleteAsset = function (id) {
  if (!canManageAssets()) {
    alert("You do not have permission to delete assets.");
    return;
  }

  deleteTargetId = id;
  document.getElementById("confirmModal").style.display = "flex";
};

window.showSection = function (id) {

  const user = JSON.parse(localStorage.getItem("user"));
  const role = user?.role?.toLowerCase().trim();

  // 🔥 UI: active sidebar highlight (SAFE)
  document.querySelectorAll(".sidebar a")
    .forEach(a => a.classList.remove("active"));

  document.querySelector(`[onclick="showSection('${id}')"]`)
    ?.classList.add("active");

  // 🔥 UI: page title (SAFE, optional)
  const title = document.getElementById("pageTitle");
  if (title) {
    title.innerText = id.charAt(0).toUpperCase() + id.slice(1);
  }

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

  await loadAssets();
  populateCategoryFilter();
  updateDashboard(allAssets);
  updateCharts(allAssets, "status");
  renderAssets(allAssets);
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
    alert("Access denied: insufficient permissions");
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
    alert("Access denied");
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

  document.getElementById("loginBtn").style.display = "none";

  updateAdminSidebar(user.role);   // 🔥 THIS FIXES YOUR ISSUE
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

  console.log("===== LOAD ASSETS START =====");

  try {

    const snapshot = await getDocs(assetsRef);

    console.log("SNAPSHOT SIZE:", snapshot.size);

    allAssets = snapshot.docs.map(d => ({
      id: d.id,
      ...d.data()
    }));

    console.log("ALL ASSETS:", allAssets);

  } catch(err) {

    console.error("FIRESTORE ERROR:", err);

  }

  updateDashboard(allAssets);
  updateCharts(
    allAssets,
    document.getElementById("chartType")?.value || "status"
  );
  renderAssets(allAssets);
  renderRecent(allAssets);
  populateCategoryFilter();
}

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
          <td>${cat}</td>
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
    .sort((a,b) => b.createdAt - a.createdAt)
    .slice(0,5);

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
          <td>${a.assetName}</td>
          <td>${a.serialNumber}</td>
          <td>${a.brandModel}</td>
          <td>${a.department}</td>
          <td>${new Date(a.createdAt).toLocaleString()}</td>
        </tr>
      `).join("")}
    </table>
  `;
}
/* ================= SEARCH ================= */
function filterAssets(e) {
  const q = e.target.value.toLowerCase();

  const filtered = allAssets.filter(a =>
    (a.assetName || "").toLowerCase().includes(q) ||
    (a.serialNumber || "").toLowerCase().includes(q) ||
    (a.brandModel || "").toLowerCase().includes(q)
  );

  renderAssets(filtered);
}

/* ================= SUGGESTION ================= */
function showSuggestions(names, brands) {

  const container = document.getElementById("suggestBox");

  const html = `
    <div class="suggest-box">
      <h4>Previous Assets</h4>

      <b>Names:</b>
      <ul>
        ${names.map(n => `<li onclick="fillName('${n}')">${n}</li>`).join("")}
      </ul>

      <b>Brands:</b>
      <ul>
        ${brands.map(b => `<li onclick="fillBrand('${b}')">${b}</li>`).join("")}
      </ul>
    </div>
  `;

  if (!container) {
    const box = document.createElement("div");
    box.id = "suggestBox";
    box.innerHTML = html;
    document.querySelector("#add .card").appendChild(box);
  } else {
    container.innerHTML = html;
  }
}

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

  // ✅ ONLY SN MUST BE UNIQUE
  const snExists = allAssets.some(a =>
    (a.serialNumber || "").toLowerCase() === sn.toLowerCase()
  );

  if (snExists) {
    showToast("⚠ Serial Number already exists", "error");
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
      
      createdAt: Date.now() // ✅ MUST BE NUMBER (safer than ISO for sorting)

      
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

    await loadAssets();
  updateDashboard(allAssets);
  updateCharts(allAssets, "status");
  renderAssets(allAssets);
  renderRecent(allAssets);
  populateCategoryFilter();

  } catch (err) {
    console.error(err);
    showToast("Error adding asset", "error");
  }

  //updateSidebarUI();
};

/* ================= EDIT ================= */
window.openEdit = function (id) {
  if (!canEdit()) {
    alert("You do not have permission to edit assets.");
    return;
  }

  const asset = allAssets.find(a => a.id === id);
  if (!asset) return;

  currentEditId = id;

  document.getElementById("editName").value = asset.assetName || "";
  document.getElementById("editSN").value = asset.serialNumber || "";
  document.getElementById("editBrandModel").value = asset.brandModel || "";
  document.getElementById("editStatus").value = asset.status || "Active";

  document.getElementById("editModal").style.display = "flex";
};

window.saveEdit = async function () {
  if (!currentEditId) return;

  await updateDoc(doc(db, "assets", currentEditId), {
    assetName: document.getElementById("editName").value,
    serialNumber: document.getElementById("editSN").value,
    brandModel: document.getElementById("editBrandModel").value,
    status: document.getElementById("editStatus").value
  });

  await logActivity(
  "EDIT",
  "Updated asset",
  document.getElementById("editName").value
);

  closeModal();
  await loadAssets();
  updateDashboard(allAssets);
  updateCharts(allAssets, "status");
  renderAssets(allAssets);
  renderRecent(allAssets);
  populateCategoryFilter();
};


/* ================= MANAGE USERS ================= */
window.saveUser = async function () {
  const username = document.getElementById("userUsername").value;
  const password = document.getElementById("userPassword").value;
  const role = document.getElementById("userRole").value;

  if (!username || !password) return;

  const usersRef = collection(db, "users");

  if (editingUserId) {
    await setDoc(doc(db, "users", editingUserId), {
      username,
      password,
      role
    });

    await logActivity("EDIT USER", "Updated user", username);

  } else {
    await addDoc(usersRef, {
      username,
      password,
      role
    });

    await logActivity("ADD USER", "Added user", username);
  }

  closeUserModal();
  loadUsers();
};

window.loadUsers = async function () {
  const snap = await getDocs(collection(db, "users"));

  const users = snap.docs.map(d => ({
    id: d.id,
    ...d.data()
  }));

  const container = document.getElementById("userList");

  container.innerHTML = `
    <table class="asset-table">
      <tr>
        <th>Username</th>
        <th>Role</th>
        <th>Action</th>
      </tr>

      ${users.map(u => `
        <tr>
          <td>${u.username}</td>
          <td>${u.role}</td>
          <td>
            <button onclick="editUser('${u.id}', '${u.username}', '${u.role}')">Edit</button>
            <button onclick="deleteUser('${u.id}', '${u.username}')">Delete</button>
          </td>
        </tr>
      `).join("")}
    </table>
  `;
};

window.editUser = function (id, username, role) {
  editingUserId = id;

  document.getElementById("userUsername").value = username;
  document.getElementById("userPassword").value = "";
  document.getElementById("userRole").value = role;

  document.getElementById("userModalTitle").innerText = "Edit User";
  document.getElementById("userModal").style.display = "flex";
};

window.deleteUser = async function (id, username) {
  if (!confirm("Delete user?")) return;

  await deleteDoc(doc(db, "users", id));

  await logActivity("DELETE USER", "Deleted user", username);

  loadUsers();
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
    alert("You do not have permission to delete assets.");
    return;
  }

  deleteTargetId = id;
  document.getElementById("confirmModal").style.display = "flex";
};

document.getElementById("confirmYes")?.addEventListener("click", async () => {
  if (!deleteTargetId) return;

  await deleteDoc(doc(db, "assets", deleteTargetId));

  await logActivity(
  "DELETE",
  "Deleted asset",
  `ID: ${deleteTargetId}`
);

  document.getElementById("confirmModal").style.display = "none";
  await loadAssets();
  updateDashboard(allAssets);
  updateCharts(allAssets, "status");
  renderAssets(allAssets);
  renderRecent(allAssets);
  populateCategoryFilter();
});

window.closeConfirm = function () {
  document.getElementById("confirmModal").style.display = "none";
};

/* ================= TOGGLE ================= */
window.toggleCategory = function (cat) {
  const el = document.getElementById("cat-" + cat);
  if (!el) return;

  el.classList.toggle("open");
};

/* ================= CHART ================= */
function updateCharts(data, type){

  const ctx =
    document.getElementById("analyticsChart");

  if(analyticsChart)
    analyticsChart.destroy();

  const map = {};

  data.forEach(a => {

    const key =
      a[type] || "Unknown";

    map[key] =
      (map[key] || 0) + 1;
  });

  analyticsChart =
    new Chart(ctx, {
      type: type === "status" ? "pie" : "bar",
      data: {
        labels: Object.keys(map),
        datasets: [{
          data: Object.values(map)
        }]
      },
      options: {
  responsive: true,
  maintainAspectRatio: false
  }     
    });

    setTimeout(() => {
  if (analyticsChart) {
    analyticsChart.resize();
  }
}, 100);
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
            <td>${dept}</td>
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
        ${JSON.stringify(r)}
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

  let added = 0;

  for (const row of pendingImportRows) {

    const assetName =
  findValue(row, ["Asset Name", "AssetName", "Name"]);

const serialNumber =
  findValue(row, ["Serial number", "Serial Number", "SN"]);

const brandModel =
  findValue(row, ["Brand", "Brand/Model", "Brand Model"]);

    if (!assetName || !serialNumber)
      continue;

    const exists =
      allAssets.some(a =>
        (a.serialNumber || "").toLowerCase() ===
        serialNumber.toLowerCase()
      );

    if (exists)
      continue;

    await addDoc(collection(db, "assets"), {

      assetName,

      serialNumber,

      brandModel,

      department,

      category: folderName,

      status: "Active",

      createdAt: Date.now()

    });

    added++;
  }

  document.getElementById("importPreviewModal")
    .style.display = "none";

  showToast(
    `${added} assets imported`,
    "success"
  );

  await loadAssets();
};

window.closeImportPreview = function () {

  document.getElementById("importPreviewModal")
    .style.display = "none";

  pendingImportRows = [];
};

function normalizeKey(key) {
  return key
    .toLowerCase()
    .replace(/\s+/g, "")   // remove spaces
    .replace(/_/g, "");
}

function findValue(row, targetKeys) {
  const normalizedRow = {};

  Object.keys(row).forEach(key => {
    normalizedRow[normalizeKey(key)] = row[key];
  });

  for (const key of targetKeys) {
    const value = normalizedRow[normalizeKey(key)];
    if (value !== undefined && value !== "") {
      return value;
    }
  }

  return "missing";
}

window.exportPDF = function () {

  const data = getCleanExportData();

  console.log("EXPORT DATA:", data);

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

window.exportExcel = function () {

  const data = getFilteredAssets();

  const worksheet = XLSX.utils.json_to_sheet(data);
  const workbook = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(workbook, worksheet, "Filtered Assets");

  XLSX.writeFile(workbook, "Filtered_IT_Asset_Report.xlsx");
};

function setText(id, value) {
  const el = document.getElementById(id);
  if (el) el.innerText = value;
}

function populateCategoryFilter() {
  const select = document.getElementById("exportCategory");
  if (!select) return;

  const categories = allAssets
    .map(a => a.category?.trim())
    .filter(c => c && c !== "N/A");

  const uniqueCategories = [...new Set(categories)];

  select.innerHTML = `
    <option value="all">All Categories</option>
    ${uniqueCategories
      .sort()
      .map(c => `<option value="${c}">${c}</option>`)
      .join("")}
  `;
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
console.log("ALL ASSETS RAW:", allAssets);
console.log("CATEGORIES CHECK:", allAssets.map(a => a.category));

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
    for (const asset of updates) {
      await updateDoc(doc(db, "assets", asset.id), {
        category: trimmedNew
      });
    }

    showToast("Folder renamed successfully", "success");
    await loadAssets();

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
    for (const asset of items) {
      await deleteDoc(doc(db, "assets", asset.id));
    }

    showToast("Folder deleted successfully", "success");
    await loadAssets();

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

  list.innerHTML = "";
  total.innerText = data.length;

  const grouped = {};

  data.forEach(a => {
    if (!grouped[a.category]) grouped[a.category] = [];
    grouped[a.category].push(a);
  });

  Object.keys(grouped).forEach(cat => {
    list.innerHTML += `
      <div class="category-header"
     onclick="toggleCategory('${cat}')"
     oncontextmenu="showFolderMenu(event, '${cat}')">

  <div class="folder-left">
    <span class="folder-icon">📁</span>
    <span class="folder-name">${cat}</span>
    <span class="folder-count">${grouped[cat].length}</span>
  </div>

  ${canManageAssets() ? `
    <div class="folder-actions">
      <button onclick="event.stopPropagation(); renameFolder('${cat}')">Rename</button>
      <button onclick="event.stopPropagation(); deleteFolder('${cat}')">Delete</button>
    </div>
  ` : ""}
</div>

        <div class="category-body" id="cat-${cat}">
          <table class="asset-table">
            <tr>
              <th>Name</th>
              <th>SN</th>
              <th>Brand</th>
              <th>Department</th>
              <th>Status</th>
              <th>Action</th>
            </tr>

            ${grouped[cat].map(a => `
              <tr>
                <td>${a.assetName}</td>
                <td>${a.serialNumber}</td>
                <td>${a.brandModel}</td>
                <td>${a.department}</td>

                <td>
                  <span class="status ${a.status?.toLowerCase()}">
                    ${a.status}
                  </span>
                </td>

                <td>
                  ${canEditDelete ? `
                    <button onclick="openEdit('${a.id}')">Edit</button>
                    <button onclick="deleteAsset('${a.id}')">Delete</button>
                  ` : `
                    <span class="view-only">View only</span>
                  `}
                </td>
              </tr>
            `).join("")}
          </table>
        </div>
      </div>
    `;
  });


}

window.showFolderMenu = function (event, cat) {
  event.preventDefault();
  event.stopPropagation(); // 🔥 IMPORTANT FIX

  window.selectedFolder = cat;

  const menu = document.getElementById("folderMenu");
  menu.style.top = event.pageY + "px";
  menu.style.left = event.pageX + "px";
  menu.style.display = "block";
};