import {
  auth,
  db,
  storage,
  onAuthStateChanged,
  signOut,
  collection,
  doc,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
  serverTimestamp,
  ref,
  uploadBytes,
  getDownloadURL,
  deleteObject,
} from "../js/firebase-init.js";

document.body.classList.add("admin-dashboard-body");

// ---------- Auth guard ----------
onAuthStateChanged(auth, (user) => {
  if (!user) {
    window.location.href = "login.html";
    return;
  }
  loadItems();
  loadOrders();
  loadGalleryAdmin();
  loadLedger();
  loadReviews();
});

document.getElementById("signout-btn").addEventListener("click", async () => {
  await signOut(auth);
  window.location.href = "login.html";
});

// ---------- Tabs ----------
const allTabNames = Array.from(document.querySelectorAll(".admin-tab")).map((b) => b.dataset.tab);
document.querySelectorAll(".admin-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".admin-tab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    const target = btn.dataset.tab;
    allTabNames.forEach((name) => {
      document.getElementById(`tab-${name}`).hidden = name !== target;
    });
  });
});

// ---------- Items ----------
const itemsListEl = document.getElementById("items-list");
const componentsListEl = document.getElementById("components-list");
const customOrdersListEl = document.getElementById("custom-orders-list");
const itemModal = document.getElementById("item-modal");
const itemForm = document.getElementById("item-form");
const variantsContainer = document.getElementById("variants-container");
const variantsHeading = document.getElementById("variants-heading");
const photoInput = document.getElementById("item-photo");
const photoPreview = document.getElementById("item-photo-preview");
const reframeBtn = document.getElementById("item-reframe-btn");
const varietyFields = document.getElementById("variety-fields");
const varietySubitemSelect = document.getElementById("variety-subitem-select");
const varietySubitemVariant = document.getElementById("variety-subitem-variant");
const varietySubitemsListEl = document.getElementById("variety-subitems-list");

let editingItemId = null;
let editingExistingImageUrl = null;
// Non-destructive 4:3 framing for the item's photo: { scale, x, y } as
// background-size %/background-position %. null = default (cover, centered).
let editingImageFit = null;
// Status applied to the NEXT newly-created item: "visible" for a normal menu
// item, "private" for a custom order (link-only), "component" for a box
// ingredient (never on the menu, selectable inside a variety box).
let newItemStatus = "visible";
// Whether the modal is currently building a variety box (picks-from-options),
// as opposed to a normal single item.
let editingIsVariety = false;
// Whether the modal is editing a variety component. Components only
// need a label per option — no price or max quantity, since they're never sold
// on their own and a box's price lives on the box.
let editingIsComponent = false;
// Working list of {itemId, variantId} for the box being edited.
let varietySubitems = [];
// Every item, cached by loadItems so the subitem picker can offer them without
// a second fetch.
let allItemsCache = [];

// A variant's display label is split into a quantity and a tag ("12" + "count"
// → "12 count"). Older variants stored only the combined `label`; split it so
// the editor can prefill both fields (first token = quantity, rest = tag).
function splitLabel(variant) {
  if (variant.labelQuantity != null || variant.labelTag != null) {
    return { quantity: variant.labelQuantity || "", tag: variant.labelTag || "" };
  }
  const m = String(variant.label || "").trim().match(/^(\S+)\s+(.*)$/);
  return m ? { quantity: m[1], tag: m[2] } : { quantity: variant.label || "", tag: "" };
}

function variantRowTemplate(variant = {}) {
  const row = document.createElement("div");
  row.className = "variant-row";
  row.dataset.variantId = variant.id || crypto.randomUUID();
  const { quantity: labelQty, tag: labelTag } = splitLabel(variant);
  // Main line = label + price + max quantity (price/max hidden for components).
  // Second line (variety boxes only) = Pick Max # / Pick Min #, the bounds on
  // how many different flavors a customer may choose. None carry the native
  // `required` attribute — a hidden required input would block submit — so the
  // submit handler validates the fields that the current mode needs.
  const pickMaxVal = variant.pickMax ?? variant.chooseCount ?? "";
  row.innerHTML = `
    <div class="variant-row-line">
      <input type="text" class="variant-label-qty" placeholder="Qty (e.g. 12)" value="${labelQty}">
      <input type="text" class="variant-label-tag" placeholder="Tag (e.g. count)" value="${labelTag}">
      <span class="variant-price-wrap"><span class="money-prefix">$</span><input type="number" class="variant-price" placeholder="0.00" step="0.01" min="0" value="${variant.price ?? ""}"></span>
      <span class="variant-maxqty-wrap"><input type="number" class="variant-maxqty" min="1" value="${variant.maxQty ?? 5}"><span class="field-affix field-suffix">Max Quantity</span></span>
      <button type="button" class="variant-remove-btn" title="Remove variant">&times;</button>
    </div>
    <div class="variant-row-picks">
      <span class="variant-pickmax-wrap"><span class="field-affix field-prefix">Pick Max #</span><input type="number" class="variant-pickmax" min="1" value="${pickMaxVal}"></span>
      <span class="variant-pickmin-wrap"><span class="field-affix field-prefix">Pick Min #</span><input type="number" class="variant-pickmin" min="1" value="${variant.pickMin ?? ""}"></span>
    </div>
  `;
  row.querySelector(".variant-remove-btn").addEventListener("click", () => row.remove());
  return row;
}

document.getElementById("add-variant-btn").addEventListener("click", () => {
  variantsContainer.appendChild(variantRowTemplate());
});

// Reflect the current mode across the modal's chrome: the variants heading,
// which per-row inputs show (components drop price/max-qty; variety boxes add a
// pick count), and whether the subitem picker is visible.
function applyModalMode(isVariety, isComponent) {
  editingIsVariety = isVariety;
  editingIsComponent = isComponent;
  variantsContainer.classList.toggle("variety-mode", isVariety);
  variantsContainer.classList.toggle("component-mode", isComponent);
  variantsHeading.textContent = isVariety
    ? "Box Sizes"
    : isComponent
    ? "Options"
    : "Quantities & Pricing";
  varietyFields.hidden = !isVariety;
}

function openItemModal(item = null) {
  itemForm.reset();
  variantsContainer.innerHTML = "";
  photoPreview.hidden = true;
  editingExistingImageUrl = null;
  editingImageFit = null;
  if (reframeBtn) reframeBtn.hidden = true;
  varietySubitems = [];

  const isVariety = item ? !!item.isVariety : newItemStatus === "variety";
  const isComponent = item ? item.status === "component" : newItemStatus === "component";
  applyModalMode(isVariety, isComponent);

  if (item) {
    document.getElementById("item-modal-title").textContent =
      isVariety ? "Edit Variety Box" : "Edit Item";
    editingItemId = item.id;
    document.getElementById("item-title").value = item.title;
    document.getElementById("item-ingredients").value = item.ingredients;
    editingExistingImageUrl = item.imageUrl || null;
    editingImageFit = item.imageFit || null;
    if (item.imageUrl) {
      photoPreview.src = item.imageUrl;
      photoPreview.hidden = false;
      if (reframeBtn) reframeBtn.hidden = false;
    }
    (item.variants || []).forEach((v) => variantsContainer.appendChild(variantRowTemplate(v)));
    if (isVariety) {
      varietySubitems = (item.subitems || []).map((s) => ({ ...s }));
    }
  } else {
    const titles = {
      private: "Add Custom Order",
      component: "Add Variety Component",
      variety: "Add Variety Box",
    };
    document.getElementById("item-modal-title").textContent = titles[newItemStatus] || "Add Item";
    editingItemId = null;
    variantsContainer.appendChild(variantRowTemplate());
  }

  if (isVariety) {
    refreshSubitemPickerOptions();
    renderVarietySubitems();
  }

  itemModal.hidden = false;
}

function closeItemModal() {
  itemModal.hidden = true;
  editingItemId = null;
}

document.getElementById("add-item-btn").addEventListener("click", () => {
  newItemStatus = "visible";
  openItemModal();
});
document.getElementById("add-component-btn").addEventListener("click", () => {
  newItemStatus = "component";
  openItemModal();
});
document.getElementById("add-variety-btn").addEventListener("click", () => {
  newItemStatus = "variety";
  openItemModal();
});
document.getElementById("add-custom-order-btn").addEventListener("click", () => {
  newItemStatus = "private";
  openItemModal();
});
document.getElementById("item-cancel-btn").addEventListener("click", closeItemModal);

// ---------- Variety box: subitem picker ----------
// Items that can go inside a box: anything that isn't itself a variety box and
// isn't a private custom order. That's regular menu items (shown or hidden) and
// variety components.
function boxCandidateItems() {
  return allItemsCache
    .filter((i) => !i.isVariety && i.status !== "private")
    .filter((i) => Array.isArray(i.variants) && i.variants.length > 0)
    .sort((a, b) => (a.title || "").localeCompare(b.title || ""));
}

