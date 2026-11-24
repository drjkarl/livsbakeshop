import {
  db,
  storage,
  collection,
  addDoc,
  serverTimestamp,
  ref,
  uploadBytes,
  getDownloadURL,
} from "./firebase-init.js";

const MAX_PHOTO_BYTES = 8 * 1024 * 1024; // must stay in sync with storage.rules

const modal = document.getElementById("quote-modal");
const form = document.getElementById("quote-form");
const photoInput = document.getElementById("quote-photo");
const photoPreview = document.getElementById("quote-photo-preview");
const errorEl = document.getElementById("quote-error");
const submitBtn = document.getElementById("quote-submit-btn");
const nameInput = document.getElementById("quote-name");
const phoneInput = document.getElementById("quote-phone");
const messageInput = document.getElementById("quote-message");

function openModal() {
  modal.hidden = false;
  document.body.style.overflow = "hidden";
}

function closeModal() {
  modal.hidden = true;
  document.body.style.overflow = "";
}

function resetForm() {
  form.reset();
  photoPreview.hidden = true;
  photoPreview.removeAttribute("src");
  errorEl.hidden = true;
  document.getElementById("quote-form-view").hidden = false;
  document.getElementById("quote-success-view").hidden = true;
  submitBtn.disabled = false;
  submitBtn.textContent = "Send Request";
}

// Every "open quote" trigger on the page shares this one modal — the hero
// button, the order-section button, and the "message us" link in the menu.
document.querySelectorAll("[data-open-quote]").forEach((el) => {
  el.addEventListener("click", (e) => {
    e.preventDefault(); // matters for the <a> trigger, a no-op for buttons
    resetForm();
    openModal();
  });
});

document.getElementById("quote-close-btn").addEventListener("click", closeModal);
document.getElementById("quote-done-btn").addEventListener("click", closeModal);

modal.addEventListener("click", (e) => {
  if (e.target === modal) closeModal();
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !modal.hidden) closeModal();
});

photoInput.addEventListener("change", () => {
  errorEl.hidden = true;
  const file = photoInput.files[0];
  if (!file) {
    photoPreview.hidden = true;
    return;
  }
  if (file.size > MAX_PHOTO_BYTES) {
    errorEl.textContent = "That photo is larger than 8 MB — please pick a smaller one.";
    errorEl.hidden = false;
    photoInput.value = "";
    photoPreview.hidden = true;
    return;
  }
  photoPreview.src = URL.createObjectURL(file);
  photoPreview.hidden = false;
});

// Same validation rigor as checkout: HTML `required` alone accepts "   ", and
// a half-filled contact form isn't actionable, so check trimmed content and
// a real phone number before this is ever allowed to submit.
function messageError(value) {
  if (!value.trim()) return "Please tell us what you're looking for.";
  return "";
}
function nameError(value) {
  if (!value.trim()) return "Please enter your name.";
  return "";
}
function phoneError(value) {
  const v = value.trim();
  if (!v) return "Please enter your phone number.";
  const digits = v.replace(/\D/g, "");
  if (digits.length < 10) return "Please enter a full 10-digit phone number.";
  if (digits.length > 15) return "That phone number looks too long.";
  return "";
}

function syncValidity() {
  messageInput.setCustomValidity(messageError(messageInput.value));
  nameInput.setCustomValidity(nameError(nameInput.value));
  phoneInput.setCustomValidity(phoneError(phoneInput.value));
}

[messageInput, nameInput, phoneInput].forEach((el) => {
  el.addEventListener("input", syncValidity);
  el.addEventListener("blur", () => {
    el.value = el.value.trim();
    syncValidity();
  });
});
syncValidity();

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errorEl.hidden = true;

  const message = messageInput.value.trim();
  const customerName = nameInput.value.trim();
  const customerPhone = phoneInput.value.trim();

  const msgErr = messageError(message);
  const nameErr = nameError(customerName);
  const phoneErr = phoneError(customerPhone);
  if (msgErr || nameErr || phoneErr) {
    syncValidity();
    const bad = msgErr ? messageInput : nameErr ? nameInput : phoneInput;
    bad.reportValidity();
    bad.focus();
    errorEl.textContent = msgErr || nameErr || phoneErr;
    errorEl.hidden = false;
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = "Sending...";

  try {
    let imageUrl = null;
    const file = photoInput.files[0];
    if (file) {
      // Unguessable path so quote photos can't be enumerated.
      const key = `${Date.now()}-${crypto.randomUUID()}`;
      const storageRef = ref(storage, `quotes/${key}/photo`);
      await uploadBytes(storageRef, file);
      imageUrl = await getDownloadURL(storageRef);
    }

    // Field names/shape must match the validation in firestore.rules.
    const payload = {
      customerName,
      customerPhone,
      message,
      quoteStatus: "new",
      createdAt: serverTimestamp(),
    };
    if (imageUrl) payload.imageUrl = imageUrl;

    await addDoc(collection(db, "quotes"), payload);

    document.getElementById("quote-form-view").hidden = true;
    document.getElementById("quote-success-view").hidden = false;
  } catch (err) {
    console.error("Quote submission failed", err);
    errorEl.textContent = "Something went wrong sending your request. Please try again.";
    errorEl.hidden = false;
    submitBtn.disabled = false;
    submitBtn.textContent = "Send Request";
  }
});
