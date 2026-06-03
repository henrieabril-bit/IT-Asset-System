export function renderAssets(container, snapshot) {
  container.innerHTML = "";

  snapshot.forEach((item) => {
    let a = item.data();

    container.innerHTML += `
      <div class="card">
        <h3>${a.name}</h3>
        <p>${a.category}</p>
      </div>
    `;
  });
}