function refreshSubitemPickerOptions() {
  const candidates = boxCandidateItems();
  varietySubitemSelect.innerHTML = candidates.length
    ? candidates.map((i) => `<option value="${i.id}">${escHtml(i.title)}</option>`).join("")
    : '<option value="">No items yet — add one above first</option>';
  refreshSubitemVariantOptions();
}

// When the chosen item changes, show that item's variants to prepick from.
function refreshSubitemVariantOptions() {
  const item = allItemsCache.find((i) => i.id === varietySubitemSelect.value);
  const variants = item ? item.variants || [] : [];
  varietySubitemVariant.innerHTML = variants
    .map((v) => `<option value="${v.id}">${escHtml(v.label)}</option>`)
    .join("");
}

varietySubitemSelect.addEventListener("change", refreshSubitemVariantOptions);

document.getElementById("variety-subitem-add-btn").addEventListener("click", () => {
  const itemId = varietySubitemSelect.value;
  const variantId = varietySubitemVariant.value;
  if (!itemId || !variantId) return;
  // Each item can appear once per box — adding it again just updates which
  // variant is prepicked.
  const existing = varietySubitems.find((s) => s.itemId === itemId);
  if (existing) {
    existing.variantId = variantId;
  } else {
    varietySubitems.push({ itemId, variantId });
  }
  renderVarietySubitems();
});

function renderVarietySubitems() {
  if (varietySubitems.length === 0) {
    varietySubitemsListEl.innerHTML =
      '<p class="admin-gallery-hint">No options added yet.</p>';
    return;
  }
  varietySubitemsListEl.innerHTML = "";
  varietySubitems.forEach((sub) => {
    const item = allItemsCache.find((i) => i.id === sub.itemId);
    const variant = item && (item.variants || []).find((v) => v.id === sub.variantId);
    const label = item ? item.title : "(deleted item)";
    const variantLabel = variant ? variant.label : "(variant missing)";
    const row = document.createElement("div");
    row.className = "variety-subitem-row";
    row.innerHTML = `
      <span>${escHtml(label)} <em>(${escHtml(variantLabel)})</em></span>
      <button type="button" class="btn-tiny danger" title="Remove">&times;</button>
    `;
    row.querySelector("button").addEventListener("click", () => {
      varietySubitems = varietySubitems.filter((s) => s.itemId !== sub.itemId);
      renderVarietySubitems();
    });
    varietySubitemsListEl.appendChild(row);
  });
}

// Click the dimmed backdrop (but not the dialog itself) to dismiss.
itemModal.addEventListener("click", (e) => {
  if (e.target === itemModal) closeItemModal();
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !itemModal.hidden) closeItemModal();
});

photoInput.addEventListener("change", () => {
  const file = photoInput.files[0];
  if (!file) return;
  photoPreview.src = URL.createObjectURL(file);
  photoPreview.hidden = false;
  // A new photo invalidates any saved framing; let them reframe the new one.
  editingImageFit = null;
  if (reframeBtn) reframeBtn.hidden = false;
});

// ---------- Photo reframing (non-destructive 4:3 pan/zoom) ----------
// The framing is stored as { scale, x, y }: background-size width % and
// background-position %, both relative to the 4:3 box, so they reproduce
// identically at any size on the public menu. scale === coverPct means a plain
// "cover" fit; higher zooms in. Panning (x/y, 0–100) is only possible once
// zoomed past the covering baseline.
const reframeModal = document.getElementById("reframe-modal");
const reframeBox = document.getElementById("reframe-box");
const reframeZoom = document.getElementById("reframe-zoom");

let rf = { src: "", imgAspect: 4 / 3, coverPct: 100, scale: 100, x: 50, y: 50 };

function coverPctFor(naturalW, naturalH) {
  const imgAspect = naturalW / naturalH;
  const frameAspect = 4 / 3;
  // background-size single value sets width %; "cover" needs width big enough
  // that the (proportional) height also fills. For a wide image that's >100%.
  // Round up so the baseline always fully covers (never a sub-pixel gap).
  return Math.max(100, Math.ceil((imgAspect / frameAspect) * 100));
}

function applyReframe() {
  reframeBox.style.backgroundImage = `url('${rf.src}')`;
  reframeBox.style.backgroundSize = `${rf.scale}%`;
  reframeBox.style.backgroundPosition = `${rf.x}% ${rf.y}%`;
}

function openReframe() {
  const file = photoInput.files[0];
  const src = file ? URL.createObjectURL(file) : editingExistingImageUrl;
  if (!src) return;
  const probe = new Image();
  probe.onload = () => {
    rf.src = src;
    rf.imgAspect = probe.naturalWidth / probe.naturalHeight;
    rf.coverPct = coverPctFor(probe.naturalWidth, probe.naturalHeight);
    const f = editingImageFit;
    rf.scale = f && typeof f.scale === "number" ? f.scale : rf.coverPct;
    rf.x = f && typeof f.x === "number" ? f.x : 50;
    rf.y = f && typeof f.y === "number" ? f.y : 50;
    // Slider is a multiplier of the covering baseline (100% = cover).
    reframeZoom.value = String(Math.max(100, Math.round((rf.scale / rf.coverPct) * 100)));
    applyReframe();
    reframeModal.hidden = false;
  };
  probe.onerror = () => alert("Couldn't load that photo to reframe it.");
  probe.src = src;
}

function closeReframe() {
  reframeModal.hidden = true;
}

reframeBtn?.addEventListener("click", openReframe);
document.getElementById("reframe-cancel").addEventListener("click", closeReframe);
reframeModal.addEventListener("click", (e) => {
  if (e.target === reframeModal) closeReframe();
});

reframeZoom.addEventListener("input", () => {
  rf.scale = Math.round(rf.coverPct * (parseInt(reframeZoom.value, 10) / 100));
  applyReframe();
});

document.getElementById("reframe-center").addEventListener("click", () => {
  rf.scale = rf.coverPct;
  rf.x = 50;
  rf.y = 50;
  reframeZoom.value = "100";
  applyReframe();
});

document.getElementById("reframe-save").addEventListener("click", () => {
  // Save as default (centered cover) when there's nothing to persist.
  editingImageFit =
    rf.scale <= rf.coverPct && rf.x === 50 && rf.y === 50
      ? null
      : { scale: rf.scale, x: Math.round(rf.x), y: Math.round(rf.y) };
  closeReframe();
});

// Drag to pan. The pan range depends on how far the image overflows the box at
// the current zoom; with no overflow in an axis, that axis can't move.
let dragging = false;
let dragStart = null;
reframeBox.addEventListener("pointerdown", (e) => {
  dragging = true;
  dragStart = { px: e.clientX, py: e.clientY, x: rf.x, y: rf.y };
  reframeBox.classList.add("is-dragging");
  reframeBox.setPointerCapture(e.pointerId);
});
reframeBox.addEventListener("pointermove", (e) => {
  if (!dragging) return;
  const boxW = reframeBox.clientWidth;
  const boxH = reframeBox.clientHeight;
  const dispW = (boxW * rf.scale) / 100;
  const dispHeight = dispW / rf.imgAspect;
  // Overflow = how many px the image exceeds the box in each axis.
  const overflowW = Math.max(0, dispW - boxW);
  const overflowH = Math.max(0, dispHeight - boxH);
  if (overflowW > 0) {
    rf.x = Math.min(100, Math.max(0, dragStart.x - ((e.clientX - dragStart.px) / overflowW) * 100));
  }
  if (overflowH > 0) {
    rf.y = Math.min(100, Math.max(0, dragStart.y - ((e.clientY - dragStart.py) / overflowH) * 100));
  }
  applyReframe();
});
function endDrag(e) {
  if (!dragging) return;
  dragging = false;
  reframeBox.classList.remove("is-dragging");
  try { reframeBox.releasePointerCapture(e.pointerId); } catch {}
}
reframeBox.addEventListener("pointerup", endDrag);
reframeBox.addEventListener("pointercancel", endDrag);

function collectVariants() {
  return Array.from(variantsContainer.querySelectorAll(".variant-row")).map((row) => {
    const labelQuantity = row.querySelector(".variant-label-qty").value.trim();
    const labelTag = row.querySelector(".variant-label-tag").value.trim();
    const variant = {
      id: row.dataset.variantId,
      labelQuantity,
      labelTag,
      // Combined label kept derived so the rest of the app (menu, cart,
      // checkout, order record, Telegram) keeps reading a single `label`.
      label: [labelQuantity, labelTag].filter(Boolean).join(" "),
    };
    // Components are picked inside a box at the box's price, so they carry no
    // price or max quantity — just a label.
    if (!editingIsComponent) {
      variant.price = parseFloat(row.querySelector(".variant-price").value);
      variant.maxQty = parseInt(row.querySelector(".variant-maxqty").value, 10);
    }
    // Variety boxes bound how many different flavors a customer may choose.
    // Pick Min defaults to 1 when left blank.
    if (editingIsVariety) {
      variant.pickMax = parseInt(row.querySelector(".variant-pickmax").value, 10);
      const pmin = parseInt(row.querySelector(".variant-pickmin").value, 10);
      variant.pickMin = Number.isInteger(pmin) && pmin >= 1 ? pmin : 1;
    }
    return variant;
  });
}

