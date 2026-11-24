const CART_KEY = "livsBakeShopCart";

export function getCart() {
  try {
    return JSON.parse(localStorage.getItem(CART_KEY)) || [];
  } catch {
    return [];
  }
}

function saveCart(cart) {
  localStorage.setItem(CART_KEY, JSON.stringify(cart));
  updateCartBadge();
}

export function addToCart(entry) {
  const cart = getCart();
  const existing = cart.find((c) => c.itemId === entry.itemId && c.variantId === entry.variantId);
  if (existing) {
    existing.quantity = Math.min(existing.quantity + entry.quantity, entry.maxQty);
  } else {
    cart.push(entry);
  }
  saveCart(cart);
}

export function updateCartQuantity(itemId, variantId, quantity) {
  const cart = getCart();
  const line = cart.find((c) => c.itemId === itemId && c.variantId === variantId);
  if (!line) return;
  if (quantity <= 0) {
    return removeFromCart(itemId, variantId);
  }
  line.quantity = Math.min(quantity, line.maxQty);
  saveCart(cart);
}

export function removeFromCart(itemId, variantId) {
  const cart = getCart().filter((c) => !(c.itemId === itemId && c.variantId === variantId));
  saveCart(cart);
}

export function clearCart() {
  saveCart([]);
}

export function getCartTotal() {
  return getCart().reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
}

export function updateCartBadge() {
  const badge = document.getElementById("cart-count");
  if (!badge) return;
  const count = getCart().reduce((sum, l) => sum + l.quantity, 0);
  badge.textContent = String(count);
  badge.hidden = count === 0;
}

function renderDrawer() {
  const body = document.getElementById("cart-drawer-body");
  const totalEl = document.getElementById("cart-drawer-total");
  if (!body || !totalEl) return;

  const cart = getCart();
  if (cart.length === 0) {
    body.innerHTML = '<p class="cart-empty">Your cart is empty.</p>';
  } else {
    body.innerHTML = cart
      .map(
        (line) => `
        <div class="cart-line" data-item-id="${line.itemId}" data-variant-id="${line.variantId}">
          <img src="${line.imageUrl || "images/logo.png?v=2"}" alt="">
          <div class="cart-line-info">
            <strong>${line.itemTitle}</strong>
            <span>${line.variantLabel} &middot; $${line.unitPrice.toFixed(2)} each</span>
            <div class="cart-line-qty">
              <button type="button" class="cart-qty-minus">&minus;</button>
              <span>${line.quantity}</span>
              <button type="button" class="cart-qty-plus">+</button>
              <button type="button" class="cart-line-remove">Remove</button>
            </div>
          </div>
          <div class="cart-line-total">$${(line.unitPrice * line.quantity).toFixed(2)}</div>
        </div>`
      )
      .join("");

    body.querySelectorAll(".cart-line").forEach((lineEl) => {
      const itemId = lineEl.dataset.itemId;
      const variantId = lineEl.dataset.variantId;
      const line = cart.find((c) => c.itemId === itemId && c.variantId === variantId);
      lineEl.querySelector(".cart-qty-minus").addEventListener("click", () => {
        updateCartQuantity(itemId, variantId, line.quantity - 1);
        renderDrawer();
      });
      lineEl.querySelector(".cart-qty-plus").addEventListener("click", () => {
        updateCartQuantity(itemId, variantId, line.quantity + 1);
        renderDrawer();
      });
      lineEl.querySelector(".cart-line-remove").addEventListener("click", () => {
        removeFromCart(itemId, variantId);
        renderDrawer();
      });
    });
  }

  totalEl.textContent = `$${getCartTotal().toFixed(2)}`;
}

function setupDrawer() {
  const cartBtn = document.getElementById("cart-btn");
  const drawer = document.getElementById("cart-drawer");
  const closeBtn = document.getElementById("cart-drawer-close");
  const overlay = document.getElementById("cart-drawer-overlay");
  if (!cartBtn || !drawer) return;

  cartBtn.addEventListener("click", () => {
    renderDrawer();
    drawer.hidden = false;
  });
  closeBtn.addEventListener("click", () => {
    drawer.hidden = true;
  });
  overlay.addEventListener("click", () => {
    drawer.hidden = true;
  });
}

updateCartBadge();
setupDrawer();
