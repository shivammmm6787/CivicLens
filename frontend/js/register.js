/**
 * frontend/js/register.js
 * -----------------------
 * Handles public citizen account registration.
 * Notice: No role selector exists on this page—the backend strictly creates
 * every registered account as a `citizen`.
 */

document.addEventListener("DOMContentLoaded", () => {
  if (document.body.dataset.page !== "register") return;

  window.CivicAuth.redirectIfAuthenticated();
  const form = document.getElementById("register-form");
  const submitBtn = document.getElementById("register-btn");

  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    window.CivicUI.clearAlert("auth-alert");

    const full_name = document.getElementById("full-name").value.trim();
    const email = document.getElementById("email").value.trim();
    const phone = document.getElementById("phone").value.trim();
    const address = document.getElementById("address").value.trim();
    const password = document.getElementById("password").value;
    const confirmPassword = document.getElementById("confirm-password").value;

    if (full_name.length < 2) {
      window.CivicUI.showAlert("auth-alert", "Please enter your full name.");
      return;
    }
    if (password.length < 8) {
      window.CivicUI.showAlert("auth-alert", "Password must be at least 8 characters long.");
      return;
    }
    if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      window.CivicUI.showAlert("auth-alert", "Password must contain at least one letter and one number.");
      return;
    }
    if (password !== confirmPassword) {
      window.CivicUI.showAlert("auth-alert", "Passwords do not match.");
      return;
    }

    window.CivicUI.setButtonLoading(submitBtn, true, "Creating account...");
    try {
      await window.CivicAPI.post("/api/auth/register", {
        full_name,
        email,
        phone,
        address,
        password,
      });
      window.CivicUI.showToast("Account created! Welcome to CivicLens.", "success");
      window.location.href = "citizen-dashboard.html";
    } catch (err) {
      window.CivicUI.showAlert("auth-alert", err.message || "Registration failed.");
    } finally {
      window.CivicUI.setButtonLoading(submitBtn, false);
    }
  });
});