// Divisors of `total` that fall within [lo, hi] — the flavor counts that split
// `total` evenly. Used to validate box configs and to guide the customer.
function divisorsInRange(total, lo, hi) {
  const out = [];
  for (let d = Math.max(1, lo); d <= hi; d++) {
    if (total % d === 0) out.push(d);
  }
  return out;
}

itemForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const title = document.getElementById("item-title").value.trim();
  const ingredients = document.getElementById("item-ingredients").value.trim();
  const variants = collectVariants();

  if (variants.length === 0) {
    const msg = editingIsVariety
      ? "Add at least one box size."
      : editingIsComponent
      ? "Add at least one option."
      : "Add at least one variant (quantity + price).";
    alert(msg);
    return;
  }

  // Every row needs a label (quantity and/or tag).
  if (variants.some((v) => !v.label)) {
    alert("Give each row a label — a quantity, a tag, or both.");
    return;
  }

  // Price/max-qty don't apply to components; everything else needs a valid
  // price and max quantity per row (the inputs aren't natively `required`).
  if (!editingIsComponent) {
    const badPrice = variants.find((v) => !Number.isFinite(v.price) || v.price < 0);
    if (badPrice) {
      alert("Give each row a price (0 or more).");
      return;
    }
    const badQty = variants.find((v) => !Number.isInteger(v.maxQty) || v.maxQty < 1);
    if (badQty) {
      alert("Give each row a max quantity of at least 1.");
      return;
    }
  }

  // Variety boxes: need options to choose from, and each box size must have a
  // numeric total plus a pick range that can actually be split evenly.
  if (editingIsVariety) {
    const flavorCount = varietySubitems.length;
    if (flavorCount < 2) {
      alert("Add at least two cookie options for customers to choose from.");
      return;
    }
    for (const v of variants) {
      const name = v.label || "(unnamed box size)";
      const total = parseInt(v.labelQuantity, 10);
      // Label Quantity is the number of cookies in the box, so it must be a
      // clean number for a variety box (regular items/components can be text).
      if (!Number.isInteger(total) || total < 1 || String(total) !== v.labelQuantity) {
        alert(`Box size "${name}" needs a numeric Label Quantity — the total number of cookies in the box, e.g. 12.`);
        return;
      }
      if (!Number.isInteger(v.pickMax) || v.pickMax < 1) {
        alert(`Box size "${name}" needs a Pick Max # of at least 1.`);
        return;
      }
      if (v.pickMin > v.pickMax) {
        alert(`Box size "${name}": Pick Min # can't be larger than Pick Max #.`);
        return;
      }
      if (v.pickMin > flavorCount) {
        alert(`Box size "${name}": Pick Min # (${v.pickMin}) is more than the ${flavorCount} cookie options you've added.`);
        return;
      }
      // Customers can pick at most as many flavors as exist.
      const hi = Math.min(v.pickMax, flavorCount);
      const valid = divisorsInRange(total, v.pickMin, hi);
      if (valid.length === 0) {
        alert(`Box size "${name}": ${total} can't be split evenly across any allowed number of flavors (${v.pickMin}–${hi}). Pick a Min/Max range that includes a number that divides ${total} evenly.`);
        return;
      }
    }
  }

  const extra = editingIsVariety
    ? {
        isVariety: true,
        subitems: varietySubitems.map((s) => ({ itemId: s.itemId, variantId: s.variantId })),
      }
    : {};
  // A box is a normal visible menu item under the hood; "variety" is only the
  // builder mode, not a stored status.
  const createStatus = newItemStatus === "variety" ? "visible" : newItemStatus;

  const saveBtn = itemForm.querySelector('button[type="submit"]');
  saveBtn.disabled = true;
  saveBtn.textContent = "Saving...";

  try {
    let itemId = editingItemId;
    let imageUrl = editingExistingImageUrl;

    if (!itemId) {
      const docRef = await addDoc(collection(db, "items"), {
        title,
        ingredients,
        variants,
        imageUrl: null,
        status: createStatus,
        ...extra,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      itemId = docRef.id;
    }

    const file = photoInput.files[0];
    if (file) {
      const storageRef = ref(storage, `items/${itemId}/photo`);
      await uploadBytes(storageRef, file);
      imageUrl = await getDownloadURL(storageRef);
    }

    await updateDoc(doc(db, "items", itemId), {
      title,
      ingredients,
      variants,
      imageUrl,
      imageFit: editingImageFit ?? null,
      ...extra,
      updatedAt: serverTimestamp(),
    });

    closeItemModal();
    await loadItems();
  } catch (err) {
    console.error(err);
    alert("Something went wrong saving this item. Check the console for details.");
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = "Save Item";
  }
});

// One-time convenience: recreate the four items that were hard-coded on the
// old static site. Photos point at images already hosted on the site; Olivia
// can replace them with uploads at any time. Only offered when the catalog is
// empty, so it can't duplicate an existing menu.
const STARTER_ITEMS = [
  {
    title: "Cinnamon Rolls",
    ingredients: "Classic cinnamon rolls with cream cheese frosting.",
    imageUrl: "https://livsbakeshop.com/images/menu-cinnamon-roll.jpg",
    variants: [
      { label: "12 count", price: 16, maxQty: 5 },
      { label: "9 count", price: 12, maxQty: 5 },
    ],
  },
  {
    title: "Chocolate Chip Cookies",
    ingredients: "Classic chocolate chip cookies, baked fresh to order.",
    imageUrl: "https://livsbakeshop.com/images/menu-cookies.jpg",
    variants: [{ label: "4 count", price: 6, maxQty: 10 }],
  },
  {
    title: "Sandwich Bread Loaf",
    ingredients: "Homemade sandwich bread, baked fresh each week.",
    imageUrl: "https://livsbakeshop.com/images/menu-bread-roll.jpg",
    variants: [{ label: "1 loaf", price: 10, maxQty: 5 }],
  },
  {
    title: "Monthly Feature",
    ingredients:
      "A rotating flavor, different every month — think brown butter pumpkin chocolate chip cookies and beyond.",
    imageUrl: "https://livsbakeshop.com/images/menu-monthly-feature.jpg",
    variants: [{ label: "4 count", price: 8, maxQty: 10 }],
  },
];

