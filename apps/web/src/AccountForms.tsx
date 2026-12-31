import { useState, type FormEvent } from "react";
import { ApiError, studioSession } from "@arcavin/api-client";
import "./accounts.css";

export function Username() {
  return (
    <label>
      Username
      <input
        name="username"
        required
        minLength={3}
        maxLength={64}
        pattern="[a-zA-Z0-9][a-zA-Z0-9._\-]{2,63}"
        title="3–64 letters, digits, dots, hyphens or underscores. Start with a letter or digit."
        autoCapitalize="none"
        spellCheck={false}
        autoComplete="username"
      />
    </label>
  );
}
export function AccountForm({
  token,
  onReady,
  disabled,
}: {
  token?: string;
  onReady: (key: string) => void;
  disabled: boolean;
}) {
  const [claim, setClaim] = useState(false),
    [error, setError] = useState(""),
    [pending, setPending] = useState(false);
  const setup = claim || !!token;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    if (setup && fields.password !== fields.confirm) {
      setError("The passwords do not match.");
      return;
    }
    delete fields.confirm;
    setPending(true);
    setError("");
    try {
      const handle = await studioSession(
        token ? "password" : claim ? "claim" : "login",
        fields,
        token,
      );
      form.reset();
      onReady(handle);
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 401
          ? "Check your credentials or code. After repeated attempts, wait five minutes."
          : err instanceof ApiError && err.status === 400
            ? "Check your username and choose a longer, unique passphrase."
            : "Unable to complete sign-in. Check your connection and try again.",
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="account-form">
      {!token && (
        <div className="account-tabs">
          {[false, true].map((mode) => (
            <button
              type="button"
              key={String(mode)}
              aria-pressed={mode === claim}
              disabled={pending}
              onClick={() => {
                setClaim(mode);
                setError("");
              }}
            >
              {mode ? "Set up or recover" : "Sign in"}
            </button>
          ))}
        </div>
      )}
      <form key={String(claim)} onSubmit={submit}>
        {claim && (
          <>
            <p>
              Use the one-time code from your administrator. For first owner
              setup or owner recovery, generate a code on the server.
            </p>
            <label>
              One-time code
              <input
                name="code"
                type="password"
                autoComplete="one-time-code"
                required
                maxLength={128}
              />
            </label>
          </>
        )}
        {token ? (
          <label>
            Current password
            <input
              type="password"
              name="current"
              autoComplete="current-password"
              required
            />
          </label>
        ) : (
          <Username />
        )}
        <label>
          {setup ? "New password" : "Password"}
          <input
            type="password"
            name="password"
            required
            autoComplete={setup ? "new-password" : "current-password"}
            minLength={setup ? 15 : 1}
            maxLength={256}
          />
        </label>
        {setup && (
          <>
            <p>
              Use a unique passphrase of 15–256 characters. This will revoke all
              previous sessions and API tokens for this account.
            </p>
            <label>
              Confirm password
              <input
                type="password"
                name="confirm"
                autoComplete="new-password"
                required
              />
            </label>
          </>
        )}
        {error && (
          <p role="alert" className="access-error">
            {error}
          </p>
        )}
        <button className="primary" disabled={disabled || pending}>
          {pending
            ? "Please wait…"
            : token
              ? "Update password"
              : claim
                ? "Set password"
                : "Sign in to Studio"}
        </button>
      </form>
    </div>
  );
}
