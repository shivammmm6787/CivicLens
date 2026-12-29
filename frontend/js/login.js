/**
 * frontend/js/login.js
 * --------------------
 * Handles Login, Forgot Password, and Reset Password forms.
 */

document.addEventListener("DOMContentLoaded", () => {
  const page = document.body.dataset.page;

  if (page === "login") {
    window.CivicAuth.redirectIfAuthenticated();
    const form = document.getElementById("login-form");
    const submitBtn = document.getElementById("login-btn");

    form?.addEventListener("submit", async (event) => {
      event.preventDefault();
      window.CivicUI.clearAlert("auth-alert");

      const email = document.getElementById("email").value.trim();
      const password = document.getElementById("password").value;

      if (!email || !password) {
        window.CivicUI.showAlert("auth-alert", "Please enter both your email and password.");
        return;
      }

      window.CivicUI.setButtonLoading(submitBtn, true, "Signing in...");
      try {
        const res = await window.CivicAPI.post("/api/auth/login", { email, password });
        const user = res.data?.user;
        window.CivicUI.showToast(`Welcome back, ${user?.full_name || "user"}!`, "success");

        const params = new URLSearchParams(window.location.search);
        const nextUrl = params.get("next");
        if (nextUrl && nextUrl.startsWith("/") && !nextUrl.startsWith("//")) {
          window.location.href = nextUrl;
          return;
        }
        window.location.href =
          user?.role === "admin" ? "admin-dashboard.html" : "citizen-dashboard.html";
      } catch (err) {
        window.CivicUI.showAlert("auth-alert", err.message || "Login failed.");
      } finally {
        window.CivicUI.setButtonLoading(submitBtn, false);
      }
    });
  }

  if (page === "forgot-password") {
    const form = document.getElementById("forgot-form");
    const submitBtn = document.getElementById("forgot-btn");

    form?.addEventListener("submit", async (event) => {
      event.preventDefault();
      window.CivicUI.clearAlert("auth-alert");

      const email = document.getElementById("email").value.trim();
      if (!email) {
        window.CivicUI.showAlert("auth-alert", "Please enter your registered email address.");
        return;
      }

      window.CivicUI.setButtonLoading(submitBtn, true, "Sending link...");
      try {
        const res = await window.CivicAPI.post("/api/auth/forgot-password", { email });
        window.CivicUI.showAlert("auth-alert", res.message, "success");
        form.reset();
      } catch (err) {
        window.CivicUI.showAlert("auth-alert", err.message || "Request failed.");
      } finally {
        window.CivicUI.setButtonLoading(submitBtn, false);
      }
    });
  }

  if (page === "reset-password") {
    const form = document.getElementById("reset-form");
    const submitBtn = document.getElementById("reset-btn");
    const params = new URLSearchParams(window.location.search);
    const token = params.get("token") || "";

    if (!token) {
      window.CivicUI.showAlert(
        "auth-alert",
        "Missing reset token. Please open the full link sent to your email."
      );
      if (submitBtn) submitBtn.disabled = true;
    }

    form?.addEventListener("submit", async (event) => {
      event.preventDefault();
      window.CivicUI.clearAlert("auth-alert");

      const newPassword = document.getElementById("new-password").value;
      const confirmPassword = document.getElementById("confirm-password").value;

      if (newPassword.length < 8) {
        window.CivicUI.showAlert("auth-alert", "Password must be at least 8 characters long.");
        return;
      }
      if (newPassword !== confirmPassword) {
        window.CivicUI.showAlert("auth-alert", "Passwords do not match.");
        return;
      }

      window.CivicUI.setButtonLoading(submitBtn, true, "Resetting password...");
      try {
        const res = await window.CivicAPI.post("/api/auth/reset-password", {
          token,
          new_password: newPassword,
        });
        window.CivicUI.showAlert("auth-alert", res.message, "success");
        form.reset();
        setTimeout(() => {
          window.location.href = "login.html";
        }, 1600);
      } catch (err) {
        window.CivicUI.showAlert("auth-alert", err.message || "Could not reset password.");
      } finally {
        window.CivicUI.setButtonLoading(submitBtn, false);
      }
    });
  }
});