async function seedStarterMenu() {
  const btn = document.getElementById("seed-starter-btn");
  btn.disabled = true;
  btn.textContent = "Loading…";
  try {
    for (const item of STARTER_ITEMS) {
      await addDoc(collection(db, "items"), {
        title: item.title,
        ingredients: item.ingredients,
        imageUrl: item.imageUrl,
        variants: item.variants.map((v) => ({ ...v, id: crypto.randomUUID() })),
        status: "visible",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await loadItems();
  } catch (err) {
    console.error(err);
    alert("Couldn't load the starter menu. Check the console for details.");
    btn.disabled = false;
    btn.textContent = "Load starter menu";
  }
}

// Build one table row for an item, wiring up its edit/toggle/copylink/delete
// handlers. Shared by the regular-menu, components, and custom-order tables.
// `withHandle` adds a drag grip (regular menu only, where order matters).
function buildItemRow(item, withHandle = false) {
  const variantSummary = (item.variants || [])
    .map((v) => {
      // Components carry only a label (no price/qty), so show just that.
      if (item.status === "component") {
        return `<span class="variant-chip">${v.label}</span>`;
      }
      // For a variety box, each "variant" is a size: show its flavor range.
      const detail = item.isVariety
        ? `<em>pick ${v.pickMin ?? 1}&ndash;${v.pickMax ?? v.chooseCount ?? "?"}</em>`
        : `<em>max ${v.maxQty}</em>`;
      return `<span class="variant-chip">${v.label} &middot; $${Number(v.price).toFixed(2)} ${detail}</span>`;
    })
    .join("");

  const isVisible = item.status === "visible";
  const isPrivate = item.status === "private";
  const isComponent = item.status === "component";

  let badge;
  if (isPrivate) {
    badge = '<span class="admin-status-badge private">Link only</span>';
  } else if (isComponent) {
    badge = '<span class="admin-status-badge private">Variety component</span>';
  } else {
    badge = `<span class="admin-status-badge ${item.status}">${isVisible ? "Shown" : "Hidden"}</span>`;
  }
  const varietyBadge = item.isVariety ? '<span class="admin-status-badge variety">Box</span> ' : "";

  // Private custom orders get a Copy Link button. Components and custom orders
  // are never on the menu, so they have no Hide/Show toggle.
  let firstAction = "";
  if (isPrivate) {
    firstAction = '<button class="btn-tiny" data-action="copylink">Copy Link</button>';
  } else if (!isComponent) {
    firstAction = `<button class="btn-tiny" data-action="toggle">${isVisible ? "Hide" : "Show"}</button>`;
  }

  const row = document.createElement("tr");
  row.className = item.status === "hidden" ? "row-hidden" : "";
  row.dataset.id = item.id;
  const handleCell = withHandle
    ? '<td class="col-drag"><span class="drag-handle" title="Drag to reorder">⠿</span></td>'
    : "";
  row.innerHTML = `
    ${handleCell}
    <td class="col-photo"><img src="${item.imageUrl || "../images/logo.png?v=2"}" alt=""></td>
    <td>
      <div class="item-title">${item.title}</div>
      <div class="item-ingredients">${item.ingredients || ""}</div>
    </td>
    <td><div class="variant-chips">${variantSummary}</div></td>
    <td class="col-status">${varietyBadge}${badge}</td>
    <td class="col-actions">
      <div class="row-actions">
        ${firstAction}
        <button class="btn-tiny" data-action="edit">Edit</button>
        <button class="btn-tiny danger" data-action="delete">Delete</button>
      </div>
    </td>
  `;

  row.querySelector('[data-action="edit"]').addEventListener("click", () => openItemModal(item));

  const toggleBtn = row.querySelector('[data-action="toggle"]');
  if (toggleBtn) {
    toggleBtn.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      await updateDoc(doc(db, "items", item.id), {
        status: isVisible ? "hidden" : "visible",
        updatedAt: serverTimestamp(),
      });
      await loadItems();
    });
  }

  const copyBtn = row.querySelector('[data-action="copylink"]');
  if (copyBtn) {
    copyBtn.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const link = `${location.origin}/?custom=${item.id}#menu`;
      try {
        await navigator.clipboard.writeText(link);
        btn.textContent = "Copied!";
      } catch (err) {
        console.warn("Clipboard failed; showing link to copy manually", err);
        window.prompt("Copy this link to send to your customer:", link);
        btn.textContent = "Copy Link";
      }
      window.setTimeout(() => { btn.textContent = "Copy Link"; }, 1800);
    });
  }

  row.querySelector('[data-action="delete"]').addEventListener("click", async (e) => {
    let warning;
    if (item.status === "private") {
      warning = `Permanently delete the custom order "${item.title}"?\n\nThis cannot be undone and its shareable link will stop working.`;
    } else if (item.status === "component") {
      warning = `Permanently delete the variety component "${item.title}"?\n\nThis cannot be undone. Any variety box that offers it will stop showing it.`;
    } else {
      warning = `Permanently delete "${item.title}"?\n\nThis cannot be undone. If you just want to take it off the menu for now, use Hide instead.`;
    }
    if (!confirm(warning)) return;
    e.currentTarget.disabled = true;
    // Starter-menu items reference site-hosted images and have no Storage
    // object; a missing object just throws here, which we ignore.
    try {
      await deleteObject(ref(storage, `items/${item.id}/photo`));
    } catch (err) {
      console.warn("No Storage image to delete (expected for starter items):", err.code);
    }
    await deleteDoc(doc(db, "items", item.id));
    await loadItems();
  });

  return row;
}

// Menu display order: `menuOrder` (a number, smaller = earlier) wins once set;
// items without it sort after, alphabetically (the old default). Shared shape
// with the public menu.js.
function menuOrderCompare(a, b) {
  const ao = typeof a.menuOrder === "number" ? a.menuOrder : null;
  const bo = typeof b.menuOrder === "number" ? b.menuOrder : null;
  if (ao !== null && bo !== null) return ao - bo;
  if (ao !== null) return -1;
  if (bo !== null) return 1;
  return (a.title || "").localeCompare(b.title || "");
}

let menuSortable = null;

// Write each row's current position back as its menuOrder so the order sticks
// and the public menu matches.
async function persistMenuOrder(tbody) {
  const rows = Array.from(tbody.querySelectorAll("tr[data-id]"));
  try {
    await Promise.all(
      rows.map((r, i) => updateDoc(doc(db, "items", r.dataset.id), { menuOrder: i }))
    );
  } catch (err) {
    console.error("Couldn't save the menu order", err);
    alert("Couldn't save the new order. Check your connection and try again.");
  }
  await loadItems();
}

// Render a set of items into a container as a table. With { sortable: true },
// rows get a drag grip and can be reordered (used for the regular menu).
async function renderItemTable(container, items, { sortable = false } = {}) {
  const table = document.createElement("table");
  table.className = "admin-item-table";
  table.innerHTML = `
    <thead>
      <tr>
        ${sortable ? '<th class="col-drag"></th>' : ""}
        <th class="col-photo"></th>
        <th>Item</th>
        <th>Quantities &amp; Pricing</th>
        <th class="col-status">Status</th>
        <th class="col-actions">Actions</th>
      </tr>
    </thead>
    <tbody></tbody>
  `;
  const tbody = table.querySelector("tbody");
  items.forEach((item) => tbody.appendChild(buildItemRow(item, sortable)));
  container.appendChild(table);

  if (sortable) {
    const Sortable = await getSortable();
    if (Sortable) {
      menuSortable = new Sortable(tbody, {
        animation: 150,
        handle: ".drag-handle",
        onEnd: () => persistMenuOrder(tbody),
      });
    }
  }
}

async function loadItems() {
  if (menuSortable) {
    menuSortable.destroy();
    menuSortable = null;
  }
  itemsListEl.innerHTML = "<p>Loading…</p>";
  if (componentsListEl) componentsListEl.innerHTML = "";
  if (customOrdersListEl) customOrdersListEl.innerHTML = "";
  const snap = await getDocs(collection(db, "items"));
  const items = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.title || "").localeCompare(b.title || ""));

  // Cache for the variety-box subitem picker, which offers these without a
  // second fetch.
  allItemsCache = items;

  // Regular menu = visible/hidden items and variety boxes (both show on the
  // menu). Components and private custom orders live in their own sections.
  const regular = items
    .filter((i) => i.status !== "private" && i.status !== "component")
    .sort(menuOrderCompare);
  const components = items.filter((i) => i.status === "component");
  const custom = items.filter((i) => i.status === "private");

  // ----- Regular menu items -----
  itemsListEl.innerHTML = "";
  if (regular.length === 0) {
    itemsListEl.innerHTML = `
      <p>No items yet — add your first one.</p>
      <p style="margin-top:16px;color:var(--color-brown-light);font-size:0.9rem;">
        Or load the four items that were on the old site as a starting point.
        You can edit, hide, or delete any of them afterwards.
      </p>
      <button id="seed-starter-btn" class="btn-tiny">Load starter menu</button>
    `;
    document.getElementById("seed-starter-btn").addEventListener("click", seedStarterMenu);
  } else {
    const visibleCount = regular.filter((i) => i.status === "visible").length;
    const hiddenCount = regular.length - visibleCount;
    const summary = document.createElement("p");
    summary.className = "admin-items-summary";
    summary.innerHTML =
      `<strong>${visibleCount}</strong> shown on the website &middot; ` +
      `<strong>${hiddenCount}</strong> hidden (saved for later)`;
    itemsListEl.appendChild(summary);
    renderItemTable(itemsListEl, regular, { sortable: true });
  }

  // ----- Variety components (menu-hidden) -----
  if (componentsListEl) {
    componentsListEl.innerHTML = "";
    if (components.length === 0) {
      componentsListEl.innerHTML = `
        <p class="admin-items-summary">No variety components yet. Click
        &ldquo;+ Add Component&rdquo; to create a cookie that's only sold inside
        a variety box.</p>
      `;
    } else {
      const summary = document.createElement("p");
      summary.className = "admin-items-summary";
      summary.innerHTML =
        `<strong>${components.length}</strong> variety component${components.length === 1 ? "" : "s"} ` +
        `&middot; available to add inside variety boxes`;
      componentsListEl.appendChild(summary);
      renderItemTable(componentsListEl, components);
    }
  }

  // ----- Custom orders (private, link-only) -----
  if (customOrdersListEl) {
    customOrdersListEl.innerHTML = "";
    if (custom.length === 0) {
      customOrdersListEl.innerHTML = `
        <p class="admin-items-summary">No custom orders yet. Click
        &ldquo;+ Add Custom Order&rdquo; to create a private item with a link to send.</p>
      `;
    } else {
      const summary = document.createElement("p");
      summary.className = "admin-items-summary";
      summary.innerHTML =
        `<strong>${custom.length}</strong> custom order${custom.length === 1 ? "" : "s"} ` +
        `&middot; each has its own shareable link`;
      customOrdersListEl.appendChild(summary);
      renderItemTable(customOrdersListEl, custom);
    }
  }
}

// ---------- Orders ----------
const ordersListEl = document.getElementById("orders-list");

