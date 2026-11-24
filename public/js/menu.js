import { db, collection, getDocs, query, where } from "./firebase-init.js";
import { addToCart } from "./cart.js";

const grid = document.getElementById("menu-grid");

function renderItemCard(item) {
  const card = document.createElement("div");
  card.className = "menu-card";

  const variantOptions = item.variants
    .map((v) => `<option value="${v.id}" data-price="${v.price}" data-maxqty="${v.maxQty}">${v.label} — $${Number(v.price).toFixed(2)}</option>`)
    .join("");

  card.innerHTML = `
    <div class="menu-card-photo">
      <img src="${item.imageUrl || "images/logo.png?v=2"}" alt="${item.title}">
    </div>
    <h3>${item.title}</h3>
    <p>${item.ingredients}</p>
    <div class="menu-card-order">
      <select class="menu-variant-select">${variantOptions}</select>
      <div class="menu-qty-stepper">
        <button type="button" class="qty-minus" aria-label="Decrease quantity">&minus;</button>
        <span class="qty-value">1</span>
        <button type="button" class="qty-plus" aria-label="Increase quantity">+</button>
      </div>
      <button type="button" class="btn btn-primary btn-small add-to-cart-btn">Add to Cart</button>
    </div>
  `;

  const select = card.querySelector(".menu-variant-select");
  const qtyValueEl = card.querySelector(".qty-value");
  const minusBtn = card.querySelector(".qty-minus");
  const plusBtn = card.querySelector(".qty-plus");
  const addBtn = card.querySelector(".add-to-cart-btn");

  function currentMaxQty() {
    return parseInt(select.selectedOptions[0].dataset.maxqty, 10);
  }

  function clampQty() {
    let qty = parseInt(qtyValueEl.textContent, 10);
    const max = currentMaxQty();
    if (qty > max) qty = max;
    if (qty < 1) qty = 1;
    qtyValueEl.textContent = qty;
  }

  select.addEventListener("change", clampQty);
  minusBtn.addEventListener("click", () => {
    const qty = parseInt(qtyValueEl.textContent, 10);
    if (qty > 1) qtyValueEl.textContent = qty - 1;
  });
  plusBtn.addEventListener("click", () => {
    const qty = parseInt(qtyValueEl.textContent, 10);
    if (qty < currentMaxQty()) qtyValueEl.textContent = qty + 1;
  });

  addBtn.addEventListener("click", () => {
    const opt = select.selectedOptions[0];
    addToCart({
      itemId: item.id,
      itemTitle: item.title,
      variantId: opt.value,
      variantLabel: opt.textContent.split(" — ")[0],
      unitPrice: parseFloat(opt.dataset.price),
      maxQty: parseInt(opt.dataset.maxqty, 10),
      quantity: parseInt(qtyValueEl.textContent, 10),
      imageUrl: item.imageUrl || null,
    });

    addBtn.textContent = "Added ✓";
    setTimeout(() => (addBtn.textContent = "Add to Cart"), 1200);
  });

  return card;
}

async function loadMenu() {
  try {
    // Must filter by status in the query itself — Firestore evaluates security
    // rules against the query, so an unfiltered read of `items` is rejected.
    const snap = await getDocs(query(collection(db, "items"), where("status", "==", "visible")));
    const items = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((item) => Array.isArray(item.variants) && item.variants.length > 0)
      .sort((a, b) => (a.title || "").localeCompare(b.title || ""));

    grid.innerHTML = "";
    if (items.length === 0) {
      grid.innerHTML = '<p class="menu-loading">Menu coming soon — check back shortly!</p>';
      return;
    }
    items.forEach((item) => grid.appendChild(renderItemCard(item)));
  } catch (err) {
    console.error("Failed to load menu", err);
    grid.innerHTML = '<p class="menu-loading">Couldn&rsquo;t load the menu right now — please refresh.</p>';
  }
}

loadMenu();
