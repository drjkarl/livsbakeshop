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

/**
 * Stable identity for a cart line. Normal items dedupe by item + variant, so
 * adding the same thing twice bumps the quantity. A variety box is configured
 * per-add (its chosen cookies vary), so it always gets a unique key and never
 * merges with another box — even one of the same size.
 */
function lineKeyFor(entry) {
  if (entry.selections) {
    return `${entry.itemId}:${entry.variantId}:${crypto.randomUUID()}`;
  }
  return `${entry.itemId}:${entry.variantId}`;
}

export function addToCart(entry) {
  const cart = getCart();
  const key = lineKeyFor(entry);
  // Only non-variety lines can merge; variety keys are always unique above.
  const existing = entry.selections ? null : cart.find((c) => c.lineKey === key);
  if (existing) {
    existing.quantity = Math.min(existing.quantity + entry.quantity, entry.maxQty);
  } else {
    cart.push({ ...entry, lineKey: key });
  }
  saveCart(cart);
}

export function updateCartQuantity(lineKey, quantity) {
  const cart = getCart();
  const line = cart.find((c) => c.lineKey === lineKey);
  if (!line) return;
  if (quantity <= 0) {
    return removeFromCart(lineKey);
  }
  line.quantity = Math.min(quantity, line.maxQty);
  saveCart(cart);
}

export function removeFromCart(lineKey) {
  const cart = getCart().filter((c) => c.lineKey !== lineKey);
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

/** One-line summary of a variety box's chosen cookies, e.g. "6 Choc Chip · 6 Sugar". */
export function selectionsSummary(selections) {
  return (selections || [])
    .filter((s) => s.quantity > 0)
    .map((s) => `${s.quantity} ${s.title}`)
    .join(" · ");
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
      .map((line) => {
        const summary = line.selections ? selectionsSummary(line.selections) : "";
        return `
        <div class="cart-line" data-line-key="${line.lineKey}">
          <img src="${line.imageUrl || "images/logo.png?v=2"}" alt="">
          <div class="cart-line-info">
            <strong>${line.itemTitle}</strong>
            <span>${line.variantLabel} &middot; $${line.unitPrice.toFixed(2)} each</span>
            ${summary ? `<span class="cart-line-selections">${summary}</span>` : ""}
            <div class="cart-line-qty">
              <button type="button" class="cart-qty-minus">&minus;</button>
              <span>${line.quantity}</span>
              <button type="button" class="cart-qty-plus">+</button>
              <button type="button" class="cart-line-remove">Remove</button>
            </div>
          </div>
          <div class="cart-line-total">$${(line.unitPrice * line.quantity).toFixed(2)}</div>
        </div>`;
      })
      .join("");

    body.querySelectorAll(".cart-line").forEach((lineEl) => {
      const lineKey = lineEl.dataset.lineKey;
      const line = cart.find((c) => c.lineKey === lineKey);
      lineEl.querySelector(".cart-qty-minus").addEventListener("click", () => {
        updateCartQuantity(lineKey, line.quantity - 1);
        renderDrawer();
      });
      lineEl.querySelector(".cart-qty-plus").addEventListener("click", () => {
        updateCartQuantity(lineKey, line.quantity + 1);
        renderDrawer();
      });
      lineEl.querySelector(".cart-line-remove").addEventListener("click", () => {
        removeFromCart(lineKey);
        renderDrawer();
      });
    });
  }

  totalEl.textContent = `$${getCartTotal().toFixed(2)}`;
}

function setupDrawer() {
  const drawer = document.getElementById("cart-drawer");
  const closeBtn = document.getElementById("cart-drawer-close");
  const overlay = document.getElementById("cart-drawer-overlay");
  if (!drawer) return;

  const openDrawer = () => {
    renderDrawer();
    drawer.hidden = false;
  };
  // The header cart icon and any element marked [data-open-cart] (e.g. the
  // menu's "Go to Checkout" button) open the cart drawer.
  document.querySelectorAll("#cart-btn, [data-open-cart]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.preventDefault();
      openDrawer();
    });
  });
  closeBtn?.addEventListener("click", () => {
    drawer.hidden = true;
  });
  overlay?.addEventListener("click", () => {
    drawer.hidden = true;
  });
}

updateCartBadge();
setupDrawer();