// ---------- Orders: fetch once, filter/re-render client-side ----------
let allOrders = [];
let orderFilterMode = "all"; // 'all' | 'incomplete' | 'unpaid'
let showCancelledOrders = false;

function orderAmountPaid(order) {
  // amountPaid is written by the Telegram buttons / dashboard actions.
  // Older orders predate the field, so fall back to the confirmed amount.
  return Number(order.amountPaid ?? (order.paymentConfirmed ? order.amountDueNow : 0));
}

function orderPassesFilter(order) {
  const isCancelled = order.orderStatus === "cancelled";
  if (isCancelled && !showCancelledOrders) return false;

  if (orderFilterMode === "incomplete") {
    return order.orderStatus === "new" || order.orderStatus === "confirmed";
  }
  if (orderFilterMode === "unpaid") {
    return orderAmountPaid(order) < Number(order.subtotal);
  }
  return true;
}

document.querySelectorAll(".order-filter-chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    document.querySelectorAll(".order-filter-chip").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    orderFilterMode = chip.dataset.filter;
    renderOrders();
  });
});

const toggleCancelledBtn = document.getElementById("toggle-cancelled-btn");
toggleCancelledBtn?.addEventListener("click", () => {
  showCancelledOrders = !showCancelledOrders;
  toggleCancelledBtn.textContent = showCancelledOrders ? "Hide Cancelled Orders" : "Show Cancelled Orders";
  toggleCancelledBtn.classList.toggle("active", showCancelledOrders);
  renderOrders();
});

async function loadOrders() {
  ordersListEl.innerHTML = "<p>Loading…</p>";
  // Orders don't store ingredients, so enrich each line from the current item
  // (by itemId) for both the cards and the invoice. Existing orders included.
  const [ordersSnap, itemsSnap] = await Promise.all([
    getDocs(query(collection(db, "orders"), orderBy("createdAt", "desc"))),
    getDocs(collection(db, "items")),
  ]);
  const ingredientsById = {};
  itemsSnap.forEach((d) => {
    ingredientsById[d.id] = (d.data().ingredients || "").trim();
  });
  allOrders = ordersSnap.docs.map((d) => {
    const order = { id: d.id, ...d.data() };
    order.lineItems = (order.lineItems || []).map((li) => ({
      ...li,
      ingredients: (li.ingredients || ingredientsById[li.itemId] || "").trim(),
    }));
    return order;
  });
  renderOrders();
}

function renderOrders() {
  const emptyMsg = document.getElementById("orders-empty-msg");

  if (allOrders.length === 0) {
    ordersListEl.innerHTML = "<p>No orders yet.</p>";
    emptyMsg.hidden = true;
    return;
  }

  const visible = allOrders.filter(orderPassesFilter);
  const cancelledCount = allOrders.filter((o) => o.orderStatus === "cancelled").length;

  if (visible.length === 0) {
    ordersListEl.innerHTML = "";
    emptyMsg.hidden = false;
    emptyMsg.textContent =
      orderFilterMode === "all"
        ? "No orders match the current view."
        : `No ${orderFilterMode} orders right now.`;
  } else {
    emptyMsg.hidden = true;
  }

  ordersListEl.innerHTML = "";
  visible.forEach((order) => {
    const lines = (order.lineItems || [])
      .map((li) => {
        const picks = (li.selections || [])
          .filter((s) => s.quantity > 0)
          .map((s) => `${s.quantity} ${s.title}`)
          .join(" · ");
        const picksLine = picks ? `<div class="admin-order-line-picks">${picks}</div>` : "";
        const ingLine = li.ingredients
          ? `<div class="admin-order-line-ingredients">${escHtml(li.ingredients)}</div>`
          : "";
        return `<div>${li.quantity}&times; ${li.itemTitle} (${li.variantLabel}) — $${li.lineTotal.toFixed(2)}${ingLine}${picksLine}</div>`;
      })
      .join("");

    const createdAt = order.createdAt?.toDate ? order.createdAt.toDate().toLocaleString() : "";

    const amountPaid = orderAmountPaid(order);
    const stillOwed = Math.max(Number(order.subtotal) - amountPaid, 0);
    const pctPaid = order.subtotal > 0 ? Math.min(100, (amountPaid / order.subtotal) * 100) : 0;
    const paidState = stillOwed === 0 ? "is-paid" : amountPaid > 0 ? "is-partial" : "is-unpaid";

    const card = document.createElement("div");
    card.className = "admin-order-card" + (order.orderStatus === "cancelled" ? " is-cancelled-order" : "");
    card.innerHTML = `
      <div class="admin-order-top">
        <div>
          <h3>${order.customerName}</h3>
          <p class="admin-order-meta">${order.customerPhone}${order.pickupNote ? " · " + order.pickupNote : ""} · ${createdAt}</p>
        </div>
        <span class="admin-order-status-badge">${order.orderStatus}</span>
      </div>
      <div class="admin-order-lines">${lines}</div>
      <div class="admin-order-totals">
        Order total: <strong>$${order.subtotal.toFixed(2)}</strong> ·
        ${order.paymentChoice === "full" ? "Chose to pay in full" : "Chose 50% deposit"}:
        <strong>$${order.amountDueNow.toFixed(2)}</strong>
        · Venmo note: <strong>${order.venmoRef}</strong>
      </div>
      <div class="admin-order-payment ${paidState}">
        <span class="pay-bar"><span class="pay-bar-fill" style="width:${pctPaid}%"></span></span>
        <span class="pay-text">
          Paid <strong>$${amountPaid.toFixed(2)}</strong> of <strong>$${order.subtotal.toFixed(2)}</strong>
          ${stillOwed > 0 ? `· <em>$${stillOwed.toFixed(2)} still owed</em>` : "· <em>paid in full ✓</em>"}
        </span>
      </div>
      <div class="admin-order-actions">
        <button class="btn-tiny" data-action="invoice">Create Invoice</button>
        <label class="invoice-opt" title="Add 'Make checks payable to Olivia Karl' to the invoice"><input type="checkbox" data-invoice-opt="check"> Checks</label>
        <label class="invoice-opt" title="Add 'Cash accepted' to the invoice"><input type="checkbox" data-invoice-opt="cash"> Cash</label>
        ${stillOwed > 0 && !order.paymentConfirmed ? `<button class="btn-tiny" data-action="confirm-payment">Got $${order.amountDueNow.toFixed(2)}</button>` : ""}
        ${stillOwed > 0 ? `<button class="btn-tiny" data-action="paid-full">Mark Paid in Full</button>` : ""}
        ${order.orderStatus !== "completed" ? `<button class="btn-tiny" data-action="complete">Mark Completed</button>` : ""}
        ${order.orderStatus !== "cancelled" ? `<button class="btn-tiny danger" data-action="cancel">Cancel Order</button>` : ""}
      </div>
    `;

    const confirmBtn = card.querySelector('[data-action="confirm-payment"]');
    if (confirmBtn) {
      confirmBtn.addEventListener("click", async () => {
        confirmBtn.disabled = true;
        const delta = Number(order.amountDueNow) - orderAmountPaid(order);
        await updateDoc(doc(db, "orders", order.id), {
          paymentConfirmed: true,
          amountPaid: Number(order.amountDueNow),
          orderStatus: "confirmed",
        });
        await logOrderPayment(order, delta);
        loadOrders();
      });
    }
    const paidFullBtn = card.querySelector('[data-action="paid-full"]');
    if (paidFullBtn) {
      paidFullBtn.addEventListener("click", async () => {
        paidFullBtn.disabled = true;
        const delta = Number(order.subtotal) - orderAmountPaid(order);
        await updateDoc(doc(db, "orders", order.id), {
          paymentConfirmed: true,
          amountPaid: Number(order.subtotal),
          orderStatus: "confirmed",
        });
        await logOrderPayment(order, delta);
        loadOrders();
      });
    }
    const completeBtn = card.querySelector('[data-action="complete"]');
    if (completeBtn) {
      completeBtn.addEventListener("click", async () => {
        await updateDoc(doc(db, "orders", order.id), { orderStatus: "completed" });
        loadOrders();
      });
    }
    const cancelBtn = card.querySelector('[data-action="cancel"]');
    if (cancelBtn) {
      cancelBtn.addEventListener("click", async () => {
        if (!confirm("Cancel this order?")) return;
        await updateDoc(doc(db, "orders", order.id), { orderStatus: "cancelled" });
        loadOrders();
      });
    }

    card.querySelector('[data-action="invoice"]').addEventListener("click", () => {
      openInvoice(order, {
        check: !!card.querySelector('[data-invoice-opt="check"]')?.checked,
        cash: !!card.querySelector('[data-invoice-opt="cash"]')?.checked,
      });
    });

    ordersListEl.appendChild(card);
  });
}

