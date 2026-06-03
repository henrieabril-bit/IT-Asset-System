import { addAsset, getAssets, deleteAsset } from "./assets.service.js";
import { renderAssets } from "./ui.controller.js";

const list = document.getElementById("assetList");

// ADD
window.addAsset = async function () {
  const name = document.getElementById("assetName").value;
  const category = document.getElementById("category").value;

  await addAsset({ name, category });

  loadAssets();
};

// LOAD
async function loadAssets() {
  const snapshot = await getAssets();

  document.getElementById("totalAssets").innerText = snapshot.size;

  renderAssets(list, snapshot);
}

// DELETE (simple version inline)
window.deleteAsset = async function (id) {
  await deleteAsset(id);
  loadAssets();
};

loadAssets();