// ---------- Invoices ----------
// Opens a print-ready invoice for an order in a new tab. The browser's print
// dialog handles both Print and "Save as PDF" (download), so no PDF library is
// needed. All order data is customer-entered, so everything is escaped.
const INVOICE_BUSINESS = {
  name: "Liv's Bake Shop",
  tagline: "Baked fresh to order",
  venmo: "@LivsBakeShopSC",
  checkPayee: "Olivia Karl",
};

function buildInvoiceHtml(order, opts = {}) {
  const money = (n) => `$${Number(n || 0).toFixed(2)}`;
  const orderDate = order.createdAt?.toDate
    ? order.createdAt.toDate().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })
    : "";
  const invoiceNo = escHtml(order.venmoRef || order.id || "");
  const amountPaid = orderAmountPaid(order);
  const balance = Math.max(Number(order.subtotal) - amountPaid, 0);

  const rows = (order.lineItems || [])
    .map((li) => {
      const unit = typeof li.unitPrice === "number" ? money(li.unitPrice) : "";
      const picks = (li.selections || [])
        .filter((s) => s.quantity > 0)
        .map((s) => `${s.quantity} ${escHtml(s.title)}`)
        .join(" · ");
      const picksRow = picks ? `<div class="inv-picks">${picks}</div>` : "";
      const ingRow = li.ingredients ? `<div class="inv-ingredients">${escHtml(li.ingredients)}</div>` : "";
      return `<tr>
        <td class="inv-qty">${Number(li.quantity) || 0}</td>
        <td><span class="inv-item">${escHtml(li.itemTitle)}</span>${
          li.variantLabel ? ` <span class="inv-variant">(${escHtml(li.variantLabel)})</span>` : ""
        }${ingRow}${picksRow}</td>
        <td class="inv-num">${unit}</td>
        <td class="inv-num">${money(li.lineTotal)}</td>
      </tr>`;
    })
    .join("");

  const paidRow =
    amountPaid > 0
      ? `<tr><td>Paid${order.paymentConfirmed ? "" : " (unconfirmed)"}</td><td class="inv-num">&minus;${money(amountPaid)}</td></tr>`
      : "";
  const balanceLabel = balance > 0 ? "Balance due" : "Paid in full";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Invoice ${invoiceNo} — ${escHtml(order.customerName || "")}</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; color: #2b2b2b; margin: 0; background: #f4f1ec; }
  .inv-sheet { max-width: 720px; margin: 24px auto; background: #fff; padding: 40px; border-radius: 10px; box-shadow: 0 2px 16px rgba(0,0,0,0.08); }
  .inv-toolbar { max-width: 720px; margin: 16px auto 0; display: flex; gap: 10px; justify-content: flex-end; }
  .inv-toolbar button { font: inherit; padding: 9px 18px; border-radius: 999px; border: 1.5px solid #8a3a44; cursor: pointer; }
  .inv-print { background: #8a3a44; color: #fff; }
  .inv-close { background: #fff; color: #8a3a44; }
  .inv-head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #8a3a44; padding-bottom: 18px; margin-bottom: 24px; }
  .inv-biz h1 { margin: 0; font-size: 1.5rem; color: #8a3a44; }
  .inv-biz p { margin: 2px 0 0; color: #6b6b6b; font-size: 0.9rem; }
  .inv-title { text-align: right; }
  .inv-title h2 { margin: 0; letter-spacing: 0.12em; text-transform: uppercase; color: #8a3a44; font-size: 1.1rem; }
  .inv-title p { margin: 4px 0 0; font-size: 0.88rem; color: #4b4b4b; }
  .inv-parties { display: flex; justify-content: space-between; gap: 24px; margin-bottom: 24px; }
  .inv-parties h3 { margin: 0 0 6px; font-size: 0.72rem; letter-spacing: 0.08em; text-transform: uppercase; color: #8a3a44; }
  .inv-parties p { margin: 2px 0; font-size: 0.95rem; }
  table.inv-lines { width: 100%; border-collapse: collapse; margin-bottom: 20px; }
  table.inv-lines th { text-align: left; font-size: 0.72rem; letter-spacing: 0.06em; text-transform: uppercase; color: #8a3a44; border-bottom: 1.5px solid #e4ddd4; padding: 8px 10px; }
  table.inv-lines td { padding: 10px; border-bottom: 1px solid #efe9e1; vertical-align: top; font-size: 0.95rem; }
  .inv-qty { width: 48px; }
  .inv-num { text-align: right; white-space: nowrap; }
  th.inv-num { text-align: right; }
  .inv-variant { color: #6b6b6b; }
  .inv-ingredients { color: #6b6b6b; font-size: 0.82rem; margin-top: 3px; }
  .inv-picks { color: #6b6b6b; font-size: 0.82rem; font-style: italic; margin-top: 3px; }
  .inv-totals { width: 280px; margin-left: auto; }
  .inv-totals table { width: 100%; border-collapse: collapse; }
  .inv-totals td { padding: 6px 10px; font-size: 0.95rem; }
  .inv-totals tr.inv-grand td { border-top: 2px solid #8a3a44; font-weight: 700; font-size: 1.05rem; padding-top: 10px; }
  .inv-pay { margin-top: 28px; padding: 14px 16px; background: #faf6f0; border-radius: 8px; font-size: 0.9rem; color: #4b4b4b; }
  .inv-pay div + div { margin-top: 4px; }
  .inv-foot { margin-top: 28px; text-align: center; color: #8a3a44; font-size: 0.95rem; }
  @media print {
    body { background: #fff; }
    .inv-sheet { box-shadow: none; margin: 0; max-width: none; padding: 0; border-radius: 0; }
    .inv-toolbar { display: none; }
  }
</style>
</head>
<body>
  <div class="inv-toolbar">
    <button type="button" class="inv-print" onclick="window.print()">Print / Save as PDF</button>
    <button type="button" class="inv-close" onclick="window.close()">Close</button>
  </div>
  <div class="inv-sheet">
    <div class="inv-head">
      <div class="inv-biz">
        <h1>${escHtml(INVOICE_BUSINESS.name)}</h1>
        <p>${escHtml(INVOICE_BUSINESS.tagline)}</p>
      </div>
      <div class="inv-title">
        <h2>Invoice</h2>
        <p>No. ${invoiceNo}</p>
        ${orderDate ? `<p>${orderDate}</p>` : ""}
      </div>
    </div>
    <div class="inv-parties">
      <div>
        <h3>Billed to</h3>
        <p><strong>${escHtml(order.customerName || "")}</strong></p>
        ${order.customerPhone ? `<p>${escHtml(order.customerPhone)}</p>` : ""}
        ${order.pickupNote ? `<p>${escHtml(order.pickupNote)}</p>` : ""}
      </div>
      <div class="inv-title">
        <h3>Status</h3>
        <p>${escHtml(order.orderStatus || "")}</p>
      </div>
    </div>
    <table class="inv-lines">
      <thead>
        <tr><th class="inv-qty">Qty</th><th>Item</th><th class="inv-num">Unit</th><th class="inv-num">Amount</th></tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="inv-totals">
      <table>
        <tr><td>Subtotal</td><td class="inv-num">${money(order.subtotal)}</td></tr>
        ${paidRow}
        <tr class="inv-grand"><td>${balanceLabel}</td><td class="inv-num">${money(balance)}</td></tr>
      </table>
    </div>
    <div class="inv-pay">
      <div>Payment via Venmo ${escHtml(INVOICE_BUSINESS.venmo)} — reference <strong>${invoiceNo}</strong>.</div>
      ${opts.check ? `<div>Make checks payable to ${escHtml(INVOICE_BUSINESS.checkPayee)}.</div>` : ""}
      ${opts.cash ? `<div>Cash accepted.</div>` : ""}
    </div>
    <p class="inv-foot">Thank you for your order! 🧁</p>
  </div>
</body>
</html>`;
}

function openInvoice(order, opts = {}) {
  const w = window.open("", "_blank");
  if (!w) {
    alert("Please allow pop-ups for this site to open the invoice.");
    return;
  }
  w.document.open();
  w.document.write(buildInvoiceHtml(order, opts));
  w.document.close();
}

// ---------- Gallery ----------
const galleryGridEl = document.getElementById("gallery-admin-grid");
const galleryPhotoInput = document.getElementById("gallery-photo-input");
const galleryUploadStatus = document.getElementById("gallery-upload-status");
const galleryToolbarEl = document.getElementById("gallery-admin-toolbar");
const galleryDeleteSelectedBtn = document.getElementById("gallery-delete-selected");
const gallerySelectedCountEl = document.getElementById("gallery-selected-count");

let galleryPhotos = [];
let gallerySortable = null;

// Gallery display order. `sortOrder` (a number, smaller = earlier/top-left) is
// the source of truth once set. Photos predating it have none, so they sort
// after any ordered photos, newest-first. Shared shape with public gallery.js.
function galleryOrder(a, b) {
  const ao = typeof a.sortOrder === "number" ? a.sortOrder : null;
  const bo = typeof b.sortOrder === "number" ? b.sortOrder : null;
  if (ao !== null && bo !== null) return ao - bo;
  if (ao !== null) return -1;
  if (bo !== null) return 1;
  return (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0);
}

function galleryMinOrder() {
  const nums = galleryPhotos.map((p) => p.sortOrder).filter((n) => typeof n === "number");
  return nums.length ? Math.min(...nums) : 0;
}

const STARTER_GALLERY_IMAGES = [
  "gallery-pecan-pie.jpg",
  "gallery-chocolate-drip-cake.jpg",
  "gallery-red-velvet-cupcakes.jpg",
  "gallery-oreo-cake.jpg",
  "gallery-caramel-drip-cake.jpg",
  "gallery-strawberry-cake.jpg",
  "gallery-chocolate-cake-slice.jpg",
  "gallery-double-chocolate-cookies.jpg",
];

async function seedStarterGallery() {
  const btn = document.getElementById("seed-gallery-btn");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Loading...";
  }
  try {
    for (let i = 0; i < STARTER_GALLERY_IMAGES.length; i++) {
      await addDoc(collection(db, "gallery"), {
        imageUrl: `https://livsbakeshop.com/images/${STARTER_GALLERY_IMAGES[i]}`,
        sortOrder: i,
        createdAt: serverTimestamp(),
      });
    }
    await loadGalleryAdmin();
  } catch (err) {
    console.error(err);
    alert("Couldn't load the starter gallery. Check the console for details.");
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Load starter gallery";
    }
  }
}

// Lazily load the drag-reorder library (cached by the browser after the first
// import). If it can't load, the gallery still works — just without dragging.
let sortableLib;
async function getSortable() {
  if (sortableLib !== undefined) return sortableLib;
  try {
    const mod = await import("https://cdn.jsdelivr.net/npm/sortablejs@1.15.6/modular/sortable.esm.js");
    sortableLib = mod.default;
  } catch (err) {
    console.warn("Drag-to-reorder unavailable (couldn't load Sortable):", err);
    sortableLib = null;
  }
  return sortableLib;
}

function updateGallerySelection() {
  if (!galleryGridEl) return;
  const n = galleryGridEl.querySelectorAll(".gallery-select:checked").length;
  if (galleryDeleteSelectedBtn) galleryDeleteSelectedBtn.disabled = n === 0;
  if (gallerySelectedCountEl) gallerySelectedCountEl.textContent = n ? `${n} selected` : "";
  galleryGridEl.querySelectorAll(".gallery-admin-tile").forEach((t) => {
    t.classList.toggle("is-selected", !!t.querySelector(".gallery-select")?.checked);
  });
}

// Write each tile's current position back as its sortOrder, so the order sticks
// (and matches what the public site shows).
async function persistGalleryOrder() {
  const tiles = Array.from(galleryGridEl.querySelectorAll(".gallery-admin-tile"));
  try {
    await Promise.all(
      tiles.map((t, i) => updateDoc(doc(db, "gallery", t.dataset.id), { sortOrder: i }))
    );
  } catch (err) {
    console.error("Couldn't save the new gallery order", err);
    alert("Couldn't save the new order. Check your connection and try again.");
  }
  await loadGalleryAdmin();
}

async function loadGalleryAdmin() {
  if (!galleryGridEl) return;
  if (gallerySortable) {
    gallerySortable.destroy();
    gallerySortable = null;
  }
  galleryGridEl.innerHTML = "<p>Loading…</p>";
  const snap = await getDocs(collection(db, "gallery"));
  galleryPhotos = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort(galleryOrder);

  if (galleryPhotos.length === 0) {
    if (galleryToolbarEl) galleryToolbarEl.hidden = true;
    galleryGridEl.innerHTML = `
      <p>No photos yet — add some above.</p>
      <p style="margin-top:12px;color:var(--color-brown-light);font-size:0.9rem;">
        Or load the 8 photos that were on the old static gallery as a starting point.
      </p>
      <button id="seed-gallery-btn" class="btn-tiny">Load starter gallery</button>
    `;
    document.getElementById("seed-gallery-btn").addEventListener("click", seedStarterGallery);
    return;
  }

  if (galleryToolbarEl) galleryToolbarEl.hidden = false;
  galleryGridEl.innerHTML = "";
  galleryPhotos.forEach((photo) => {
    const tile = document.createElement("div");
    tile.className = "gallery-admin-tile";
    tile.dataset.id = photo.id;
    tile.dataset.storagePath = photo.storagePath || "";
    tile.innerHTML = `
      <label class="gallery-admin-check">
        <input type="checkbox" class="gallery-select" aria-label="Select photo">
      </label>
      <img src="${photo.imageUrl}" alt="" draggable="false">
    `;
    galleryGridEl.appendChild(tile);
  });
  updateGallerySelection();

  const Sortable = await getSortable();
  if (Sortable) {
    gallerySortable = new Sortable(galleryGridEl, {
      animation: 150,
      // Don't start a drag from the checkbox; let it toggle normally.
      filter: ".gallery-admin-check",
      preventOnFilter: false,
      onEnd: persistGalleryOrder,
    });
  }
}

// Checkbox toggling (delegated; the grid is re-rendered on every load).
galleryGridEl?.addEventListener("change", (e) => {
  if (e.target.classList.contains("gallery-select")) updateGallerySelection();
});

galleryDeleteSelectedBtn?.addEventListener("click", async () => {
  const tiles = Array.from(galleryGridEl.querySelectorAll(".gallery-admin-tile")).filter(
    (t) => t.querySelector(".gallery-select")?.checked
  );
  if (tiles.length === 0) return;
  if (!confirm(`Delete ${tiles.length} selected photo(s)? This cannot be undone.`)) return;
  galleryDeleteSelectedBtn.disabled = true;
  for (const tile of tiles) {
    const sp = tile.dataset.storagePath;
    // Only our own uploads have a Storage object; starter images point at
    // site-hosted files with none.
    if (sp) {
      try {
        await deleteObject(ref(storage, sp));
      } catch (err) {
        console.warn("Could not delete gallery image from Storage:", err);
      }
    }
    try {
      await deleteDoc(doc(db, "gallery", tile.dataset.id));
    } catch (err) {
      console.error("Could not delete gallery doc:", err);
    }
  }
  await loadGalleryAdmin();
});

galleryPhotoInput?.addEventListener("change", async () => {
  const files = Array.from(galleryPhotoInput.files || []);
  if (files.length === 0) return;

  galleryUploadStatus.hidden = false;
  let done = 0;
  // Prepend new photos: give them sortOrder values below the current minimum,
  // in selection order, so the first file picked ends up top-left.
  let nextOrder = galleryMinOrder() - files.length;

  for (const file of files) {
    galleryUploadStatus.textContent = `Uploading ${done + 1} of ${files.length}...`;
    try {
      const key = `${Date.now()}-${crypto.randomUUID()}`;
      const storagePath = `gallery/${key}/photo`;
      const storageRef = ref(storage, storagePath);
      await uploadBytes(storageRef, file);
      const imageUrl = await getDownloadURL(storageRef);
      await addDoc(collection(db, "gallery"), {
        imageUrl,
        storagePath,
        sortOrder: nextOrder,
        createdAt: serverTimestamp(),
      });
      nextOrder++;
      done++;
    } catch (err) {
      console.error("Gallery upload failed", err);
    }
  }

  galleryUploadStatus.textContent = `Added ${done} of ${files.length} photo(s).`;
  window.setTimeout(() => { galleryUploadStatus.hidden = true; }, 3000);
  galleryPhotoInput.value = "";
  await loadGalleryAdmin();
});

// ---------- Profit/Loss ----------
const INCOME_CATEGORIES = [
  "Order Payment",
  "Catering",
  "Custom Cake",
  "Gift Certificate",
  "Other Income",
];
const EXPENSE_CATEGORIES = [
  "Ingredients",
  "Packaging & Supplies",
  "Equipment",
  "Marketing & Advertising",
  "Delivery & Mileage",
  "Platform & Software Fees",
  "Booth/Market Fees",
  "Utilities",
  "Other Expense",
];

const ledgerListEl = document.getElementById("ledger-list");
const ledgerModal = document.getElementById("ledger-modal");
const ledgerForm = document.getElementById("ledger-form");
const ledgerNameLabel = document.getElementById("ledger-name-label");
const ledgerCategorySelect = document.getElementById("ledger-category");
let allLedgerEntries = [];
let ledgerModalMode = "payment"; // 'payment' | 'expense'

// Auto-logs the payment delta from an order action (dashboard button or
// Telegram webhook) so confirming payment twice never double-counts income.
async function logOrderPayment(order, delta) {
  if (!delta || delta <= 0) return;
  await addDoc(collection(db, "ledger"), {
    type: "income",
    name: order.customerName,
    category: "Order Payment",
    amount: Number(delta),
    date: new Date().toISOString().slice(0, 10),
    orderId: order.id,
    source: "order",
    createdAt: serverTimestamp(),
  });
  await loadLedger();
}

async function loadLedger() {
  if (!ledgerListEl) return;
  const snap = await getDocs(query(collection(db, "ledger"), orderBy("date", "desc")));
  allLedgerEntries = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  renderLedger();
}

function renderLedger() {
  let totalIncome = 0;
  let totalExpense = 0;
  allLedgerEntries.forEach((entry) => {
    if (entry.type === "income") totalIncome += Number(entry.amount);
    else totalExpense += Number(entry.amount);
  });

  document.getElementById("pl-total-income").textContent = `$${totalIncome.toFixed(2)}`;
  document.getElementById("pl-total-expense").textContent = `$${totalExpense.toFixed(2)}`;
  document.getElementById("pl-net").textContent = `$${(totalIncome - totalExpense).toFixed(2)}`;

  if (allLedgerEntries.length === 0) {
    ledgerListEl.innerHTML = "<p>No payments or expenses logged yet.</p>";
    return;
  }

  const rows = allLedgerEntries
    .map((entry) => `
      <tr class="${entry.type === "income" ? "pl-row-income" : "pl-row-expense"}">
        <td>${entry.date}</td>
        <td>${entry.name}</td>
        <td>${entry.category}</td>
        <td>${entry.type === "income" ? "Income" : "Expense"}</td>
        <td>$${Number(entry.amount).toFixed(2)}</td>
        <td><button type="button" class="btn-tiny danger" data-id="${entry.id}">Delete</button></td>
      </tr>
    `)
    .join("");

  ledgerListEl.innerHTML = `
    <table class="pl-table">
      <thead>
        <tr><th>Date</th><th>Name</th><th>Category</th><th>Type</th><th>Amount</th><th></th></tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;

  ledgerListEl.querySelectorAll("button[data-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("Delete this entry? This cannot be undone.")) return;
      await deleteDoc(doc(db, "ledger", btn.dataset.id));
      await loadLedger();
    });
  });
}

function openLedgerModal(mode) {
  ledgerModalMode = mode;
  ledgerForm.reset();
  document.getElementById("ledger-modal-title").textContent = mode === "expense" ? "Add Expense" : "Add Payment";
  ledgerNameLabel.childNodes[0].textContent = mode === "expense" ? "Vendor Name" : "Customer Name";
  ledgerCategorySelect.innerHTML = (mode === "expense" ? EXPENSE_CATEGORIES : INCOME_CATEGORIES)
    .map((c) => `<option value="${c}">${c}</option>`)
    .join("");
  document.getElementById("ledger-date").value = new Date().toISOString().slice(0, 10);
  ledgerModal.hidden = false;
}

function closeLedgerModal() {
  ledgerModal.hidden = true;
}

document.getElementById("add-expense-btn")?.addEventListener("click", () => openLedgerModal("expense"));
document.getElementById("add-payment-btn")?.addEventListener("click", () => openLedgerModal("payment"));
document.getElementById("ledger-cancel-btn")?.addEventListener("click", closeLedgerModal);

ledgerModal.addEventListener("click", (e) => {
  if (e.target === ledgerModal) closeLedgerModal();
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !ledgerModal.hidden) closeLedgerModal();
});

ledgerForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const saveBtn = document.getElementById("ledger-save-btn");
  saveBtn.disabled = true;
  try {
    await addDoc(collection(db, "ledger"), {
      type: ledgerModalMode === "expense" ? "expense" : "income",
      name: document.getElementById("ledger-name").value.trim(),
      category: ledgerCategorySelect.value,
      date: document.getElementById("ledger-date").value,
      amount: Number(document.getElementById("ledger-amount").value),
      source: "manual",
      createdAt: serverTimestamp(),
    });
    closeLedgerModal();
    await loadLedger();
  } finally {
    saveBtn.disabled = false;
  }
});

document.getElementById("copy-sheets-btn")?.addEventListener("click", async () => {
  const statusEl = document.getElementById("pl-copy-status");
  const header = ["Date", "Name", "Category", "Type", "Amount"].join("\t");
  const rows = allLedgerEntries.map((entry) =>
    [entry.date, entry.name, entry.category, entry.type === "income" ? "Income" : "Expense", Number(entry.amount).toFixed(2)].join("\t")
  );
  const tsv = [header, ...rows].join("\n");
  try {
    await navigator.clipboard.writeText(tsv);
    statusEl.textContent = "Copied! Paste into a new Google Sheet with Ctrl/Cmd+V.";
  } catch (err) {
    console.error("Clipboard copy failed", err);
    statusEl.textContent = "Couldn't copy automatically — check the console.";
  }
  statusEl.hidden = false;
  window.setTimeout(() => { statusEl.hidden = true; }, 4000);
});

// ---------- Reviews ----------
const reviewsListEl = document.getElementById("reviews-admin-list");
const reviewModal = document.getElementById("review-modal");
const reviewForm = document.getElementById("review-form");
let editingReviewId = null;

function escHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );
}

function openReviewModal(review = null) {
  reviewForm.reset();
  if (review) {
    document.getElementById("review-modal-title").textContent = "Edit Review";
    editingReviewId = review.id;
    document.getElementById("review-author").value = review.author || "";
    document.getElementById("review-text").value = review.text || "";
    document.getElementById("review-date").value = review.date || "";
    document.getElementById("review-published").checked = review.published !== false;
  } else {
    document.getElementById("review-modal-title").textContent = "Add Review";
    editingReviewId = null;
    document.getElementById("review-published").checked = true;
  }
  reviewModal.hidden = false;
}

function closeReviewModal() {
  reviewModal.hidden = true;
  editingReviewId = null;
}

document.getElementById("add-review-btn")?.addEventListener("click", () => openReviewModal());
document.getElementById("review-cancel-btn")?.addEventListener("click", closeReviewModal);
reviewModal?.addEventListener("click", (e) => {
  if (e.target === reviewModal) closeReviewModal();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && reviewModal && !reviewModal.hidden) closeReviewModal();
});

reviewForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const saveBtn = document.getElementById("review-save-btn");
  saveBtn.disabled = true;
  try {
    const data = {
      author: document.getElementById("review-author").value.trim(),
      text: document.getElementById("review-text").value.trim(),
      date: document.getElementById("review-date").value.trim(),
      published: document.getElementById("review-published").checked,
    };
    if (editingReviewId) {
      await updateDoc(doc(db, "reviews", editingReviewId), data);
    } else {
      await addDoc(collection(db, "reviews"), { ...data, createdAt: serverTimestamp() });
    }
    closeReviewModal();
    await loadReviews();
  } catch (err) {
    console.error(err);
    alert("Couldn't save the review. Check the console for details.");
  } finally {
    saveBtn.disabled = false;
  }
});

async function loadReviews() {
  if (!reviewsListEl) return;
  reviewsListEl.innerHTML = "<p>Loading…</p>";
  const snap = await getDocs(query(collection(db, "reviews"), orderBy("createdAt", "desc")));
  const reviews = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

  if (reviews.length === 0) {
    reviewsListEl.innerHTML =
      '<p>No reviews yet. Tap &ldquo;+ Add Review&rdquo; and paste one in from Facebook.</p>';
    return;
  }

  reviewsListEl.innerHTML = "";
  reviews.forEach((review) => {
    const published = review.published !== false;
    const card = document.createElement("div");
    card.className = "admin-review-card" + (published ? "" : " is-unpublished");
    card.innerHTML = `
      <div class="admin-review-top">
        <div class="admin-review-who">
          <strong>${escHtml(review.author)}</strong>${review.date ? ` &middot; <span>${escHtml(review.date)}</span>` : ""}
        </div>
        <span class="admin-status-badge ${published ? "visible" : "hidden"}">${published ? "Published" : "Hidden"}</span>
      </div>
      <p class="admin-review-text">${escHtml(review.text)}</p>
      <div class="row-actions">
        <button class="btn-tiny" data-action="toggle-pub">${published ? "Unpublish" : "Publish"}</button>
        <button class="btn-tiny" data-action="edit">Edit</button>
        <button class="btn-tiny danger" data-action="delete">Delete</button>
      </div>
    `;

    card.querySelector('[data-action="edit"]').addEventListener("click", () => openReviewModal(review));

    card.querySelector('[data-action="toggle-pub"]').addEventListener("click", async (e) => {
      e.currentTarget.disabled = true;
      await updateDoc(doc(db, "reviews", review.id), { published: !published });
      await loadReviews();
    });

    card.querySelector('[data-action="delete"]').addEventListener("click", async (e) => {
      if (!confirm(`Delete this review from ${review.author}? This cannot be undone.`)) return;
      e.currentTarget.disabled = true;
      await deleteDoc(doc(db, "reviews", review.id));
      await loadReviews();
    });

    reviewsListEl.appendChild(card);
  });
}
